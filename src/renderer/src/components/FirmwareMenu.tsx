import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './FirmwareMenu.css'

/**
 * The status bar's Firmware menu (#1594; Kev picked option A, 2026-12-09):
 * the old Flash firmware button now offers two things, About this firmware and
 * Flash new firmware. Both always work: About explains what it needs when no
 * board is connected, and flashing is how a blank board gets MicroPython.
 */
export function FirmwareMenu({
  anchor,
  onClose,
  header,
  update,
  runtimeLabel = 'MicroPython',
  onAbout,
  onFlash
}: {
  /** The button's rect: the menu opens above it, right-aligned. */
  anchor: DOMRect
  onClose: () => void
  /** "Pico 2 W · MicroPython 1.29.0", or the connection state. */
  header: ReactNode
  /** "MicroPython 1.29.0 is available", when the update check found one. */
  update?: ReactNode
  /** Which Python flashing would install by default. */
  runtimeLabel?: string
  onAbout: () => void
  onFlash: () => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: anchor.right - 270, top: anchor.top - 160 })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    setPos({
      left: Math.max(8, Math.min(window.innerWidth - w - 8, anchor.right - w)),
      top: Math.max(8, anchor.top - h - 6)
    })
  }, [anchor])

  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as HTMLElement
      if (ref.current?.contains(t) || t.closest?.('.statusbar__flash')) return
      onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        const i = items.indexOf(document.activeElement as HTMLButtonElement)
        const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length
        items[next]?.focus()
        e.preventDefault()
      }
    }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key)
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])

  const item = (icon: ReactNode, label: ReactNode, sub: ReactNode, act: () => void): JSX.Element => (
    <button
      type="button"
      role="menuitem"
      className="fwmenu__it"
      onClick={() => {
        onClose()
        act()
      }}
    >
      <span className="fwmenu__ic" aria-hidden="true">
        {icon}
      </span>
      <span>
        <b>{label}</b>
        <small>{sub}</small>
      </span>
    </button>
  )

  return createPortal(
    <div ref={ref} className="fwmenu" role="menu" aria-label="Firmware" style={pos}>
      <div className="fwmenu__hd">{header}</div>
      {item('ⓘ', 'About this firmware', 'Version, features and modules', onAbout)}
      {item(
        '⚡',
        <>
          Flash new firmware
          {update && <span className="fwmenu__dot" aria-label="Update available" />}
        </>,
        update ?? `Install or update ${runtimeLabel}`,
        onFlash
      )}
    </div>,
    document.body
  )
}
