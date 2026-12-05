import { describe, expect, it } from 'vitest'
import {
  acceptUpdate,
  catalogueStamp,
  keepPinned,
  pendingUpdates,
  pinUnpinned,
  wiresToCheck,
  withPinnedWiring,
  pinNames
} from '../src/shared/part-pins'
import type { CatalogueIndex, CatalogueIndexEntry } from '../src/shared/part-catalogue-index'
import type { RobotDefinition } from '../src/shared/robot'
import type { PartDefinition } from '../src/shared/part'

const entry = (id: string, hash: string): CatalogueIndexEntry => ({
  id,
  name: id,
  tier: 'verified',
  score: { done: 1, total: 1 },
  files: ['parts.yml'],
  hash,
  commit: 'abc' + hash,
  version: '1.1'
})
const index = (...e: CatalogueIndexEntry[]): CatalogueIndex => ({ schema: 1, parts: e }) as unknown as CatalogueIndex

const robot = (): RobotDefinition =>
  ({
    parts: [
      { id: 'd1', lib: 'snakie-community', part: 'hc-sr04', catalogue: { hash: 'old' } },
      { id: 'd2', lib: 'snakie-community', part: 'hc-sr04', catalogue: { hash: 'old' } },
      { id: 's1', lib: 'snakie-community', part: 'sg90' },
      { id: 'm1', lib: 'mine', part: 'my-thing' }
    ],
    connections: [
      { id: 'w1', from: 'd1.Trig', to: 'board.GP2' },
      { id: 'w2', from: 'd1.Echo', to: 'board.GP3' }
    ]
  }) as unknown as RobotDefinition

describe('part pins', () => {
  it('stamps the catalogue copy', () => {
    expect(catalogueStamp(entry('x', 'h1'))).toEqual({ hash: 'h1', commit: 'abch1', version: '1.1' })
    expect(catalogueStamp(null)).toBeUndefined()
  })

  it('lists one update per part, with every instance', () => {
    const ups = pendingUpdates(robot(), index(entry('hc-sr04', 'new'), entry('sg90', 'z')))
    expect(ups).toHaveLength(1)
    expect(ups[0].instances).toEqual(['d1', 'd2'])
  })

  it('offers nothing when the copy is the same or was kept', () => {
    expect(pendingUpdates(robot(), index(entry('hc-sr04', 'old')))).toEqual([])
    const kept = keepPinned(robot(), 'hc-sr04', entry('hc-sr04', 'new'))
    expect(pendingUpdates(kept, index(entry('hc-sr04', 'new')))).toEqual([])
    expect(pendingUpdates(kept, index(entry('hc-sr04', 'newer')))).toHaveLength(1)
  })

  it('accepting moves every instance to the new copy', () => {
    const r = acceptUpdate(robot(), 'hc-sr04', entry('hc-sr04', 'new'))
    expect(r.parts.filter((p) => p.part === 'hc-sr04').map((p) => p.catalogue?.hash)).toEqual(['new', 'new'])
    expect(r.parts.find((p) => p.id === 's1')?.catalogue).toBeUndefined()
  })

  it('pins older catalogue parts without changing anything else', () => {
    const r = pinUnpinned(robot(), index(entry('sg90', 's'), entry('my-thing', 'm')), (lib) => lib === 'snakie-community')
    expect(r?.parts.find((p) => p.id === 's1')?.catalogue?.hash).toBe('s')
    expect(r?.parts.find((p) => p.id === 'm1')?.catalogue).toBeUndefined()
    expect(pinUnpinned(robot(), index(), () => true)).toBeNull()
  })

  it('keeps pinned wiring but takes new photos and notes', () => {
    const pinned = { id: 'p', name: 'Old', headers: [{ id: 'h', pins: [{ name: 'Trig' }] }], voltage: '5V' } as unknown as PartDefinition
    const current = { id: 'p', name: 'New', help: 'notes', headers: [{ id: 'h', pins: [{ name: 'TRIG' }] }] } as unknown as PartDefinition
    const out = withPinnedWiring(current, pinned)
    expect(out.name).toBe('New')
    expect((out as unknown as { help: string }).help).toBe('notes')
    expect(pinNames(out)).toEqual(new Set(['Trig']))
    expect(out.voltage).toBe('5V')
  })

  it('names the wires whose pins went away', () => {
    expect(wiresToCheck(robot(), ['d1'], new Set(['Trig', 'VCC']))).toEqual(['d1.Echo'])
  })
})
