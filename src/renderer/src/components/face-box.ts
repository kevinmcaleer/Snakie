/**
 * THE BOX AROUND A FACE — PURE, unit-tested. Hole centres and edges only exist
 * where a part has material, so two shapes that should meet at, say, the bottom
 * middle had nothing to pick when that spot is open: the front of a hollow head is
 * an arch with nothing between its feet. The box drawn around the face always has
 * a middle, four sides and four corners, wherever the outline curves or stops, and
 * two faces of the same size have them in the same places.
 */
import type { Vec3 } from './robot-holes'

/** The face's box: its middle, plus the half-extents along its two directions. */
export interface FaceBox {
  centre: Vec3
  /** From the middle to the side each is named after (`right`/`front`, `top`). */
  u: Vec3
  v: Vec3
  uNames: [string, string]
  vNames: [string, string]
}

/** What the view's own directions look like in the mesh's frame (unit vectors). */
export interface ViewAxes {
  up: Vec3
  right: Vec3
  front: Vec3
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
]
const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))

/**
 * The two directions the box is squared up to. They follow the part's own axes, so
 * a tilted part still gets a snug box, but are named for the way it sits in the
 * view, in the view cube's words.
 */
function boxAxes(
  n: Vec3,
  view: ViewAxes
): { u: Vec3; v: Vec3; uNames: [string, string]; vNames: [string, string] } {
  const flat = Math.abs(dot(n, view.up)) > 0.9 // faces up or down: nothing on it is "top"
  const want = flat ? view.front : view.up
  let v: Vec3 = want
  let best = -1
  for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) {
    const inPlane = sub(axis, scale(n, dot(axis, n)))
    if (Math.hypot(...inPlane) < 0.5) continue // points out of the face
    const a = unit(inPlane)
    const along = dot(a, want)
    if (Math.abs(along) > best + 1e-6) {
      best = Math.abs(along)
      v = along < 0 ? scale(a, -1) : a
    }
  }
  let u = unit(cross(v, n))
  const sideways = flat || Math.abs(dot(u, view.right)) >= Math.abs(dot(u, view.front))
  if (dot(u, sideways ? view.right : view.front) < 0) u = scale(u, -1)
  return {
    u,
    v,
    uNames: sideways ? ['right', 'left'] : ['front', 'back'],
    vNames: flat ? ['front', 'back'] : ['top', 'bottom']
  }
}

/**
 * The box around the flat face that triangle `tri` belongs to, or null when the
 * face is too thin to have a useful one (`minSize`, the facets of a curved wall).
 *
 * Only the touched face counts, not everything level with it, so the tops of four
 * separate posts are four boxes. Pieces whose boxes touch are taken as one: meshes
 * often have a face cut into parts that don't share vertices.
 */
