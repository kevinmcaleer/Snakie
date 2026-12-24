/**
 * OPEN A PROJECT FROM GITHUB — the pure half.
 * =============================================================================
 *
 * "Open from GitHub…" (project menu) and `app.snakie.org/?repo=owner/name`
 * links give the learner their OWN COPY of a GitHub repository as a normal
 * Snakie project. This module holds everything that needs no DOM and no
 * Electron, so it is unit-tested in plain node and runs in both places that
 * talk to GitHub: the web renderer, and the desktop main process (whose CSP-free
 * `fetch` and keychain token the desktop renderer can't use directly).
 *
 *  - {@link parseGithubLink}: whatever someone pastes (`owner/name`, a repo
 *    page, a `tree/…` folder or `blob/…` file link, a `.git` clone URL).
 *  - {@link fetchRepoInfo} / {@link fetchRepoSnapshot}: three API calls at most
 *    (repo, commit, recursive tree), then every file comes from
 *    raw.githubusercontent.com, which has no rate limit.
 *  - {@link GithubOrigin}: written to `.snakie/github.json` in the copy. It
 *    remembers the commit the copy started from and the git blob hash of every
 *    file then, so later we can tell which files the learner changed WITHOUT
 *    keeping a second copy: {@link localChanges} and {@link planUpdate} (Get
 *    latest) compare hashes only.
 *  - {@link sendRepoChanges}: Send changes. Straight onto the branch when the
 *    person may push and nobody else has pushed since; otherwise a branch (in
 *    a fork when the repo isn't theirs) and a pull request, so the owner decides.
 */

import { unzipSync } from 'fflate'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** Where the copy keeps what it came from. A dot folder, so it stays out of the way. */
export const ORIGIN_DIR = '.snakie'
export const ORIGIN_FILE = 'github.json'
export const ORIGIN_PATH = `${ORIGIN_DIR}/${ORIGIN_FILE}`

/** A microcontroller project is small: refuse anything that is plainly not one. */
export const MAX_REPO_FILES = 600
export const MAX_REPO_BYTES = 25 * 1024 * 1024
/** A single file over this is skipped (and listed), not downloaded. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024

const API = 'https://api.github.com'
const RAW = 'https://raw.githubusercontent.com'

// --- Links ------------------------------------------------------------------

export interface RepoLink {
  owner: string
  name: string
  /** Branch, tag or commit named in the link (null: the repo's default branch). */
  ref: string | null
  /** A folder or file inside the repo the link pointed at, if any. */
  path: string | null
  /** What the link pointed at. */
  kind: 'repo' | 'dir' | 'file'
}

const NAME_RE = /^[A-Za-z0-9_.-]{1,100}$/

/**
 * Read a GitHub link the way a person pastes it. Null when it isn't one.
 *
 * `tree/<ref>/<path>` is ambiguous when a branch name has a slash in it
 * (`feature/x`); like GitHub's own short links, we take the first segment as
 * the ref, which is right for `main`, `master` and tags.
 */
