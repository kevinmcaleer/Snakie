/**
 * SIGN IN WITH GITHUB, AND SEND A PART FIX (#1441, epic #1436)
 * =============================================================================
 * Optional. Snakie works signed out exactly as before. Signing in only exists
 * so "Help finish this part" can send what someone adds (a 3-D model, a photo,
 * a few words) straight to the parts catalogue as a pull request, without a
 * trip to GitHub's website.
 *
 * Two sign-in flows, one token:
 *  - WEB: OAuth web flow with PKCE. The popup comes back to
 *    app.snakie.org/auth/callback with a code, and the small Worker in
 *    `workers/github-auth` swaps it for a token (the swap needs the app's client
 *    secret, which a web page can't hold).
 *  - DESKTOP: GitHub's device flow, which needs no secret: show a short code,
 *    the person types it at github.com/login/device, Snakie polls.
 *
 * Scope `public_repo`: enough to fork the catalogue, push a branch to the fork
 * and open a pull request. (An OAuth app's scopes are coarse; the token never
 * leaves this device except to call GitHub.)
 *
 * Or neither: someone who connected GitHub to their kevsrobots account only
 * signs in to kevsrobots, and Snakie borrows a key that lasts a few hours from
 * there ({@link GithubViaKevsrobots}). It is never stored on this device.
 *
 * Pure: no DOM, no Node. `fetch` is passed in, so main, renderer and the unit
 * tests share this one file.
 */
import type { CompletenessItemId } from './part-completeness'
import { SAVED_BASIC_BOARD } from './basic-model'
import type { KrGithub, KrResult } from './kevsrobots-account'

/** The Snakie OAuth app's client ID (public; registered 2026-12-03). */
import {
  ARCHIVE_UNAVAILABLE,
  fetchRepoArchive,
  fetchRepoArchiveFromApi,
  fetchRepoFile,
  fetchRepoInfo,
  fetchRepoSnapshot,
  RepoError,
  sendRepoChanges,
  type RepoArchive,
  type RepoInfo,
  type RepoSnapshot,
  type SendChangesRequest,
  type SendChangesResult
} from './github-repo'

import {
  publishRepo,
  type PublishProgress,
  type PublishRepoRequest,
  type PublishRepoResult
} from './github-publish'

export const GH_CLIENT_ID = 'Ov23liG6eIhOo4IoN8MZ'
/** Where the sign-in helper Worker (`workers/github-auth`) runs. */
export const GH_AUTH_WORKER = 'https://snakie-github-auth.kevinmcaleer.workers.dev'
export const GH_SCOPES = 'public_repo'
export const GH_WEB_REDIRECT_URI = 'https://app.snakie.org/auth/callback'
export const PARTS_OWNER = 'kevinmcaleer'
export const PARTS_REPO = 'snakie-parts'

const API = 'https://api.github.com'
const TIMEOUT_MS = 30_000

/** Is sign-in set up in this build? Without it, Send falls back to a prefilled issue page. */
export function githubConfigured(
  clientId = GH_CLIENT_ID,
  worker = GH_AUTH_WORKER
): { web: boolean; desktop: boolean } {
  return { web: !!clientId && !!worker, desktop: !!clientId }
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

export interface GhUser {
  login: string
  name: string
  avatar: string | null
}

export interface GhStatus {
  signedIn: boolean
  user?: GhUser
  /** Is sign-in available in this build at all? */
  available: boolean
  /** Signed in on this device, or through the kevsrobots account. */
  via?: 'github' | 'kevsrobots'
  /** The kevsrobots side, when this device has no GitHub sign-in of its own. */
  kr?: KrGithub
}

/** Where a GitHub key comes from when GitHub is connected to a kevsrobots account. */
export interface GithubViaKevsrobots {
  githubState(): Promise<KrGithub>
  githubToken(rejected?: boolean): Promise<KrResult<string>>
}

/** What the desktop needs to show while the person types the code on GitHub. */
export interface GhDeviceCode {
  userCode: string
  verificationUri: string
}

/** One missing detail, as sent from "Help finish this part". */
export interface GhPartFix {
  partId: string
  partName: string
  itemId: CompletenessItemId
  itemLabel: string
  /** A link, a size, a sentence or a few lines. */
  note: string
  /** A picked file (a model or a photo). */
  file?: { name: string; bytes: Uint8Array }
}

export interface GhSent {
  /** The pull request (or, for a fix with no file to change, the issue). */
  url: string
  kind: 'pull' | 'issue'
}

export type GhResult<T> = { ok: true; value: T } | { ok: false; error: string; signedOut?: boolean }

/** What the renderer sees as `window.api.github`, on both platforms. */
export interface GithubApi {
  status(): Promise<GhStatus>
  /**
   * Start signing in. The web resolves once the popup is back. The desktop
   * resolves at once with the code to show; then call {@link finishSignIn}.
   */
  startSignIn(): Promise<GhResult<GhDeviceCode | null>>
  /** Desktop: wait for the person to type the code. Web: already done. */
  finishSignIn(): Promise<GhResult<GhStatus>>
  signOut(): Promise<void>
  /** GitHub as the kevsrobots account sees it (optional: older hosts lack it). */
  kevsrobots?(): Promise<KrGithub>
  /** Sign in to kevsrobots, connecting GitHub on the way, and use that from now on. */
  connectViaKevsrobots?(): Promise<GhResult<GhStatus>>
  sendPartFix(fix: GhPartFix): Promise<GhResult<GhSent>>
  /** Share a whole part with the community, as a pull request on the catalogue (#1442). */
  sendNewPart(share: GhNewPart): Promise<GhResult<GhSent>>
  /** Put a course's pupil zip in the teacher's snakie-courses repository (#1562). */
  shareCourse(share: GhCourseShare): Promise<GhResult<GhCourseShared>>
  /** What has been sent for a part lately, and where each send is (#1450). */
  partSends(partId: string): Promise<GhResult<GhPartSends>>
  /** Agree to a held change as the part's author or a maintainer (#1451). */
  approvePartChange(number: number): Promise<GhResult<null>>
  /** Maintainer only: list the part in verified.yml (#1452). */
  makeVerified(partId: string): Promise<GhResult<GhSent>>
  /** Open from GitHub: a repo's details. `asMe`: also whether you can change it (when sending). */
  repoInfo(owner: string, name: string, asMe?: boolean): Promise<GhResult<RepoInfo>>
  /** Open from GitHub: the commit a ref points at and its files. */
  repoSnapshot(owner: string, name: string, ref: string): Promise<GhResult<RepoSnapshot>>
  /** Open from GitHub: the whole project in one zip download (no API rate limit). */
  repoArchive(owner: string, name: string, ref: string | null): Promise<GhResult<RepoArchive>>
  /** Open from GitHub: one file's bytes at a commit. */
  repoFile(owner: string, name: string, commit: string, path: string): Promise<GhResult<Uint8Array>>
  /** Send changes from a copy back to its repo (needs sign-in). */
  sendRepoChanges(req: SendChangesRequest): Promise<GhResult<SendChangesResult>>
  /** Web only: put a project in a new public repository (the desktop publishes with Git and `gh`). */
  publishRepo?(
    req: PublishRepoRequest,
    onProgress?: PublishProgress
  ): Promise<GhResult<PublishRepoResult>>
  /** Desktop only: the folder Snakie keeps a copy of owner/name in (made if missing). */
  copyFolderFor?(owner: string, name: string): Promise<string>
}

// --- Sign-in ----------------------------------------------------------------

export function githubAuthorizeUrl(opts: {
  state: string
  challenge: string
  clientId?: string
}): string {
  const q = new URLSearchParams({
    client_id: opts.clientId ?? GH_CLIENT_ID,
    redirect_uri: GH_WEB_REDIRECT_URI,
    scope: GH_SCOPES,
    state: opts.state,
    code_challenge: opts.challenge,
    code_challenge_method: 'S256',
    allow_signup: 'true'
  })
  return `https://github.com/login/oauth/authorize?${q}`
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** Web: swap the code for a token through the Worker. */
export async function exchangeViaWorker(
  fetchFn: FetchFn,
  opts: { code: string; verifier: string; worker?: string }
): Promise<string> {
  const res = await fetchFn(`${opts.worker ?? GH_AUTH_WORKER}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: opts.code,
      code_verifier: opts.verifier,
      redirect_uri: GH_WEB_REDIRECT_URI
    })
  })
  const data = await readJson(res)
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new Error(
      data.error === 'bad_verification_code'
        ? 'That sign-in expired. Try again.'
        : 'GitHub sign-in didn’t finish. Try again in a moment.'
    )
  }
  return data.access_token
}

/** Web: ask the Worker to revoke the token (signing out). Best effort. */
export async function revokeViaWorker(
  fetchFn: FetchFn,
  token: string,
  worker = GH_AUTH_WORKER
): Promise<void> {
  if (!worker) return
  await fetchFn(`${worker}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: token })
  }).catch(() => undefined)
}

