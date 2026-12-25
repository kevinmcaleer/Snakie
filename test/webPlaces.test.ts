import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createWebFsApi } from '../src/renderer/src/web/web-fs'

/**
 * A browser with no folder picker (iPhone, iPad): projects live in browser
 * storage. There is no `indexedDB` here at all, which stands in for WebKit
 * refusing to keep a folder handle in it.
 */
class Dir {
  kind = 'directory' as const
  kids = new Map<string, Dir>()
  constructor(public name: string) {}
  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<Dir> {
    let d = this.kids.get(name)
    if (!d) {
      if (!opts?.create) throw new Error('NotFoundError')
      this.kids.set(name, (d = new Dir(name)))
    }
    return d
  }
  async getFileHandle(): Promise<never> {
    throw new Error('NotFoundError')
  }
  async *entries(): AsyncIterableIterator<[string, Dir]> {
    yield* this.kids
  }
}

type Fs = {
  adoptOpfsDir(s: string[]): Promise<string>
  openRecent(p: string): Promise<string | null>
  openFolderDialog(): Promise<string | null>
  mkdir(p: string): Promise<void>
  readDir(p: string): Promise<{ name: string }[]>
}
const visit = (): Fs => createWebFsApi() as unknown as Fs
let kept: Map<string, string>

beforeEach(() => {
  kept = new Map()
  const opfs = new Dir('')
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k)
    }
  })
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => opfs } })
  vi.stubGlobal(
    'FileSystemFileHandle',
    class {
      createWritable(): void {}
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('projects in browser storage come back without a stored handle', () => {
  const place = ['GitHub', 'kevinmcaleer', 'PicoDuck']

  it('reopens the GitHub copy on the next visit', async () => {
    const fs = visit()
    await fs.adoptOpfsDir(place)
    await fs.mkdir('PicoDuck/meshes')
    expect((await visit().readDir('PicoDuck')).map((e) => e.name)).toEqual(['meshes'])
  })

  it('finds a copy opened before places were kept', async () => {
    const fs = visit()
    await fs.adoptOpfsDir(place)
    await fs.mkdir('PicoDuck/meshes')
    kept.clear()
    kept.set('snakie.lastFolder', 'PicoDuck')
    expect((await visit().readDir('PicoDuck')).map((e) => e.name)).toEqual(['meshes'])
  })

  it('goes between a GitHub copy and Projects from Recent', async () => {
    const fs = visit()
    await fs.adoptOpfsDir(place)
    expect(await fs.openFolderDialog()).toBe('Projects')
    await fs.mkdir('Projects/buggy')
    expect(await fs.openRecent('PicoDuck')).toBe('PicoDuck')
    expect(await fs.openRecent('Projects/buggy')).toBe('Projects/buggy')
    expect(await fs.openRecent('Gone')).toBeNull()
    expect((await visit().readDir('Projects')).map((e) => e.name)).toEqual(['buggy'])
  })
})