export function parseGithubLink(input: unknown): RepoLink | null {
  if (typeof input !== 'string') return null
  let s = input.trim()
  if (!s) return null
  // git@github.com:owner/name.git
  s = s.replace(/^git@github\.com:/i, 'github.com/')
  s = s.replace(/^(?:git\+)?https?:\/\//i, '').replace(/^www\./i, '')
  let rest: string
  if (/^github\.com\//i.test(s)) rest = s.slice('github.com/'.length)
  else if (/^[^/\s.:]+\/[^/\s]+\/?$/.test(s))
    rest = s // bare owner/name
  else return null
  rest = rest.split(/[?#]/)[0]
  const segs = rest
    .split('/')
    .filter(Boolean)
    .map((x) => {
      try {
        return decodeURIComponent(x)
      } catch {
        return x
      }
    })
  if (segs.length < 2) return null
  const owner = segs[0]
  const name = segs[1].replace(/\.git$/i, '')
  if (!NAME_RE.test(owner) || !NAME_RE.test(name) || /^\.+$/.test(owner) || /^\.+$/.test(name))
    return null
  const mode = segs[2]
  if ((mode === 'tree' || mode === 'blob') && segs[3]) {
    const path = segs.slice(4).join('/') || null
    return {
      owner,
      name,
      ref: segs[3],
      path,
      kind: mode === 'blob' && path ? 'file' : path ? 'dir' : 'repo'
    }
  }
  return { owner, name, ref: null, path: null, kind: 'repo' }
}

/** The repo's page on GitHub (at a ref, when not the default branch). */
export function repoPageUrl(owner: string, name: string, ref?: string | null): string {
  return `https://github.com/${owner}/${name}${ref && ref !== 'HEAD' ? `/tree/${encodeURIComponent(ref)}` : ''}`
}

/** The link that opens a whole repo in Snakie (web; the desktop takes the same query). */
export function openRepoInSnakieUrl(
  appOrigin: string,
  owner: string,
  name: string,
  ref?: string | null
): string {
  const q = new URLSearchParams()
  q.set('repo', `${owner}/${name}`)
  if (ref) q.set('ref', ref)
  return `${appOrigin.replace(/\/+$/, '')}/?${q.toString().replace(/%2F/g, '/')}`
}

/**
 * A link that opens a WHOLE repo (`?repo=owner/name`, optional `&ref=`), as
 * opposed to one file of it (`&path=`, the code embed's links) or code carried
 * in the hash. Null for anything else.
 */
export function wholeRepoLink(search: string, hash: string): RepoLink | null {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const repo = q.get('repo')
  if (!repo || q.get('path') || q.get('paths') || q.get('gist')) return null
  if (/(^|[#&])(src|code)=/.test(hash)) return null
  const link = parseGithubLink(repo.includes('github.com') ? repo : `github.com/${repo}`)
  if (!link) return null
  const ref = q.get('ref')
  return { ...link, ref: ref && /^[\w./-]{1,200}$/.test(ref) ? ref : link.ref }
}

/** Markdown for an "Open in Snakie" button in a README. */
export function openInSnakieBadge(appOrigin: string, owner: string, name: string): string {
  const base = appOrigin.replace(/\/+$/, '')
  return `[![Open in Snakie](${base}/open-in-snakie.svg)](${openRepoInSnakieUrl(base, owner, name)})`
}

// --- Reading a repo -----------------------------------------------------------

export interface RepoInfo {
  owner: string
  name: string
  description: string
  defaultBranch: string
  stars: number
  private: boolean
  /** GitHub's own size figure (KB), only a hint: the tree gives real sizes. */
  sizeKb: number
  /** The signed-in person may push to it (false when signed out). */
  canPush: boolean
  avatarUrl: string | null
  /**
   * GitHub wouldn't give the details (its API allows 60 requests an hour per
   * network without sign-in). The project still opens: that goes through the
   * zip download, which has no such limit. `defaultBranch` is then 'HEAD'.
   */
  partial?: boolean
}

/** Details for a project when GitHub's API won't say (rate limit): enough to open it. */
export function partialRepoInfo(owner: string, name: string): RepoInfo {
  return {
    owner,
    name,
    description: '',
    defaultBranch: 'HEAD',
    stars: -1,
    private: false,
    sizeKb: 0,
    canPush: false,
    avatarUrl: null,
    partial: true
  }
}

/** 'HEAD' means "the default branch", for a copy opened while GitHub's API was busy. */
export function branchLabel(ref: string): string {
  return ref === 'HEAD' ? 'the default branch' : ref
}

export interface RepoFile {
  path: string
  /** git blob hash. */
  sha: string
  size: number
}

export interface RepoSnapshot {
  owner: string
  name: string
  ref: string
  commit: string
  files: RepoFile[]
  /** Files left out: too big, or a git submodule / link. */
  skipped: { path: string; why: string }[]
  totalBytes: number
}

export class RepoError extends Error {
  constructor(
    message: string,
    readonly status = 0
  ) {
    super(message)
  }
}

function headers(
  token: string | null,
  accept = 'application/vnd.github+json'
): Record<string, string> {
  const h: Record<string, string> = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' }
  if (token) h.Authorization = `Bearer ${token}`
  return h
}

export async function apiJson<T>(
  fetchFn: FetchLike,
  token: string | null,
  url: string,
  init?: RequestInit
): Promise<T> {
  let res: Response
  try {
    res = await fetchFn(url, {
      ...init,
      headers: { ...headers(token), ...(init?.headers as Record<string, string>) }
    })
  } catch {
    throw new RepoError("Couldn't reach GitHub. Check you're online and try again.")
  }
  if (!res.ok) throw new RepoError(await explain(res), res.status)
  return (await res.json()) as T
}

async function explain(res: Response): Promise<string> {
  let msg = ''
  try {
    msg = ((await res.json()) as { message?: string }).message ?? ''
  } catch {
    /* not JSON */
  }
  if (res.status === 404) return "That project isn't on GitHub, or it's private."
  if ((res.status === 403 || res.status === 429) && /rate limit/i.test(msg))
    return 'GitHub is busy (too many requests from this network). Sign in with GitHub, or try again in a few minutes.'
  if (res.status === 401) return 'Your GitHub sign-in has ended. Sign in again.'
  return msg ? `GitHub said: ${msg}` : `GitHub answered ${res.status}.`
}

interface ApiRepo {
  name: string
  owner: { login: string; avatar_url?: string }
  description: string | null
  default_branch: string
  stargazers_count: number
  private: boolean
  size: number
  permissions?: { push?: boolean }
}

export async function fetchRepoInfo(
  fetchFn: FetchLike,
  token: string | null,
  owner: string,
  name: string
): Promise<RepoInfo> {
  const r = await apiJson<ApiRepo>(fetchFn, token, `${API}/repos/${owner}/${name}`)
  return {
    owner: r.owner.login,
    name: r.name,
    description: r.description ?? '',
    defaultBranch: r.default_branch,
    stars: r.stargazers_count,
    private: r.private,
    sizeKb: r.size,
    canPush: !!r.permissions?.push,
    avatarUrl: r.owner.avatar_url ?? null
  }
}

/** True for paths that never belong in the copy (or in what is sent back). */
export function isIgnoredPath(path: string): boolean {
  return (
    path === ORIGIN_DIR ||
    path.startsWith(`${ORIGIN_DIR}/`) ||
    path === '.git' ||
    path.startsWith('.git/')
  )
}

interface ApiTree {
  sha: string
  truncated: boolean
  tree: {
    path: string
    type: 'blob' | 'tree' | 'commit'
    sha: string
    size?: number
    mode: string
  }[]
}

/** The commit a ref points at, and every file in it. */
export async function fetchRepoSnapshot(
  fetchFn: FetchLike,
  token: string | null,
  owner: string,
  name: string,
  ref: string
): Promise<RepoSnapshot> {
  const commit = await apiJson<{ sha: string; commit: { tree: { sha: string } } }>(
    fetchFn,
    token,
    `${API}/repos/${owner}/${name}/commits/${encodeURIComponent(ref)}`
  )
  const tree = await apiJson<ApiTree>(
    fetchFn,
    token,
    `${API}/repos/${owner}/${name}/git/trees/${commit.commit.tree.sha}?recursive=1`
  )
  if (tree.truncated)
    throw new RepoError(
      `${owner}/${name} is too big to open in Snakie (over ${MAX_REPO_FILES} files).`
    )
  const files: RepoFile[] = []
  const skipped: RepoSnapshot['skipped'] = []
  let total = 0
  for (const e of tree.tree) {
    if (isIgnoredPath(e.path)) continue
    if (e.type === 'commit') {
      skipped.push({ path: e.path, why: 'another project linked in (a submodule)' })
      continue
    }
    if (e.type !== 'blob') continue
    if (e.mode === '120000') {
      skipped.push({ path: e.path, why: 'a link to another file' })
      continue
    }
    const size = e.size ?? 0
    if (size > MAX_FILE_BYTES) {
      skipped.push({ path: e.path, why: `too big (${formatBytes(size)})` })
      continue
    }
    files.push({ path: e.path, sha: e.sha, size })
    total += size
  }
  if (files.length > MAX_REPO_FILES)
    throw new RepoError(
      `${owner}/${name} has ${files.length} files. Snakie opens projects of up to ${MAX_REPO_FILES}.`
    )
  if (total > MAX_REPO_BYTES)
    throw new RepoError(
      `${owner}/${name} is ${formatBytes(total)}. Snakie opens projects of up to ${formatBytes(MAX_REPO_BYTES)}.`
    )
  return { owner, name, ref, commit: commit.sha, files, skipped, totalBytes: total }
}

export function rawFileUrl(owner: string, name: string, commit: string, path: string): string {
  return `${RAW}/${owner}/${name}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** One file's bytes, from the raw host (no API rate limit). */
export async function fetchRepoFile(
  fetchFn: FetchLike,
  owner: string,
  name: string,
  commit: string,
  path: string
): Promise<Uint8Array> {
  let res: Response
  try {
    res = await fetchFn(rawFileUrl(owner, name, commit, path))
  } catch {
    throw new RepoError(`Couldn't download ${path}. Check you're online and try again.`)
  }
  if (!res.ok)
    throw new RepoError(`Couldn't download ${path} (GitHub answered ${res.status}).`, res.status)
  return new Uint8Array(await res.arrayBuffer())
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} bytes`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

// --- The whole project as one zip ------------------------------------------------
//
// The API above allows 60 requests an hour per network without sign-in: a
// classroom (or a busy home network) runs out fast, and then nothing opens.
// GitHub's archive host (codeload.github.com) has no such limit and gives the
// whole project in ONE download, with the commit in the zip's comment. The
// desktop fetches it directly; a web page can't (codeload sends no CORS
// headers), so the web goes through Snakie's GitHub Worker (`GET /archive`).

/** A zip of the project is refused past this (the files inside are checked again). */
export const MAX_ZIP_BYTES = 40 * 1024 * 1024

/** codeload's zip of a branch, tag or commit; `HEAD` (or null) is the default branch. */
export function codeloadZipUrl(owner: string, name: string, ref: string | null): string {
  return `https://codeload.github.com/${owner}/${name}/zip/${ref ? ref.split('/').map(encodeURIComponent).join('/') : 'HEAD'}`
}

/** The same zip through Snakie's GitHub Worker, for web pages. */
export function workerZipUrl(
  worker: string,
  owner: string,
  name: string,
  ref: string | null
): string {
  const q = new URLSearchParams({ repo: `${owner}/${name}`, ref: ref || 'HEAD' })
  return `${worker.replace(/\/+$/, '')}/archive?${q.toString()}`
}

export interface RepoArchive {
  snapshot: RepoSnapshot
  /** Every file in the snapshot, with its bytes. */
  files: { path: string; bytes: Uint8Array }[]
}

/** The commit GitHub writes into an archive's zip comment, or ''. */
export function zipComment(zip: Uint8Array): string {
  // End of central directory: signature 0x06054b50, comment length at +20.
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 0x05 && zip[i + 3] === 0x06) {
      const len = zip[i + 20] | (zip[i + 21] << 8)
      return new TextDecoder().decode(zip.subarray(i + 22, i + 22 + len)).trim()
    }
  }
  return ''
}

/** Read a GitHub archive zip into a snapshot (git blob hashes worked out here). */
export async function archiveFromZip(
  zip: Uint8Array,
  owner: string,
  name: string,
  ref: string
): Promise<RepoArchive> {
  const comment = zipComment(zip)
  const commit = /^[0-9a-f]{40}$/.test(comment) ? comment : ''
  const skipped: RepoSnapshot['skipped'] = []
  let raw: Record<string, Uint8Array>
  try {
    raw = unzipSync(zip, {
      filter: (f) => {
        if (f.name.endsWith('/')) return false
        const path = f.name.split('/').slice(1).join('/')
        if (!path || isIgnoredPath(path)) return false
        if (f.originalSize > MAX_FILE_BYTES) {
          skipped.push({ path, why: `too big (${formatBytes(f.originalSize)})` })
          return false
        }
        return true
      }
    })
  } catch {
    throw new RepoError("GitHub's download of the project didn't arrive whole. Try again.")
  }
  const files: RepoArchive['files'] = []
  const listed: RepoFile[] = []
  let total = 0
  for (const [full, bytes] of Object.entries(raw)) {
    const path = full.split('/').slice(1).join('/')
    files.push({ path, bytes })
    listed.push({ path, sha: await gitBlobSha(bytes), size: bytes.length })
    total += bytes.length
  }
  if (listed.length > MAX_REPO_FILES)
    throw new RepoError(
      `${owner}/${name} has ${listed.length} files. Snakie opens projects of up to ${MAX_REPO_FILES}.`
    )
  if (total > MAX_REPO_BYTES)
    throw new RepoError(
      `${owner}/${name} is ${formatBytes(total)}. Snakie opens projects of up to ${formatBytes(MAX_REPO_BYTES)}.`
    )
  listed.sort((a, b) => a.path.localeCompare(b.path))
  return {
    snapshot: { owner, name, ref, commit, files: listed, skipped, totalBytes: total },
    files
  }
}

/** Download the whole project as one zip (no API calls, so no rate limit). */
/** RepoError status when the zip download itself can't be used (fall back to the API). */
export const ARCHIVE_UNAVAILABLE = 599

/**
 * The slow way round, when the zip download can't be reached: the file list
 * from the API (2 calls) and each file from raw.githubusercontent.com, which
 * isn't rate limited like the API.
 */
export async function fetchRepoArchiveFromApi(
  fetchFn: FetchLike,
  token: string | null,
  owner: string,
  name: string,
  ref: string
): Promise<RepoArchive> {
  const snapshot = await fetchRepoSnapshot(fetchFn, token, owner, name, ref)
  const files: RepoArchive['files'] = []
  for (let i = 0; i < snapshot.files.length; i += 8) {
    const batch = snapshot.files.slice(i, i + 8)
    const bytes = await Promise.all(
      batch.map((f) => fetchRepoFile(fetchFn, owner, name, snapshot.commit, f.path))
    )
    batch.forEach((f, j) => files.push({ path: f.path, bytes: bytes[j] }))
  }
  return { snapshot, files }
}

export async function fetchRepoArchive(
  fetchFn: FetchLike,
  url: string,
  owner: string,
  name: string,
  ref: string
): Promise<RepoArchive> {
  let res: Response
  try {
    res = await fetchFn(url)
  } catch {
    throw new RepoError(
      "Couldn't reach GitHub. Check you're online and try again.",
      ARCHIVE_UNAVAILABLE
    )
  }
  // Snakie's Worker before it learnt /archive answers {"error":"not_found"}: not GitHub's 404.
  if (res.status === 404 && /json/.test(res.headers.get('Content-Type') || '')) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    if (body.error === 'not_found')
      throw new RepoError('The download helper is out of date.', ARCHIVE_UNAVAILABLE)
  }
  // codeload answers 404 for a missing branch and 403 for a missing (or private) repo.
  if (res.status === 404 || res.status === 403)
    throw new RepoError(
      ref === 'HEAD'
        ? `${owner}/${name} isn't on GitHub, or it's private.`
        : `${owner}/${name} has no branch called ${ref}, or the project is private.`,
      res.status
    )
  if (res.status === 413) throw new RepoError(`${owner}/${name} is too big to open in Snakie.`, 413)
  if (!res.ok)
    throw new RepoError(
      `GitHub answered ${res.status} when downloading ${owner}/${name}. Try again in a moment.`,
      res.status
    )
  const size = Number(res.headers.get('Content-Length') || 0)
  if (size > MAX_ZIP_BYTES) throw new RepoError(`${owner}/${name} is too big to open in Snakie.`)
  const zip = new Uint8Array(await res.arrayBuffer())
  if (zip.length > MAX_ZIP_BYTES)
    throw new RepoError(`${owner}/${name} is too big to open in Snakie.`)
  return archiveFromZip(zip, owner, name, ref)
}

// --- The copy's memory of where it came from ------------------------------------

export interface GithubOrigin {
  v: 1
  owner: string
  name: string
  ref: string
  /** The commit the copy matches (updated by Get latest and Send changes). */
  commit: string
  /** git blob hash of every file at that commit. */
  files: Record<string, string>
  /** When the copy was made (ISO). */
  openedAt: string
  /** The project started here and was published from Snakie, rather than opened from GitHub. */
  published?: boolean
}

export function originFromSnapshot(snap: RepoSnapshot, now = new Date()): GithubOrigin {
  const files: Record<string, string> = {}
  for (const f of snap.files) files[f.path] = f.sha
  return {
    v: 1,
    owner: snap.owner,
    name: snap.name,
    ref: snap.ref,
    commit: snap.commit,
    files,
    openedAt: now.toISOString()
  }
}

export function parseOrigin(text: string): GithubOrigin | null {
  try {
    const o = JSON.parse(text) as Partial<GithubOrigin>
    if (
      o &&
      o.v === 1 &&
      typeof o.owner === 'string' &&
      typeof o.name === 'string' &&
      typeof o.commit === 'string' &&
      o.files &&
      typeof o.files === 'object'
    )
      return { ...(o as GithubOrigin), ref: o.ref || 'main' }
  } catch {
    /* not ours */
  }
  return null
}

/** git's own hash of a file's contents: sha1("blob <size>\0" + bytes). */
export async function gitBlobSha(bytes: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`)
  const all = new Uint8Array(head.length + bytes.length)
  all.set(head, 0)
  all.set(bytes, head.length)
  const digest = await globalThis.crypto.subtle.digest('SHA-1', all)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export interface LocalChanges {
  changed: string[]
  added: string[]
  removed: string[]
}

/** What the learner changed since the copy last matched GitHub. `local` maps path -> blob hash. */
export function localChanges(origin: GithubOrigin, local: Record<string, string>): LocalChanges {
  const changed: string[] = []
  const added: string[] = []
  const removed: string[] = []
  for (const [p, sha] of Object.entries(local)) {
    if (isIgnoredPath(p)) continue
    if (!(p in origin.files)) added.push(p)
    else if (origin.files[p] !== sha) changed.push(p)
  }
  for (const p of Object.keys(origin.files)) if (!(p in local)) removed.push(p)
  return { changed: changed.sort(), added: added.sort(), removed: removed.sort() }
}

export function changeCount(c: LocalChanges): number {
  return c.changed.length + c.added.length + c.removed.length
}

export interface UpdatePlan {
  /** New or updated on GitHub, untouched here: download. */
  write: string[]
  /** Gone from GitHub, untouched here: delete. */
  remove: string[]
  /** Changed on GitHub AND here: the learner's version is kept. */
  kept: string[]
}

/**
 * Get latest: bring in what changed on GitHub without ever overwriting a file
 * the learner changed. Those are kept and listed, so the card can say so.
 */
export function planUpdate(
  origin: GithubOrigin,
  local: Record<string, string>,
  remote: RepoSnapshot
): UpdatePlan {
  const write: string[] = []
  const remove: string[] = []
  const kept: string[] = []
  const remoteMap = new Map(remote.files.map((f) => [f.path, f.sha]))
  for (const [p, sha] of remoteMap) {
    const base = origin.files[p]
    const mine = local[p]
    if (mine === sha) continue // already the same
    if (mine === undefined) {
      // Not here: new on GitHub, or deleted here. Deleted here (it was in the
      // base) and unchanged there: respect the delete.
      if (base !== undefined && base === sha) continue
      write.push(p)
    } else if (mine === base)
      write.push(p) // untouched here
    else if (sha === base)
      continue // changed here only
    else kept.push(p)
  }
  for (const [p, base] of Object.entries(origin.files)) {
    if (remoteMap.has(p)) continue
    const mine = local[p]
    if (mine === undefined) continue
    if (mine === base) remove.push(p)
    else kept.push(p)
  }
  return { write: write.sort(), remove: remove.sort(), kept: kept.sort() }
}

/** The origin after Get latest: GitHub's hashes, except the files kept as the learner's. */
export function originAfterUpdate(origin: GithubOrigin, remote: RepoSnapshot): GithubOrigin {
  const files: Record<string, string> = {}
  for (const f of remote.files) files[f.path] = f.sha
  // A kept file still differs from GitHub's new hash, so Send changes offers
  // it and the next Get latest keeps it again.
  return { ...origin, commit: remote.commit, ref: remote.ref, files }
}

// --- Send changes -----------------------------------------------------------------

export interface SendChangesRequest {
  owner: string
  name: string
  /** The branch the copy follows. */
  ref: string
  /** The commit the copy started from. */
  baseCommit: string
  /** Changed and added files with their bytes; removed files with null. */
  files: { path: string; bytes: Uint8Array | null }[]
  message: string
  /** Send as a pull request even when a direct commit is possible. */
  asPullRequest?: boolean
}

export interface SendChangesResult {
  mode: 'commit' | 'pull'
  /** The commit (direct) or pull request page. */
  url: string
  /** The new commit, for the copy's origin when it went straight onto the branch. */
  commit: string
  /** True when the changes went into the person's fork. */
  fork: boolean
}

export function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function slugBranch(now: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `snakie/changes-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
}

/**
 * Send the learner's changes back. One commit on top of the commit the copy
 * started from, then:
 *  - their own repo, branch not moved since, not asked for a PR: move the
 *    branch to it (fast-forward only, so nobody's work is lost);
 *  - otherwise a new branch (in the repo when they may push, else in their
 *    fork, made on the spot) and a pull request into the branch.
 */
export async function sendRepoChanges(
  fetchFn: FetchLike,
  token: string,
  req: SendChangesRequest,
  now = new Date()
): Promise<SendChangesResult> {
  if (req.files.length === 0) throw new RepoError('Nothing has changed since you opened it.')
  const message = req.message.trim() || 'Changes from Snakie'
  const info = await fetchRepoInfo(fetchFn, token, req.owner, req.name)
  // A copy opened while the API was busy follows 'HEAD': the default branch.
  if (req.ref === 'HEAD') req = { ...req, ref: info.defaultBranch }

  // Where the commit is made: the repo itself, or the person's fork of it.
  let target = { owner: req.owner, name: req.name }
  let fork = false
  if (!info.canPush) {
    const f = await apiJson<{ name: string; owner: { login: string } }>(
      fetchFn,
      token,
      `${API}/repos/${req.owner}/${req.name}/forks`,
      { method: 'POST', body: JSON.stringify({ default_branch_only: false }) }
    )
    target = { owner: f.owner.login, name: f.name }
    fork = true
    // A new fork takes a moment before its git data answers.
    for (let i = 0; i < 10; i++) {
      try {
        await apiJson(
          fetchFn,
          token,
          `${API}/repos/${target.owner}/${target.name}/git/commits/${req.baseCommit}`
        )
        break
      } catch (err) {
        if (i === 9) throw err
        await new Promise((r) => setTimeout(r, 1500))
      }
    }
  }
  const repo = `${API}/repos/${target.owner}/${target.name}`

  const base = await apiJson<{ tree: { sha: string } }>(
    fetchFn,
    token,
    `${repo}/git/commits/${req.baseCommit}`
  )
  const tree: { path: string; mode: string; type: 'blob'; sha: string | null }[] = []
  for (const f of req.files) {
    if (isIgnoredPath(f.path)) continue
    if (f.bytes === null) {
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: null })
      continue
    }
    const blob = await apiJson<{ sha: string }>(fetchFn, token, `${repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: b64(f.bytes), encoding: 'base64' })
    })
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha })
  }
  const newTree = await apiJson<{ sha: string }>(fetchFn, token, `${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ base_tree: base.tree.sha, tree })
  })
  const commit = await apiJson<{ sha: string; html_url: string }>(
    fetchFn,
    token,
    `${repo}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({ message, tree: newTree.sha, parents: [req.baseCommit] })
    }
  )

  if (!fork && !req.asPullRequest) {
    // Fast-forward only: when someone else pushed since the copy was made,
    // this fails and we fall through to a pull request instead.
    try {
      await apiJson(fetchFn, token, `${repo}/git/refs/heads/${encodeURIComponent(req.ref)}`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: commit.sha, force: false })
      })
      return {
        mode: 'commit',
        url: `https://github.com/${target.owner}/${target.name}/commit/${commit.sha}`,
        commit: commit.sha,
        fork
      }
    } catch (err) {
      if (!(err instanceof RepoError) || (err.status !== 422 && err.status !== 409)) throw err
    }
  }

  const branch = slugBranch(now)
  await apiJson(fetchFn, token, `${repo}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha })
  })
  const lines = message.split('\n')
  const pr = await apiJson<{ html_url: string }>(
    fetchFn,
    token,
    `${API}/repos/${req.owner}/${req.name}/pulls`,
    {
      method: 'POST',
      body: JSON.stringify({
        title: lines[0].slice(0, 120),
        head: fork ? `${target.owner}:${branch}` : branch,
        base: req.ref,
        body: `${lines.slice(1).join('\n').trim()}\n\nSent from [Snakie](https://snakie.org).`.trim(),
        maintainer_can_modify: true
      })
    }
  )
  return { mode: 'pull', url: pr.html_url, commit: commit.sha, fork }
}
