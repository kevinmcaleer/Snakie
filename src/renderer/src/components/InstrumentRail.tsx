import { useMemo, type CSSProperties, type JSX } from 'react'
import { useTelemetryFeed } from './InstrumentHost'
import {
  INSTRUMENTS,
  instrumentsForBinds,
  isShipped,
  isVisible,
  type InstrumentDef,
  type InstrumentVisibility
} from './instruments-registry'
import { useInstrumentCatalog } from '../lib/instrument-catalog'
import './InstrumentRail.css'

/**
 * THE INSTRUMENT RAIL (epic #1402, option B → C): a slim column of icons on the
 * right edge of a wide screen. Instruments the code uses sit at the top, then
 * the ones you keep shown (your pinned set), then All instruments. A green dot
 * marks the in-use ones while a program runs. Clicking an icon opens the
 * instrument panel beside the rail on that instrument; the chevron at the top
 * opens or closes the panel.
 *
 * Nothing is greyed out: an instrument the code doesn't use yet still opens,
 * and shows its own "how to use me" help.
 */
export function InstrumentRail({
  vis,
  inUse,
  open,
  selected,
  running,
  onToggleOpen,
  onPick
}: {
  vis: InstrumentVisibility
  inUse: Set<string>
  /** Is the panel beside the rail open? */
  open: boolean
  /** The instrument last opened from the rail (highlighted while the panel is open). */
  selected: string | null
  /** A program is running: in-use instruments get a live dot. */
  running: boolean
  onToggleOpen: () => void
  onPick: (id: string | null) => void
}): JSX.Element {
  const feed = useTelemetryFeed()
  const catalog = useInstrumentCatalog()
  const used = useMemo(() => {
    const bound = instrumentsForBinds(feed.binds)
    return bound.size === 0 ? inUse : new Set<string>([...inUse, ...bound])
  }, [inUse, feed.binds])
  // Hidden instruments (#1386) never get a rail icon, even when code uses them.
  const inUseDefs = INSTRUMENTS.filter((d) => isShipped(d) && used.has(d.id))
  const pinnedDefs = INSTRUMENTS.filter(
    (d) => isShipped(d) && !used.has(d.id) && isVisible(vis, d.id)
  )

  const icon = (def: InstrumentDef, live: boolean): JSX.Element => (
    <button
      key={def.id}
      type="button"
      className={`irail__btn${open && selected === def.id ? ' is-sel' : ''}`}
      style={{ '--irail-accent': def.accent } as CSSProperties}
      onClick={() => onPick(def.id)}
      title={`${def.name}${used.has(def.id) ? ' (used by this file)' : ''}`}
      aria-label={`Open ${def.name}`}
      data-instrument={def.id}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d={def.icon}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      {live && <span className="irail__live" aria-hidden="true" />}
    </button>
  )

  return (
    <nav className={`irail${open ? ' irail--open' : ''}`} aria-label="Instruments">
      <button
        type="button"
        className="irail__toggle"
        onClick={onToggleOpen}
        title={open ? 'Hide the instrument panel' : 'Show the instrument panel'}
        aria-label={open ? 'Hide the instrument panel' : 'Show the instrument panel'}
        aria-expanded={open}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path
            d={open ? 'M6 4l4 4-4 4' : 'M10 4L6 8l4 4'}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <div className="irail__list">
        {inUseDefs.length > 0 && (
          <>
            <span className="irail__cap">In use</span>
            {inUseDefs.map((d) => icon(d, running))}
          </>
        )}
        {pinnedDefs.length > 0 && (
          <>
            {inUseDefs.length > 0 && <span className="irail__sep" aria-hidden="true" />}
            <span className="irail__cap">Pinned</span>
            {pinnedDefs.map((d) => icon(d, false))}
          </>
        )}
      </div>
      <button
        type="button"
        className={`irail__btn irail__all${catalog.focused ? ' is-sel' : ''}`}
        onClick={() => onPick(null)}
        title="All instruments"
        aria-label="Show all instruments"
        aria-pressed={catalog.focused}
      >
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" focusable="false">
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" />
          <path d="M11.5 9v5M9 11.5h5" strokeLinecap="round" />
        </svg>
      </button>
    </nav>
  )
}
