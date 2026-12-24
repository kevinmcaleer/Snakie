import { describe, expect, it } from 'vitest'
import { boxRoleLabel, faceBox, faceBoxPoints, withBoxPoints, type ViewAxes } from '../src/renderer/src/components/face-box'
import { detectSnapCentres, type Vec3 } from '../src/renderer/src/components/robot-holes'
import { snapRoleLabel } from '../src/renderer/src/components/robot-build'

// The mesh stands as modelled: x right, y up, z towards you.
const UPRIGHT: ViewAxes = { up: [0, 1, 0], right: [1, 0, 0], front: [0, 0, 1] }
const OPTS = { planeEps: 0.05, minSize: 2 }

/** A strip of quads between two matching outlines, facing +z. */
const strip = (outer: [number, number][], inner: [number, number][], dx = 0): number[] => {
  const out: number[] = []
  const put = (p: [number, number]): void => void out.push(p[0] + dx, p[1], 0)
  for (let i = 0; i + 1 < outer.length; i++) {
    for (const p of [outer[i], inner[i + 1], inner[i], outer[i], outer[i + 1], inner[i + 1]]) put(p)
  }
  return out
}
/** An arch `w` wide and `h` tall, open at the bottom: a hollow head's front rim. */
const arch = (w: number, h: number, t: number): number[] => {
  const line = (r: number): [number, number][] => {
    const pts: [number, number][] = [[r, 0]]
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI
      pts.push([r * Math.cos(a), h - w / 2 + r * Math.sin(a)])
    }
    return [...pts, [-r, 0]]
  }
  return strip(line(w / 2), line(w / 2 - t))
}
/** The matching plate: same size, filled, with its bottom corners rounded off. */
const plate = (w: number, h: number, r: number): number[] => {
  const pts: [number, number][] = []
  const arc = (cx: number, cy: number, rad: number, from: number, to: number): void => {
    for (let i = 0; i <= 8; i++) {
      const a = from + ((to - from) * i) / 8
      pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)])
    }
  }
  arc(w / 2 - r, r, r, -Math.PI / 2, 0)
  arc(0, h - w / 2, w / 2, 0, Math.PI)
  arc(-w / 2 + r, r, r, Math.PI, (3 * Math.PI) / 2)
  const out: number[] = []
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length]
    out.push(0, h / 2, 0, p[0], p[1], 0, q[0], q[1], 0)
  })
  return out
}
const spots = (mesh: number[], view = UPRIGHT, tri = 0): Record<string, Vec3> =>
  Object.fromEntries(faceBoxPoints(faceBox(mesh, null, tri, [0, 0, 1], view, OPTS)!).map((s) => [s.role, s.p]))
const close = (a: Vec3, b: Vec3): void => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 5))

describe('the box around a face', () => {
  it('has a bottom middle between the feet of an open arch', () => {
    close(spots(arch(60, 50, 2))['box:bottom'], [0, 0, 0])
  })

  it('puts every point of a rounded plate where the arch has it', () => {
    const a = spots(arch(60, 50, 2))
    const b = spots(plate(60, 50, 8))
    expect(Object.keys(a)).toHaveLength(9)
    for (const role of Object.keys(a)) close(a[role], b[role])
  })

  it('is named for the way the part sits, not the way it was modelled', () => {
    const upsideDown: ViewAxes = { up: [0, -1, 0], right: [-1, 0, 0], front: [0, 0, 1] }
    close(spots(arch(60, 50, 2), upsideDown)['box:bottom'], [0, 50, 0])
    const lyingDown: ViewAxes = { up: [0, 0, 1], right: [1, 0, 0], front: [0, -1, 0] }
    close(spots(arch(60, 50, 2), lyingDown)['box:front'], [0, 0, 0])
  })

  it('stays snug on a tilted part', () => {
    const t = 0.3
    const view: ViewAxes = { up: [Math.sin(t), Math.cos(t), 0], right: [Math.cos(t), -Math.sin(t), 0], front: [0, 0, 1] }
    close(spots(arch(60, 50, 2), view)['box:bottom'], [0, 0, 0])
  })

  it('covers only the face pointed at, and skips slivers', () => {
    const two = [...arch(60, 50, 2), ...arch(60, 50, 2).map((n, i) => (i % 3 === 0 ? n + 100 : n))]
    close(spots(two)['box:bottom'], [0, 0, 0])
    close(spots(two, UPRIGHT, two.length / 9 - 1)['box:bottom'], [100, 0, 0])
    const sliver = [0, 0, 0, 1, 0, 0, 1, 30, 0]
    expect(faceBox(sliver, null, 0, [0, 0, 1], UPRIGHT, OPTS)).toBeNull()
  })

  it('replaces the off-centre outline average and names a side it shares', () => {
    const mesh = plate(60, 50, 8)
    const found = detectSnapCentres(mesh, null, { point: [0, 0, 0], normal: [0, 0, 1] }, { planeEps: 0.05 })
    const all = withBoxPoints(found, faceBox(mesh, null, 0, [0, 0, 1], UPRIGHT, OPTS), 0.2)
    expect(all.some((s) => s.role === 'outline')).toBe(false)
    expect(all.filter((s) => Math.hypot(...s.p) < 0.2).map((s) => s.role)).toEqual(['box:bottom'])
  })

  it('says where each point is', () => {
    expect(boxRoleLabel('hole')).toBeNull()
    expect(snapRoleLabel('box:bottom')).toBe('bottom middle')
    expect(snapRoleLabel('box:bottom-left')).toBe('bottom left corner')
    expect(snapRoleLabel('box:middle')).toBe('middle of the face')
  })
})
