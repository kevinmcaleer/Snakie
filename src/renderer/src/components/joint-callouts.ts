/**
 * JOINT CALLOUTS — where the two part names of an open joint go.
 * =============================================================================
 *
 * Each name sits clear of the robot, joined to its part by a thin line. The 3-D
 * view draws a small picture of which part shows where (a {@link PartMask}); these
 * pure helpers read it to choose the spot a line ends on ({@link anchorCell}) and
 * the free space its label goes in ({@link placeLabel}). All sizes are CSS pixels.
 */
export interface Pt {
  x: number
  y: number
}
export interface Rect extends Pt {
  w: number
  h: number
}

/** What each cell of the mask shows. */
export const EMPTY = 0
export const OTHER = 1
export const MOVES = 2
export const STAYS = 3

/** A coarse picture of the view: row 0 is the top, one cell is `cell` px square. */
export interface PartMask {
  w: number
  h: number
  cell: number
  cells: Uint8Array
}

/** Space kept between a label and whatever is beside it. */
const GAP = 8
/** How deep inside its part an anchor should be, in cells: past this, deeper isn't better. */
const DEEP = 3

/** How many cells each `id` cell is from the nearest cell that isn't one (0 = not `id`). */
function depths(mask: PartMask, id: number): Uint16Array {
  const { w, h, cells } = mask
  const d = new Uint16Array(w * h)
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x])
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (cells[y * w + x] === id) d[y * w + x] = Math.min(at(x - 1, y), at(x, y - 1)) + 1
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--)
      if (d[y * w + x]) d[y * w + x] = Math.min(d[y * w + x], at(x + 1, y) + 1, at(x, y + 1) + 1)
  return d
}

/**
 * The cell a line should end on: well inside the part as it is seen, and near the
 * middle of what shows of it. `keep` (last time's cell) wins while it is still good,
 * so the line doesn't wander as the view turns. Null when none of the part shows.
 */
export function anchorCell(mask: PartMask, id: number, keep?: Pt | null): Pt | null {
  const d = depths(mask, id)
  let deepest = 0
  let n = 0
  let sx = 0
  let sy = 0
  for (let i = 0; i < d.length; i++) {
    if (!d[i]) continue
    deepest = Math.max(deepest, d[i])
    n++
    sx += i % mask.w
    sy += Math.floor(i / mask.w)
  }
  if (!n) return null
  const need = Math.min(deepest, DEEP)
  const inside = keep && keep.x >= 0 && keep.y >= 0 && keep.x < mask.w && keep.y < mask.h
  if (inside && d[keep.y * mask.w + keep.x] >= Math.min(need, 2)) return keep
  let best: Pt | null = null
  let bestD = Infinity
  for (let i = 0; i < d.length; i++) {
    if (d[i] < need) continue
    const x = i % mask.w
    const y = Math.floor(i / mask.w)
    const far = Math.hypot(x - sx / n, y - sy / n)
    if (far < bestD) {
      bestD = far
      best = { x, y }
    }
  }
  return best
}

/** Mark the cells under these rectangles (panels, tool rows) as not showing a part. */
export function coverMask(mask: PartMask, rects: readonly Rect[]): void {
  for (const r of rects) {
    const x1 = Math.min(mask.w, Math.ceil((r.x + r.w) / mask.cell))
    const y1 = Math.min(mask.h, Math.ceil((r.y + r.h) / mask.cell))
    for (let y = Math.max(0, Math.floor(r.y / mask.cell)); y < y1; y++)
      for (let x = Math.max(0, Math.floor(r.x / mask.cell)); x < x1; x++) mask.cells[y * mask.w + x] = OTHER
  }
}

export const overlaps = (a: Rect, b: Rect, gap = 0): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap

/** Where a line from `from` meets the label: the nearest point on its edge. */
export const labelEnd = (from: Pt, label: Rect): Pt => ({
  x: Math.max(label.x, Math.min(label.x + label.w, from.x)),
  y: Math.max(label.y, Math.min(label.y + label.h, from.y))
})