export interface DeviceStart extends GhDeviceCode {
  deviceCode: string
  /** Seconds between polls. */
  interval: number
  expiresIn: number
}

/** Desktop: ask GitHub for a code to show. */
export async function deviceStart(fetchFn: FetchFn, clientId = GH_CLIENT_ID): Promise<DeviceStart> {
  const res = await fetchFn('https://github.com/login/device/code', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, scope: GH_SCOPES })
  })
  const d = await readJson(res)
  if (!res.ok || typeof d.device_code !== 'string') {
    throw new Error(
      d.error === 'device_flow_disabled'
        ? 'GitHub sign-in isn’t switched on for the desktop app yet.'
        : 'GitHub didn’t answer. Check you’re online and try again.'
    )
  }
  return {
    deviceCode: d.device_code,
    userCode: String(d.user_code),
    verificationUri: String(d.verification_uri || 'https://github.com/login/device'),
    interval: Number(d.interval) || 5,
    expiresIn: Number(d.expires_in) || 900
  }
}

export type DevicePoll = { token: string } | { wait: number } | { error: string }

/** Desktop: one poll. `wait` is how many seconds to wait before the next one. */
export async function devicePoll(
  fetchFn: FetchFn,
  deviceCode: string,
  interval: number,
  clientId = GH_CLIENT_ID
): Promise<DevicePoll> {
  const res = await fetchFn('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    })
  })
  const d = await readJson(res)
  if (typeof d.access_token === 'string') return { token: d.access_token }
  if (d.error === 'authorization_pending') return { wait: interval }
  if (d.error === 'slow_down') return { wait: Number(d.interval) || interval + 5 }
  if (d.error === 'expired_token')
    return { error: 'The code ran out. Press Sign in again for a new one.' }
  if (d.error === 'access_denied') return { error: 'Sign-in was cancelled on GitHub.' }
  return { error: 'GitHub sign-in didn’t finish. Try again in a moment.' }
}

// --- GitHub REST --------------------------------------------------------------

class GhHttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

function client(fetchFn: FetchFn, token: string) {
  return async <T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown
  ): Promise<T> => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null
    try {
      const res = await fetchFn(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl?.signal
      })
      if (res.status === 204) return {} as T
      const data = (await readJson(res)) as T & { message?: string }
      if (!res.ok) throw new GhHttpError(res.status, data.message || `GitHub said ${res.status}`)
      return data
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}

export async function githubUser(fetchFn: FetchFn, token: string): Promise<GhUser> {
  const u = await client(fetchFn, token)<{ login: string; name?: string; avatar_url?: string }>(
    'GET',
    '/user'
  )
  return { login: u.login, name: u.name || u.login, avatar: u.avatar_url ?? null }
}

/** Is this a GitHub "your sign-in no longer works" answer? */
export function isSignedOutError(err: unknown): boolean {
  // Also a RepoError (github-repo.ts), from sending a project's changes.
  return err instanceof Error && (err as { status?: number }).status === 401
}

// --- Part fixes -----------------------------------------------------------------

/** Biggest files the catalogue's checker accepts (snakie-parts README). */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024
export const MAX_MODEL_BYTES = 8 * 1024 * 1024

