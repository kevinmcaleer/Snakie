import { describe, it, expect } from 'vitest'
import { buildCatalogueIndex, catalogueIndexEntry, idList, tierOf } from '../src/shared/part-catalogue-index'

const PART = { id: 'bme280', name: 'BME280', image: 'image.png', tags: ['i2c'], headers: [{ pins: [{ name: 'SDA' }] }] }

describe('catalogue index (#1440)', () => {
  it('reads id lists in either shape', () => {
    expect([...idList(['a', ' b ', ''])]).toEqual(['a', 'b'])
    expect([...idList({ parts: ['c'] })]).toEqual(['c'])
    expect(idList(null).size).toBe(0)
  })

  it('takes the tier only from verified.yml, never from the part', () => {
    const v = idList(['pico'])
    expect(tierOf('pico', v)).toBe('verified')
    expect(catalogueIndexEntry('bme280', { ...PART, tier: 'verified', verified: true }, ['parts.yml'], v).tier).toBe('community')
  })

  it('builds an entry with a score and only a real image', () => {
    const e = catalogueIndexEntry('bme280', PART, ['parts.yml', 'image.png'], new Set())
    expect(e).toMatchObject({ id: 'bme280', name: 'BME280', image: 'image.png', tags: ['i2c'], files: ['image.png', 'parts.yml'] })
    expect(e.score.total).toBeGreaterThan(0)
    expect(catalogueIndexEntry('bme280', PART, ['parts.yml'], new Set()).image).toBeUndefined()
  })

  it('leaves hidden parts out and sorts by name', () => {
    const idx = buildCatalogueIndex(
      [
        { folder: 'z', part: { name: 'Zed' }, files: [] },
        { folder: 'a', part: { name: 'Ant' }, files: [] },
        { folder: 'h', part: { name: 'Hidden' }, files: [] }
      ],
      new Set(),
      new Set(['h']),
      '2026-12-02T00:00:00Z'
    )
    expect(idx.parts.map((p) => p.id)).toEqual(['a', 'z'])
    expect(idx.schema).toBe(1)
  })
})
