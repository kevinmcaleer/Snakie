import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { requestBoard } from './board-dialog-bus'
import { setVirtualChosen } from '../lib/board-choice'
import type { BoardMenuDetail } from '../lib/status-relay'
import './BoardMenu.css'

/**
 * BOARD MENU (small screens, Kev 2026-12-05)
 * =============================================================================
 *
 * The side bar's Board button opens this beside it. On a small screen there is
 * no status bar, and three things lived only there: which board you are on,
 * which Python it speaks (the MicroPython / CircuitPython switcher), and Flash
 * firmware. They belong together, so they sit here in that order. The status
 * bar renders it, because it owns all three.
 */

export interface BoardMenuRow {
  key: string
  label: string
  checked: boolean
  onSelect: () => void
}

export function BoardMenu({
  anchor,
  onClose,
  state,
  label,
  simulated,
  connected,
  rows,
  firmwareNote,
  sync,
  onFlash,
  onAbout,
  flashLabel
}: {
  anchor: BoardMenuDetail['rect']
  onClose: () => void
  /** 'sim' | 'connected' | 'disconnected' — colours the dot. */
  state: 'sim' | 'connected' | 'disconnected'
  label: string
  simulated: boolean
  connected: boolean
  rows: BoardMenuRow[]
  /** "MicroPython 1.29 is available (device runs 1.28)", when there is one. */
  firmwareNote?: ReactNode
  /** The file-sync indicator, when sync is on or files are tagged. */
  sync?: ReactNode
  onFlash: () => void
  /** About this firmware (#1591). */
  onAbout?: () => void
  flashLabel: string
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(anchor.top)
  const [arrow, setArrow] = useState(16)

  // Beside the button, its middle level with the button's, kept in the window.
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0
    const mid = (anchor.top + anchor.bottom) / 2
    const t = Math.max(8, Math.min(window.innerHeight - h - 8, mid - h / 2))
    setTop(t)
    setArrow(Math.max(12, Math.min(h - 24, mid - t - 6)))
  }, [anchor])

  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as Node
      if (ref.current?.contains(t)) return
      // The Board button toggles the menu itself.
      if ((t as HTMLElement).closest?.('.activitybar__board')) return
      onClose()
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [onClose])

  const realBoard = async (): Promise<void> => {
    onClose()
    if (simulated) {
      setVirtualChosen(false)
      try {
        await window.api.device.disconnect()
      } catch {
        /* already gone */
      }
    }
    await requestBoard('notfound')
  }

  return createPortal(
    <div
      ref={ref}
      className="bmenu"
      role="dialog"
      aria-label="Board"
      style={{ top, left: anchor.right + 8 }}
    >
      <span className="bmenu__arrow" style={{ top: arrow }} aria-hidden="true" />
      <h3 className="bmenu__title">Board</h3>
      <div className={`bmenu__conn bmenu__conn--${state}`}>
        <span className="bmenu__dot" aria-hidden="true" />
        <span className="bmenu__conn-label">{label}</span>
        {connected && !simulated ? (
          <button
            type="button"
            className="bmenu__link"
            onClick={() => {
              onClose()
              void window.api.device.disconnect().catch(() => undefined)
            }}
          >
            Disconnect
          </button>
        ) : (
          <button type="button" className="bmenu__link" onClick={() => void realBoard()}>
            {simulated ? 'Use a real board' : 'Connect…'}
          </button>
        )}
      </div>

      <p className="bmenu__cap">Python on the board</p>
      <div className="bmenu__rows" role="menu">
        {rows.map((r) => (
          <button
            key={r.key}
            type="button"
            role="menuitemradio"
            aria-checked={r.checked}
            className={`bmenu__row${r.checked ? ' is-on' : ''}`}
            onClick={() => {
              r.onSelect()
              onClose()
            }}
          >
            <span className="bmenu__check" aria-hidden="true">
              {r.checked ? '✓' : ''}
            </span>
            {r.label}
          </button>
        ))}
      </div>

      {sync && <div className="bmenu__sync">{sync}</div>}

      {firmwareNote && <p className="bmenu__note">{firmwareNote}</p>}
      {onAbout && (
        <button
          type="button"
          className="bmenu__about-btn"
          onClick={() => {
            onClose()
            onAbout()
          }}
        >
          <span aria-hidden="true">ⓘ</span>
          About this firmware
        </button>
      )}
      <button
        type="button"
        className="bmenu__flash-btn"
        onClick={() => {
          onClose()
          onFlash()
        }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M13 2 4 14h7l-1 8 9-12h-7z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
        {flashLabel}
      </button>
      <p className="bmenu__foot">Puts MicroPython or CircuitPython on a new or wiped board.</p>
    </div>,
    document.body
  )
}
