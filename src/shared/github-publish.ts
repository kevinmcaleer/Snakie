/**
 * PUBLISH A PROJECT TO GITHUB FROM THE WEB: the pure half.
 * =============================================================================
 *
 * The desktop publishes through `gh` and a local Git repository
 * (`git-publish.ts`). A browser has neither, so app.snakie.org makes the
 * repository with GitHub's API and puts the whole project in it as one commit.
 * Afterwards the folder carries the same `.snakie/github.json` as a project
 * opened from GitHub, so Send changes and Get latest carry on from there.
 *
 * Always PUBLIC: Snakie's sign-in only asks for `public_repo` (a private
 * repository needs a scope that can read and write everything the person has).
 * That makes what goes up matter, so this module also spots the files and the
 * lines that usually hold a password.
 *
 * No DOM and no Node: `fetch` is passed in and it is unit-tested in plain node.
 */
import ignore from 'ignore'
import { secretRisks, splitOwnerAndName, validateRepoName, type NameCheck } from './git-publish'
import {
  RepoError,
  apiJson,
  b64,
  gitBlobSha,
  isIgnoredPath,
  openInSnakieBadge,
  repoPageUrl,
  type FetchLike
} from './github-repo'

const API = 'https://api.github.com'
const APP_ORIGIN = 'https://app.snakie.org'

// --- What goes up ----------------------------------------------------------------

/** Folders and files tools leave behind. Never worth publishing. */
const JUNK_DIRS = new Set([
  '__pycache__',
  'node_modules',
  '.venv',
  'venv',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache'
])
const JUNK_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

/** Files the computer leaves in folders (`.DS_Store`): not the person's, so never listed. */
export const isSystemFile = (name: string): boolean => JUNK_FILES.has(name)

export function isJunkPath(path: string): boolean {
  const segs = path.split('/')
  const base = segs[segs.length - 1]
  return segs.some((s) => JUNK_DIRS.has(s)) || JUNK_FILES.has(base) || /\.py[co]$/i.test(base)
}

/** Should this path be left out, given the project's own `.gitignore`? */
export function leftOutBy(gitignore: string | null): (path: string) => boolean {
  const rules = gitignore ? ignore().add(gitignore) : null
  return (path) => isIgnoredPath(path) || isJunkPath(path) || !!rules?.ignores(path)
}

/** `.gitignore` with these files added (root-anchored), so they stay off GitHub later too. */
export function addToGitignore(current: string | null, paths: readonly string[]): string {
  const before = (current ?? '').replace(/\s*$/, '')
  const lines = paths.map((p) => `/${p.replace(/([\\*?[\]!# ])/g, '\\$1')}`)
  return `${before ? `${before}\n\n` : ''}# Kept off GitHub: passwords and keys\n${lines.join('\n')}\n`
}

const PASSWORD_NAME =
  /(?:^|[^A-Za-z])[A-Za-z_]*(?:password|passwd|passphrase|psk|api_?key|secret|auth_?token|access_?token|wifi_?pass|wlan_?pass)[A-Za-z_]*["']?\s*[:=]\s*(["'])([^"']{6,})\1/i
