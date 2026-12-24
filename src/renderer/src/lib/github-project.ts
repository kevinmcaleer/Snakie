/**
 * OPEN A PROJECT FROM GITHUB — the renderer's half.
 * =============================================================================
 *
 * Makes the learner's own copy of a GitHub repository and keeps track of it:
 *
 *  - **Web**: the copy lives in this browser's own storage (OPFS),
 *    `GitHub/<owner>/<name>`, opened as the project with no picker, so a
 *    shared link works with one click. "In a folder I choose" writes into a
 *    picked folder instead.
 *  - **Desktop**: in `<userData>/GitHub/<owner>/<name>` (or a chosen folder).
 *    With Git installed it's a real clone, so Source Control's Pull and Push
 *    work too; without Git, the same download as the web.
 *
 * Downloads remember where they came from in `.snakie/github.json` (the
 * commit, and every file's git blob hash), which is all Get latest and Send
 * changes need to tell what the learner changed. Clones keep the same note in
 * `.git/` and ask git.
 *
 * All the GitHub talk goes through `window.api.github`, which runs in main on
 * the desktop (the renderer's CSP keeps it off GitHub, and the token lives
 * there) and in the page on the web.
 */
import {
  ORIGIN_DIR,
  ORIGIN_PATH,
  changeCount,
  gitBlobSha,
  isIgnoredPath,
  localChanges,
  originAfterUpdate,
  originFromSnapshot,
  parseOrigin,
  partialRepoInfo,
  planUpdate,
  type GithubOrigin,
  type LocalChanges,
  type RepoArchive,
  type RepoInfo,
  type RepoLink,
  type RepoSnapshot,
  type SendChangesResult
} from '../../../shared/github-repo'
import type { GhResult } from '../../../shared/github-account'
import { isJunkPath, leftOutBy } from '../../../shared/github-publish'
import { IS_WEB } from './env'

export type CopyKind = 'download' | 'clone'

export interface GithubCopy {
  /** The project folder (as the workspace store names it). */
  folder: string
  kind: CopyKind
  origin: GithubOrigin
  changes: LocalChanges
}

type GitApi = NonNullable<Window['api']['githubGit']>
const gitApi = (): GitApi | null =>
  IS_WEB ? null : ((window.api as { githubGit?: GitApi }).githubGit ?? null)

function unwrap<T>(r: GhResult<T> | undefined): T {
  if (!r) throw new Error('GitHub is unavailable here.')
  if (!r.ok) throw new Error(r.error)
  return r.value
}

/** `<folder>/<rel>` with the folder's own separator. */
export function inFolder(folder: string, rel: string): string {
  const sep = !IS_WEB && /\\/.test(folder) && !folder.includes('/') ? '\\' : '/'
  return `${folder.replace(/[/\\]+$/, '')}${sep}${rel.split('/').join(sep)}`
}

/** The path relative to the project folder, with `/`. */
export function relPath(folder: string, path: string): string {
  const f = folder.replace(/[/\\]+$/, '')
  const p = path.startsWith(f) ? path.slice(f.length) : path
  return p.replace(/\\/g, '/').replace(/^\/+/, '')
}

// --- Reading ---------------------------------------------------------------------

/**
 * A project's details for the dialog. When GitHub's API won't answer (it
 * allows 60 requests an hour per network without sign-in, and a school or a
 * busy home network runs out), the project still opens: the files come as one
 * zip, which has no such limit. Only "it isn't there" stops it here.
 */
/** `asMe`: also say whether the signed-in person can change it (only when sending). */
export async function repoInfo(owner: string, name: string, asMe = false): Promise<RepoInfo> {
  try {
    return unwrap(await window.api.github?.repoInfo?.(owner, name, asMe))
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/isn't on GitHub|private/i.test(msg)) throw err
    return partialRepoInfo(owner, name)
  }
}

/** The whole project in one download (no API calls). */
export async function repoArchive(
  owner: string,
  name: string,
  ref: string | null
): Promise<RepoArchive> {
  return unwrap(await window.api.github?.repoArchive?.(owner, name, ref))
}

