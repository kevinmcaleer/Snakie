/**
 * SEPARATE BODIES IN ONE STL (Build workspace). The pure half.
 *
 * A print plate is often saved as ONE file: every part of the robot laid out
 * side by side. Brought into Build as it is, that is a single body, so none of
 * its parts can be moved or joined on their own. This finds the separate
 * bodies in a triangle soup and writes each back out as its own STL.
 *
 * Two triangles are the same body when they share a corner. Bodies whose
 * boxes overlap are then kept together, so a screw modelled in its hole, or
 * raised lettering saved as its own shell, stays with the part it sits on
 * instead of becoming a loose crumb. No three.js here, so it is cheap to test.
 */

export interface StlBody {
  /** The triangles of this body, as indices into the soup (triangle n is
   *  vertices 3n, 3n+1, 3n+2). */
  tris: number[]
  min: [number, number, number]
  max: [number, number, number]
}

/** More bodies than this and the file is a mesh of loose shells, not a plate
 *  of parts: it stays one piece. */
export const MAX_BODIES = 60

function finder(n: number): { find: (x: number) => number; join: (a: number, b: number) => void } {
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  return {
    find,
    join: (a, b) => {
      const ra = find(a)
      const rb = find(b)
      if (ra !== rb) parent[rb] = ra
    }
  }
}

/**
 * The separate bodies in a triangle soup, biggest first. `positions` is xyz
 * per vertex; with no `index`, every three vertices are a triangle (what an
 * STL loads as). One body, or more than {@link MAX_BODIES}, comes back as a
 * single body holding everything. Pure.
 */
export function findBodies(
  positions: ArrayLike<number>,
  index?: ArrayLike<number> | null
): StlBody[] {
  const corner = (i: number): number => (index ? index[i] : i)
  const triCount = Math.floor((index ? index.length : positions.length / 3) / 3)
  if (triCount === 0) return []
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < triCount * 3; i++) {
    const v = corner(i) * 3
    for (let a = 0; a < 3; a++) {
      const p = positions[v + a]
      if (p < lo[a]) lo[a] = p
      if (p > hi[a]) hi[a] = p
    }
  }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1
  // Corners closer than this are the same corner (an STL repeats every one).
  const grid = span * 1e-5
  const seen = new Map<string, number>()
  const weld = new Int32Array(triCount * 3)
  for (let i = 0; i < triCount * 3; i++) {
    const v = corner(i) * 3
    const key =
      Math.round((positions[v] - lo[0]) / grid) +
      ',' +
      Math.round((positions[v + 1] - lo[1]) / grid) +
      ',' +
      Math.round((positions[v + 2] - lo[2]) / grid)
    let id = seen.get(key)
    if (id === undefined) {
      id = seen.size
      seen.set(key, id)
    }
    weld[i] = id
  }
  const shells = finder(seen.size)
  for (let t = 0; t < triCount; t++) {
    shells.join(weld[t * 3], weld[t * 3 + 1])
    shells.join(weld[t * 3], weld[t * 3 + 2])
  }
  const byRoot = new Map<number, StlBody>()
  for (let t = 0; t < triCount; t++) {
    const root = shells.find(weld[t * 3])
    let body = byRoot.get(root)
    if (!body) {
      body = { tris: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
      byRoot.set(root, body)
    }
    body.tris.push(t)
    for (let c = 0; c < 3; c++) {
      const v = corner(t * 3 + c) * 3
      for (let a = 0; a < 3; a++) {
        const p = positions[v + a]
        if (p < body.min[a]) body.min[a] = p
        if (p > body.max[a]) body.max[a] = p
      }
    }
  }
  let bodies = [...byRoot.values()]
  const whole = (): StlBody[] => [
    {
      tris: Array.from({ length: triCount }, (_, t) => t),
      min: lo as [number, number, number],
      max: hi as [number, number, number]
    }
  ]
  // Thousands of shells is a scan or a sculpt, not parts: don't try to pair them.
  if (bodies.length > 2000) return whole()
  // Keep shells whose boxes overlap together, until nothing more joins.
  for (let again = true; again && bodies.length > 1; ) {
    again = false
    const groups = finder(bodies.length)
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i]
        const b = bodies[j]
        if (
          a.min[0] < b.max[0] && b.min[0] < a.max[0] &&
          a.min[1] < b.max[1] && b.min[1] < a.max[1] &&
          a.min[2] < b.max[2] && b.min[2] < a.max[2] &&
          groups.find(i) !== groups.find(j)
        ) {
          groups.join(i, j)
          again = true
        }
      }
    }
    if (!again) break
    const merged = new Map<number, StlBody>()
    bodies.forEach((b, i) => {
      const root = groups.find(i)
      const into = merged.get(root)
      if (!into) {
        merged.set(root, { tris: [...b.tris], min: [...b.min], max: [...b.max] })
        return
      }
      for (const t of b.tris) into.tris.push(t)
      for (let a = 0; a < 3; a++) {
        into.min[a] = Math.min(into.min[a], b.min[a])
        into.max[a] = Math.max(into.max[a], b.max[a])
      }
    })
    bodies = [...merged.values()]
  }
  if (bodies.length > MAX_BODIES) return whole()
  const volume = (b: StlBody): number =>
    (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2])
  for (const b of bodies) b.tris.sort((x, y) => x - y)
  return bodies.sort((a, b) => volume(b) - volume(a) || a.tris[0] - b.tris[0])
}