export function faceBox(
  positions: ArrayLike<number>,
  index: ArrayLike<number> | null,
  tri: number,
  normal: Vec3,
  view: ViewAxes,
  opts: { planeEps: number; minSize: number }
): FaceBox | null {
  const n = unit(normal)
  const { u, v, uNames, vNames } = boxAxes(n, view)
  const triCount = Math.floor((index ? index.length : positions.length / 3) / 3)
  if (tri < 0 || tri >= triCount) return null
  const vert = (t: number, k: number): Vec3 => {
    const i = index ? index[t * 3 + k] : t * 3 + k
    return [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
  }
  const level = dot(vert(tri, 0), n)

  // Each level triangle as a [u0, u1, v0, v1] rectangle.
  type Rect = [number, number, number, number]
  const rectOf = (t: number): Rect | null => {
    const p = [vert(t, 0), vert(t, 1), vert(t, 2)]
    if (p.some((q) => Math.abs(dot(q, n) - level) > opts.planeEps)) return null
    const c = cross(sub(p[1], p[0]), sub(p[2], p[0]))
    if (t !== tri && dot(unit(c), n) < 0.98) return null
    const us = p.map((q) => dot(q, u))
    const vs = p.map((q) => dot(q, v))
    return [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)]
  }
  const box = rectOf(tri)
  if (!box) return null
  let rest: Rect[] = []
  for (let t = 0; t < triCount; t++) {
    const r = t === tri ? null : rectOf(t)
    if (r) rest.push(r)
  }
  // Grow over everything that touches, until nothing more does.
  const e = opts.planeEps
  for (let grew = true; grew; ) {
    grew = false
    const apart: Rect[] = []
    for (const r of rest) {
      if (r[0] > box[1] + e || r[1] < box[0] - e || r[2] > box[3] + e || r[3] < box[2] - e) {
        apart.push(r)
        continue
      }
      box[0] = Math.min(box[0], r[0])
      box[1] = Math.max(box[1], r[1])
      box[2] = Math.min(box[2], r[2])
      box[3] = Math.max(box[3], r[3])
      grew = true
    }
    rest = apart
  }
  const hu = (box[1] - box[0]) / 2
  const hv = (box[3] - box[2]) / 2
  if (hu * 2 < opts.minSize || hv * 2 < opts.minSize) return null
  const centre = add(add(scale(u, box[0] + hu), scale(v, box[2] + hv)), scale(n, level))
  return { centre, u: scale(u, hu), v: scale(v, hv), uNames, vNames }
}

/** The box's nine points: the middle, then the sides, then the corners. The role
 *  names the spot (`box:bottom`, `box:bottom-left`) and is what a joint remembers. */
export function faceBoxPoints(box: FaceBox): { p: Vec3; role: string }[] {
  const at = (su: number, sv: number): Vec3 => add(box.centre, add(scale(box.u, su), scale(box.v, sv)))
  const [right, left] = box.uNames
  const [top, bottom] = box.vNames
  return [
    { p: at(0, 0), role: 'box:middle' },
    { p: at(0, 1), role: `box:${top}` },
    { p: at(0, -1), role: `box:${bottom}` },
    { p: at(1, 0), role: `box:${right}` },
    { p: at(-1, 0), role: `box:${left}` },
    { p: at(1, 1), role: `box:${top}-${right}` },
    { p: at(-1, 1), role: `box:${top}-${left}` },
    { p: at(1, -1), role: `box:${bottom}-${right}` },
    { p: at(-1, -1), role: `box:${bottom}-${left}` }
  ]
}

export const isBoxRole = (role: string): boolean => role.startsWith('box:')

/** `box:bottom` → "bottom middle"; null for any other kind of point. */
export function boxRoleLabel(role: string): string | null {
  if (!isBoxRole(role)) return null
  const spot = role.slice(4)
  if (spot === 'middle') return 'middle of the face'
  return spot.includes('-') ? `${spot.replace('-', ' ')} corner` : `${spot} middle`
}

/**
 * A face's box points merged with the points found on its material. Where two land
 * on the same spot a hole keeps its own name; anything else takes the box's, which
 * says where it is. The outline's average is dropped: on a curved or open outline
 * it sits off centre, right beside the true middle.
 */
export function withBoxPoints<T extends { p: Vec3; radius: number; kind: string }>(
  found: readonly T[],
  box: FaceBox | null,
  same: number
): { p: Vec3; role: string }[] {
  const plain = found.map((c) => ({ p: c.p, role: c.kind as string }))
  if (!box) return plain
  let outer = -1
  found.forEach((c, i) => {
    if (c.kind === 'outline' && (outer < 0 || c.radius > found[outer].radius)) outer = i
  })
  const near = (a: Vec3, b: Vec3): boolean => Math.hypot(...sub(a, b)) <= same
  const spots = faceBoxPoints(box)
  const holes = plain.filter((s) => s.role === 'hole')
  const rest = plain.filter((s, i) => i !== outer && s.role !== 'hole' && !spots.some((b) => near(b.p, s.p)))
  return [...holes, ...spots.filter((b) => !holes.some((h) => near(h.p, b.p))), ...rest]
}