/** Every file under the project folder (relative path -> absolute path), skipping .git and .snakie. */
async function listFiles(folder: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const walk = async (dir: string): Promise<void> => {
    let entries: { name: string; path: string; isDir: boolean }[]
    try {
      entries = await window.api.fs.readDir(dir)
    } catch {
      return
    }
    for (const e of entries) {
      const rel = relPath(folder, e.path)
      if (isIgnoredPath(rel)) continue
      if (e.isDir) await walk(e.path)
      else out.set(rel, e.path)
    }
  }
  await walk(folder)
  return out
}

async function localHashes(folder: string): Promise<Map<string, { abs: string; sha: string }>> {
  const files = await listFiles(folder)
  const out = new Map<string, { abs: string; sha: string }>()
  await pool([...files], 8, async ([rel, abs]) => {
    try {
      out.set(rel, { abs, sha: await gitBlobSha(await window.api.fs.readFileBytes(abs)) })
    } catch {
      /* unreadable: leave it out */
    }
  })
  return out
}

export async function pool<T>(items: T[], n: number, run: (item: T) => Promise<void>): Promise<void> {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await run(items[i++])
    })
  )
}

export async function writeBytes(folder: string, rel: string, bytes: Uint8Array): Promise<void> {
  const parts = rel.split('/')
  if (!IS_WEB && parts.length > 1)
    await window.api.fs.mkdir(inFolder(folder, parts.slice(0, -1).join('/')))
  await window.api.fs.writeFileBytes(inFolder(folder, rel), bytes)
}

export async function writeOrigin(folder: string, origin: GithubOrigin): Promise<void> {
  if (!IS_WEB) await window.api.fs.mkdir(inFolder(folder, ORIGIN_DIR))
  await window.api.fs.writeFile(
    inFolder(folder, ORIGIN_PATH),
    JSON.stringify(origin, null, 2) + '\n'
  )
}

export async function readOriginFile(folder: string): Promise<GithubOrigin | null> {
  try {
    return parseOrigin(await window.api.fs.readFile(inFolder(folder, ORIGIN_PATH)))
  } catch {
    return null
  }
}

export async function readGitignore(folder: string): Promise<string | null> {
  return window.api.fs.readFile(inFolder(folder, '.gitignore')).catch(() => null)
}

/** `.DS_Store`, `__pycache__` and the like are never someone's changes to send. */
export function withoutJunk(c: LocalChanges): LocalChanges {
  const mine = (p: string): boolean => !isJunkPath(p)
  // A deleted one stays: that's how it gets off GitHub.
  return { changed: c.changed.filter(mine), added: c.added.filter(mine), removed: c.removed }
}

/** The GitHub copy open in `folder`, or null when it isn't one. Counts what changed. */
export async function readCopy(folder: string): Promise<GithubCopy | null> {
  const git = gitApi()
  if (git) {
    const st = await git.state(folder).catch(() => null)
    if (st?.ok) return { folder, kind: 'clone', origin: st.value.origin, changes: withoutJunk(st.value.changes) }
  }
  const origin = await readOriginFile(folder)
  if (!origin) return null
  const local = await localHashes(folder)
  const shas: Record<string, string> = {}
  for (const [rel, v] of local) shas[rel] = v.sha
  const changes = localChanges(origin, shas)
  // New files the project's .gitignore keeps off GitHub aren't changes to send.
  const leaveOut = leftOutBy(await readGitignore(folder))
  return {
    folder,
    kind: 'download',
    origin,
    changes: withoutJunk({ ...changes, added: changes.added.filter((p) => !leaveOut(p)) })
  }
}

// --- Making the copy ---------------------------------------------------------------

export type CopyPlace = 'snakie' | 'choose'

export interface OpenProgress {
  phase: 'reading' | 'downloading' | 'writing' | 'cloning' | 'done'
  done: number
  total: number
}

export interface OpenedCopy {
  folder: string
  kind: CopyKind
  /** The copy was already there: opened as it was, nothing overwritten. */
  reopened: boolean
  snapshot: RepoSnapshot | null
  fileCount: number
  /** The file to show first. */
  firstFile: string | null
}

/** The file a project should open on: what the link named, else main.py, else the README. */
export function pickFirstFile(paths: string[], wanted: string | null): string | null {
  if (wanted && paths.includes(wanted)) return wanted
  const lower = new Map(paths.map((p) => [p.toLowerCase(), p]))
  for (const c of ['main.py', 'code/main.py', 'src/main.py', 'boot.py', 'readme.md'])
    if (lower.has(c)) return lower.get(c)!
  if (wanted) {
    const inDir = paths.filter((p) => p.startsWith(wanted.replace(/\/$/, '') + '/'))
    const py = inDir.find((p) => /(^|\/)main\.py$/i.test(p)) ?? inDir.find((p) => /\.py$/i.test(p))
    if (py) return py
  }
  return (
    paths.find((p) => /\.py$/i.test(p) && !p.includes('/')) ??
    paths.find((p) => /\.py$/i.test(p)) ??
    null
  )
}

