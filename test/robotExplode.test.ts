import { describe, it, expect } from 'vitest'
import {
  easeInOutCubic,
  explodeProgress,
  orbitPosition,
  pickVideoMime
} from '../src/renderer/src/components/robot-explode'

/** Exploded-view math (#499). */
describe('robot-explode', () => {
  it('easing is monotone with fixed endpoints', () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(1)).toBe(1)
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 5)
    let prev = 0
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const v = easeInOutCubic(t)
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9)
      prev = v
    }
  })

  it('explodeProgress goes out, holds, and returns to zero', () => {
    expect(explodeProgress(0)).toBe(0)
    expect(explodeProgress(0.5)).toBe(1) // mid-hold
    expect(explodeProgress(1)).toBe(0)
    expect(explodeProgress(0.2)).toBeGreaterThan(0)
    // Symmetric out/back legs.
    expect(explodeProgress(0.1)).toBeCloseTo(explodeProgress(0.9), 6)
  })

  it('orbit keeps radius + height and ends where it started', () => {
    const start = { x: 3, y: 2, z: 0 }
    const target = { x: 1, y: 0, z: 0 }
    const r = Math.hypot(start.x - target.x, start.z - target.z)
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const p = orbitPosition(t, start, target)
      expect(Math.hypot(p.x - target.x, p.z - target.z)).toBeCloseTo(r, 6)
      expect(p.y).toBe(2)
    }
    const end = orbitPosition(1, start, target)
    expect(end.x).toBeCloseTo(start.x, 6)
    expect(end.z).toBeCloseTo(start.z, 6)
  })

  it('prefers mp4, falls back to webm, null when nothing works', () => {
    expect(pickVideoMime((m) => m.startsWith('video/mp4'))?.ext).toBe('mp4')
    expect(pickVideoMime((m) => m === 'video/webm')?.ext).toBe('webm')
    expect(pickVideoMime(() => false)).toBeNull()
  })
})

import {
  clearDistance,
  explodeDirection,
  explodedReach,
  explodeLayout,
  type Box,
  type ExplodePart,
  type Vec3
} from '../src/renderer/src/components/robot-explode'

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
const box = (c: Vec3, h: Vec3 = v(1, 1, 1)): Box => ({ centre: c, half: h })
const O = v(0, 0, 0)

describe('clearDistance', () => {
  it('is how far a box slides to come off another', () => {
    expect(clearDistance(box(v(0, 0.5, 0)), box(O), v(0, 1, 0))).toBeCloseTo(1.5)
    expect(clearDistance(box(v(0, 2, 0)), box(O), v(0, 1, 0))).toBe(0) // only touching
    expect(clearDistance(box(v(5, 0, 0)), box(O), v(0, 1, 0))).toBe(0) // never level
  })
})

describe('explodeDirection', () => {
  const base = box(O, v(5, 5, 5))

  it("follows the joint's normal, even when the part's centre is off to one side", () => {
    const d = explodeDirection({ box: box(v(4, 6, 0)), parent: base, centre: O, normal: v(0, 2, 0), point: v(4, 5, 0) })
    expect(d).toEqual(v(0, 1, 0))
  })

  it('lifts a part sunk into a pocket back out through the face it was joined on', () => {
    const servo = box(v(0, 3, 0), v(1, 3, 1))
    expect(explodeDirection({ box: servo, parent: base, centre: O, normal: v(0, 1, 0), point: v(0, 5, 0) }).y).toBe(1)
    // A flat battery on the floor of a deep tray: the floor is nearer, but it is not the way out.
    const battery = box(v(0, -4, 0), v(2, 0.5, 2))
    expect(explodeDirection({ box: battery, parent: base, centre: O, normal: v(0, 1, 0), point: v(0, -4.5, 0) }).y).toBe(1)
  })

  it('takes a part flipped to behind a plate off the back', () => {
    const plate = box(O, v(5, 0.2, 5))
    const d = explodeDirection({ box: box(v(0, -1.2, 0)), parent: plate, centre: O, normal: v(0, 1, 0), point: v(0, 0.2, 0) })
    expect(d.y).toBe(-1)
  })

  it('with no normal, slides wheels off along their axle, one each side', () => {
    const at = (x: number): Vec3 => explodeDirection({ box: box(v(x, -4, 2)), parent: base, centre: O, axis: v(1, 0, 0) })
    expect(at(6).x).toBe(1)
    expect(at(-6).x).toBe(-1)
  })

  it('with nothing to go on, leaves by the side of the parent it sits on', () => {
    // Off-centre on top: further along x than y, but it is the top it rests on.
    const wide = box(O, v(10, 1, 10))
    expect(explodeDirection({ box: box(v(8, 2, 0)), parent: wide, centre: O })).toEqual(v(0, 1, 0))
    expect(explodeDirection({ box: box(O), parent: box(O), centre: O })).toEqual(v(0, 1, 0))
  })
})

