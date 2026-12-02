import { useEffect, useRef, useState, type JSX } from 'react'
import './BoardLibChip.css'

/**
 * BOARD LIBRARIES CHIP — the toolbar's "your board's Snakie libraries" offer.
 * =============================================================================
 *
 * The instrument library (#108) and the turtle library (#1003) used to offer
 * their install / update as full-width notice rows ABOVE the toolbar. Two of them
 * at once pushed the whole app, code and all, two rows down, and they came and
 * went as the board connected. Kev's rule (the Drivers chip, #1351): a
 * notification never moves the code. So the offers live here instead: one small
 * chip in the toolbar's right-hand side, and a card that floats OVER the app when
 * it is pressed. Nothing below the toolbar moves when either appears.
 *
 * Calm, not amber: a newer library is good news, not a warning (amber is for
 * warnings only in the Flat design). The dot turns red only after an install
 * failed. The card's one green button installs everything listed; it is never
 * disabled, it reads "Updating…" while it works and ignores a second press.
 *
 * Presentational: AppShell owns the probe / install / dismiss state and passes
 * one {@link BoardLibOffer} per library that needs attention.
 */

export interface BoardLibOffer {
  /** Stable key, e.g. `instruments` / `turtle`. */
  key: string
  /** The library's name as people know it: "instrument", "turtle". */
  name: string
  /** On the board but older than the one Snakie ships (else: missing). */
  outdated: boolean
  installing: boolean
  error: string | null
  /** One sentence on what the library is for. */
  detail: string
  onInstall: () => void
  onDismiss: () => void
}

/** The chip's short label: what pressing it is about. */
export function chipLabel(offers: readonly BoardLibOffer[]): string {
  if (offers.some((o) => o.installing)) return 'Updating board'
  return offers.every((o) => o.outdated) ? 'Library update' : 'Board libraries'
}

/** The card's heading. */
export function cardTitle(offers: readonly BoardLibOffer[]): string {
  if (offers.length === 1) {
    const o = offers[0]
    return o.outdated
      ? `A newer Snakie ${o.name} library is ready`
      : `The Snakie ${o.name} library isn’t on your board`
  }
  return offers.every((o) => o.outdated)
    ? 'Newer Snakie libraries are ready'
    : 'Your board is missing Snakie libraries'
}

/** The card's one primary action. */
export function primaryLabel(offers: readonly BoardLibOffer[]): string {
  if (offers.some((o) => o.installing))
    return offers.every((o) => o.outdated) ? 'Updating…' : 'Installing…'
  if (offers.some((o) => o.error)) return 'Try again'
  const verb = offers.every((o) => o.outdated) ? 'Update' : 'Install'
  return offers.length === 1 ? `${verb} library` : `${verb} both`
}

export function BoardLibChip({
  offers,
  openSignal = 0
}: {
  offers: readonly BoardLibOffer[]
  /** Bump to open the card (e.g. a program just failed to import the library). */
  openSignal?: number
}): JSX.Element | null {
  const [popPos, setPopPos] = useState<{ top: number; right: number; width: number } | null>(null)
  const open = popPos !== null
  const rootRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)

  const place = (): void => {
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.min(340, window.innerWidth - 24)
    const right = Math.min(
      Math.max(12, window.innerWidth - r.right),
      window.innerWidth - 12 - width
    )
    setPopPos({ top: r.bottom + 6, right, width })
  }

  // A press outside, Escape, or a resize (the fixed position would go stale)
  // closes the card, like any popover.
  useEffect(() => {
    if (!open) return
    const close = (): void => setPopPos(null)
    const onDown = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [open])

  // Asked to open from outside (an ImportError traceback, #1015).
  useEffect(() => {
    if (openSignal > 0) place()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new signal opens it
  }, [openSignal])

  if (offers.length === 0) return null

  const busy = offers.some((o) => o.installing)
  const failed = offers.some((o) => o.error)
  const tone = failed ? 'error' : 'info'
  const title = cardTitle(offers)

  return (
    <div className="libchip" ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className={`libchip__btn libchip__btn--${tone}${open ? ' is-open' : ''}`}
        onClick={() => (open ? setPopPos(null) : place())}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${title}. Show details`}
        title={`${title}: click for details`}
      >
        <span className={`libchip__dot${busy ? ' is-busy' : ''}`} aria-hidden="true" />
        <span className="libchip__label">{chipLabel(offers)}</span>
        {offers.length > 1 && (
          <span className="libchip__count" aria-hidden="true">
            {offers.length}
          </span>
        )}
      </button>
      {open && popPos && (
        <div
          className={`libchip__pop libchip__pop--${tone}`}
          role="dialog"
          aria-label="Snakie libraries on your board"
          style={popPos}
        >
          <div className="libchip__head">
            <h4 className="libchip__title">{title}</h4>
            <button
              type="button"
              className="libchip__close"
              onClick={() => setPopPos(null)}
              aria-label="Close"
              title="Close"
            >
              ✕
            </button>
          </div>
          <ul className="libchip__list">
            {offers.map((o) => (
              <li key={o.key} className="libchip__row">
                <span className="libchip__row-name">
                  {o.name[0].toUpperCase() + o.name.slice(1)} library
                </span>
                <span className="libchip__row-state">
                  {o.installing
                    ? o.outdated
                      ? 'Updating…'
                      : 'Installing…'
                    : o.outdated
                      ? 'Newer version ready'
                      : 'Not on the board yet'}
                </span>
                <span className="libchip__row-detail">{o.detail}</span>
                {o.error && (
                  <span className="libchip__row-error" role="alert">
                    Couldn&rsquo;t {o.outdated ? 'update' : 'install'} it: {o.error}. Check the
                    board is plugged in and nothing is running, then try again.
                  </span>
                )}
              </li>
            ))}
          </ul>
          <div className="libchip__actions">
            <button
              type="button"
              className="libchip__primary"
              aria-busy={busy || undefined}
              onClick={() => {
                if (busy) return
                for (const o of offers) o.onInstall()
              }}
            >
              {primaryLabel(offers)}
            </button>
            <button
              type="button"
              className="libchip__secondary"
              onClick={() => {
                setPopPos(null)
                for (const o of offers) o.onDismiss()
              }}
            >
              Not now
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