const side = (a: Pt, b: Pt, c: Pt): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
export const crosses = (a: Pt, b: Pt, c: Pt, d: Pt): boolean =>
  side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0

/** How much of the label lies on the robot: 0 none, 1 all. */
function covered(mask: PartMask, r: Rect): number {
  const x0 = Math.max(0, Math.floor((r.x - GAP) / mask.cell))
  const y0 = Math.max(0, Math.floor((r.y - GAP) / mask.cell))
  const x1 = Math.min(mask.w, Math.ceil((r.x + r.w + GAP) / mask.cell))
  const y1 = Math.min(mask.h, Math.ceil((r.y + r.h + GAP) / mask.cell))
  let on = 0
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (mask.cells[y * mask.w + x] !== EMPTY) on++
  return on / Math.max(1, (x1 - x0) * (y1 - y0))
}

export interface Callout {
  anchor: Pt
  label: Rect
}

/**
 * The label's place: the closest free space to its anchor, off the robot, the panels
 * and the other callout. When the robot fills the view, the least bad spot. `prev` is
 * its last offset from the anchor, kept unless somewhere else is clearly better.
 */
export function placeLabel(o: {
  anchor: Pt
  size: { w: number; h: number }
  mask: PartMask
  blocked: readonly Rect[]
  other?: Callout | null
  prev?: Pt | null
}): Rect {
  const { anchor, size, mask, blocked, other, prev } = o
  const W = mask.w * mask.cell
  const H = mask.h * mask.cell
  const cost = (r: Rect): number => {
    if (r.x < GAP || r.y < GAP || r.x + r.w > W - GAP || r.y + r.h > H - GAP) return Infinity
    const end = labelEnd(anchor, r)
    let c = Math.hypot(end.x - anchor.x, end.y - anchor.y)
    const on = covered(mask, r)
    if (on) c += 200 + 600 * on
    if (blocked.some((b) => overlaps(r, b, GAP))) c += 4000
    if (other) {
      if (overlaps(r, other.label, GAP)) c += 2000
      const otherEnd = labelEnd(other.anchor, other.label)
      if (crosses(anchor, end, other.anchor, otherEnd)) c += 400
      // Neither line may run through the other's name.
      const a = { x: other.label.x, y: other.label.y }
      const b = { x: a.x + other.label.w, y: a.y + other.label.h }
      if (crosses(anchor, end, a, b) || crosses(anchor, end, { x: a.x, y: b.y }, { x: b.x, y: a.y })) c += 400
      const p = { x: r.x + r.w, y: r.y + r.h }
      if (crosses(other.anchor, otherEnd, r, p) || crosses(other.anchor, otherEnd, { x: r.x, y: p.y }, { x: p.x, y: r.y }))
        c += 400
    }
    return c
  }
  const rect = (cx: number, cy: number): Rect => ({ x: cx - size.w / 2, y: cy - size.h / 2, ...size })
  let best = rect(
    Math.max(size.w / 2 + GAP, Math.min(W - size.w / 2 - GAP, anchor.x)),
    Math.max(size.h / 2 + GAP, Math.min(H - size.h / 2 - GAP, anchor.y - 48))
  )
  let bestCost = cost(best)
  if (prev) {
    const kept = rect(anchor.x + prev.x, anchor.y + prev.y)
    const c = cost(kept) - 40
    if (c < bestCost) {
      best = kept
      bestCost = c
    }
  }
  const reach = Math.hypot(W, H)
  for (let r = 40; r < reach && r < bestCost + size.w; r += 16) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2
      // Measured from the label's edge, so a wide name isn't sent further sideways.
      const at = rect(anchor.x + Math.sin(a) * (r + size.w / 2), anchor.y - Math.cos(a) * (r + size.h / 2))
      const c = cost(at)
      if (c < bestCost) {
        best = at
        bestCost = c
      }
    }
  }
  return best
}