describe('explodeLayout', () => {
  const part = (name: string, parent: string | null, b: Box, dir: Vec3 = O): ExplodePart => ({ name, parent, box: b, dir })
  const final = (parts: ExplodePart[], gap: number): Map<string, Box> => {
    const moves = explodeLayout(parts, gap)
    const by = new Map(parts.map((p) => [p.name, p]))
    const total = (n: string | null): Vec3 => {
      if (!n) return O
      const up = total(by.get(n)!.parent)
      const m = moves.get(n)!
      return v(up.x + m.x, up.y + m.y, up.z + m.z)
    }
    return new Map(parts.map((p) => {
      const t = total(p.name)
      return [p.name, box(v(p.box.centre.x + t.x, p.box.centre.y + t.y, p.box.centre.z + t.z), p.box.half)]
    }))
  }

  it('opens every joint along its own normal, relative to its parent', () => {
    const moves = explodeLayout(
      [
        part('base', null, box(O)),
        part('arm', 'base', box(v(0, 2, 0)), v(0, 1, 0)),
        part('hand', 'arm', box(v(2, 2, 0)), v(1, 0, 0))
      ],
      0.5
    )
    expect(moves.get('base')).toEqual(O)
    expect(moves.get('arm')).toEqual(v(0, 0.5, 0))
    expect(moves.get('hand')).toEqual(v(0.5, 0, 0)) // sideways only: the arm brings it up
  })

  it('lines up parts that leave the same way, nearest first', () => {
    const at = final(
      [
        part('base', null, box(O)),
        part('lid', 'base', box(v(0, 1.5, 0)), v(0, 1, 0)),
        part('board', 'base', box(v(0, 0.5, 0)), v(0, 1, 0))
      ],
      0.5
    )
    expect(at.get('board')!.centre.y).toBeCloseTo(2.5)
    expect(at.get('lid')!.centre.y).toBeCloseTo(5)
  })

  it('lets side-by-side parts leave together', () => {
    const moves = explodeLayout(
      [
        part('base', null, box(O, v(4, 1, 1))),
        part('a', 'base', box(v(-1, 2, 0)), v(0, 1, 0)),
        part('b', 'base', box(v(1, 2, 0)), v(0, 1, 0))
      ],
      0.5
    )
    expect(moves.get('a')).toEqual(moves.get('b'))
  })

  it('leaves nothing overlapping, even when a part comes off back towards the base', () => {
    const parts = [
      part('base', null, box(O, v(3, 1, 3))),
      part('body', 'base', box(v(0, 2, 0)), v(0, 1, 0)),
      part('belly', 'body', box(v(0, 1.8, 0)), v(0, -1, 0)),
      part('head', 'body', box(v(0, 3, 0)), v(0, 1, 0)),
      part('ear', 'head', box(v(1, 3, 0)), v(1, 0, 0))
    ]
    const at = [...final(parts, 0.3).values()]
    for (let i = 0; i < at.length; i++)
      for (let j = i + 1; j < at.length; j++) expect(clearDistance(at[i], at[j], v(0, 1, 0))).toBe(0)
  })
})

describe('explodedReach', () => {
  it('is the furthest corner from the point looked at', () => {
    const parts = [{ box: box(O, v(1, 0, 0)), offset: v(10, 0, 0) }]
    expect(explodedReach(parts, 0, O)).toBe(1)
    expect(explodedReach(parts, 0.5, O)).toBe(6)
    expect(explodedReach(parts, 1, v(10, 0, 0))).toBe(1)
  })
})

import { videoBytesLookValid, extForMime, RECORD_MIME_CANDIDATES } from '../src/renderer/src/components/robot-explode'

describe('video container validation', () => {
  const pad = (head: number[], len = 4096): Uint8Array => {
    const b = new Uint8Array(len)
    b.set(head)
    return b
  }
  it('accepts real containers, rejects empty/garbage output', () => {
    expect(videoBytesLookValid(pad([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), 'video/mp4;codecs=avc1')).toBe(true)
    expect(videoBytesLookValid(pad([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm;codecs=vp9')).toBe(true)
    expect(videoBytesLookValid(pad([0, 0, 0, 0, 0, 0, 0, 0]), 'video/mp4')).toBe(false)
    expect(videoBytesLookValid(new Uint8Array(100), 'video/webm')).toBe(false) // near-empty
  })
  it('extensions follow the mime; no bare video/mp4 candidate', () => {
    expect(extForMime('video/mp4;codecs=avc1.42E01E')).toBe('mp4')
    expect(extForMime('video/webm;codecs=vp9')).toBe('webm')
    expect(RECORD_MIME_CANDIDATES).not.toContain('video/mp4')
  })
})

import { GIFEncoder, quantize, applyPalette } from 'gifenc'

describe('gif fallback encoder', () => {
  it('produces a real GIF89a file from RGBA frames', () => {
    const gif = GIFEncoder()
    const w = 8, h = 8
    for (let f = 0; f < 3; f++) {
      const rgba = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < w * h; i++) {
        rgba[i * 4] = f * 80; rgba[i * 4 + 1] = 120; rgba[i * 4 + 2] = 200; rgba[i * 4 + 3] = 255
      }
      const palette = quantize(rgba, 256)
      gif.writeFrame(applyPalette(rgba, palette), w, h, { palette, delay: 66 })
    }
    gif.finish()
    const bytes = gif.bytes()
    expect(String.fromCharCode(...bytes.slice(0, 6))).toBe('GIF89a')
    expect(bytes[bytes.length - 1]).toBe(0x3b) // GIF trailer
  })
})
