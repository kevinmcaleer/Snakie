import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type JSX,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'
import { MiniBoardView, type BoardSummary } from './MiniBoardView'
import { useWorkspaceLayout } from '../store/layout'
import { useLocalStorage } from '../hooks/useLocalStorage'
import {
  CARET_MOVED_EVENT,
  caretUnder,
  cornerForKey,
  flipVertical,
  nearestCorner,
  setFloatBoard,
  useFloatBoard,
  yieldToPage,
  type Box,
  type CaretMovedDetail
} from '../lib/float-board'
import { useWelcome } from '../welcome/welcome-store'
import { useFirstMinute } from '../hooks/useFirstMinute'
import './FloatingBoard.css'

const RobotDockPanel = lazy(() => import('./RobotDockPanel').then((m) => ({ default: m.RobotDockPanel })))

const CORNER_NAMES = { tr: 'top right', tl: 'top left', br: 'bottom right', bl: 'bottom left' }

/**
 * THE FLOATING BOARD (#1403, epic #1402) — the wide-screen mini board as the
 * phone's floating card: it sits over the code + console column in a corner,
 * snaps to the corner you drag it to, shrinks to a chip, or closes (the editor
 * header's Board button brings it back). It moves to the other corner while
 * the caret is under it, so it never covers the line being typed.
 *
 * `held`: the quiet first minute (#1361). Until a brand-new user's first Run,
 * the card waits as a chip, then grows as the LED starts blinking.
 */