/** One body of the soup as a binary STL, in the file's own units and place. Pure. */
export function bodyToStl(
  positions: ArrayLike<number>,
  index: ArrayLike<number> | null | undefined,
  tris: readonly number[]
): Uint8Array {
  const out = new Uint8Array(84 + tris.length * 50)
  const view = new DataView(out.buffer)
  const head = 'Snakie: one part of a larger file'
  for (let i = 0; i < head.length; i++) out[i] = head.charCodeAt(i)
  view.setUint32(80, tris.length, true)
  let at = 84
  const p = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (const t of tris) {
    for (let c = 0; c < 3; c++) {
      const v = (index ? index[t * 3 + c] : t * 3 + c) * 3
      p[c * 3] = positions[v]
      p[c * 3 + 1] = positions[v + 1]
      p[c * 3 + 2] = positions[v + 2]
    }
    const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2]
    const vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    view.setFloat32(at, nx, true)
    view.setFloat32(at + 4, ny, true)
    view.setFloat32(at + 8, nz, true)
    for (let k = 0; k < 9; k++) view.setFloat32(at + 12 + k * 4, p[k], true)
    at += 50
  }
  return out
}

/** `pico-duck.stl` with 3 bodies gives `pico-duck-1.stl` … `-3.stl`, skipping
 *  names already taken (`taken`, lower case). Pure. */
export function bodyFileNames(file: string, count: number, taken: ReadonlySet<string>): string[] {
  const base = file.replace(/\.stl$/i, '')
  const names: string[] = []
  for (let n = 1; names.length < count; n++) {
    const name = `${base}-${n}.stl`
    if (!taken.has(name.toLowerCase())) names.push(name)
  }
  return names
}

/**
 * Where to put a shape in its body so the body's own origin is the middle of
 * the shape's underside: the shape then lands where it is dropped and rests on
 * the surface, wherever its file put it (a print plate's parts are all a long
 * way from the file's corner). `scale` is file units to metres. Pure.
 */
export function restingOrigin(
  min: readonly number[],
  max: readonly number[],
  scale: number
): [number, number, number] {
  const r = (v: number): number => Math.round(v * 1e6) / 1e6 || 0
  return [r((-(min[0] + max[0]) / 2) * scale), r((-(min[1] + max[1]) / 2) * scale), r(-min[2] * scale)]
}