async function isEmpty(folder: string): Promise<boolean> {
  try {
    return (await window.api.fs.readDir(folder)).length === 0
  } catch {
    return true
  }
}

/**
 * Make the folder the copy goes in. Null when the person cancelled the picker.
 * On the web this ALSO opens it (the picked or browser-storage folder becomes
 * the root); the caller opens it in the workspace either way.
 */
async function copyFolder(owner: string, name: string, place: CopyPlace): Promise<string | null> {
  if (IS_WEB) {
    const fs = window.api.fs as unknown as { adoptOpfsDir?: (s: string[]) => Promise<string> }
    if (place === 'snakie' && fs.adoptOpfsDir) return fs.adoptOpfsDir(['GitHub', owner, name])
    return window.api.fs.openFolderDialog()
  }
  if (place === 'snakie') {
    const dir = await window.api.github?.copyFolderFor?.(owner, name)
    if (dir) return dir
  }
  const parent = await window.api.fs.openFolderDialog()
  if (!parent) return null
  const dir = inFolder(parent, name)
  await window.api.fs.mkdir(dir)
  return dir
}

/**
 * Make (or reopen) the learner's copy of a repo. Never overwrites: a copy of
 * the same repo already in that place is reopened as it is (Get latest brings
 * it up to date), and any other non-empty folder is refused.
 */
export async function openCopy(
  link: RepoLink,
  info: RepoInfo,
  place: CopyPlace,
  onProgress: (p: OpenProgress) => void = () => undefined
): Promise<OpenedCopy | null> {
  const ref = link.ref ?? info.defaultBranch
  onProgress({ phase: 'reading', done: 0, total: 0 })
  const folder = await copyFolder(info.owner, info.name, place)
  if (!folder) return null

  const existing = await readCopy(folder)
  if (existing) {
    if (
      existing.origin.owner.toLowerCase() !== info.owner.toLowerCase() ||
      existing.origin.name.toLowerCase() !== info.name.toLowerCase()
    )
      throw new Error(
        `That folder already holds a copy of ${existing.origin.owner}/${existing.origin.name}.`
      )
    const files = [...(await listFiles(folder)).keys()]
    onProgress({ phase: 'done', done: 0, total: 0 })
    return {
      folder,
      kind: existing.kind,
      reopened: true,
      snapshot: null,
      fileCount: files.length,
      firstFile: pickFirstFile(files, link.path)
    }
  }
  if (!(await isEmpty(folder)))
    throw new Error('That folder already has files in it. Pick an empty folder, or a new one.')

  // Desktop with Git: a real clone (git's own download, no API calls).
  const git = gitApi()
  if (git && (await git.available().catch(() => false))) {
    onProgress({ phase: 'cloning', done: 0, total: 0 })
    const res = await git.clone(
      {
        v: 1,
        owner: info.owner,
        name: info.name,
        ref,
        commit: '',
        files: {},
        openedAt: new Date().toISOString()
      },
      folder
    )
    if (res.ok) {
      const files = [...(await listFiles(folder)).keys()]
      onProgress({ phase: 'done', done: files.length, total: files.length })
      return {
        folder,
        kind: 'clone',
        reopened: false,
        snapshot: null,
        fileCount: files.length,
        firstFile: pickFirstFile(files, link.path)
      }
    }
    if (!res.noGit) throw new Error(`Couldn't copy it with Git: ${res.error}`)
    // No usable git after all: download instead.
  }

  onProgress({ phase: 'downloading', done: 0, total: 0 })
  const archive = await repoArchive(info.owner, info.name, ref)
  const snap = archive.snapshot
  let done = 0
  onProgress({ phase: 'writing', done, total: archive.files.length })
  await pool(archive.files, 6, async (f) => {
    await writeBytes(folder, f.path, f.bytes)
    onProgress({ phase: 'writing', done: ++done, total: archive.files.length })
  })
  await writeOrigin(folder, originFromSnapshot(snap))
  onProgress({ phase: 'done', done, total: archive.files.length })
  return {
    folder,
    kind: 'download',
    reopened: false,
    snapshot: snap,
    fileCount: snap.files.length,
    firstFile: pickFirstFile(
      snap.files.map((f) => f.path),
      link.path
    )
  }
}

