/**
 * SNAPPING A SHELF PART INTO PLACE — the geometry behind three things the Build
 * workspace does while a part is dragged from the shelf:
 *
 *  1. over a face with a hole near the pointer, the part goes ON the hole
 *     ({@link snapToHole});
 *  2. it sits flat on the face it is dropped on, whichever way that face
 *     points ({@link faceRpy});
 *  3. a printed part dropped on a servo is lined up by ITS OWN hole, so the
 *     shaft goes through the hole instead of through the part's corner
 *     ({@link shaftHole}, {@link shaftVisualOrigin}).
 *
 * Pure: arrays in, numbers out, no three.js, so all of it unit-tests.
 */
import { detectSnapCentres, type SnapCentre, type Vec3 } from './robot-holes'

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
]
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const tidy = (n: number): number => {
  const r = Math.round(n * 1e5) / 1e5
  return r === 0 ? 0 : r
}

type Mat3 = [Vec3, Vec3, Vec3]

/** The rotation (rows) that turns unit vector `from` on to `to` the short way. */
function rotationBetween(from: Vec3, to: Vec3): Mat3 {
  const u = unit(from)
  const v = unit(to)
  const c = dot(u, v)
  if (c > 1 - 1e-9) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  let k: Vec3
  let s: number
  if (c < -1 + 1e-9) {
    // Opposite: half a turn about anything square to `from`.
    k = unit(cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
    s = 0
  } else {
    const x = cross(u, v)
    s = Math.hypot(x[0], x[1], x[2])
    k = unit(x)
  }
  const t = 1 - c
  return [
    [c + k[0] * k[0] * t, k[0] * k[1] * t - k[2] * s, k[0] * k[2] * t + k[1] * s],
    [k[1] * k[0] * t + k[2] * s, c + k[1] * k[1] * t, k[1] * k[2] * t - k[0] * s],
    [k[2] * k[0] * t - k[1] * s, k[2] * k[1] * t + k[0] * s, c + k[2] * k[2] * t]
  ]
}

const apply = (m: Mat3, p: Vec3): Vec3 => [dot(m[0], p), dot(m[1], p), dot(m[2], p)]

/** A rotation as URDF roll, pitch, yaw (fixed axes: R = Rz·Ry·Rx). */
function toRpy(m: Mat3): Vec3 {
  const sp = Math.max(-1, Math.min(1, -m[2][0]))
  if (Math.abs(sp) > 1 - 1e-9) {
    // Looking straight along the pitch axis: roll and yaw are one turn, so
    // give it all to roll.
    return [tidy(Math.atan2(sp > 0 ? m[0][1] : -m[0][1], m[1][1])), tidy(Math.asin(sp)), 0]
  }
  return [tidy(Math.atan2(m[2][1], m[2][2])), tidy(Math.asin(sp)), tidy(Math.atan2(m[1][0], m[0][0]))]
}

/** The roll, pitch, yaw that turn `from` on to `to`. */
export function rpyBetween(from: Vec3, to: Vec3): Vec3 {
  return toRpy(rotationBetween(from, to))
}

/**
 * How a part must be turned to sit flat on a face: its own "up" (+z) along the
 * face's normal. `normal` is in the frame of the part it is dropped on. A face
 * that points up needs no turn at all.
 */
export function faceRpy(normal: Vec3): Vec3 {
  return rpyBetween([0, 0, 1], normal)
}

/**
 * The hole to snap to, if the pointer is close enough to one: inside the hole,
 * or within `reach` of its rim. Nearest wins. `null` leaves the part where the
 * pointer is. A round shape wider than `maxRadius` is a recess or a raised
 * ring, not a hole to fix something to: without the limit, anywhere inside a
 * big ring would pull the part to its middle.
 */
export function snapToHole(
  point: Vec3,
  centres: readonly SnapCentre[],
  reach = 0.004,
  maxRadius = 0.008
): SnapCentre | null {
  let best: SnapCentre | null = null
  let bestD = Infinity
  for (const c of centres) {
    if (c.kind !== 'hole' || c.radius > maxRadius) continue
    const d = Math.hypot(point[0] - c.p[0], point[1] - c.p[1], point[2] - c.p[2])
    if (d <= c.radius + reach && d < bestD) {
      best = c
      bestD = d
    }
  }
  return best
}

/** A hole a shaft could go through: where it is and which way it runs (metres). */
export interface ShaftHole {
  /** Centre of the hole on the face that sits against the servo. */
  centre: Vec3
  /** Unit direction the hole runs, pointing into the part from that face. */
  axis: Vec3
  radius: number
  /** Opens on both sides of the part. */
  through: boolean
}

/** Holes bigger than this are a window in the part, not somewhere a shaft goes. */
const MAX_SHAFT_RADIUS = 0.006

/**
 * Find the hole in a printed part that a servo shaft most likely goes through.
 *
 * Looks at the six outside faces of the part (its bounding box) for round
 * holes, prefers one that opens on both sides, then the widest (the shaft hole
 * is wider than the screw holes beside it), then the one furthest from the
 * middle (an arm is driven from its end). A guess: the joint panel's Offset
 * and Roll put it right when the guess is wrong.
 *
 * @param positions flat [x,y,z, …] vertices in the mesh's own units.
 * @param scale     mesh units → metres (0.001 for a millimetre STL).
 */
export function shaftHole(
  positions: ArrayLike<number>,
  index: ArrayLike<number> | null,
  scale = 1
): ShaftHole | null {
  const n = Math.floor(positions.length / 3)
  if (n < 3) return null
  const pos = new Float64Array(n * 3)
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < n * 3; i++) {
    const v = positions[i] * scale
    pos[i] = v
    const k = i % 3
    if (v < min[k]) min[k] = v
    if (v > max[k]) max[k] = v
  }
  const mid: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
  const found: (ShaftHole & { away: number })[] = []
  for (let k = 0; k < 3; k++) {
    const holesOn = (at: number, sign: number): SnapCentre[] => {
      const point: Vec3 = [mid[0], mid[1], mid[2]]
      point[k] = at
      const normal: Vec3 = [0, 0, 0]
      normal[k] = sign
      return detectSnapCentres(pos, index, { point, normal }).filter(
        (c) => c.kind === 'hole' && c.radius <= MAX_SHAFT_RADIUS
      )
    }
    const low = holesOn(min[k], -1)
    const high = holesOn(max[k], 1)
    const a = (k + 1) % 3
    const b = (k + 2) % 3
    const same = (p: SnapCentre, q: SnapCentre): boolean =>
      Math.hypot(p.p[a] - q.p[a], p.p[b] - q.p[b]) < 0.0005 &&
      Math.abs(p.radius - q.radius) < 0.25 * Math.max(p.radius, q.radius)
    const axis: Vec3 = [0, 0, 0]
    axis[k] = 1
    const away = (c: SnapCentre): number => Math.hypot(c.p[a] - mid[a], c.p[b] - mid[b])
    for (const h of low) {
      found.push({ centre: h.p, axis, radius: h.radius, through: high.some((o) => same(h, o)), away: away(h) })
    }
    // A hole that only opens on the far face: the part sits on that face.
    for (const h of high) {
      if (low.some((o) => same(h, o))) continue
      found.push({
        centre: h.p,
        axis: [-axis[0], -axis[1], -axis[2]],
        radius: h.radius,
        through: false,
        away: away(h)
      })
    }
  }
  if (found.length === 0) return null
  found.sort(
    (x, y) =>
      Number(y.through) - Number(x.through) ||
      (Math.abs(y.radius - x.radius) > 0.0002 ? y.radius - x.radius : y.away - x.away)
  )
  const { centre, axis, radius, through } = found[0]
  return { centre, axis, radius, through }
}

/**
 * Where a part's shape must sit in its own body so that `hole` is on the
 * shaft: the hole's centre at the body's origin (which the joint puts on the
 * shaft) and the hole running along `shaftAxis`. Goes in the body's
 * `<visual><origin>` as xyz (metres) and rpy.
 */
export function shaftVisualOrigin(hole: ShaftHole, shaftAxis: Vec3): { xyz: Vec3; rpy: Vec3 } {
  const r = rotationBetween(hole.axis, shaftAxis)
  const moved = apply(r, hole.centre)
  return { xyz: [tidy(-moved[0]), tidy(-moved[1]), tidy(-moved[2])], rpy: toRpy(r) }
}
