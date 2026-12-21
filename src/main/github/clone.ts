import { ipcMain } from 'electron'
import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { simpleGit } from 'simple-git'
import { parseOrigin, type GithubOrigin, type LocalChanges } from '../../shared/github-repo'

/**
 * OPEN FROM GITHUB on the desktop, when Git is installed: a real clone, so the
 * Source Control panel's Pull and Push work on the copy too. Snakie's own note
 * of where the copy came from goes INSIDE `.git` (`.git/snakie-github.json`),
 * so it never shows up as a change in the repository.
 *
 * Without Git the renderer falls back to the same download the web app does.
 */

const MARKER = 'snakie-github.json'

export interface GitCopyState {
  origin: GithubOrigin
  head: string
  changes: LocalChanges
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string; noGit?: boolean }

async function wrap<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await run() }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      error: msg,
      ...(/ENOENT|spawn git|not found/i.test(msg) ? { noGit: true } : {})
    }
  }
}

async function gitAvailable(): Promise<boolean> {
  try {
    return (await simpleGit().version()).installed
  } catch {
    return false
  }
}

async function readMarker(dir: string): Promise<GithubOrigin | null> {
  try {
    return parseOrigin(await readFile(join(dir, '.git', MARKER), 'utf-8'))
  } catch {
    return null
  }
}

async function state(dir: string): Promise<GitCopyState> {
  const origin = await readMarker(dir)
  if (!origin) throw new Error('Not a copy Snakie made from GitHub.')
  const git = simpleGit({ baseDir: dir })
  const head = (await git.revparse(['HEAD'])).trim()
  const st = await git.status(['-uall'])
  const changed = new Set<string>()
  const added = new Set<string>()
  const removed = new Set<string>()
  for (const f of st.files) {
    const p = f.path.replace(/\\/g, '/')
    if (f.index === 'D' || f.working_dir === 'D') removed.add(p)
    else if (f.index === '?' || f.index === 'A') added.add(p)
    else changed.add(p)
  }
  // Commits made here (Source Control) that GitHub hasn't got yet count too.
  if (head !== origin.commit) {
    try {
      const diff = await git.raw(['diff', '--name-status', origin.commit, 'HEAD'])
      for (const line of diff.split('\n')) {
        const [code, p] = line.split('\t')
        if (!p) continue
        if (code === 'A') added.add(p)
        else if (code === 'D') removed.add(p)
        else changed.add(p)
      }
    } catch {
      /* the base commit isn't here (shallow): working-tree changes only */
    }
  }
  return {
    origin: { ...origin, commit: origin.commit },
    head,
    changes: {
      changed: [...changed].sort(),
      added: [...added].sort(),
      removed: [...removed].sort()
    }
  }
}

export function registerGithubCloneIpc(): void {
  ipcMain.handle('github:gitAvailable', () => gitAvailable())

  ipcMain.handle('github:clone', (_e, origin: GithubOrigin, dest: string) =>
    wrap(async () => {
      if (!(await gitAvailable())) throw new Error('spawn git ENOENT')
      // Only into an empty (or brand-new) folder: never over someone's files.
      const there = await readdir(dest).catch(() => [])
      if (there.length > 0) throw new Error('That folder already has files in it.')
      const url = `https://github.com/${origin.owner}/${origin.name}.git`
      try {
        // 'HEAD': the default branch (its name wasn't known when the API was busy).
        await simpleGit().clone(
          url,
          dest,
          origin.ref && origin.ref !== 'HEAD' ? ['--branch', origin.ref] : []
        )
      } catch (err) {
        await rm(join(dest, '.git'), { recursive: true, force: true }).catch(() => undefined)
        throw err
      }
      const git = simpleGit({ baseDir: dest })
      const head = (await git.revparse(['HEAD'])).trim()
      const branch = (await git.revparse(['--abbrev-ref', 'HEAD']).catch(() => '')).trim()
      const ref =
        origin.ref && origin.ref !== 'HEAD'
          ? origin.ref
          : branch && branch !== 'HEAD'
            ? branch
            : 'HEAD'
      const mine: GithubOrigin = { ...origin, ref, commit: head, files: {} }
      await writeFile(join(dest, '.git', MARKER), JSON.stringify(mine, null, 2))
      return mine
    })
  )

  ipcMain.handle('github:gitCopyState', (_e, dir: string) => wrap(() => state(String(dir))))

  // Get latest: fast-forward only, so nothing the learner changed is lost.
  ipcMain.handle('github:gitPull', (_e, dir: string) =>
    wrap(async () => {
      const origin = await readMarker(dir)
      if (!origin) throw new Error('Not a copy Snakie made from GitHub.')
      const git = simpleGit({ baseDir: dir })
      const before = (await git.revparse(['HEAD'])).trim()
      try {
        await git.pull('origin', origin.ref, ['--ff-only'])
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (/would be overwritten|local changes/i.test(msg))
          throw new Error(
            'Some files you changed were also changed on GitHub. Send your changes first, or use Source Control to merge them.'
          )
        if (/not possible to fast-forward|diverg/i.test(msg))
          throw new Error(
            'Your copy and GitHub have both moved on. Use Source Control to merge them.'
          )
        throw err
      }
      const head = (await git.revparse(['HEAD'])).trim()
      await writeFile(
        join(dir, '.git', MARKER),
        JSON.stringify({ ...origin, commit: head }, null, 2)
      )
      const changed =
        before === head
          ? []
          : (await git.raw(['diff', '--name-only', before, head])).split('\n').filter(Boolean)
      return { updated: changed, head }
    })
  )

  // After Send changes went straight onto the branch: move this copy's HEAD
  // to it. The files already match, so --mixed leaves the working tree alone.
  ipcMain.handle('github:gitAfterSend', (_e, dir: string, commit: string) =>
    wrap(async () => {
      const origin = await readMarker(dir)
      if (!origin) throw new Error('Not a copy Snakie made from GitHub.')
      const git = simpleGit({ baseDir: dir })
      await git.fetch('origin', origin.ref)
      await git.reset(['--mixed', String(commit)])
      await writeFile(join(dir, '.git', MARKER), JSON.stringify({ ...origin, commit }, null, 2))
      return null
    })
  )
}