// --- Get latest ----------------------------------------------------------------------

export interface LatestResult {
  updated: string[]
  removed: string[]
  /** Changed on GitHub and here: the learner's version was kept. */
  kept: string[]
}

export async function getLatest(copy: GithubCopy): Promise<LatestResult> {
  if (copy.kind === 'clone') {
    const git = gitApi()
    if (!git) throw new Error('Git is unavailable.')
    const res = await git.pull(copy.folder)
    if (!res.ok) throw new Error(res.error)
    return { updated: res.value.updated, removed: [], kept: [] }
  }
  const { origin, folder } = copy
  const archive = await repoArchive(origin.owner, origin.name, origin.ref)
  const remote = archive.snapshot
  const bytes = new Map(archive.files.map((f) => [f.path, f.bytes]))
  const local = await localHashes(folder)
  const shas: Record<string, string> = {}
  for (const [rel, v] of local) shas[rel] = v.sha
  const plan = planUpdate(origin, shas, remote)
  await pool(plan.write, 6, async (rel) => {
    const b = bytes.get(rel)
    if (b) await writeBytes(folder, rel, b)
  })
  for (const rel of plan.remove)
    await window.api.fs.remove(inFolder(folder, rel)).catch(() => undefined)
  await writeOrigin(folder, originAfterUpdate(origin, remote))
  return { updated: plan.write, removed: plan.remove, kept: plan.kept }
}

// --- Send changes ---------------------------------------------------------------------

export async function sendChanges(
  copy: GithubCopy,
  message: string,
  pick: Set<string>,
  asPullRequest = false
): Promise<SendChangesResult> {
  const { origin, folder, changes } = copy
  const files: { path: string; bytes: Uint8Array | null }[] = []
  for (const p of [...changes.changed, ...changes.added]) {
    if (!pick.has(p)) continue
    files.push({ path: p, bytes: await window.api.fs.readFileBytes(inFolder(folder, p)) })
  }
  for (const p of changes.removed) if (pick.has(p)) files.push({ path: p, bytes: null })
  const result = unwrap(
    await window.api.github?.sendRepoChanges?.({
      owner: origin.owner,
      name: origin.name,
      ref: origin.ref,
      baseCommit: origin.commit,
      files,
      message,
      asPullRequest
    })
  )
  // Straight onto the branch: the copy now matches that commit for what was sent.
  if (result.mode === 'commit') {
    if (copy.kind === 'clone') {
      await gitApi()?.afterSend(folder, result.commit)
    } else {
      const next = { ...origin.files }
      const sent = new Set(files.map((f) => f.path))
      const local = await localHashes(folder)
      for (const p of sent) {
        const l = local.get(p)
        if (l) next[p] = l.sha
        else delete next[p]
      }
      await writeOrigin(folder, { ...origin, commit: result.commit, files: next })
    }
  }
  return result
}

export { changeCount }

// --- Asking for the dialog from anywhere --------------------------------------------

/** Raised by the project menu, the palette and `?repo=` links. */
export const OPEN_GITHUB_EVENT = 'snakie:open-from-github'
/** Raised after the copy changed under the tree (Get latest, Send changes). */
export const GITHUB_COPY_CHANGED_EVENT = 'snakie:github-copy-changed'

export interface OpenGithubRequest {
  /** A link to fill in. */
  link?: string
  /** It came from a shared link: ask first, with the project already shown. */
  fromLink?: boolean
}

let pendingRequest: OpenGithubRequest | null = null

/** Open the Open from GitHub dialog (held until the dialog's host has mounted). */
export function requestOpenFromGithub(req: OpenGithubRequest = {}): void {
  pendingRequest = req
  window.dispatchEvent(new CustomEvent<OpenGithubRequest>(OPEN_GITHUB_EVENT, { detail: req }))
}

export function takePendingOpenGithub(): OpenGithubRequest | null {
  const r = pendingRequest
  pendingRequest = null
  return r
}

export function copyChanged(): void {
  window.dispatchEvent(new Event(GITHUB_COPY_CHANGED_EVENT))
}
