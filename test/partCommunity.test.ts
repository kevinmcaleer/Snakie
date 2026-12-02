import { describe, it, expect } from 'vitest'
import {
  CATALOGUE_BASE_URL,
  COMMUNITY_LIBRARY,
  COMMUNITY_LIBRARY_ID,
  catalogueFileUrl,
  communityEntries,
  fetchCommunityParts,
  readCatalogueIndex,
  runsMicroPython,
  type CatalogueFetcher
} from '../src/shared/part-community'
import { libraryTier } from '../src/shared/part-tier'
import { partFromYaml, partToYaml } from '../src/shared/part-yaml'
import { communityPartDefinition } from '../src/renderer/src/web/community-part'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3, 4])
const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
const yml = (id: string, extra = ''): string =>
  `id: ${id}\nname: ${id} board\nimage: image.png\nheaders:\n  - edge: top\n    pins:\n      - { name: GND, type: gnd }\n${extra}`

function catalogue(): Record<string, Uint8Array> {
  const index = {
    schema: 1,
    built: '2026-12-02T21:00:00Z',
    parts: [
      { id: 'good-board', tier: 'community', files: ['image.png', 'parts.yml', 'model.stl'] },
      { id: 'std-part', tier: 'verified', files: ['parts.yml'] },
      { id: 'Bad Id', tier: 'community', files: ['parts.yml'] },
      { id: 'sneaky', tier: 'community', files: ['parts.yml', '../verified.yml'] },
      { id: 'self-verified', tier: 'community', files: ['parts.yml', 'image.png'] },
      { id: 'gone', tier: 'community', files: ['parts.yml'] }
    ]
  }
  const f: Record<string, Uint8Array> = {
    'index.json': enc(JSON.stringify(index)),
    'parts/good-board/parts.yml': enc(yml('good-board', 'micropython: false\nmesh: model.stl\n')),
    'parts/good-board/image.png': PNG,
    'parts/good-board/model.stl': enc('solid x\nendsolid x\n'),
    'parts/sneaky/parts.yml': enc(yml('sneaky').replace('image: image.png\n', '')),
    'parts/self-verified/parts.yml': enc(yml('self-verified', 'verified: true\n')),
    'parts/self-verified/image.png': PNG
  }
  return f
}

function fakeFetch(files: Record<string, Uint8Array>, seen: string[] = []): CatalogueFetcher {
  return async (url) => {
    seen.push(url)
    const key = url.slice(CATALOGUE_BASE_URL.length)
    const body = files[key]
    return {
      ok: !!body,
      status: body ? 200 : 404,
      arrayBuffer: async () => (body ?? new Uint8Array()).slice().buffer
    }
  }
}

describe('community parts (#1440)', () => {
  it('reads only a schema-1 index', () => {
    expect(readCatalogueIndex({ schema: 2, parts: [] })).toBeNull()
    expect(readCatalogueIndex('x')).toBeNull()
    expect(readCatalogueIndex({ schema: 1, built: 'b', parts: [] })).toEqual({ schema: 1, built: 'b', parts: [] })
  })

  it('picks community parts with plain ids and file names', () => {
    const index = readCatalogueIndex(JSON.parse(new TextDecoder().decode(catalogue()['index.json'])))!
    const entries = communityEntries(index)
    expect(entries.map((e) => e.id)).toEqual(['good-board', 'sneaky', 'self-verified', 'gone'])
    expect(entries.find((e) => e.id === 'sneaky')!.files).toEqual(['parts.yml'])
  })

  it('builds file URLs inside the catalogue', () => {
    expect(catalogueFileUrl('good-board', 'drivers/x.py')).toBe(`${CATALOGUE_BASE_URL}parts/good-board/drivers/x.py`)
  })

  it('downloads, re-checks and keeps only parts that pass', async () => {
    const res = await fetchCommunityParts(fakeFetch(catalogue()))
    expect(res.ok).toBe(true)
    expect(res.parts.map((p) => p.id)).toEqual(['good-board', 'sneaky'])
    expect(Object.keys(res.parts[0].files).sort()).toEqual(['image.png', 'model.stl', 'parts.yml'])
    const skipped = Object.fromEntries(res.skipped.map((s) => [s.id, s.reason]))
    expect(skipped['self-verified']).toMatch(/tier|verified/i)
    expect(skipped.gone).toMatch(/404/)
  })

  it('skips files the caller does not want but still checks the part', async () => {
    const seen: string[] = []
    const res = await fetchCommunityParts(fakeFetch(catalogue(), seen), { want: (f) => !f.endsWith('.stl') })
    expect(res.parts[0].files['model.stl']).toBeUndefined()
    expect(seen.some((u) => u.endsWith('.stl'))).toBe(false)
    expect(res.parts.map((p) => p.id)).toContain('good-board')
  })

  it('does nothing when the index has not changed', async () => {
    const seen: string[] = []
    const res = await fetchCommunityParts(fakeFetch(catalogue(), seen), { since: '2026-12-02T21:00:00Z' })
    expect(res).toMatchObject({ ok: true, parts: [] })
    expect(seen).toHaveLength(1)
  })

  it('says so when the catalogue cannot be reached', async () => {
    const res = await fetchCommunityParts(fakeFetch({}))
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/catalogue/)
  })

  it('makes a web part with its photo inline', async () => {
    const res = await fetchCommunityParts(fakeFetch(catalogue()))
    const part = communityPartDefinition(res.parts[0])!
    expect(part.id).toBe('good-board')
    expect(part.imageData).toMatch(/^data:image\/png;base64,/)
    expect(runsMicroPython(part)).toBe(false)
  })

  it('is always the community tier, whatever the part says', () => {
    expect(libraryTier({ id: COMMUNITY_LIBRARY_ID })).toBe('community')
    expect(libraryTier(COMMUNITY_LIBRARY)).toBe('community')
  })

  it('keeps micropython: false through YAML, and only false', () => {
    expect(partFromYaml(yml('a', 'micropython: false\n')).micropython).toBe(false)
    expect(partFromYaml(yml('a', 'micropython: true\n')).micropython).toBeUndefined()
    expect(partToYaml(partFromYaml(yml('a', 'micropython: false\n')))).toMatch(/micropython: false/)
    expect(runsMicroPython({})).toBe(true)
  })
})