export function FloatingBoard({
  source,
  isPython,
  held = false,
  compact = false,
  peek = false,
  onOpenFull,
  onClosed
}: {
  source: string
  isPython: boolean
  held?: boolean
  /** Small screens: a smaller card with thumb-sized buttons, over the editor. */
  compact?: boolean
  /** A running program drives the board (#1362): show the card even if it was
   *  closed or shrunk, so the LED blink is seen. */
  peek?: boolean
  /** Replaces "open the full workspace" (small screens open the sheet's Board tab). */
  onOpenFull?: () => void
  /** Told when the card is closed (small screens remember it for the run). */
  onClosed?: () => void
}): JSX.Element | null {
  const { switchWorkspace } = useWorkspaceLayout()
  const size = compact ? 'compact' : 'wide'
  const { corner, mode } = useFloatBoard(size)
  const setFB = useCallback(
    (patch: Parameters<typeof setFloatBoard>[0]): void => setFloatBoard(patch, size),
    [size]
  )
  const [view, setView] = useLocalStorage<'board' | '3d'>('snakie.miniViewer.mode', 'board')
  const [summary, setSummary] = useState<BoardSummary | null>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLElement>(null)

  // Keep clear of the Welcome tab (#1505): where the editor is too narrow for
  // Welcome and the full card side by side, the card waits as a chip while
  // Welcome is in front, until the first Run: then the board is the point.
  // One click on the chip still grows it.
  const welcome = useWelcome()
  const { ranThisSession } = useFirstMinute()
  const [layerWidth, setLayerWidth] = useState(0)
  const [grownOverPage, setGrownOverPage] = useState(false)
  useEffect(() => {
    const el = layerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // The layer is inset 8px each side inside the editor panel.
    const ro = new ResizeObserver(() => setLayerWidth(el.getBoundingClientRect().width + 16))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (!welcome.active) setGrownOverPage(false)
  }, [welcome.active])
  const yielding =
    !compact && !grownOverPage && !ranThisSession && yieldToPage(welcome.active, layerWidth)

  // Clear the caret: flip to the corner above/below while the caret is under the
  // card's home spot, and go back once it has moved away.
  const [aside, setAside] = useState(false)
  const homeRef = useRef<Box | null>(null)
  useEffect(() => setAside(false), [corner, mode])
  useEffect(() => {
    const onCaret = (e: Event): void => {
      const caret = (e as CustomEvent<CaretMovedDetail>).detail
      const card = cardRef.current
      if (!caret || !card) return
      if (!aside) {
        const r = card.getBoundingClientRect()
        const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
        if (caretUnder(box, caret)) {
          homeRef.current = box
          setAside(true)
        }
      } else if (homeRef.current && !caretUnder(homeRef.current, caret)) {
        setAside(false)
      }
    }
    window.addEventListener(CARET_MOVED_EVENT, onCaret)
    return () => window.removeEventListener(CARET_MOVED_EVENT, onCaret)
  }, [aside])

  // Drag by the grip; let go and it snaps to the nearest corner.
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null)
  const onGripDown = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
  }, [])
  const onGripMove = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    setOffset({ x: e.clientX - d.x, y: e.clientY - d.y })
  }, [])
  const onGripUp = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const d = drag.current
      drag.current = null
      if (!d || d.id !== e.pointerId) return
      const layer = layerRef.current?.getBoundingClientRect()
      const card = cardRef.current?.getBoundingClientRect()
      setOffset(null)
      if (!layer || !card) return
      // A click without a real move leaves it where it is.
      if (Math.abs(e.clientX - d.x) < 4 && Math.abs(e.clientY - d.y) < 4) return
      const cx = card.left + card.width / 2 - layer.left
      const cy = card.top + card.height / 2 - layer.top
      setFB({ corner: nearestCorner(cx, cy, layer.width, layer.height) })
    },
    [setFB]
  )

  const openFull = (): void =>
    onOpenFull ? onOpenFull() : switchWorkspace(view === '3d' ? 'robot' : 'board')

  if (mode === 'closed' && !peek) return null
  const shown = aside ? flipVertical(corner) : corner
  const asChip = !peek && (mode === 'chip' || held || yielding)

  const board = (
    <MiniBoardView
      source={source}
      isPython={isPython}
      onPopOut={() => switchWorkspace('board')}
      onSummary={setSummary}
    />
  )

  return (
    <div className={`fboard-layer${compact ? ' fboard-layer--compact' : ''}`} ref={layerRef}>
      {asChip ? (
        <>
          {/* Kept mounted (hidden) so the chip's name and LED stay live. */}
          <div hidden>{board}</div>
          <button
            type="button"
            className={`fboard-chip fboard--${shown}`}
            ref={cardRef as RefObject<HTMLButtonElement>}
            onClick={() => {
              if (yielding) setGrownOverPage(true)
              setFB({ mode: 'card' })
            }}
            title="Show the board"
            aria-label={`Show the board${summary ? `: ${summary.name}` : ''}`}
          >
            <BoardIcon />
            <span className="fboard-chip__name">{shortBoardName(summary?.name)}</span>
            <span
              className={`fboard-chip__led${summary?.ledOn ? ' is-on' : ''}`}
              title={summary?.ledOn ? 'LED on' : 'LED off'}
            />
            {summary?.simulated && <span className="fboard-chip__sim">Sim</span>}
            <span className="fboard-chip__grow" aria-hidden="true">
              <GrowIcon />
            </span>
          </button>
        </>
      ) : (
        <section
          className={`fboard fboard--${shown}${offset ? ' is-dragging' : ''}`}
          ref={cardRef}
          aria-label="Board"
          style={offset ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined}
        >
          <div className="fboard__bar">
            <button
              type="button"
              className="fboard__grip"
              title="Drag to a corner (or use the arrow keys)"
              aria-label={`Move the board. It is in the ${CORNER_NAMES[shown]} corner`}
              onPointerDown={onGripDown}
              onPointerMove={onGripMove}
              onPointerUp={onGripUp}
              onPointerCancel={() => {
                drag.current = null
                setOffset(null)
              }}
              onKeyDown={(e) => {
                const next = cornerForKey(corner, e.key)
                if (next !== corner) {
                  e.preventDefault()
                  setFB({ corner: next })
                }
              }}
            >
              <GripIcon />
            </button>
            <div className="fboard__seg" role="group" aria-label="Board or 3D">
              <button
                type="button"
                className={view === 'board' ? 'is-on' : ''}
                aria-pressed={view === 'board'}
                onClick={() => setView('board')}
              >
                Board
              </button>
              <button
                type="button"
                className={view === '3d' ? 'is-on' : ''}
                aria-pressed={view === '3d'}
                onClick={() => setView('3d')}
              >
                3D
              </button>
            </div>
            <span className="fboard__spacer" />
            <button
              type="button"
              className="fboard__btn"
              title="Shrink to a chip"
              aria-label="Shrink the board to a chip"
              onClick={() => {
                setFB({ mode: 'chip' })
                onClosed?.()
              }}
            >
              <ShrinkIcon />
            </button>
            <button
              type="button"
              className="fboard__btn"
              title={view === '3d' ? 'Open the full 3D view (Build)' : 'Open the full board (Electronics)'}
              aria-label={view === '3d' ? 'Open the full 3D view' : 'Open the full board'}
              onClick={openFull}
            >
              <FullIcon />
            </button>
            <button
              type="button"
              className="fboard__btn"
              title={compact ? 'Close (the Board tab below brings it back)' : 'Close (the Board button by Find brings it back)'}
              aria-label="Close the board"
              onClick={() => {
                setFB({ mode: 'closed' })
                onClosed?.()
              }}
            >
              <CloseIcon />
            </button>
          </div>
          <div className={`fboard__body fboard__body--${view}`}>
            {view === 'board' ? (
              board
            ) : (
              <>
                <div hidden>{board}</div>
                <Suspense fallback={<div className="fboard__loading">Loading 3D…</div>}>
                  <RobotDockPanel embedded onPopOut={() => switchWorkspace('robot')} />
                </Suspense>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  )
}

/** "Raspberry Pi Pico 2 W" → "Pico 2 W": the chip has room for the short name. */
export function shortBoardName(name: string | undefined): string {
  if (!name) return 'Board'
  return name.replace(/^Raspberry Pi\s+/i, '').replace(/^Adafruit\s+/i, '')
}

/** The editor header's Board button: brings the floating board back after it was closed. */
export function ShowBoardButton(): JSX.Element | null {
  const { mode } = useFloatBoard()
  if (mode !== 'closed') return null
  return (
    <button
      type="button"
      className="btn btn--sm btn--ghost fboard-return"
      onClick={() => setFloatBoard({ mode: 'card' })}
      title="Show the floating board"
    >
      <span className="btn__glyph" aria-hidden="true">
        <BoardIcon />
      </span>
      <span>Board</span>
    </button>
  )
}

function GripIcon(): JSX.Element {
  return (
    <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <circle cx="2" cy="2" r="1.4" />
        <circle cx="8" cy="2" r="1.4" />
        <circle cx="2" cy="7" r="1.4" />
        <circle cx="8" cy="7" r="1.4" />
        <circle cx="2" cy="12" r="1.4" />
        <circle cx="8" cy="12" r="1.4" />
      </g>
    </svg>
  )
}

function ShrinkIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M3 9h4v4M13 7H9V3M7 9l-4.5 4.5M9 7l4.5-4.5" />
    </svg>
  )
}

function FullIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M2 9h12" />
      <path d="M6.5 11.3h3" strokeLinecap="round" />
    </svg>
  )
}

function CloseIcon(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function BoardIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" focusable="false">
      <rect x="3" y="1.5" width="10" height="13" rx="1.5" />
      <rect x="6" y="5.5" width="4" height="4" rx=".5" />
    </svg>
  )
}

function GrowIcon(): JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M9 3h4v4M7 13H3V9M13 3L9 7M3 13l4-4" />
    </svg>
  )
}
