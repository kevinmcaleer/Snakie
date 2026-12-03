import { describe, it, expect } from 'vitest'
import { createHash } from 'crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  CATALOGUE_BASE_URL,
  fetchCommunityParts,
  fetchVerifiedUpdates,
  verifiedUpdateEntries,
  type CatalogueFetcher
} from '../src/shared/part-community'
import { buildCatalogueIndex, type CatalogueIndex } from '../src/shared/part-catalogue-index'
import { hashedFile, partHashText } from '../src/shared/part-content-hash'
import { partFolderHash, partFolderHashSync } from '../src/shared/part-content-hash-node'

/**
 * Fixes to Verified parts reach Snakie from the catalogue (#1436): the index
 * carries a fingerprint per part, and Snakie fetches the verified parts whose
 * fingerprint isn't the one it ships.
 */

const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex')
const yml = (id: string, extra = ''): string =>
  `id: ${id}\nname: ${id} board\nheaders:\n  - edge: top\n    pins:\n      - { name: GND, type: gnd }\n${extra}`

function fakeFetch(files: Record<string, Uint8Array>, seen: string[] = []): CatalogueFetcher {
  return async (url) => {
    seen.push(url)
    const body = files[url.slice(CATALOGUE_BASE_URL.length)]
    return {
      ok: !!body,
      status: body ? 200 : 404,
      arrayBuffer: async () => (body ?? new Uint8Array()).slice().buffer
    }
  }
}

const index: CatalogueIndex = {
  schema: 1,
  built: '2026-12-03T15:00:00Z',
  parts: [
    { id: 'fixed', name: 'Fixed', tier: 'verified', score: { done: 1, total: 1 }, files: ['parts.yml', 'model.stl'], hash: 'new' },
    { id: 'same', name: 'Same', tier: 'verified', score: { done: 1, total: 1 }, files: ['parts.yml'], hash: 'shipped' },
    { id: 'old-index', name: 'Old', tier: 'verified', score: { done: 1, total: 1 }, files: ['parts.yml'] },
    { id: 'promoted', name: 'Promoted', tier: 'verified', score: { done: 1, total: 1 }, files: ['parts.yml'], hash: 'p1' },
    { id: 'theirs', name: 'Theirs', tier: 'community', score: { done: 1, total: 1 }, files: ['parts.yml'], hash: 'c1' }
  ]
}
const files: Record<string, Uint8Array> = {
  'index.json': enc(JSON.stringify(index)),
  'parts/fixed/parts.yml': enc(yml('fixed', 'mesh: model.stl\n')),
  'parts/fixed/model.stl': enc('solid x\nendsolid x\n'),
  'parts/promoted/parts.yml': enc(yml('promoted')),
  'parts/theirs/parts.yml': enc(yml('theirs'))
}
const bundled = { fixed: 'old', same: 'shipped', 'old-index': 'whatever' }

describe('part fingerprints', () => {
  it('ignore file order and dot-files', () => {
    const a = partHashText([
      { path: 'parts.yml', sha256: 'AA' },
      { path: 'image.png', sha256: 'bb' },
      { path: '.DS_Store', sha256: 'cc' }
    ])
    const b = partHashText([
      { path: 'image.png', sha256: 'bb' },
      { path: 'parts.yml', sha256: 'aa' }
    ])
    expect(a).toBe(b)
    expect(a).toBe('bb  image.png\naa  parts.yml\n')
    expect(hashedFile('drivers/.git/x')).toBe(false)
  })

  it('are the same read sync or async, and change with any file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'snakie-hash-'))
    try {
      writeFileSync(join(dir, 'parts.yml'), yml('x'))
      mkdirSync(join(dir, 'drivers'))
      writeFileSync(join(dir, 'drivers', 'x.py'), 'print(1)\n')
      writeFileSync(join(dir, '.DS_Store'), 'junk')
      const h = partFolderHashSync(dir)
      expect(await partFolderHash(dir)).toBe(h)
      expect(h).toBe(sha(`${sha('print(1)\n')}  drivers/x.py\n${sha(yml('x'))}  parts.yml\n`))
      writeFileSync(join(dir, 'drivers', 'x.py'), 'print(2)\n')
      expect(partFolderHashSync(dir)).not.toBe(h)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ride along in the index when the builder has them', () => {
    const idx = buildCatalogueIndex(
      [{ folder: 'a', part: { name: 'A' }, files: ['parts.yml'], hash: 'h1' }, { folder: 'b', part: { name: 'B' }, files: ['parts.yml'] }],
      new Set(['a']),
      new Set(),
      'now'
    )
    expect(idx.parts.find((p) => p.id === 'a')!.hash).toBe('h1')
    expect(idx.parts.find((p) => p.id === 'b')!.hash).toBeUndefined()
  })
})

describe('verified parts the catalogue changed (#1436)', () => {
  it('picks verified parts whose fingerprint differs, never community ones', () => {
    // `same` matches the bundle, `old-index` has no fingerprint yet, so both
    // stay as shipped; `promoted` isn't in this build at all.
    expect(verifiedUpdateEntries(index, bundled).map((e) => e.id)).toEqual(['fixed', 'promoted'])
  })

  it('downloads them, checked, and skips ones already held', async () => {
    const seen: string[] = []
    const res = await fetchVerifiedUpdates(fakeFetch(files, seen), bundled, {
      have: { promoted: 'p1' },
      want: (f) => !f.endsWith('.stl')
    })
    expect(res.ok).toBe(true)
    expect(res.wanted).toEqual({ fixed: 'new', promoted: 'p1' })
    expect(res.parts.map((p) => [p.id, p.hash])).toEqual([['fixed', 'new']])
    expect(Object.keys(res.parts[0].files)).toEqual(['parts.yml'])
    // Neither the held part nor the skipped model was fetched.
    expect(seen.some((u) => u.includes('promoted'))).toBe(false)
    expect(seen.some((u) => u.endsWith('.stl'))).toBe(false)
  })

  it("says so when the catalogue can't be read", async () => {
    const res = await fetchVerifiedUpdates(fakeFetch({}), bundled)
    expect(res.ok).toBe(false)
  })
})

describe('community sync downloads only what changed', () => {
  it('returns held parts as unchanged without fetching them', async () => {
    const seen: string[] = []
    const res = await fetchCommunityParts(fakeFetch(files, seen), { have: { theirs: 'c1' } })
    expect(res.unchanged).toEqual(['theirs'])
    expect(res.parts).toEqual([])
    expect(seen.some((u) => u.includes('theirs'))).toBe(false)
  })
})
