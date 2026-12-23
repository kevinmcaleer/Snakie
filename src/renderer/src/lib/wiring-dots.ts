/**
 * How big to draw the connection dots on a breadboard body.
 *
 * Bodies are drawn to real scale (3.7 px/mm), so a 2.54 mm header puts its pins
 * 9.4 units apart: a fixed 10-unit dot overlapped its neighbours all the way
 * down the row. Each dot is sized from the gap to its NEAREST neighbour instead,
 * so any pitch, down to a 1 mm connector, keeps clear space between dots.
 */

/** Largest dot, for pins with plenty of room around them. */
export const MAX_DOT_R = 5
/** Smallest dot, so one stays visible however tight the footprint. */
const MIN_DOT_R = 1
/** Dot radius as a share of the gap to the nearest pin. Under 0.5 leaves space;
 *  this leaves enough for the outline too. */
const DOT_PITCH_SHARE = 0.4
/** Outline width as a share of the radius, so a small dot isn't all outline. */
export const DOT_STROKE_SHARE = 0.2
/** Pins closer than this are the same spot (e.g. one pad on two faces). */
const SAME_SPOT = 0.5

/** The radius for each point, in the same order and units as `points`. */
export function dotRadii(points: readonly { x: number; y: number }[]): number[] {
  return points.map((p, i) => {
    let nearest = Infinity
    points.forEach((q, j) => {
      if (i === j) return
      const d = Math.hypot(p.x - q.x, p.y - q.y)
      if (d >= SAME_SPOT && d < nearest) nearest = d
    })
    return Math.max(MIN_DOT_R, Math.min(MAX_DOT_R, nearest * DOT_PITCH_SHARE))
  })
}
