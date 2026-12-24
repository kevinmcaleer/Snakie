/**
 * The maths behind the photo crop frame: a rectangle on the photo, in fractions
 * of the photo (0..1), that the author drags by its sides, corners or middle.
 * Pure, so the frame component stays thin and this is unit-tested.
 */

export interface CropRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export type CropHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move'

export const FULL_CROP: CropRect = { x0: 0, y0: 0, x1: 1, y1: 1 }
/** The smallest crop, as a fraction of the photo's side. */
export const MIN_CROP = 0.05

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Is the rectangle the whole photo (so applying it changes nothing)? */
export function isFullCrop(r: CropRect): boolean {
  return r.x0 <= 0.001 && r.y0 <= 0.001 && r.x1 >= 0.999 && r.y1 >= 0.999
}

/**
 * The rectangle after its `handle` moved by (dx, dy), both fractions of the
 * photo. A side never crosses the opposite one or leaves the photo; moving the
 * whole frame keeps its size.
 */
export function dragCrop(r: CropRect, handle: CropHandle, dx: number, dy: number, min = MIN_CROP): CropRect {
  if (handle === 'move') {
    const w = r.x1 - r.x0
    const h = r.y1 - r.y0
    const x0 = clamp(r.x0 + dx, 0, 1 - w)
    const y0 = clamp(r.y0 + dy, 0, 1 - h)
    return { x0, y0, x1: x0 + w, y1: y0 + h }
  }
  const out = { ...r }
  if (handle.includes('w')) out.x0 = clamp(r.x0 + dx, 0, r.x1 - min)
  if (handle.includes('e')) out.x1 = clamp(r.x1 + dx, r.x0 + min, 1)
  if (handle.includes('n')) out.y0 = clamp(r.y0 + dy, 0, r.y1 - min)
  if (handle.includes('s')) out.y1 = clamp(r.y1 + dy, r.y0 + min, 1)
  return out
}

/** The pixels a crop keeps in a `w` x `h` photo (at least one pixel each way). */
export function cropPixelRect(r: CropRect, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const x = clamp(Math.round(r.x0 * w), 0, Math.max(0, w - 1))
  const y = clamp(Math.round(r.y0 * h), 0, Math.max(0, h - 1))
  return {
    x,
    y,
    w: clamp(Math.round((r.x1 - r.x0) * w), 1, w - x),
    h: clamp(Math.round((r.y1 - r.y0) * h), 1, h - y)
  }
}

/**
 * Where a point on the board goes when the crop changes. `p` is a fraction of
 * the board made by the `from` crop; the result is the same spot on the photo
 * as a fraction of the board made by the `to` crop, kept on the board.
 */
export function recropPoint(p: { x: number; y: number }, from: CropRect, to: CropRect): { x: number; y: number } {
  const px = from.x0 + p.x * (from.x1 - from.x0)
  const py = from.y0 + p.y * (from.y1 - from.y0)
  return {
    x: clamp((px - to.x0) / (to.x1 - to.x0 || 1), 0, 1),
    y: clamp((py - to.y0) / (to.y1 - to.y0 || 1), 0, 1)
  }
}

/** Where a `w` x `h` picture sits when fitted inside a box with a margin. */
export function fitInside(
  w: number,
  h: number,
  boxW: number,
  boxH: number,
  margin: number
): { x: number; y: number; w: number; h: number } {
  const availW = Math.max(1, boxW - margin * 2)
  const availH = Math.max(1, boxH - margin * 2)
  const k = w > 0 && h > 0 ? Math.min(availW / w, availH / h) : 1
  const fw = Math.max(1, w * k)
  const fh = Math.max(1, h * k)
  return { x: (boxW - fw) / 2, y: (boxH - fh) / 2, w: fw, h: fh }
}
