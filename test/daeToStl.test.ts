// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { PartDefinition } from '../src/shared/part'
import { boardDae } from '../src/renderer/src/components/board-model'
import { daeToStl } from '../src/renderer/src/components/dae-to-stl'

/** [min, max] of each axis of a binary STL. */
function bounds(stl: Uint8Array): [number, number][] {
  const v = new DataView(stl.buffer, stl.byteOffset, stl.byteLength)
  const out: [number, number][] = [0, 1, 2].map(() => [Infinity, -Infinity])
  for (let t = 0; t < v.getUint32(80, true); t++)
    for (let c = 0; c < 9; c++) {
      const n = v.getFloat32(84 + t * 50 + 12 + c * 4, true)
      const b = out[c % 3]
      b[0] = Math.min(b[0], n)
      b[1] = Math.max(b[1], n)
    }
  return out
}

describe('a DAE sent to BetterCAD', () => {
  it('goes as an STL, lying flat and at the size its URDF line expects', async () => {
    const part = {
      id: 'b',
      name: 'Breakout',
      family: 'breakout',
      dimensions: { width: 30, height: 20 },
      headers: []
    } as unknown as PartDefinition
    const stl = await daeToStl('b-basic-board.dae', new TextEncoder().encode(boardDae(part)))
    const [x, y, z] = bounds(stl!)
    // Metres: the DAE's millimetres are baked in, as Build shows it.
    expect(x[1] - x[0]).toBeCloseTo(0.03, 5)
    expect(y[1] - y[0]).toBeCloseTo(0.02, 5)
    expect(z[1] - z[0]).toBeLessThan(0.005)
  })

  it('says so when it can’t be read', async () => {
    expect(await daeToStl('x.dae', new TextEncoder().encode('not a model'))).toBeNull()
  })
})