/** `wlan.connect("name", "password")`, the usual MicroPython Wi-Fi line. */
const WIFI_CONNECT = /\.connect\(\s*(["'])[^"']+\1\s*,\s*(["'])([^"']{8,})\2\s*[,)]/i
const PLACEHOLDER =
  /your|^my[_-]|change|example|password|passphrase|secret|xxx|\*\*\*|\.\.\.|<|>|\bhere\b/i

/**
 * The first line that looks like it has a real password written in it (1-based),
 * or null. High-signal on purpose, like `secretRisks`: a placeholder such as
 * "your-password" doesn't count, because a warning that cries wolf gets ignored.
 */
export function passwordLine(text: string): number | null {
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*#/.test(lines[i]) || lines[i].length > 500) continue
    const value = PASSWORD_NAME.exec(lines[i])?.[2] ?? WIFI_CONNECT.exec(lines[i])?.[3]
    if (value && !PLACEHOLDER.test(value)) return i + 1
  }
  return null
}

/** Is this file one that usually holds passwords or keys (`secrets.py`, `.env`, `*.pem`)? */
export const isSecretFile = (path: string): boolean => secretRisks([path]).length > 0

/** The desktop dialog's name rules, without `owner/name`: it goes in the person's own account. */
export function validateOwnRepoName(input: string): NameCheck {
  if (splitOwnerAndName(input).owner !== undefined)
    return { ok: false, error: 'Just the name, without a slash. It goes in your own GitHub account.' }
  return validateRepoName(input)
}

/** The README a project without one gets: its name, what it is and a button to open it. */
export function projectReadme(
  title: string,
  description: string,
  owner: string,
  name: string
): string {
  return [`# ${title}`, description, openInSnakieBadge(APP_ORIGIN, owner, name)]
    .filter(Boolean)
    .join('\n\n')
    .concat('\n')
}

// --- Publishing ------------------------------------------------------------------

export interface PublishRepoRequest {
  /** The repository's name, in the person's own account. */
  name: string
  description: string
  files: { path: string; bytes: Uint8Array }[]
  /** Add a README headed with this title (when the project has none). */
  readmeTitle?: string
}

export interface PublishRepoResult {
  owner: string
  name: string
  url: string
  branch: string
  commit: string
  /** git blob hash of every file sent, for the copy's origin. */
  shas: Record<string, string>
  /** The README made for it, to put in the project folder too. */
  readme: string | null
}

export type PublishProgress = (done: number, total: number) => void

const NAME_TAKEN = (name: string): string =>
  `You already have a repository called ${name} on GitHub. Pick a different name.`

/** Text goes inside the tree request itself; only the rest needs an upload each. */
const MAX_INLINE_FILE = 256 * 1024
const MAX_INLINE_TOTAL = 4 * 1024 * 1024

/** The file as text when it survives the trip exactly, else null. */
function inlineText(bytes: Uint8Array): string | null {
  if (bytes.length === 0 || bytes.length > MAX_INLINE_FILE || bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

interface ApiRepo {
  name: string
  owner: { login: string }
  default_branch?: string
}

/**
 * Is this existing repository one there is nothing to lose in: empty, or
 * holding only the starter README GitHub writes? Then a publish that stopped
 * half way can be finished, and one made by hand on github.com can be used.
 */
async function isBlank(
  fetchFn: FetchLike,
  token: string,
  repo: ApiRepo
): Promise<'empty' | 'starter' | null> {
  const at = `${API}/repos/${repo.owner.login}/${repo.name}`
  let commits: unknown[]
  try {
    commits = await apiJson<unknown[]>(fetchFn, token, `${at}/commits?per_page=2`)
  } catch (err) {
    if (err instanceof RepoError && err.status === 409) return 'empty'
    throw err
  }
  if (commits.length !== 1) return null
  const root = await apiJson<{ name: string }[]>(fetchFn, token, `${at}/contents/`)
  if (root.length !== 1 || root[0].name !== 'README.md') return null
  const readme = await apiJson<{ content?: string }>(fetchFn, token, `${at}/contents/README.md`)
  const lines = atob((readme.content ?? '').replace(/\s/g, ''))
    .split('\n')
    .filter((l) => l.trim())
  return lines.length <= 2 && lines[0]?.trim() === `# ${repo.name}` ? 'starter' : null
}

/**
 * Make a public repository in the person's account and put the project in it.
 * Pressing Publish again after it stopped half way finishes the same
 * repository; any other repository with that name is left alone.
 */
export async function publishRepo(
  fetchFn: FetchLike,
  token: string,
  req: PublishRepoRequest,
  onProgress: PublishProgress = () => undefined,
  opts: { pauseMs?: number } = {}
): Promise<PublishRepoResult> {
  const name = req.name.trim()
  const check = validateOwnRepoName(name)
  if (!check.ok) throw new RepoError(check.error ?? 'Pick a different name.')
  if (!req.files.length) throw new RepoError('There are no files to publish yet.')
  const description = req.description.trim()

  let repo: ApiRepo
  let empty = false
  try {
    // GitHub's API can't add files to a repository with no commit, so it starts with one.
    repo = await apiJson<ApiRepo>(fetchFn, token, `${API}/user/repos`, {
      method: 'POST',
      body: JSON.stringify({ name, description, private: false, auto_init: true })
    })
  } catch (err) {
    if (!(err instanceof RepoError) || err.status !== 422) throw err
    const me = await apiJson<{ login: string }>(fetchFn, token, `${API}/user`)
    try {
      repo = await apiJson<ApiRepo>(fetchFn, token, `${API}/repos/${me.login}/${name}`)
    } catch (again) {
      // Taken by one this sign-in can't see (private).
      if (again instanceof RepoError && again.status === 404) throw new RepoError(NAME_TAKEN(name))
      throw again
    }
    // GitHub follows a renamed repository to its new name: that one isn't ours to fill.
    const blank =
      repo.name.toLowerCase() === name.toLowerCase() ? await isBlank(fetchFn, token, repo) : null
    if (!blank) throw new RepoError(NAME_TAKEN(name))
    empty = blank === 'empty'
  }
  const owner = repo.owner.login
  const at = `${API}/repos/${owner}/${repo.name}`
  const branch = repo.default_branch || 'main'

  if (empty) {
    await apiJson(fetchFn, token, `${at}/contents/README.md`, {
      method: 'PUT',
      body: JSON.stringify({
        message: 'Initial commit',
        content: b64(new TextEncoder().encode(`# ${repo.name}\n`))
      })
    })
  }

  // A brand-new repository takes a moment to have its first commit.
  let parent = ''
  for (let i = 0; !parent; i++) {
    try {
      const ref = await apiJson<{ object: { sha: string } }>(
        fetchFn,
        token,
        `${at}/git/ref/heads/${encodeURIComponent(branch)}`
      )
      parent = ref.object.sha
    } catch (err) {
      const notYet = err instanceof RepoError && (err.status === 404 || err.status === 409)
      if (!notYet || i >= 9) throw err
      await new Promise((r) => setTimeout(r, opts.pauseMs ?? 1000))
    }
  }

  const readme = req.readmeTitle
    ? projectReadme(req.readmeTitle, description, owner, repo.name)
    : null
  const files = req.files.filter((f) => !isIgnoredPath(f.path))
  if (readme) files.push({ path: 'README.md', bytes: new TextEncoder().encode(readme) })

  const shas: Record<string, string> = {}
  const tree: { path: string; mode: string; type: 'blob'; content?: string; sha?: string }[] = []
  let inlined = 0
  let done = 0
  onProgress(done, files.length)
  // One at a time: GitHub turns away apps that send a burst of uploads.
  for (const f of files) {
    shas[f.path] = await gitBlobSha(f.bytes)
    const text = inlined + f.bytes.length <= MAX_INLINE_TOTAL ? inlineText(f.bytes) : null
    if (text !== null) {
      inlined += f.bytes.length
      tree.push({ path: f.path, mode: '100644', type: 'blob', content: text })
    } else {
      const blob = await apiJson<{ sha: string }>(fetchFn, token, `${at}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({ content: b64(f.bytes), encoding: 'base64' })
      })
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha })
    }
    onProgress(++done, files.length)
  }

  // No base_tree: the repository holds exactly these files, not GitHub's starter README.
  const made = await apiJson<{ sha: string }>(fetchFn, token, `${at}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ tree })
  })
  const commit = await apiJson<{ sha: string }>(fetchFn, token, `${at}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({ message: 'Publish from Snakie', tree: made.sha, parents: [parent] })
  })
  await apiJson(fetchFn, token, `${at}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha, force: false })
  })
  return {
    owner,
    name: repo.name,
    url: repoPageUrl(owner, repo.name),
    branch,
    commit: commit.sha,
    shas,
    readme
  }
}
