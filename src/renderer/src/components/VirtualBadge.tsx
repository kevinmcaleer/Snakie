import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { setVirtualChosen, shortBoardName } from '../lib/board-choice'
import { useActiveBoardName } from '../store/active-board'
import { isVirtualPort, VIRTUAL_PORT_PATH } from '../../../shared/virtual-device'
import { reporter } from '../lib/report-error'
import { pushSimHeapBytes, readSimHeapBytes, writeSimHeapBytes } from '../store/sim-memory'
import { simHeapNeedsRestart } from '../../../shared/sim-memory'
import { requestBoard } from './board-dialog-bus'
import { dispatchOpenHelp } from './editorBridge'
import { VirtualBoardSettings } from './VirtualBoardSettings'
import { VirtualIcon } from './VirtualIcon'
import './VirtualBadge.css'

/**
 * THE VIRTUAL BADGE (#1398). Shown wherever the connection is visible while the
 * virtual board is the active device, so a screenshot says plainly whether the
 * board is real. Click it to learn what the virtual board is, change its settings,
 * and swap to a real board in one step. Replaces the popover notice that covered the code.
 */
export function VirtualBadge({
  small = false,
  withBoard = false
}: {
  small?: boolean
  /** Say which board it acts like ("Virtual board · Pico 2 W"). */
  withBoard?: boolean
}): JSX.Element {
  const board = shortBoardName(useActiveBoardName())
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const label = withBoard ? `Virtual board${board ? ` · ${board}` : ''}` : 'Virtual'
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`vbadge${small ? ' vbadge--sm' : ''}`}
        onClick={() => setOpen(!open)}
        aria-haspopup="dialog"
        aria-expanded={open}
        // The board name can be cut short with … in a tight console bar, so the
        // tooltip always says it in full.
        title={`${withBoard ? `${label}. ` : ''}You’re on the virtual board. Click for what it can do, its settings, or to use a real board.`}
      >
        <VirtualIcon />
        <span className="vbadge__label">{label}</span>
        {withBoard && (
          <span className="vbadge__caret" aria-hidden="true">
            ▾
          </span>
        )}
      </button>
      {/* Portalled to <body>: inside the console sheet (a stacking context below
          the code and the floating board) it opened UNDER the code, unreadable. */}
      {open &&
        createPortal(
          <VirtualPopover anchor={btn} board={board} onClose={() => setOpen(false)} />,
          document.body
        )}
    </>
  )
}

/** The badge, only while the virtual board is connected (for the phone sheet). */
export function VirtualBadgeWhenVirtual({ small = true }: { small?: boolean }): JSX.Element | null {
  const status = useDeviceStatus()
  return status.state === 'connected' && isVirtualPort(status.path) ? (
    <VirtualBadge small={small} />
  ) : null
}

/**
 * Restart the virtual board so new memory takes effect: the heap is fixed when
 * the interpreter starts. Disconnect/connect is the supported way to get a fresh
 * one. Not a component's callback, because disconnecting unmounts the badge.
 */
async function restartVirtualBoard(): Promise<void> {
  try {
    await pushSimHeapBytes(readSimHeapBytes())
    await window.api.device.disconnect()
    await window.api.device.connect(VIRTUAL_PORT_PATH)
  } catch (err) {
    reporter('restart the virtual board', { notify: "Couldn't restart the virtual board." })(err)
  }
}

function VirtualPopover({
  anchor,
  board,
  onClose
}: {
  anchor: React.RefObject<HTMLElement>
  board: string | null
  onClose: () => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: 'hidden' })
  // Above the badge when there is room (the console header sits low), else below,
  // else whichever side has more. Pinned to the badge's edge, so the pop-up grows
  // away from it when a setting opens up, and scrolls rather than leave the screen.
  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect()
    const el = ref.current
    if (!a || !el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const left = Math.max(12, Math.min(window.innerWidth - w - 12, a.left + a.width / 2 - w / 2))
    const above = a.top - 16
    const below = window.innerHeight - a.bottom - 16
    setPos(
      h <= above || (h > below && above >= below)
        ? { left, bottom: window.innerHeight - a.top + 8, maxHeight: above }
        : { left, top: a.bottom + 8, maxHeight: below }
    )
  }, [anchor])
  const [heap, setHeap] = useState(readSimHeapBytes)
  // What the LIVE board booted with. The device layer owns that truth.
  const [booted, setBooted] = useState<number | null>(null)
  useEffect(() => {
    let gone = false
    void (async () => {
      try {
        const state = await window.api.device.getSimMemory?.()
        if (!gone && state) setBooted(state.booted)
      } catch {
        /* an older preload has no such channel: no restart is offered */
      }
    })()
    return () => {
      gone = true
    }
  }, [])
  const saveHeap = useCallback((bytes: number): void => {
    const stored = writeSimHeapBytes(bytes)
    setHeap(stored)
    void pushSimHeapBytes(stored)
  }, [])
  const restartDue = simHeapNeedsRestart(booted, heap)
  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as Node
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return
      onClose()
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [anchor, onClose])
  const realBoard = useCallback(async (): Promise<void> => {
    onClose()
    setVirtualChosen(false)
    try {
      await window.api.device.disconnect()
    } catch {
      /* already gone */
    }
    await requestBoard('notfound')
  }, [onClose])
  return (
    <div className="vpop" ref={ref} style={pos} role="dialog" aria-label="The virtual board">
      <div className="vpop__body">
        <p className="vpop__title">
          <span className="vbadge vbadge--sm" aria-hidden="true">
            <VirtualIcon />
            <span>Virtual</span>
          </span>
          You’re on the virtual board
        </p>
        <p>
          It acts like a <strong>{board ?? 'Raspberry Pi Pico'}</strong>, right here in Snakie. Your
          code runs, the LED lights up on the board picture and <code>print()</code> shows in the
          console. Pick another board in the board card to change what it acts like.
        </p>
        <p style={{ marginBottom: 4 }}>What it can’t do:</p>
        <ul>
          <li>Wi-Fi, Bluetooth or real sensors. An ADC pin reads a practice value.</li>
          <li>Exact timing, so fast loops run at the computer’s pace.</li>
        </ul>
        <button
          type="button"
          className="vpop__more"
          onClick={() => {
            onClose()
            dispatchOpenHelp('gs-virtual-board')
          }}
        >
          Everything it can and can’t do
        </button>
        <VirtualBoardSettings value={heap} booted={booted} onChange={saveHeap} />
      </div>
      <div className="vpop__row">
        {restartDue && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => {
              onClose()
              void restartVirtualBoard()
            }}
          >
            Restart
          </button>
        )}
        {/* One green action at a time: the restart takes it while one is due. */}
        <button
          type="button"
          className={`btn btn--sm ${restartDue ? 'btn--ghost' : 'btn--primary'}`}
          onClick={() => void realBoard()}
        >
          Connect a real board
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
          {restartDue ? 'Later' : 'Got it'}
        </button>
      </div>
    </div>
  )
}
