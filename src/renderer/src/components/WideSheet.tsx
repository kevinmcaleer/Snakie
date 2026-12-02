import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  SHEET_DRAG_SLOP,
  nextSheetSnap,
  sheetSizeAt,
  sheetRestAt,
  sheetSnaps
} from './sheet-snap'
import './WideSheet.css'

/** How far the sheet's rounded top reaches up over the code (px). */
export const WIDE_SHEET_OVERLAP = 16

/**
 * The wide-screen console as a pull-up sheet (Kev, 2026-12-01): the console's
 * card gets the phone sheet's dark rounded top and grip, reaches a little way up
 * over the code, and rests at the phone's three stops (just its bar, the middle,
 * the top). Drag the bar to move it; it settles on the nearest stop. Tap the
 * grip to step through them. The code above keeps its own scroll, so its last
 * line is always reachable, and the floating board stays above the sheet.
 *
 * Sizes are the sheet's share of the editor + console column, as on the phone
 * (sheet-snap.ts); `onSize` sets them on the resizable group, which remembers
 * them per workspace.
 */
export function WideSheet({
  children,
  size,
  onSize
}: {
  children: ReactNode
  /** The sheet's current share of the column (%). */
  size: () => number
  onSize: (size: number, settle: boolean) => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{
    id: number
    y0: number
    grab: number
    column: { top: number; height: number }
    moved: boolean
    size: number
    from: number
  } | null>(null)
  const draggedAt = useRef(0)

  /** The bar: from the sheet's top edge to the bottom of its header. */
  const barPx = (): number => {
    const el = ref.current
    const head = el?.querySelector('.panel-header')
    if (!el || !head) return 64
    return head.getBoundingClientRect().bottom - el.getBoundingClientRect().top - WIDE_SHEET_OVERLAP + 4
  }
  const column = (): DOMRect | undefined =>
    ref.current?.closest('.shell__vgroup')?.getBoundingClientRect()
  const snaps = (h: number): ReturnType<typeof sheetSnaps> => sheetSnaps(h, barPx())

  const onDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const t = e.target as HTMLElement
    // Only the bar moves the sheet, and its own controls stay controls.
    if (!t.closest('.panel-header, .wsheet__grip')) return
    if (t.closest('button:not(.wsheet__grip), select, input, label, a')) return
    const col = column()
    const top = ref.current?.getBoundingClientRect().top
    if (!col || top === undefined) return
    drag.current = {
      id: e.pointerId,
      y0: e.clientY,
      // Where on the sheet it was taken, measured from the panel's top edge.
      grab: e.clientY - top - WIDE_SHEET_OVERLAP,
      column: { top: col.top, height: col.height },
      moved: false,
      size: 0,
      from: size()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }
  // Moves and the release are followed on the WINDOW from the press on, so a
  // quick flick that leaves the bar in one mouse event still drags (the sheet
  // at its bar is only ~80px tall). No pointer capture, so a tap on the grip
  // stays a click on the grip.
  const onMove = (e: PointerEvent): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (!d.moved) {
      if (Math.abs(e.clientY - d.y0) < SHEET_DRAG_SLOP) return
      d.moved = true
    }
    e.preventDefault()
    d.size = sheetSizeAt(e.clientY, d.grab, d.column, snaps(d.column.height))
    onSize(d.size, false)
  }
  const onUp = (e: PointerEvent): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    if (!d.moved) return
    draggedAt.current = Date.now()
    onSize(sheetRestAt(d.size, snaps(d.column.height), d.column.height), true)
  }
  const step = (): void => {
    const col = column()
    if (col) onSize(nextSheetSnap(size(), snaps(col.height)), true)
  }

  return (
    <div
      ref={ref}
      className="wsheet"
      onPointerDown={onDown}
      onClickCapture={(e) => {
        // A drag that ends over a tab is not a click on it.
        if (Date.now() - draggedAt.current < 400) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      <button
        type="button"
        className="wsheet__grip"
        onClick={step}
        title="Drag to resize, or click to step between the bar, half and full"
        aria-label="Resize the console"
      >
        <span aria-hidden="true" />
      </button>
      {children}
    </div>
  )
}
