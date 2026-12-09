import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { SHEET_DRAG_SLOP, sheetBarPx, sheetRestAt, sheetSizeAt, sheetSnaps } from './sheet-snap'
import { VirtualBadgeWhenVirtual } from './VirtualBadge'
import { CONSOLE_POPOUT_EVENT } from './ShellPanel'
import { AiBarSlot } from './AiBarSlot'
import { ConsoleTabBadge } from './ConsoleTabBadge'
import { TimingPanel } from './TimingPanel'
import './CompactSheet.css'

/** The pull-up sheet's tabs on small screens. `lesson` (#1416) is there only
 *  while a lesson is open. */
export type SheetTab = 'lesson' | 'console' | 'board' | 'instruments' | 'ai' | 'pio' | 'asm' | 'timing'

const TABS: { id: SheetTab; label: string }[] = [
  { id: 'lesson', label: 'Lesson' },
  { id: 'console', label: 'Console' },
  { id: 'board', label: 'Board' },
  { id: 'instruments', label: 'Instruments' },
  // The PIO workbench (#1480), only once asked for; shows in the console's place.
  { id: 'pio', label: 'PIO' },
  // The assembler workbench (#1471), the same way.
  { id: 'asm', label: 'Asm' },
  // Ask AI (#1407): the chat shows in the console's place, like Console.
  { id: 'ai', label: 'AI' },
  // Timing (#1477): there once something has been timed this session.
  { id: 'timing', label: '⏱ Timing' }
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
  lessonStep,
  backTip = false,
  onBackTipDone,
  liveWarning,
  ai = false,
  pio = false,
  asm = false,
  timing = false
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
  /** Whether the PIO workbench tab is there (it was asked for, #1480). */
  pio?: boolean
  /** Whether the assembler workbench tab is there (#1471). */
  asm?: boolean
  /** Whether the Timing tab is there (something was timed). */
  timing?: boolean
  /** Where the open lesson is ("Step 2 of 3"), for the Back to lesson button
   *  the bar shows on every other tab. */
  lessonStep?: ReactNode
  /** Show the one-time tip pointing at Back to lesson (Run just moved the
   *  sheet from the lesson to the console). */
  backTip?: boolean
  /** The tip was answered: Got it, Back to lesson, or the Lesson tab. */
  onBackTipDone?: () => void
  /** The instrument live-poll warning, when it is on (the status bar's job on
   *  wide screens). */
  liveWarning?: ReactNode
}): JSX.Element {
  const backRef = useRef<HTMLButtonElement>(null)
  const lessonTabRef = useRef<HTMLButtonElement>(null)
  const showBack = !!lesson && tab !== 'lesson'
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
    if ((e.target as HTMLElement).closest?.('.lsn-nav button, .csheet__back')) return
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
              (t.id !== 'ai' || ai) &&
              (t.id !== 'pio' || pio) &&
              (t.id !== 'asm' || asm) &&
              (t.id !== 'timing' || timing)
          ).map((t) => (
            <button
              key={t.id}
              ref={t.id === 'lesson' ? lessonTabRef : undefined}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`csheet__tab${tab === t.id ? ' is-active' : ''}${t.id === 'lesson' ? ' csheet__tab--lesson' : ''}`}
              onClick={() => {
                if (t.id === 'lesson') onBackTipDone?.()
                onTab(t.id)
              }}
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
          {tab !== 'lesson' && tab !== 'ai' && tab !== 'pio' && tab !== 'asm' && chips}
        </div>
        {/* Always in view on a phone while on the virtual board (#1398). */}
        {tab !== 'lesson' && liveWarning}
        {tab !== 'lesson' && tab !== 'ai' && <VirtualBadgeWhenVirtual />}
        {showBack && (
          <button
            ref={backRef}
            type="button"
            className="csheet__back"
            onClick={() => {
              onBackTipDone?.()
              onTab('lesson')
            }}
            title="Back to the lesson"
          >
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M10 3 5 8l5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Back to lesson
            {lessonStep && <span className="csheet__back-step">{lessonStep}</span>}
          </button>
        )}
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
      {showBack && backTip && <BackTip anchors={[backRef, lessonTabRef]} onDone={() => onBackTipDone?.()} />}
      {tab !== 'console' && tab !== 'ai' && tab !== 'pio' && tab !== 'asm' && (
        <div
          className={`csheet__pane${tab === 'lesson' ? ' csheet__pane--lesson' : ''}${tab === 'instruments' ? ' csheet__pane--instruments' : ''}`}
          role="tabpanel"
        >
          {tab === 'lesson' ? lesson : tab === 'board' ? board : tab === 'timing' ? <TimingPanel /> : instruments}
        </div>
      )}
    </>
  )
}

/** The one-time tip above Back to lesson: after the first Run moves the sheet
 *  from the lesson to the console, it says where the lesson went. Fixed to the
 *  window (the sheet's panel clips), placed from the button's own box. */
function BackTip({
  anchors,
  onDone
}: {
  /** The first one that is on screen: Back to lesson, or on a phone (where
   *  that button steps aside for the tabs) the Lesson tab. */
  anchors: RefObject<HTMLButtonElement>[]
  onDone: () => void
}): JSX.Element | null {
  const tipRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; arrow: number } | null>(null)
  const [onTab, setOnTab] = useState(false)
  useLayoutEffect(() => {
    const place = (): void => {
      const boxes = anchors.map((r) => r.current?.getBoundingClientRect())
      const i = boxes.findIndex((b) => !!b && b.width > 0)
      const a = boxes[i]
      setOnTab(i > 0)
      const t = tipRef.current
      if (!a || !t || a.width === 0) {
        setPos(null)
        return
      }
      const w = t.offsetWidth
      const h = t.offsetHeight
      const mid = a.left + a.width / 2
      const left = Math.max(12, Math.min(window.innerWidth - w - 12, mid - w + 46))
      // The arrow sits under the anchor's middle, wherever the tip had to go.
      const next = { left, top: a.top - h - 12, arrow: Math.max(12, left + w - mid - 6) }
      setPos((p) =>
        p && p.left === next.left && p.top === next.top && p.arrow === next.arrow ? p : next
      )
    }
    place()
    window.addEventListener('resize', place)
    const id = window.setInterval(place, 400)
    return () => {
      window.removeEventListener('resize', place)
      window.clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs are stable
  }, [])
  return createPortal(
    <div
      ref={tipRef}
      className="csheet-tip"
      role="status"
      style={
        pos
          ? { left: pos.left, top: pos.top }
          : { left: -9999, top: 0 }
      }
    >
      <span className="csheet-tip__arrow" style={{ right: pos?.arrow ?? 40 }} aria-hidden="true" />
      <span className="csheet-tip__title">Your output is here</span>
      Your lesson is still open. Press <b>{onTab ? 'Lesson' : 'Back to lesson'}</b> to carry on.
      <div className="csheet-tip__row">
        <button type="button" className="csheet-tip__ok" onClick={onDone}>
          Got it
        </button>
      </div>
    </div>,
    document.body
  )
}
