/**
 * ONE SIDE-PANEL WIDTH (Kev, 2026-12-01).
 *
 * Files, Libraries, Search, Report bug, Help and Learn share one width, in
 * pixels, so a side panel is the same size whichever view it shows and in
 * every workspace. Unset ⇒ the lessons panel's default (AppShell works it out
 * from the window). The first version kept only the Learn width, as a percent,
 * under `snakie.lessons.width`; that is not carried over, since a percent of a
 * panel group isn't a width you can read back reliably.
 */
import { useRef, type PointerEvent as ReactPointerEvent } from 'react'

const KEY = 'snakie.sidePanel.px'

export function readSidePanelPx(): number | null {
  try {
    const v = Number(window.localStorage.getItem(KEY))
    return Number.isFinite(v) && v >= 200 ? v : null
  } catch {
    return null
  }
}

export function writeSidePanelPx(px: number): void {
  try {
    window.localStorage.setItem(KEY, String(Math.round(px)))
  } catch {
    // not remembered
  }
}

/**
 * The drag strip on the right edge of the Electronics / Build side panel, which
 * isn't part of the resizable panel group. Same feel as the Code divider.
 */
export function SoloPanelResizer({ onResize }: { onResize: (px: number) => void }): JSX.Element {
  const drag = useRef<{ id: number; left: number } | null>(null)
  const move = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const max = Math.max(240, window.innerWidth * 0.6)
    onResize(Math.max(220, Math.min(max, e.clientX - d.left)))
  }
  const end = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag.current?.id !== e.pointerId) return
    drag.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
  }
  return (
    <div
      className="shell__solo-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side panel"
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        const aside = e.currentTarget.parentElement
        if (!aside) return
        drag.current = { id: e.pointerId, left: aside.getBoundingClientRect().left }
        e.currentTarget.setPointerCapture?.(e.pointerId)
        e.preventDefault()
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    />
  )
}
