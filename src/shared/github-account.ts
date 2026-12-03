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
 * Pure: no DOM, no Node. `fetch` is passed in, so main, renderer and the unit
 * tests share this one file.
 */
import type { CompletenessItemId } from './part-completeness'

/** The Snakie OAuth app's client ID (public; registered 2026-12-03). */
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
  sendPartFix(fix: GhPartFix): Promise<GhResult<GhSent>>
  /** Put a course's pupil zip in the teacher's snakie-courses repository (#1562). */
  shareCourse(share: GhCourseShare): Promise<GhResult<GhCourseShared>>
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
  return err instanceof GhHttpError && err.status === 401
}

// --- Part fixes -----------------------------------------------------------------

/** Biggest files the catalogue's checker accepts (snakie-parts README). */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024
export const MAX_MODEL_BYTES = 8 * 1024 * 1024

const ext = (name: string): string => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()

/** The file name a fix's file gets inside the part's folder. */
export function fixFileName(itemId: CompletenessItemId, original: string): string {
  const e = ext(original)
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

  const put = async (
    path: string,
    bytes: Uint8Array,
    message: string,
    sha?: string
  ): Promise<void> => {
    await gh('PUT', `/repos/${repo}/contents/${path}`, {
      message,
      content: base64(bytes),
      branch,
      ...(sha ? { sha } : {})
    })
  }
  if (fix.file && fileName)
    await put(
      `${folder}/${fileName}`,
      fix.file.bytes,
      `Add ${fix.itemLabel.toLowerCase()} to ${fix.partId}`
    )
  if (helpText)
    await put(`${folder}/help.md`, textBytes(`${helpText}\n`), `Add how-to notes to ${fix.partId}`)

  const current = await gh<{ sha: string }>(
    'GET',
    `/repos/${repo}/contents/${folder}/parts.yml?ref=${encodeURIComponent(branch)}`
  )
  await put(`${folder}/parts.yml`, textBytes(nextYml), `${title}`, current.sha)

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
    private onSignOut?: (token: string) => Promise<void>
  ) {}

  async status(): Promise<GhStatus> {
    if (!this.available) return { signedIn: false, available: false }
    const token = await this.store.load()
    if (!token) return { signedIn: false, available: true }
    if (!this.user) {
      try {
        this.user = await githubUser(this.fetchFn, token)
      } catch (err) {
        if (isSignedOutError(err)) {
          await this.store.save(null)
          return { signedIn: false, available: true }
        }
        // Offline: still signed in, just not able to say as whom right now.
        return { signedIn: true, available: true }
      }
    }
    return { signedIn: true, available: true, user: this.user }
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

  async shareCourse(share: GhCourseShare): Promise<GhResult<GhCourseShared>> {
    return this.withToken((token) => shareCourse(this.fetchFn, token, share))
  }

  private async withToken<T>(run: (token: string) => Promise<T>): Promise<GhResult<T>> {
    const token = await this.store.load()
    if (!token) return { ok: false, error: 'Sign in with GitHub first.', signedOut: true }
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
}
