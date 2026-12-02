/**
 * The small-screen pull-up sheet's three resting heights, and which one a drag
 * lands on. Sizes are the sheet's share of the editor + sheet column, in
 * percent — the unit the resizable panel group speaks.
 *
 *   top   the sheet nearly fills the column; the editor keeps a strip so you
 *         can still see where you are.
 *   mid   roughly half and half.
 *   min   just the sheet's own bar: the grip and the Console / Board /
 *         Instruments tab names, sitting on the bottom edge.
 */

/** Height of the sheet's bar (5px inset + 54px bar) plus the gap under it. */
export const SHEET_BAR_PX = 64
/** How far the wide sheet's rounded top reaches over the code (WideSheet). */
export const WIDE_SHEET_OVERLAP_PX = 16
export const SHEET_MID = 45
export const SHEET_TOP = 78
/** How far towards the next stop (as a share of the gap) a flick must carry the
 *  sheet for it to go on there rather than spring back. Small, so a short
 *  deliberate flick is enough. */
export const SHEET_THROW = 0.1
/** Movement (px) below which a press on the bar is a tap, not a drag. */
export const SHEET_DRAG_SLOP = 6

export type SheetSnaps = readonly [min: number, mid: number, top: number]

/** The three stops for a column `columnPx` tall. `min` is a pixel height, so its
 *  percentage depends on the column: ~8% on a phone upright, ~22% on its side. */
export function sheetSnaps(columnPx: number, barPx: number = SHEET_BAR_PX): SheetSnaps {
  const min = columnPx > 0 ? Math.min(SHEET_MID - 10, (barPx / columnPx) * 100) : 10
  return [min, SHEET_MID, SHEET_TOP]
}

/** The bar's real height plus its inset and gap — taller than SHEET_BAR_PX
 *  while a lesson's Back / Next row sits in it (#1416). */
export function sheetBarPx(): number {
  if (typeof document === 'undefined') return SHEET_BAR_PX
  // Wide screens: the console sheet's own bar, from the panel's edge (the
  // sheet's rounded top reaches WIDE_SHEET_OVERLAP above it) to the bottom of
  // its header. It is ~80px, not 64: measuring the phone's bar here made a
  // folded desktop sheet read as open, so Run and the tabs never raised it.
  const wide = document.querySelector('.wsheet')
  const head = wide?.querySelector('.panel-header')
  if (wide && head) {
    const h = head.getBoundingClientRect().bottom - wide.getBoundingClientRect().top
    if (h > 0) return Math.max(SHEET_BAR_PX, h - WIDE_SHEET_OVERLAP_PX + 4)
  }
  const bar = document.querySelector('.csheet__bar')
  const h = bar ? bar.getBoundingClientRect().height + 10 : 0
  return Math.max(SHEET_BAR_PX, h)
}

/** The sheet's size for a finger at `clientY`, given where on the bar it took
 *  hold (`grabOffsetPx` below the sheet's top edge). Clamped to min…top. */
export function sheetSizeAt(
  clientY: number,
  grabOffsetPx: number,
  column: { top: number; height: number },
  snaps: SheetSnaps
): number {
  if (column.height <= 0) return snaps[1]
  const sheetTop = clientY - grabOffsetPx
  const pct = ((column.top + column.height - sheetTop) / column.height) * 100
  return Math.max(snaps[0], Math.min(snaps[2], pct))
}

const nearestSnap = (size: number, snaps: SheetSnaps): number =>
  snaps.reduce((best, s) => (Math.abs(s - size) < Math.abs(best - size) ? s : best))

/** Where a released drag settles: the stop nearest to where the sheet was let
 *  go. A short flick would never get nearer to another stop than the one it
 *  started at (`from`), so when the nearest stop is still that one, a sheet that
 *  travelled a little way (`dyPx` < 0 is upward) goes on to the next stop in
 *  that direction instead of springing back. */
export function sheetSnapTarget(
  size: number,
  dyPx: number,
  snaps: SheetSnaps,
  from: number = size
): number {
  const nearest = nearestSnap(size, snaps)
  if (Math.abs(dyPx) <= SHEET_DRAG_SLOP || nearest !== nearestSnap(from, snaps)) return nearest
  const next = snaps[snaps.indexOf(nearest) + (dyPx < 0 ? 1 : -1)]
  if (next === undefined) return nearest
  return Math.abs(size - from) >= Math.abs(next - nearest) * SHEET_THROW ? next : nearest
}

/** How close (px) a released sheet must be to a stop to be drawn onto it. */
export const SHEET_PULL_PX = 40

/**
 * Where a released DRAG rests (Kev, 2026-12-02): anywhere the sheet was let go,
 * between min and top, except that near a stop it is drawn gently onto it.
 * Dragging is freeform; the stops are magnets, not the only places to stop.
 * Tapping the grip still steps between the stops ({@link nextSheetSnap}).
 */
export function sheetRestAt(size: number, snaps: SheetSnaps, columnPx: number): number {
  const clamped = Math.max(snaps[0], Math.min(snaps[2], size))
  const pull = columnPx > 0 ? (SHEET_PULL_PX / columnPx) * 100 : 5
  const nearest = nearestSnap(clamped, snaps)
  return Math.abs(nearest - clamped) <= pull ? nearest : clamped
}

/** Tapping the grip steps the sheet up to the next stop above where it is
 *  (from anywhere a drag left it), and from the top back to min. */
export function nextSheetSnap(size: number, snaps: SheetSnaps): number {
  return snaps.find((s) => s > size + 2) ?? snaps[0]
}

/** Is the sheet resting at (or within a hair of) its minimised stop? */
export function isSheetMin(size: number, snaps: SheetSnaps): boolean {
  return size <= snaps[0] + 2
}

/** How much of the console (px) may show above the bar and still count as
 *  folded: a freeform drag can leave it a sliver above its bar stop. */
export const SHEET_FOLDED_SLACK_PX = 48

/** Is the sheet folded, showing little more than its bar? Used to decide when
 *  a Run's output or a tab pick should raise it. */
export function isSheetFolded(size: number, snaps: SheetSnaps, columnPx: number): boolean {
  if (columnPx <= 0) return isSheetMin(size, snaps)
  return ((size - snaps[0]) / 100) * columnPx <= SHEET_FOLDED_SLACK_PX
}