const ext = (name: string): string => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()

/** The file name a fix's file gets inside the part's folder. */
export function fixFileName(itemId: CompletenessItemId, original: string): string {
  const e = ext(original)
  // A generated board keeps its name, which is how Snakie knows it for one.
  if (itemId === 'model-3d' && original === SAVED_BASIC_BOARD) return SAVED_BASIC_BOARD
  if (itemId === 'model-3d') return `model.${e || 'stl'}`
  if (itemId === 'photo-back') return `rear.${e || 'jpg'}`
  if (itemId === 'photo-front') return `image.${e || 'jpg'}`
  return original.replace(/[^a-z0-9._-]+/gi, '-').toLowerCase()
}

/** Is this file one the catalogue would take for this item? `null` ⇒ yes. */
export function fixFileProblem(
  itemId: CompletenessItemId,
  file: { name: string; bytes: Uint8Array }
): string | null {
  const e = ext(file.name)
  if (itemId === 'model-3d') {
    if (!['stl', 'glb'].includes(e))
      return 'The parts catalogue takes 3-D models as STL or GLB files.'
    if (file.bytes.length > MAX_MODEL_BYTES)
      return 'That model is over 8 MB, the most the parts catalogue takes.'
  }
  if (itemId === 'photo-front' || itemId === 'photo-back') {
    if (!['png', 'jpg', 'jpeg', 'webp'].includes(e)) return 'Photos need to be PNG, JPEG or WebP.'
    if (file.bytes.length > MAX_PHOTO_BYTES)
      return 'That photo is over 3 MB, the most the parts catalogue takes.'
  }
  return null
}

/** A YAML scalar that is always safe: JSON strings are valid YAML. */
const yamlString = (s: string): string => JSON.stringify(s)

/** Set (or add) a top-level `key: value` line. */
function setTopLevel(yml: string, key: string, value: string): string {
  const re = new RegExp(`^${key}:.*$`, 'm')
  const line = `${key}: ${value}`
  if (re.test(yml)) return yml.replace(re, line)
  return `${yml.replace(/\s*$/, '')}\n${line}\n`
}

/**
 * The change a fix makes to a part's `parts.yml`, as text, so the diff is the
 * one or two lines that changed rather than the whole file re-written.
 * `null` ⇒ this fix doesn't map onto the file (pin names, a driver), and goes
 * as an issue instead.
 */
export function applyFixToYaml(
  yml: string,
  fix: Pick<GhPartFix, 'itemId' | 'note'>,
  fileName?: string
): string | null {
  const note = fix.note.trim()
  switch (fix.itemId) {
    case 'model-3d':
      return fileName ? setTopLevel(yml, 'mesh', fileName) : null
    case 'photo-front':
      return fileName ? setTopLevel(yml, 'image', fileName) : null
    case 'photo-back': {
      if (!fileName) return null
      const rear = /^rear:[ \t]*\n/m
      if (rear.test(yml)) {
        // Inside an existing `rear:` block (it may already carry rear pins).
        if (/^rear:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+image:.*$/m.test(yml)) {
          return yml.replace(/^(rear:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+image:).*$/m, `$1 ${fileName}`)
        }
        return yml.replace(rear, (m) => `${m}  image: ${fileName}\n`)
      }
      return `${yml.replace(/\s*$/, '')}\nrear:\n  image: ${fileName}\n`
    }
    case 'help':
      return fileName ? setTopLevel(yml, 'help', fileName) : null
    case 'description':
      return note ? setTopLevel(yml, 'description', yamlString(note)) : null
    case 'manufacturer':
      return note ? setTopLevel(yml, 'manufacturer', yamlString(note)) : null
    case 'dimensions': {
      const m = /([\d.]+)\s*[×x]\s*([\d.]+)/i.exec(note)
      if (!m) return null
      const block = `dimensions:\n  width: ${Number(m[1])}\n  height: ${Number(m[2])}\n`
      if (/^dimensions:.*\n(?:[ \t]+.*\n)*/m.test(yml))
        return yml.replace(/^dimensions:.*\n(?:[ \t]+.*\n)*/m, block)
      return `${yml.replace(/\s*$/, '')}\n${block}`
    }
    default:
      return null
  }
}

function base64(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

const textBytes = (s: string): Uint8Array => new TextEncoder().encode(s)
const fromBase64 = (b64: string): string =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)))

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

interface OpenFix {
  number: number
  url: string
  branch: string
  title: string
  body: string
}

/**
 * The person's pull request for this part that is still waiting, if any:
 * one Snakie opened (a `snakie/<part>-…` branch on their fork, or on the
 * catalogue for its owner).
 */
async function openFixFor(
  gh: ReturnType<typeof client>,
  upstream: string,
  repo: string,
  login: string,
  partId: string
): Promise<OpenFix | null> {
  let open: unknown
  try {
    open = await gh<unknown>('GET', `/repos/${upstream}/pulls?state=open&per_page=100`)
  } catch {
    return null
  }
  if (!Array.isArray(open)) return null
  const prefix = `snakie/${partId}-`
  const hit = (
    open as {
      number: number
      html_url: string
      title: string
      body: string | null
      user?: { login?: string }
      head?: { ref?: string; repo?: { full_name?: string } | null }
    }[]
  )
    .filter(
      (p) =>
        p.user?.login?.toLowerCase() === login.toLowerCase() &&
        p.head?.repo?.full_name?.toLowerCase() === repo.toLowerCase() &&
        String(p.head?.ref ?? '').startsWith(prefix) &&
        // `pico-…` must not catch `pico-w-…`: the rest is "<item>-<stamp>".
        FIX_ITEMS.some((i) => String(p.head?.ref).slice(prefix.length).startsWith(`${i}-`))
    )
    .sort((a, b) => b.number - a.number)[0]
  return hit
    ? { number: hit.number, url: hit.html_url, branch: String(hit.head?.ref), title: hit.title, body: hit.body ?? '' }
    : null
}

/** The items a pull request can carry (the rest go as issues). */
const FIX_ITEMS = ['model-3d', 'photo-front', 'photo-back', 'help', 'description', 'manufacturer', 'dimensions']

