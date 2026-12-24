import { describe, expect, it } from 'vitest'
import {
  MAX_BODIES,
  bodyFileNames,
  bodyToStl,
  findBodies,
  restingOrigin
} from '../src/renderer/src/components/stl-bodies'

/** A closed box as a triangle soup (12 triangles), like an STL loads. */
function box(min: [number, number, number], max: [number, number, number]): number[] {
  const [x0, y0, z0] = min
  const [x1, y1, z1] = max
  const c = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]
  ]
  const quads = [
    [0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4],
    [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]
  ]
  const out: number[] = []
  for (const [a, b, d, e] of quads) for (const i of [a, b, d, a, d, e]) out.push(...c[i])
  return out
}

describe('findBodies', () => {
  it('keeps a single shape as one body', () => {
    const bodies = findBodies(box([0, 0, 0], [10, 10, 10]))
    expect(bodies).toHaveLength(1)
    expect(bodies[0].tris).toHaveLength(12)
  })

  it('finds the parts of a print plate, biggest first', () => {
    const soup = [
      ...box([0, 0, 0], [5, 5, 5]),
      ...box([20, 0, 0], [50, 30, 10]),
      ...box([0, 40, 0], [10, 50, 10])
    ]
    const bodies = findBodies(soup)
    expect(bodies).toHaveLength(3)
    expect(bodies[0].min).toEqual([20, 0, 0])
    expect(bodies[0].max).toEqual([50, 30, 10])
    expect(bodies[2].max).toEqual([5, 5, 5])
    expect(bodies.map((b) => b.tris.length)).toEqual([12, 12, 12])
  })

  it('keeps a loose shell with the part it sits inside', () => {
    // A screw modelled in its hole: its own shell, inside the bigger box.
    const soup = [...box([0, 0, 0], [30, 30, 10]), ...box([10, 10, 2], [14, 14, 12]), ...box([60, 0, 0], [70, 10, 10])]
    const bodies = findBodies(soup)
    expect(bodies).toHaveLength(2)
    expect(bodies[0].tris).toHaveLength(24)
    expect(bodies[0].max).toEqual([30, 30, 12])
  })

  it('treats parts that only touch as separate', () => {
    const bodies = findBodies([...box([0, 0, 0], [10, 10, 10]), ...box([10.5, 0, 0], [20, 10, 10])])
    expect(bodies).toHaveLength(2)
  })

  it('leaves a file of very many loose shells as one piece', () => {
    const soup: number[] = []
    for (let i = 0; i <= MAX_BODIES; i++) soup.push(...box([i * 3, 0, 0], [i * 3 + 1, 1, 1]))
    const bodies = findBodies(soup)
    expect(bodies).toHaveLength(1)
    expect(bodies[0].tris).toHaveLength((MAX_BODIES + 1) * 12)
  })

  it('reads an indexed mesh too', () => {
    const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5, 6, 5, 5, 5, 6, 5]
    expect(findBodies(positions, [0, 1, 2, 3, 4, 5])).toHaveLength(2)
  })

  it('is empty for nothing', () => {
    expect(findBodies([])).toEqual([])
  })
})

describe('bodyToStl', () => {
  it('writes one body as a binary STL that reads back the same', () => {
    const soup = [...box([0, 0, 0], [5, 5, 5]), ...box([20, 0, 0], [50, 30, 10])]
    const bodies = findBodies(soup)
    const bytes = bodyToStl(soup, null, bodies[1].tris)
    const view = new DataView(bytes.buffer)
    expect(view.getUint32(80, true)).toBe(12)
    expect(bytes.length).toBe(84 + 12 * 50)
    const back: number[] = []
    for (let t = 0; t < 12; t++) for (let k = 0; k < 9; k++) back.push(view.getFloat32(84 + t * 50 + 12 + k * 4, true))
    const again = findBodies(back)
    expect(again).toHaveLength(1)
    expect(again[0].min).toEqual([0, 0, 0])
    expect(again[0].max).toEqual([5, 5, 5])
    // The first triangle is the box's underside, so its normal points down.
    expect(view.getFloat32(84 + 8, true)).toBe(-1)
  })
})

describe('bodyFileNames', () => {
  it('numbers the parts after the file', () => {
    expect(bodyFileNames('pico-duck.stl', 3, new Set())).toEqual([
      'pico-duck-1.stl',
      'pico-duck-2.stl',
      'pico-duck-3.stl'
    ])
  })
  it('skips names already in the folder', () => {
    expect(bodyFileNames('Leg.STL', 2, new Set(['leg-1.stl']))).toEqual(['Leg-2.stl', 'Leg-3.stl'])
  })
})

describe('restingOrigin', () => {
  it('puts the middle of the underside at the origin, in metres', () => {
    expect(restingOrigin([20, 100, 0], [60, 140, 30], 0.001)).toEqual([-0.04, -0.12, 0])
    expect(restingOrigin([-5, -5, 2], [5, 5, 8], 0.001)).toEqual([0, 0, -0.002])
  })
})
