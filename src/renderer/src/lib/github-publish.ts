/**
 * PUBLISH TO GITHUB FROM THE WEB: the renderer's half.
 * =============================================================================
 * Reads the project folder, hands it to `window.api.github.publishRepo`, then
 * leaves the same `.snakie/github.json` note a project opened from GitHub has,
 * so the Source control panel offers Send changes and Get latest from then on.
 */
import {
  addToGitignore,
  isSecretFile,
  leftOutBy,
  passwordLine,
  type PublishProgress,
  type PublishRepoResult
} from '../../../shared/github-publish'
import {
  MAX_FILE_BYTES,
  MAX_REPO_BYTES,
  MAX_REPO_FILES,
  formatBytes,
  repoPageUrl
} from '../../../shared/github-repo'
import { githubWebUrl } from '../../../shared/kevsrobots-account'
import {
  copyChanged,
  inFolder,
  pool,
  readGitignore,
  readOriginFile,
  relPath,
  writeBytes,
  writeOrigin
} from './github-project'

export interface ProjectFile {
  path: string
  bytes: Uint8Array
  /** Usually holds passwords or keys (`secrets.py`): left out unless ticked. */
  secret: boolean
  /** The line that looks like it has a password written in it. */
  passwordLine: number | null
}

export interface ProjectFiles {
  files: ProjectFile[]
  /** Over GitHub-in-Snakie's size for one file, so it can't go. */
  tooBig: { path: string; size: number }[]
}

/** More than this and it isn't a microcontroller project: stop reading. */
const MAX_WALK = 2000
const TEXT_FILE = /\.(py|json|ya?ml|toml|txt|md|ini|cfg|env|js|html)$/i

/**
 * Everything in the folder that could go to GitHub. `unsaved` holds the open
 * tabs' newer text by path, so the list shows what will really be sent.
 */
export async function listProjectFiles(
  folder: string,
  unsaved: ReadonlyMap<string, string> = new Map()
): Promise<ProjectFiles> {
  const leaveOut = leftOutBy(await readGitignore(folder))
  const paths: { rel: string; abs: string }[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const e of await window.api.fs.readDir(dir)) {
      const rel = relPath(folder, e.path)
      // A folder rule such as `build/` only matches with its slash.
      if (leaveOut(rel) || (e.isDir && leaveOut(`${rel}/`))) continue
      if (e.isDir) await walk(e.path)
      else paths.push({ rel, abs: e.path })
      if (paths.length > MAX_WALK)
        throw new Error(
          `This folder has more than ${MAX_WALK} files in it. Open just the project's own folder, then publish that.`
        )
    }
  }
  await walk(folder)

  const files: ProjectFile[] = []
  const tooBig: ProjectFiles['tooBig'] = []
  await pool(paths, 8, async ({ rel, abs }) => {
    const text = unsaved.get(abs)
    const bytes =
      text !== undefined ? new TextEncoder().encode(text) : await window.api.fs.readFileBytes(abs)
    if (bytes.length > MAX_FILE_BYTES) {
      tooBig.push({ path: rel, size: bytes.length })
      return
    }
    files.push({
      path: rel,
      bytes,
      secret: isSecretFile(rel),
      passwordLine: TEXT_FILE.test(rel) ? passwordLine(new TextDecoder().decode(bytes)) : null
    })
  })
  const byPath = (a: { path: string }, b: { path: string }): number => a.path.localeCompare(b.path)
  return { files: files.sort(byPath), tooBig: tooBig.sort(byPath) }
}

/** Why these files can't go as they are, or null. */
export function tooMuch(files: readonly { bytes: Uint8Array }[]): string | null {
  if (files.length > MAX_REPO_FILES)
    return `That's ${files.length} files, and Snakie publishes up to ${MAX_REPO_FILES}. Untick some to carry on.`
  const total = files.reduce((n, f) => n + f.bytes.length, 0)
  if (total > MAX_REPO_BYTES)
    return `That's ${formatBytes(total)}, and Snakie publishes up to ${formatBytes(MAX_REPO_BYTES)}. Untick some of the bigger files to carry on.`
  return null
}

export const isReadme = (path: string): boolean => /^readme(\.[a-z]+)?$/i.test(path)

/** The GitHub address this project already has, however it got there. */
export async function projectGithubUrl(folder: string): Promise<string | null> {
  const origin = await readOriginFile(folder)
  if (origin) return repoPageUrl(origin.owner, origin.name)
  const fromGit = githubWebUrl(await window.api.git?.originUrl?.().catch(() => null))
  if (fromGit) return fromGit
  // The web has no Git, but the folder may be a clone made on this computer.
  const config = await window.api.fs
    .readFile(inFolder(folder, '.git/config'))
    .catch(() => null)
  const url = /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(config ?? '')?.[1]
  return githubWebUrl(url)
}

export interface PublishProjectOptions {
  name: string
  description: string
  files: ProjectFile[]
  /** Secret files the person left unticked: added to `.gitignore`. */
  keepOff: string[]
  /** Title for a new README, when they want one. */
  readmeTitle?: string
}

/** Publish the picked files, then link the folder to its new repository. */
export async function publishProject(
  folder: string,
  opts: PublishProjectOptions,
  onProgress: PublishProgress
): Promise<PublishRepoResult> {
  const files = opts.files.map(({ path, bytes }) => ({ path, bytes }))
  let gitignore: Uint8Array | null = null
  if (opts.keepOff.length) {
    gitignore = new TextEncoder().encode(addToGitignore(await readGitignore(folder), opts.keepOff))
    const at = files.findIndex((f) => f.path === '.gitignore')
    if (at >= 0) files[at] = { path: '.gitignore', bytes: gitignore }
    else files.push({ path: '.gitignore', bytes: gitignore })
  }
  const res = await window.api.github?.publishRepo?.(
    { name: opts.name, description: opts.description, files, readmeTitle: opts.readmeTitle },
    onProgress
  )
  if (!res) throw new Error('Publishing isn’t available here.')
  if (!res.ok) throw new Error(res.error)
  const made = res.value

  // It's on GitHub now. A folder that won't take the extra files must not hide that.
  try {
    if (gitignore) await writeBytes(folder, '.gitignore', gitignore)
    if (made.readme !== null)
      await writeBytes(folder, 'README.md', new TextEncoder().encode(made.readme))
    await writeOrigin(folder, {
      v: 1,
      owner: made.owner,
      name: made.name,
      ref: made.branch,
      commit: made.commit,
      files: made.shas,
      openedAt: new Date().toISOString(),
      published: true
    })
  } catch {
    throw new PublishedButNotLinked(made)
  }
  copyChanged()
  return made
}

/** Published, but the folder couldn't be written to, so Send changes won't appear. */
export class PublishedButNotLinked extends Error {
  constructor(readonly result: PublishRepoResult) {
    super('Published, but Snakie couldn’t write to the project folder to remember it.')
  }
}

export const PUBLISH_GITHUB_EVENT = 'snakie:publish-to-github'

/** Open the Publish to GitHub dialog (project menu, Share sheet, palette). */
export function requestPublishToGithub(): void {
  window.dispatchEvent(new Event(PUBLISH_GITHUB_EVENT))
}