/**
 * Send one fix as a pull request on the parts catalogue, from the person's
 * own fork: fork (or reuse the fork), bring it up to date, branch, add the
 * file and the `parts.yml` line, open the pull request. A fix that changes no
 * file (pin names, a driver) becomes an issue instead.
 */
export async function sendPartFix(
  fetchFn: FetchFn,
  token: string,
  fix: GhPartFix,
  opts: { pauseMs?: number } = {}
): Promise<GhSent> {
  const gh = client(fetchFn, token)
  const pause = opts.pauseMs ?? 1500
  const upstream = `${PARTS_OWNER}/${PARTS_REPO}`
  const folder = `parts/${fix.partId}`
  const title = `${fix.itemLabel} for ${fix.partName}`
  const credit = '\n\n---\nSent from Snakie’s “Help finish this part”.'

  if (fix.file) {
    const problem = fixFileProblem(fix.itemId, fix.file)
    if (problem) throw new Error(problem)
  }

  const issue = async (why: string): Promise<GhSent> => {
    const body = [
      `**Part:** ${fix.partName} (\`${fix.partId}\`)`,
      `**Adds:** ${fix.itemLabel}`,
      '',
      fix.note.trim() || '_(no note)_',
      why ? `\n_${why}_` : ''
    ].join('\n')
    const made = await gh<{ html_url: string }>('POST', `/repos/${upstream}/issues`, {
      title,
      body: body + credit
    })
    return { url: made.html_url, kind: 'issue' }
  }

  // Is the part in the catalogue? If not, there's no folder to change.
  let yml: string
  try {
    const f = await gh<{ content: string }>(
      'GET',
      `/repos/${upstream}/contents/${folder}/parts.yml`
    )
    yml = fromBase64(f.content)
  } catch (err) {
    if (err instanceof GhHttpError && err.status === 404) {
      return issue('This part isn’t in the parts catalogue yet, so this came as a suggestion.')
    }
    throw err
  }

  const fileName = fix.file
    ? fixFileName(fix.itemId, fix.file.name)
    : fix.itemId === 'help'
      ? 'help.md'
      : undefined
  const helpText = fix.itemId === 'help' && !fix.file ? fix.note.trim() : ''
  const nextYml = applyFixToYaml(yml, fix, fileName)
  if (nextYml == null) return issue('')

  const me = await githubUser(fetchFn, token)
  const own = me.login.toLowerCase() === PARTS_OWNER.toLowerCase()

  // The repo the branch goes on: the catalogue itself for its owner, else a fork.
  let repo = upstream
  if (!own) {
    const fork = await gh<{ full_name: string }>('POST', `/repos/${upstream}/forks`, {
      default_branch_only: true
    })
    repo = fork.full_name
    // A brand-new fork takes a moment to exist.
    for (let i = 0; i < 10; i++) {
      try {
        await gh('GET', `/repos/${repo}/branches/main`)
        break
      } catch {
        await sleep(pause)
      }
    }
    await gh('POST', `/repos/${repo}/merge-upstream`, { branch: 'main' }).catch(() => undefined)
  }

  /** A file's blob sha on `branch`, or undefined when it isn't there. */
  const shaOn = async (path: string, branch: string): Promise<string | undefined> => {
    try {
      const f = await gh<{ sha: string }>('GET', `/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`)
      return f.sha
    } catch (err) {
      if (err instanceof GhHttpError && err.status === 404) return undefined
      throw err
    }
  }
  const put = async (branch: string, path: string, bytes: Uint8Array, message: string): Promise<void> => {
    const sha = await shaOn(path, branch)
    await gh('PUT', `/repos/${repo}/contents/${path}`, {
      message,
      content: base64(bytes),
      branch,
      ...(sha ? { sha } : {})
    })
  }
  /** Put the fix's files and its `parts.yml` on `branch`. */
  const commitFix = async (branch: string, yml: string): Promise<void> => {
    if (fix.file && fileName) {
      await put(branch, `${folder}/${fileName}`, fix.file.bytes, `Add ${fix.itemLabel.toLowerCase()} to ${fix.partId}`)
      await dropReplaced(branch, fileName)
    }
    if (helpText)
      await put(branch, `${folder}/help.md`, textBytes(`${helpText}\n`), `Add how-to notes to ${fix.partId}`)
    await put(branch, `${folder}/parts.yml`, textBytes(yml), title)
  }
  /**
   * A photo or model sent again in another format (`rear.webp`, then
   * `rear.png`): drop the earlier one this pull request added, so it doesn't
   * linger. A file the catalogue already had is left alone (removing it would
   * need a maintainer).
   */
  const dropReplaced = async (branch: string, kept: string): Promise<void> => {
    // A generated board and a model someone made are the same item.
    const stemOf = (name: string): string =>
      name === SAVED_BASIC_BOARD ? 'model' : name.replace(/\.[^.]+$/, '')
    const stem = stemOf(kept)
    if (!['model', 'rear', 'image'].includes(stem)) return
    const list = async (ref: string, r: string): Promise<{ name: string; sha: string }[]> => {
      try {
        const got = await gh<unknown>('GET', `/repos/${r}/contents/${folder}?ref=${encodeURIComponent(ref)}`)
        return Array.isArray(got) ? (got as { name: string; sha: string }[]) : []
      } catch {
        return []
      }
    }
    const onMain = new Set((await list('main', upstream)).map((f) => f.name))
    for (const f of await list(branch, repo)) {
      if (f.name === kept || onMain.has(f.name)) continue
      if (stemOf(f.name) !== stem) continue
      await gh('DELETE', `/repos/${repo}/contents/${folder}/${f.name}`, {
        message: `Replace ${f.name} with ${kept}`,
        sha: f.sha,
        branch
      })
    }
  }
  /** Add this fix to the person's waiting pull request for the part. */
  const addToWaiting = async (waiting: OpenFix): Promise<GhSent> => {
    // Build on the pull request's own copy, so what it already changes stays.
    const f = await gh<{ content: string }>(
      'GET',
      `/repos/${repo}/contents/${folder}/parts.yml?ref=${encodeURIComponent(waiting.branch)}`
    )
    const yml = applyFixToYaml(fromBase64(f.content), fix, fileName)
    if (yml == null) return issue('')
    await commitFix(waiting.branch, yml)
    const line = `Adds **${fix.itemLabel.toLowerCase()}** to **${fix.partName}** (\`${fix.partId}\`).`
    const note = fix.note.trim()
    const body = waiting.body.includes(line)
      ? waiting.body
      : waiting.body.replace(credit, '').concat(`\n\n${line}${note && !helpText ? `\n\n${note}` : ''}`, credit)
    const sameItem = waiting.title === title
    await gh('PATCH', `/repos/${upstream}/pulls/${waiting.number}`, {
      ...(sameItem ? {} : { title: `Updates for ${fix.partName}` }),
      body
    }).catch(() => undefined)
    return { url: waiting.url, kind: 'pull' }
  }

  // One waiting pull request per part per person. Sending again while the
  // last one is still waiting (a better crop of the same photo, or a model as
  // well) adds to that pull request instead of opening a second one that
  // would clash with it: the newest copy of each file wins.
  const waiting = await openFixFor(gh, upstream, repo, me.login, fix.partId)
  if (waiting) {
    try {
      return await addToWaiting(waiting)
    } catch (err) {
      // It merged (and its branch went) while we were sending: start afresh.
      if (!(err instanceof GhHttpError && (err.status === 404 || err.status === 409 || err.status === 422)))
        throw err
    }
  }

  const head = await gh<{ object: { sha: string } }>('GET', `/repos/${upstream}/git/ref/heads/main`)
  const branch = `snakie/${fix.partId}-${fix.itemId}-${Date.now().toString(36)}`
  try {
    await gh('POST', `/repos/${repo}/git/refs`, {
      ref: `refs/heads/${branch}`,
      sha: head.object.sha
    })
  } catch (err) {
    if (err instanceof GhHttpError && err.status === 422) {
      throw new Error(
        'Your copy of the parts catalogue on GitHub is out of date. Open it on GitHub, press “Sync fork”, then send again.'
      )
    }
    throw err
  }

  await commitFix(branch, nextYml)

  const note = fix.note.trim()
  const pr = await gh<{ html_url: string }>('POST', `/repos/${upstream}/pulls`, {
    title,
    head: own ? branch : `${me.login}:${branch}`,
    base: 'main',
    maintainer_can_modify: true,
    body: [
      `Adds **${fix.itemLabel.toLowerCase()}** to **${fix.partName}** (\`${fix.partId}\`).`,
      note && !helpText ? `\n${note}` : ''
    ]
      .join('\n')
      .concat(credit)
  })
  return { url: pr.html_url, kind: 'pull' }
}

