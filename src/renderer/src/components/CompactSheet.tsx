import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { SHEET_DRAG_SLOP, sheetBarPx, sheetRestAt, sheetSizeAt, sheetSnaps } from './sheet-snap'
import { VirtualBadgeWhenVirtual } from './VirtualBadge'
import { CONSOLE_POPOUT_EVENT } from './ShellPanel'
import { AiBarSlot } from './AiBarSlot'
import { ConsoleTabBadge } from './ConsoleTabBadge'
import './CompactSheet.css'

/** The pull-up sheet's tabs on small screens. `lesson` (#1416) is there only
 *  while a lesson is open. */
export type SheetTab = 'lesson' | 'console' | 'board' | 'instruments' | 'ai'

const TABS: { id: SheetTab; label: string }[] = [
  { id: 'lesson', label: 'Lesson' },
  { id: 'console', label: 'Console' },
  { id: 'board', label: 'Board' },
  { id: 'instruments', label: 'Instruments' },
  // Ask AI (#1407): the chat shows in the console's place, like Console.
  { id: 'ai', label: 'AI' }
]

/**
 * COMPACT SHEET (small-screen layout C) — the chrome that turns the console
 * panel into a pull-up sheet on small laptops, tablets and phones: a bar you can
 * drag up and down — it settles at the top, the middle, or minimised to just
 * the bar — and Console / Board / Instruments tabs. Tapping the grip steps
 * through the same three stops. The console itself (ShellPanel) stays mounted underneath so
 * its terminal keeps its scrollback; Board and Instruments render on top of it.
 */
export function CompactSheet({
  tab,
  onTab,
  onGrip,
  onSize,
  board,
  instruments,
  lesson,
  lessonNav,
  chips,
  ai = false
}: {
  tab: SheetTab
  onTab: (tab: SheetTab) => void
  /** Step the sheet to its next stop (min → middle → top → min). */
  onGrip: () => void
  /** Set the sheet's size (percent of the editor + sheet column). `settle` is
   *  true for the final, snapped size when the finger lifts. */
  onSize: (size: number, settle: boolean) => void
  board: ReactNode
  instruments: ReactNode
  /** The open lesson (#1416); absent ⇒ no Lesson tab. */
  lesson?: ReactNode
  /** Back / Next for the lesson, in the bar so they show at every stop. */
  lessonNav?: ReactNode
  /** Live instrument chips. They stand where the Instruments tab was, and
   *  pressing one shows the instruments pane. */
  chips?: ReactNode
  /** Whether the Ask AI tab is there (AI isn't hidden). */
  ai?: boolean
}): JSX.Element {
  // Dragging the bar. The press may land on a tab: it only becomes a drag once
  // the finger has moved, and then the click that follows is swallowed, so a
  // tab is never switched by the end of a drag.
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
  const onDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const bar = e.currentTarget
    const col = bar.closest('.shell__vgroup')?.getBoundingClientRect()
    if (!col) return
    // Taps on the lesson's Back / Next are buttons, not a drag of the sheet.
    if ((e.target as HTMLElement).closest?.('.lsn-nav button')) return
    drag.current = {
      id: e.pointerId,
      y0: e.clientY,
      // Hold the sheet where it was taken: the bar sits 5px below the sheet's top.
      grab: e.clientY - bar.getBoundingClientRect().top + 5,
      column: { top: col.top, height: col.height },
      moved: false,
      size: 0,
      from: 0
    }
  }
  const onMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (!d.moved) {
      if (Math.abs(e.clientY - d.y0) < SHEET_DRAG_SLOP) return
      d.moved = true
      // Where the sheet stood when the drag began (the finger has barely moved).
      d.from = ((d.column.top + d.column.height - (d.y0 - d.grab)) / d.column.height) * 100
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    d.size = sheetSizeAt(e.clientY, d.grab, d.column, sheetSnaps(d.column.height, sheetBarPx()))
    onSize(d.size, false)
  }
  const onUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (!d.moved) return
    draggedAt.current = Date.now()
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    onSize(sheetRestAt(d.size, sheetSnaps(d.column.height, sheetBarPx()), d.column.height), true)
  }
  return (
    <>
      <div
        className={`csheet__bar${tab === 'lesson' && lesson ? ' csheet__bar--lesson' : ''}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onClickCapture={(e) => {
          if (Date.now() - draggedAt.current < 400) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      >
        <button
          type="button"
          className="csheet__grip"
          onClick={onGrip}
          title="Drag to resize — or tap to step between minimised, half and full"
          aria-label="Resize the sheet"
        >
          <span aria-hidden="true" />
        </button>
        <div className="csheet__tabs" role="tablist" aria-label="Sheet">
          {TABS.filter(
            (t) =>
              (t.id !== 'lesson' || lesson) &&
              (t.id !== 'instruments' || !chips) &&
              (t.id !== 'ai' || ai)
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`csheet__tab${tab === t.id ? ' is-active' : ''}`}
              onClick={() => onTab(t.id)}
            >
              {t.id === 'ai' && (
                <span className="csheet__spark" aria-hidden="true">
                  ✦{' '}
                </span>
              )}
              {t.label}
              {t.id === 'console' && tab !== 'console' && <ConsoleTabBadge short />}
            </button>
          ))}
          {tab !== 'lesson' && tab !== 'ai' && chips}
        </div>
        {/* Always in view on a phone while on the virtual board (#1398). */}
        {tab !== 'lesson' && tab !== 'ai' && <VirtualBadgeWhenVirtual />}
        {tab === 'ai' && <AiBarSlot />}
        {tab === 'console' && (
          <button
            type="button"
            className="csheet__popout"
            title="Pop out the console into its own window"
            aria-label="Pop out console"
            onClick={() => window.dispatchEvent(new CustomEvent(CONSOLE_POPOUT_EVENT))}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M6 3H3v10h10v-3M9.5 2.5H13.5V6.5M13 3 8 8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        {tab === 'lesson' && lesson ? lessonNav : null}
      </div>
      {tab !== 'console' && tab !== 'ai' && (
        <div
          className={`csheet__pane${tab === 'lesson' ? ' csheet__pane--lesson' : ''}${tab === 'instruments' ? ' csheet__pane--instruments' : ''}`}
          role="tabpanel"
        >
          {tab === 'lesson' ? lesson : tab === 'board' ? board : instruments}
        </div>
      )}
    </>
  )
}
