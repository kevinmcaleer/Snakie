import { describe, it, expect } from 'vitest'
import { pinLabelRotations } from '../src/renderer/src/components/part-body'
import { partGlance } from '../src/renderer/src/components/part-details'
import type { PartDefinition } from '../src/shared/part'

/** A two-row header labels both rows (Raspberry Pi Zero 2 W's 2×20 GPIO). */
describe('two-row headers', () => {
  // Columns at x, the even row nearer the top edge, the odd row just inside it.
  const header = [0.1, 0.2, 0.3].flatMap((x) => [
    { x, y: 0.148, rotation: 270 }, // odd, inner
    { x, y: 0.072, rotation: 270 } // even, outer
  ])

  it('sends the inner row to the opposite edge and leaves the outer row', () => {
    expect(pinLabelRotations(header)).toEqual([90, 270, 90, 270, 90, 270])
  })

  it('works out the edge when pins have no rotation of their own', () => {
    const left = [{ x: 0.05, y: 0.5 }, { x: 0.12, y: 0.5 }]
    expect(pinLabelRotations(left)).toEqual([undefined, 0])
  })

  it('leaves single rows, three-deep columns and stacked pins alone', () => {
    expect(pinLabelRotations([{ x: 0.1, y: 0.1, rotation: 270 }, { x: 0.2, y: 0.1, rotation: 270 }])).toEqual([270, 270])
    const three = [0.05, 0.1, 0.15].map((y) => ({ x: 0.5, y, rotation: 270 }))
    expect(pinLabelRotations(three)).toEqual([270, 270, 270])
    expect(pinLabelRotations([{ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.1 }])).toEqual([undefined, undefined])
  })

  it('counts every physical pin, repeated names included', () => {
    const pins = Array.from({ length: 40 }, (_, i) => ({ name: i % 5 === 0 ? 'GND' : `P${i}`, type: 'io', number: i + 1 }))
    const part = { id: 'pi', name: 'Pi', headers: [{ edge: 'top', pins }] } as unknown as PartDefinition
    expect(partGlance(part).find((g) => g.label === 'pins')?.value).toBe('40')
  })
})