// --- Sharing a whole part (#1442) -------------------------------------------

/** A part to share: its catalogue id, its name and its folder's files. */
export interface GhNewPart {
  partId: string
  partName: string
  files: { path: string; bytes: Uint8Array }[]
  /** One line for the pull request: what the part is. */
  description?: string
}

/**
 * Share a part with the community: put its whole folder on a branch of the
 * person's own copy of the catalogue, in one commit, and open a pull request.
 * Sharing the same part again while that pull request is still open replaces
 * what it holds instead of opening a second one. The catalogue's own job
 * checks it and merges it, or says what to fix ({@link partSends} reads that).
 */
export async function sendNewPart(
  fetchFn: FetchFn,
  token: string,
  share: GhNewPart,
  opts: { pauseMs?: number } = {}
): Promise<GhSent> {
  const gh = client(fetchFn, token)
  const pause = opts.pauseMs ?? 1500
  const upstream = `${PARTS_OWNER}/${PARTS_REPO}`
  const folder = `parts/${share.partId}`
  if (!share.files.some((f) => f.path === 'parts.yml')) throw new Error('The part has no parts.yml to send.')

  const me = await githubUser(fetchFn, token)
  const own = me.login.toLowerCase() === PARTS_OWNER.toLowerCase()
  let repo = upstream
  if (!own) {
    const fork = await gh<{ full_name: string }>('POST', `/repos/${upstream}/forks`, {
      default_branch_only: true
    })
    repo = fork.full_name
    for (let i = 0; i < 10; i++) {
      try {
        await gh('GET', `/repos/${repo}/branches/main`)
        break
      } catch {
        await sleep(pause)
      }
    }
    await gh('POST', `/repos/${repo}/merge-upstream`, { branch: 'main' }).catch(() => undefined)
  }

  // Is it already in the catalogue? Then this is an update to it.
  let exists = false
  try {
    await gh('GET', `/repos/${upstream}/contents/${folder}/parts.yml`)
    exists = true
  } catch (err) {
    if (!(err instanceof GhHttpError && err.status === 404)) throw err
  }

  // One commit holding the whole folder, on top of the catalogue's main.
  const head = await gh<{ object: { sha: string } }>('GET', `/repos/${upstream}/git/ref/heads/main`)
  const base = await gh<{ tree: { sha: string } }>('GET', `/repos/${upstream}/git/commits/${head.object.sha}`)
  const tree: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = []
  for (const f of share.files) {
    const blob = await gh<{ sha: string }>('POST', `/repos/${repo}/git/blobs`, {
      content: base64(f.bytes),
      encoding: 'base64'
    })
    tree.push({ path: `${folder}/${f.path}`, mode: '100644', type: 'blob', sha: blob.sha })
  }
  const title = exists ? `Update ${share.partName}` : `Add ${share.partName}`
  let made: { sha: string }
  try {
    const t = await gh<{ sha: string }>('POST', `/repos/${repo}/git/trees`, { base_tree: base.tree.sha, tree })
    made = await gh<{ sha: string }>('POST', `/repos/${repo}/git/commits`, {
      message: title,
      tree: t.sha,
      parents: [head.object.sha]
    })
  } catch (err) {
    if (err instanceof GhHttpError && (err.status === 404 || err.status === 422)) {
      throw new Error(
        'Your copy of the parts catalogue on GitHub is out of date. Open it on GitHub, press “Sync fork”, then share again.'
      )
    }
    throw err
  }

  // Already waiting? Replace what that pull request holds.
  const prefix = `snakie/${share.partId}-part-`
  const open = await gh<PullSummary[]>('GET', `/repos/${upstream}/pulls?state=open&per_page=100`).catch(
    () => [] as PullSummary[]
  )
  const waiting = (Array.isArray(open) ? open : []).find(
    (p) =>
      p.user?.login?.toLowerCase() === me.login.toLowerCase() && String(p.head?.ref ?? '').startsWith(prefix)
  )
  if (waiting?.head?.ref) {
    try {
      await gh('PATCH', `/repos/${repo}/git/refs/heads/${waiting.head.ref}`, { sha: made.sha, force: true })
      return { url: waiting.html_url, kind: 'pull' }
    } catch (err) {
      // Its branch went (it merged while we were sending): open a new one.
      if (!(err instanceof GhHttpError && (err.status === 404 || err.status === 422))) throw err
    }
  }

  const branch = `${prefix}${Date.now().toString(36)}`
  await gh('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: made.sha })
  const about = share.description?.trim()
  const pr = await gh<{ html_url: string }>('POST', `/repos/${upstream}/pulls`, {
    title,
    head: own ? branch : `${me.login}:${branch}`,
    base: 'main',
    maintainer_can_modify: true,
    body: [
      exists
        ? `Updates **${share.partName}** (\`${share.partId}\`).`
        : `Adds a new part: **${share.partName}** (\`${share.partId}\`).`,
      about ? `\n${about}` : '',
      `\n${share.files.length} file${share.files.length === 1 ? '' : 's'}: ${share.files.map((f) => `\`${f.path}\``).join(', ')}`,
      '\n---\nShared from Snakie’s part editor.'
    ].join('\n')
  })
  return { url: pr.html_url, kind: 'pull' }
}

// --- Where sends are, held changes, Verified (#1450, #1451, #1452) -------------

/** The catalogue merge job's own comment marker (snakie-parts tools/merge-part.mjs). */
const MERGE_MARK = '<!-- snakie-parts-check -->'

export interface GhPartSend {
  number: number
  url: string
  title: string
  /** GitHub login of whoever sent it. */
  by: string
  mine: boolean
  /** `live`: merged. `waiting`: held for the author or a maintainer.
   *  `fix`: something to change. `checking`: not decided yet. */
  state: 'live' | 'waiting' | 'fix' | 'checking'
  /** The merge job's reasons, as plain sentences. */
  reasons: string[]
  /** Day it merged, for live ones. */
  merged?: string
}

export interface GhPartSends {
  me: string
  sends: GhPartSend[]
}

interface PullSummary {
  number: number
  html_url: string
  title: string
  state: string
  merged_at: string | null
  user?: { login?: string }
  head?: { ref?: string; sha?: string }
}

/** The state a merge-job comment puts a pull request in, and its reasons. */
export function readMergeComment(body: string): { state: GhPartSend['state']; reasons: string[] } {
  const reasons = body
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim())
    .filter(Boolean)
  if (/not in the catalogue yet|what to change/i.test(body)) return { state: 'fix', reasons }
  if (/author or a maintainer|waiting for a maintainer/i.test(body)) return { state: 'waiting', reasons }
  return { state: 'checking', reasons }
}

/** Sends for a part (branches `snakie/<id>-…`): open ones and those merged lately. */
export async function partSends(fetchFn: FetchFn, token: string, partId: string): Promise<GhPartSends> {
  const gh = client(fetchFn, token)
  const me = await githubUser(fetchFn, token)
  const upstream = `${PARTS_OWNER}/${PARTS_REPO}`
  const list = await gh<PullSummary[]>('GET', `/repos/${upstream}/pulls?state=all&sort=updated&direction=desc&per_page=100`)
  const prefix = `snakie/${partId}-`
  const recent = Date.now() - 45 * 24 * 3600 * 1000
  const hits = (Array.isArray(list) ? list : [])
    .filter((p) => String(p.head?.ref ?? '').startsWith(prefix))
    .filter((p) => p.state === 'open' || (p.merged_at && Date.parse(p.merged_at) > recent))
    .slice(0, 6)
  const sends: GhPartSend[] = []
  for (const p of hits) {
    const by = p.user?.login ?? ''
    const base = { number: p.number, url: p.html_url, title: p.title, by, mine: by.toLowerCase() === me.login.toLowerCase() }
    if (p.merged_at) {
      sends.push({ ...base, state: 'live', reasons: [], merged: p.merged_at.slice(0, 10) })
      continue
    }
    let state: GhPartSend['state'] = 'checking'
    let reasons: string[] = []
    try {
      const comments = await gh<Array<{ body?: string }>>('GET', `/repos/${upstream}/issues/${p.number}/comments?per_page=100`)
      const mark = [...comments].reverse().find((c) => String(c.body ?? '').includes(MERGE_MARK))
      if (mark) ({ state, reasons } = readMergeComment(String(mark.body)))
    } catch {
      /* leave it as checking */
    }
    sends.push({ ...base, state, reasons })
  }
  return { me: me.login, sends }
}

/** Approve the pull request's newest commit, which lets the merge job merge it. */
export async function approvePartChange(fetchFn: FetchFn, token: string, number: number): Promise<null> {
  const gh = client(fetchFn, token)
  const upstream = `${PARTS_OWNER}/${PARTS_REPO}`
  const pr = await gh<{ head: { sha: string } }>('GET', `/repos/${upstream}/pulls/${number}`)
  await gh('POST', `/repos/${upstream}/pulls/${number}/reviews`, {
    commit_id: pr.head.sha,
    event: 'APPROVE',
    body: 'Agreed in Snakie.'
  })
  return null
}

/** Add a part to verified.yml: straight onto main, or as a pull request if main refuses. */
export async function makeVerified(fetchFn: FetchFn, token: string, partId: string): Promise<GhSent> {
  const gh = client(fetchFn, token)
  const upstream = `${PARTS_OWNER}/${PARTS_REPO}`
  const f = await gh<{ content: string; sha: string }>('GET', `/repos/${upstream}/contents/verified.yml?ref=main`)
  const text = fromBase64(f.content)
  if (new RegExp(`^\\s*-\\s*["']?${partId}["']?\\s*$`, 'm').test(text)) {
    return { url: `https://github.com/${upstream}/blob/main/verified.yml`, kind: 'pull' }
  }
  const next = `${text.replace(/\s*$/, '')}\n- ${partId}\n`
  const message = `Verify ${partId}`
  try {
    const put = await gh<{ commit: { html_url: string } }>('PUT', `/repos/${upstream}/contents/verified.yml`, {
      message,
      content: base64(textBytes(next)),
      sha: f.sha,
      branch: 'main'
    })
    return { url: put.commit.html_url, kind: 'pull' }
  } catch (err) {
    if (!(err instanceof GhHttpError && (err.status === 409 || err.status === 422 || err.status === 403))) throw err
  }
  // main is protected: send it as a pull request instead.
  const head = await gh<{ object: { sha: string } }>('GET', `/repos/${upstream}/git/ref/heads/main`)
  const branch = `verify/${partId}-${Date.now().toString(36)}`
  await gh('POST', `/repos/${upstream}/git/refs`, { ref: `refs/heads/${branch}`, sha: head.object.sha })
  await gh('PUT', `/repos/${upstream}/contents/verified.yml`, { message, content: base64(textBytes(next)), sha: f.sha, branch })
  const pr = await gh<{ html_url: string }>('POST', `/repos/${upstream}/pulls`, {
    title: message,
    head: branch,
    base: 'main',
    body: `Lists **${partId}** as Verified. Sent from Snakie's part page.`
  })
  return { url: pr.html_url, kind: 'pull' }
}

// --- Courses (#1562) -------------------------------------------------------------

/** The repository Snakie keeps a teacher's shared courses in, in their own account. */
export const COURSES_REPO = 'snakie-courses'

/** A course to share: its pupil copy, zipped (no teacher notes or answers). */
export interface GhCourseShare {
  slug: string
  title: string
  zip: Uint8Array
}

export interface GhCourseShared {
  /** The zip's raw address: the course's identity in a class link. */
  rawUrl: string
  /** The repository on GitHub. */
  repoUrl: string
  /** The repository was made just now. */
  created: boolean
}

/** `Year 8 robotics!` → `year-8-robotics.zip`. */
export function courseZipPath(slug: string): string {
  const s = String(slug ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${s || 'course'}.zip`
}

/**
 * Share a course with a class: make `<you>/snakie-courses` the first time
 * (public, so pupils need no account), then add or replace `<slug>.zip` on its
 * default branch. The same course always lands at the same address, so the
 * class link never changes.
 */
export async function shareCourse(
  fetchFn: FetchFn,
  token: string,
  share: GhCourseShare,
  opts: { pauseMs?: number } = {}
): Promise<GhCourseShared> {
  const gh = client(fetchFn, token)
  const pause = opts.pauseMs ?? 1500
  const me = await githubUser(fetchFn, token)
  const full = `${me.login}/${COURSES_REPO}`
  let branch = 'main'
  let created = false
  try {
    const repo = await gh<{ default_branch?: string }>('GET', `/repos/${full}`)
    branch = repo.default_branch || 'main'
  } catch (err) {
    if (!(err instanceof GhHttpError && err.status === 404)) throw err
    const repo = await gh<{ default_branch?: string }>('POST', '/user/repos', {
      name: COURSES_REPO,
      description: 'Courses shared from Snakie. Pupils open them with a class link, no account needed.',
      auto_init: true,
      has_issues: false,
      has_wiki: false
    })
    branch = repo.default_branch || 'main'
    created = true
    // A brand-new repository takes a moment to have its first commit.
    for (let i = 0; i < 10; i++) {
      try {
        await gh('GET', `/repos/${full}/branches/${encodeURIComponent(branch)}`)
        break
      } catch {
        await sleep(pause)
      }
    }
  }
  const path = courseZipPath(share.slug)
  let sha: string | undefined
  try {
    sha = (
      await gh<{ sha: string }>(
        'GET',
        `/repos/${full}/contents/${path}?ref=${encodeURIComponent(branch)}`
      )
    ).sha
  } catch (err) {
    if (!(err instanceof GhHttpError && err.status === 404)) throw err
  }
  await gh('PUT', `/repos/${full}/contents/${path}`, {
    message: `${sha ? 'Update' : 'Add'} ${share.title} (shared from Snakie)`,
    content: base64(share.zip),
    branch,
    ...(sha ? { sha } : {})
  })
  return {
    rawUrl: `https://raw.githubusercontent.com/${full}/${branch}/${path}`,
    repoUrl: `https://github.com/${full}`,
    created
  }
}

// --- One signed-in session, shared by both platforms ---------------------------

export interface GhTokenStore {
  load(): Promise<string | null>
  save(token: string | null): Promise<void>
}

/**
 * The token and what is done with it. Where the token lives is the platform's
 * business: the OS keychain on the desktop, this browser's storage on the web.
 */
export class GithubSession {
  private user: GhUser | null = null

  constructor(
    private store: GhTokenStore,
    private fetchFn: FetchFn,
    private available: boolean,
    private onSignOut?: (token: string) => Promise<void>,
    private kr?: GithubViaKevsrobots
  ) {}

  async status(): Promise<GhStatus> {
    if (!this.available) return { signedIn: false, available: false }
    const token = await this.store.load()
    if (!token) return this.statusViaKevsrobots()
    if (!this.user) {
      try {
        this.user = await githubUser(this.fetchFn, token)
      } catch (err) {
        if (isSignedOutError(err)) {
          await this.store.save(null)
          return this.statusViaKevsrobots()
        }
        // Offline: still signed in, just not able to say as whom right now.
        return { signedIn: true, available: true, via: 'github' }
      }
    }
    return { signedIn: true, available: true, via: 'github', user: this.user }
  }

  private async statusViaKevsrobots(): Promise<GhStatus> {
    if (!this.kr) return { signedIn: false, available: true }
    const kr = await this.kr.githubState()
    if (!kr.login) return { signedIn: false, available: true, kr }
    return {
      signedIn: true,
      available: true,
      via: 'kevsrobots',
      user: { login: kr.login, name: kr.login, avatar: null },
      kr
    }
  }

  /** After signing in to kevsrobots with GitHub connected: use that, and drop this device's own sign-in. */
  async useKevsrobots(): Promise<GhResult<GhStatus>> {
    const status = await this.statusViaKevsrobots()
    if (!status.signedIn)
      return { ok: false, error: 'You’re signed in to kevsrobots, but GitHub isn’t connected yet. Try again.' }
    await this.signOut()
    return { ok: true, value: status }
  }

  async signedIn(token: string): Promise<GhStatus> {
    await this.store.save(token)
    this.user = null
    return this.status()
  }

  async signOut(): Promise<void> {
    const token = await this.store.load()
    await this.store.save(null)
    this.user = null
    if (token) await this.onSignOut?.(token).catch(() => undefined)
  }

  async sendPartFix(fix: GhPartFix): Promise<GhResult<GhSent>> {
    return this.withToken((token) => sendPartFix(this.fetchFn, token, fix))
  }

  async sendNewPart(share: GhNewPart): Promise<GhResult<GhSent>> {
    return this.withToken((token) => sendNewPart(this.fetchFn, token, share))
  }

  async shareCourse(share: GhCourseShare): Promise<GhResult<GhCourseShared>> {
    return this.withToken((token) => shareCourse(this.fetchFn, token, share))
  }

  async partSends(partId: string): Promise<GhResult<GhPartSends>> {
    return this.withToken((token) => partSends(this.fetchFn, token, partId))
  }

  async approvePartChange(number: number): Promise<GhResult<null>> {
    return this.withToken((token) => approvePartChange(this.fetchFn, token, number))
  }

  async makeVerified(partId: string): Promise<GhResult<GhSent>> {
    return this.withToken((token) => makeVerified(this.fetchFn, token, partId))
  }

  async repoInfo(owner: string, name: string, asMe = false): Promise<GhResult<RepoInfo>> {
    if (asMe) return this.withToken((token) => fetchRepoInfo(this.fetchFn, token, owner, name))
    return this.withOptionalToken((token) => fetchRepoInfo(this.fetchFn, token, owner, name))
  }

  async repoSnapshot(owner: string, name: string, ref: string): Promise<GhResult<RepoSnapshot>> {
    return this.withOptionalToken((token) => fetchRepoSnapshot(this.fetchFn, token, owner, name, ref))
  }

  /** `url`: codeload on the desktop, Snakie's Worker on the web (codeload sends no CORS). */
  async repoArchive(
    url: string,
    owner: string,
    name: string,
    ref: string | null
  ): Promise<GhResult<RepoArchive>> {
    try {
      return {
        ok: true,
        value: await fetchRepoArchive(this.fetchFn, url, owner, name, ref || 'HEAD')
      }
    } catch (err) {
      if (err instanceof RepoError && err.status === ARCHIVE_UNAVAILABLE) {
        return this.withOptionalToken((token) =>
          fetchRepoArchiveFromApi(this.fetchFn, token, owner, name, ref || 'HEAD')
        )
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async repoFile(owner: string, name: string, commit: string, path: string): Promise<GhResult<Uint8Array>> {
    return this.withOptionalToken(() => fetchRepoFile(this.fetchFn, owner, name, commit, path))
  }

  async sendRepoChanges(req: SendChangesRequest): Promise<GhResult<SendChangesResult>> {
    return this.withToken((token) => sendRepoChanges(this.fetchFn, token, req))
  }

  async publishRepo(
    req: PublishRepoRequest,
    onProgress?: PublishProgress
  ): Promise<GhResult<PublishRepoResult>> {
    return this.withToken((token) => publishRepo(this.fetchFn, token, req, onProgress))
  }

  /**
   * Reading public repos works signed out; signed in only lifts the rate limit.
   * A key borrowed from kevsrobots isn't used here: people agreed to it for sending.
   */
  private async withOptionalToken<T>(run: (token: string | null) => Promise<T>): Promise<GhResult<T>> {
    const token = this.available ? await this.store.load() : null
    try {
      return { ok: true, value: await run(token) }
    } catch (err) {
      // A dead token must not stop a public read: forget it and go on without.
      if (token && err instanceof Error && 'status' in err && (err as { status: number }).status === 401) {
        await this.store.save(null)
        this.user = null
        try {
          return { ok: true, value: await run(null) }
        } catch (again) {
          return { ok: false, error: again instanceof Error ? again.message : String(again) }
        }
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private async withToken<T>(run: (token: string) => Promise<T>): Promise<GhResult<T>> {
    const token = await this.store.load()
    if (!token) return this.withKevsrobotsToken(run)
    try {
      return { ok: true, value: await run(token) }
    } catch (err) {
      if (isSignedOutError(err)) {
        await this.store.save(null)
        this.user = null
        return {
          ok: false,
          error: 'Your GitHub sign-in has ended. Sign in again to send it.',
          signedOut: true
        }
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private async withKevsrobotsToken<T>(run: (token: string) => Promise<T>): Promise<GhResult<T>> {
    const none = { ok: false as const, error: 'Sign in with GitHub first.', signedOut: true }
    if (!this.kr) return none
    for (const rejected of [false, true]) {
      const key = await this.kr.githubToken(rejected)
      if (!key.ok) return key.signedOut ? { ...none, error: key.error } : key
      try {
        return { ok: true, value: await run(key.value) }
      } catch (err) {
        // Turned down: kevsrobots may have renewed it for another computer. Ask once more.
        if (isSignedOutError(err) && !rejected) continue
        // Renewed under a minute ago, so kevsrobots gave the same one. The next
        // try either gets a new key or finds the connection was removed.
        if (isSignedOutError(err))
          return { ok: false, error: 'GitHub turned that down. Wait a minute, then try again.', signedOut: true }
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
    return none
  }
}
