import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// The clone IPC registers on ipcMain: catch the handlers instead.
const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: { handle: (ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn) }
}))

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args],
    { cwd, encoding: 'utf-8' }
  ).trim()

type R<T> = { ok: true; value: T } | { ok: false; error: string }
const call = async <T>(ch: string, ...args: unknown[]): Promise<R<T>> =>
  (await handlers.get(ch)!({}, ...args)) as R<T>

describe('desktop git copy (Open from GitHub with Git installed)', () => {
  let upstream = ''
  let copy = ''
  let other = ''
  beforeAll(async () => {
    const { registerGithubCloneIpc } = await import('../src/main/github/clone')
    registerGithubCloneIpc()
    const root = mkdtempSync(join(tmpdir(), 'snakie-clone-'))
    upstream = join(root, 'up.git')
    git(root, 'init', '--bare', upstream)
    const seed = join(root, 'seed')
    git(root, 'clone', upstream, seed)
    writeFileSync(join(seed, 'main.py'), 'print(1)\n')
    writeFileSync(join(seed, 'lib.py'), 'x = 1\n')
    git(seed, 'add', '.')
    git(seed, 'commit', '-m', 'one')
    git(seed, 'push', 'origin', 'HEAD:main')
    copy = join(root, 'copy')
    git(root, 'clone', '--branch', 'main', upstream, copy)
    const head = git(copy, 'rev-parse', 'HEAD')
    writeFileSync(
      join(copy, '.git', 'snakie-github.json'),
      JSON.stringify({
        v: 1,
        owner: 'a',
        name: 'b',
        ref: 'main',
        commit: head,
        files: {},
        openedAt: ''
      })
    )
    other = seed
  })

  it('reports what the learner changed', async () => {
    writeFileSync(join(copy, 'main.py'), 'print(2)\n')
    writeFileSync(join(copy, 'new.py'), 'y\n')
    unlinkSync(join(copy, 'lib.py'))
    const st = await call<{ changes: { changed: string[]; added: string[]; removed: string[] } }>(
      'github:gitCopyState',
      copy
    )
    expect(st.ok && st.value.changes).toEqual({
      changed: ['main.py'],
      added: ['new.py'],
      removed: ['lib.py']
    })
  })

  it('Get latest fast-forwards without touching unrelated changes', async () => {
    git(copy, 'checkout', '--', 'lib.py')
    writeFileSync(join(other, 'extra.py'), 'z\n')
    git(other, 'add', '.')
    git(other, 'commit', '-m', 'two')
    git(other, 'push', 'origin', 'HEAD:main')
    const res = await call<{ updated: string[] }>('github:gitPull', copy)
    expect(res.ok && res.value.updated).toEqual(['extra.py'])
    expect(readFileSync(join(copy, 'main.py'), 'utf-8')).toBe('print(2)\n')
  })

  it('says so plainly when GitHub changed a file the learner changed too', async () => {
    writeFileSync(join(other, 'main.py'), 'print(3)\n')
    git(other, 'commit', '-am', 'three')
    git(other, 'push', 'origin', 'HEAD:main')
    const res = await call('github:gitPull', copy)
    expect(res.ok).toBe(false)
    expect(!res.ok && res.error).toMatch(/also changed on GitHub|Source Control/)
  })

  it('after a direct send, the copy moves to the new commit and is clean for what was sent', async () => {
    // GitHub (here: the other clone) now has exactly the learner's file.
    writeFileSync(join(other, 'main.py'), 'print(2)\n')
    git(other, 'commit', '-am', 'sent from snakie')
    git(other, 'push', 'origin', 'HEAD:main')
    const sent = git(other, 'rev-parse', 'HEAD')
    const res = await call('github:gitAfterSend', copy, sent)
    expect(res.ok).toBe(true)
    expect(git(copy, 'rev-parse', 'HEAD')).toBe(sent)
    const st = await call<{ changes: { changed: string[]; added: string[] } }>(
      'github:gitCopyState',
      copy
    )
    expect(st.ok && st.value.changes.changed).toEqual([])
    expect(st.ok && st.value.changes.added).toEqual(['new.py'])
  })

  it('refuses a folder Snakie did not make', async () => {
    const res = await call('github:gitCopyState', other)
    expect(res.ok).toBe(false)
  })
})
