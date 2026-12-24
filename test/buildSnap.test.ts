import { describe, expect, it } from 'vitest'
import {
  faceRpy,
  rpyBetween,
  shaftHole,
  shaftVisualOrigin,
  snapToHole
} from '../src/renderer/src/components/build-snap'
import type { SnapCentre, Vec3 } from '../src/renderer/src/components/robot-holes'

/** Apply URDF roll, pitch, yaw (R = Rz·Ry·Rx) to a vector. */
function turn([r, p, y]: Vec3, v: Vec3): Vec3 {
  const [cr, sr, cp, sp, cy, sy] = [Math.cos(r), Math.sin(r), Math.cos(p), Math.sin(p), Math.cos(y), Math.sin(y)]
  const x1: Vec3 = [v[0], cr * v[1] - sr * v[2], sr * v[1] + cr * v[2]]
  const x2: Vec3 = [cp * x1[0] + sp * x1[2], x1[1], -sp * x1[0] + cp * x1[2]]
  return [cy * x2[0] - sy * x2[1], sy * x2[0] + cy * x2[1], x2[2]]
}
const near = (a: Vec3, b: Vec3, digits = 4): void => {
  for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], digits)
}

/**
 * A flat arm, `cells` squares of 10 long laid along x, `thick` deep, with a
 * round hole in the middle of some squares. Only the top and bottom faces: the
 * hole finder never looks at the walls. Units are the caller's (millimetres).
 */
function arm(holes: Record<number, number>, cells = 4, thick = 3): number[] {
  const out: number[] = []
  const tri = (a: number[], b: number[], c: number[], z: number): void => {
    out.push(a[0], a[1], z, b[0], b[1], z, c[0], c[1], z)
  }
  for (const z of [0, thick]) {
    for (let i = 0; i < cells; i++) {
      const x0 = i * 10
      const corners = [
        [x0 + 10, 10],
        [x0, 10],
        [x0, 0],
        [x0 + 10, 0]
      ]
      const r = holes[i]
      if (!r) {
        tri(corners[0], corners[1], corners[2], z)
        tri(corners[0], corners[2], corners[3], z)
        continue
      }
      const ring = Array.from({ length: 16 }, (_, k) => {
        const a = (k * Math.PI) / 8
        return [x0 + 5 + r * Math.cos(a), 5 + r * Math.sin(a)]
      })
      for (let q = 0; q < 4; q++) {
        for (let k = 0; k < 4; k++) tri(corners[q], ring[(4 * q + k) % 16], ring[(4 * q + k + 1) % 16], z)
        tri(corners[q], corners[(q + 1) % 4], ring[(4 * (q + 1)) % 16], z)
      }
    }
  }
  return out
}

describe('faceRpy', () => {
  it('leaves a part alone on a face that points up', () => {
    expect(faceRpy([0, 0, 1])).toEqual([0, 0, 0])
  })

  it("turns the part's up on to the face, whichever way the face points", () => {
    const faces: Vec3[] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, -1],
      [0.6, 0, 0.8],
      [0.3, -0.5, 0.812]
    ]
    for (const n of faces) {
      const l = Math.hypot(...n)
      near(turn(faceRpy(n), [0, 0, 1]), [n[0] / l, n[1] / l, n[2] / l])
    }
  })

  it('turns any direction on to any other', () => {
    near(turn(rpyBetween([0, 1, 0], [1, 0, 0]), [0, 1, 0]), [1, 0, 0])
    near(turn(rpyBetween([1, 0, 0], [0, 0, -1]), [1, 0, 0]), [0, 0, -1])
  })
})

describe('snapToHole', () => {
  const centres: SnapCentre[] = [
    { p: [0, 0, 0], radius: 0.002, kind: 'hole' },
    { p: [0.02, 0, 0], radius: 0.002, kind: 'hole' },
    { p: [0.003, 0, 0], radius: 0.05, kind: 'outline' }
  ]

  it('snaps to the nearest hole within reach of its rim', () => {
    expect(snapToHole([0.004, 0, 0], centres)?.p).toEqual([0, 0, 0])
    expect(snapToHole([0.017, 0.001, 0], centres)?.p).toEqual([0.02, 0, 0])
  })

  it('leaves the part under the pointer when no hole is close', () => {
    expect(snapToHole([0.01, 0, 0], centres)).toBeNull()
  })

  it('does not pull a part to the middle of a wide ring', () => {
    const ring: SnapCentre = { p: [0, 0, 0], radius: 0.03, kind: 'hole' }
    expect(snapToHole([0.01, 0, 0], [ring])).toBeNull()
    // …but a real hole inside the ring still snaps.
    expect(snapToHole([0.001, 0, 0], [ring, centres[0]])?.radius).toBe(0.002)
  })

  it('never snaps to the outline of the face', () => {
    expect(snapToHole([0.003, 0, 0], [centres[2]])).toBeNull()
  })
})

describe('shaftHole', () => {
  it('finds the hole a shaft goes through in a millimetre part', () => {
    const hole = shaftHole(arm({ 0: 2.4 }), null, 0.001)
    expect(hole).not.toBeNull()
    near(hole!.centre, [0.005, 0.005, 0])
    expect(hole!.axis).toEqual([0, 0, 1])
    expect(hole!.radius).toBeCloseTo(0.0024, 4)
    expect(hole!.through).toBe(true)
  })

  it('picks the wide shaft hole over the screw holes beside it', () => {
    const hole = shaftHole(arm({ 0: 2.4, 1: 1, 2: 1 }), null, 0.001)
    near(hole!.centre, [0.005, 0.005, 0])
  })

  it('picks the hole at the end when they are all the same size', () => {
    const hole = shaftHole(arm({ 1: 1.5, 3: 1.5 }), null, 0.001)
    near(hole!.centre, [0.035, 0.005, 0])
  })

  it('ignores a window too wide to be a shaft hole', () => {
    expect(shaftHole(arm({ 1: 4.5 }, 4, 3).map((v) => v * 2), null, 0.001)).toBeNull()
  })

  it('finds nothing in a part with no holes', () => {
    expect(shaftHole(arm({}), null, 0.001)).toBeNull()
  })
})

describe('shaftVisualOrigin', () => {
  it('puts the hole on the shaft and runs it along the shaft', () => {
    const hole = shaftHole(arm({ 0: 2.4 }), null, 0.001)!
    for (const shaft of [
      [0, 0, 1],
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, -1]
    ] as Vec3[]) {
      const seat = shaftVisualOrigin(hole, shaft)
      const centre = turn(seat.rpy, hole.centre)
      near([centre[0] + seat.xyz[0], centre[1] + seat.xyz[1], centre[2] + seat.xyz[2]], [0, 0, 0])
      near(turn(seat.rpy, hole.axis), shaft)
    }
  })

  it('needs no turn when the hole already runs along the shaft', () => {
    const hole = shaftHole(arm({ 0: 2.4 }), null, 0.001)!
    expect(shaftVisualOrigin(hole, [0, 0, 1])).toEqual({ xyz: [-0.005, -0.005, 0], rpy: [0, 0, 0] })
  })
})
