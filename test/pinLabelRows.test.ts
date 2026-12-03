import { describe, it, expect } from 'vitest'
import { pinInnerRows } from '../src/renderer/src/components/part-body'
import { partGlance } from '../src/renderer/src/components/part-details'
import type { PartDefinition } from '../src/shared/part'

/** A two-row header labels both rows (Raspberry Pi Zero 2 W's 2×20 GPIO). */
describe('two-row headers', () => {
  // Columns at x, the even row nearer the top edge, the odd row just inside it.
  const header = [0.1, 0.2, 0.3, 0.4, 0.5].flatMap((x) => [
    { x, y: 0.148, rotation: 270 }, // odd, inner
    { x, y: 0.072, rotation: 270 } // even, outer
  ])

  it('finds the inner row and leaves the outer row on its edge', () => {
    expect(pinInnerRows(header)).toEqual(Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 'top' : null)))
  })

  it('works out the edge when pins have no rotation of their own', () => {
    const left = [0.2, 0.3, 0.4, 0.5].flatMap((y) => [{ x: 0.05, y }, { x: 0.12, y }])
    expect(pinInnerRows(left).filter(Boolean)).toEqual(['left', 'left', 'left', 'left'])
  })

  it('leaves single rows, short pairs, three-deep columns and stacked pins alone', () => {
    expect(pinInnerRows([{ x: 0.1, y: 0.1, rotation: 270 }, { x: 0.2, y: 0.1, rotation: 270 }])).toEqual([null, null])
    expect(pinInnerRows(header.slice(0, 6)).every((e) => e === null)).toBe(true) // only 3 columns
    const three = [0.1, 0.2, 0.3, 0.4].flatMap((x) => [0.05, 0.1, 0.15].map((y) => ({ x, y, rotation: 270 })))
    expect(pinInnerRows(three).every((e) => e === null)).toBe(true)
    const stacked = [0.1, 0.2, 0.3, 0.4].flatMap((x) => [{ x, y: 0.1 }, { x, y: 0.1 }])
    expect(pinInnerRows(stacked).every((e) => e === null)).toBe(true)
  })

  it('counts every physical pin, repeated names included', () => {
    const pins = Array.from({ length: 40 }, (_, i) => ({ name: i % 5 === 0 ? 'GND' : `P${i}`, type: 'io', number: i + 1 }))
    const part = { id: 'pi', name: 'Pi', headers: [{ edge: 'top', pins }] } as unknown as PartDefinition
    expect(partGlance(part).find((g) => g.label === 'pins')?.value).toBe('40')
  })
})
