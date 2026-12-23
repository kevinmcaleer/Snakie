import { describe, expect, it } from 'vitest'
import { castellationGeom } from '../src/renderer/src/components/part-body'
import { DOT_STROKE_SHARE, MAX_DOT_R, dotRadii } from '../src/renderer/src/lib/wiring-dots'

const PX_PER_MM = 3.7
const row = (n: number, pitchMm: number): { x: number; y: number }[] =>
  Array.from({ length: n }, (_, i) => ({ x: 0, y: i * pitchMm * PX_PER_MM }))

describe('dotRadii', () => {
  it.each([2.54, 2, 1.25, 1])('leaves space between dots, outline included, at %s mm', (pitch) => {
    for (const r of dotRadii(row(20, pitch))) {
      const outer = r + (r * DOT_STROKE_SHARE) / 2
      expect(outer * 2).toBeLessThan(pitch * PX_PER_MM)
    }
  })

  it('keeps the full size where pins are far apart', () => {
    expect(dotRadii(row(3, 5))).toEqual([MAX_DOT_R, MAX_DOT_R, MAX_DOT_R])
    expect(dotRadii([{ x: 4, y: 4 }])).toEqual([MAX_DOT_R])
    expect(dotRadii([])).toEqual([])
  })

  it('ignores a second pin on the same spot', () => {
    expect(dotRadii([{ x: 0, y: 0 }, { x: 0, y: 0 }])).toEqual([MAX_DOT_R, MAX_DOT_R])
  })
})

describe('castellated pads under the dots', () => {
  it('stay clear of the next pad on a 2.54 mm header at breadboard scale', () => {
    const { half } = castellationGeom(0, 0, 1.9 * PX_PER_MM, 0.1, 180)
    expect(half * 2).toBeLessThan(2.54 * PX_PER_MM)
  })

  it('keep their full collar at full size', () => {
    const { half, hR } = castellationGeom(0, 0, 12, 0.1, 180)
    expect(half - hR).toBeCloseTo(3.6)
  })
})
