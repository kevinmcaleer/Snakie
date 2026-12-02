import { useMemo, type JSX } from 'react'
import { useTelemetryFeed } from './InstrumentHost'
import {
  INSTRUMENTS,
  instrumentsForBinds,
  isShipped,
  isVisible,
  type InstrumentDef,
  type InstrumentVisibility
} from './instruments-registry'
import { useLivePins } from '../store/sim-pins-live'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { isVirtualPort } from '../../../shared/virtual-device'
import { chipDefs, ledChipState } from './instrument-chips'
import { useLogger } from './logger-store'
import './InstrumentChips.css'

/**
 * LIVE INSTRUMENT CHIPS (Kev picked direction A, 2026-12-02): the instruments
 * this file uses, and any others you have open, as chips in the console bar.
 * A chip says what its instrument is doing (the LED chip glows with the pin),
 * so most of the time nothing needs opening. Pressing a chip opens that
 * instrument inside the sheet, beside the console; pressing it again closes it.
 * The + chip opens the full list of instruments.
 *
 * Nothing is greyed out: an instrument the code doesn't use yet still opens and
 * shows its own "how to use me" help.
 *
 * `cluster` is the phone's version: one button holding the chips' symbols, as
 * the sheet bar there has no room for names.
 */
export function InstrumentChips({
  vis,
  inUse,
  showing,
  cluster = false,
  pane = false,
  onPick,
  onBrowse,
  onCluster
}: {
  vis: InstrumentVisibility
  inUse: Set<string>
  /** Are the open instruments on screen? Off while the sheet shows another tab. */
  showing: boolean
  cluster?: boolean
  /** The switcher above the cards in the phone's sheet. */
  pane?: boolean
  onPick: (id: string) => void
  onBrowse: () => void
  /** The phone's cluster button was pressed. */
  onCluster?: () => void
}): JSX.Element {
  const feed = useTelemetryFeed()
  const live = useLivePins()
  const used = useMemo(() => {
    const bound = instrumentsForBinds(feed.binds)
    return bound.size === 0 ? inUse : new Set<string>([...inUse, ...bound])
  }, [inUse, feed.binds])
  const defs = useMemo(
    () => chipDefs(INSTRUMENTS.filter(isShipped), used, (id) => isVisible(vis, id)),
    [used, vis]
  )
  // On the virtual board the LED chip always reads On or Off (off until the
  // program lights it), so it never changes shape. A real board's pins can't be
  // seen, so there the chip is just its name.
  const status = useDeviceStatus()
  const virtual = status.state === 'connected' && isVirtualPort(status.path)
  const seen = ledChipState(live.pins.values())
  const led = seen ?? (virtual ? false : null)
  const log = useLogger()

  const glyph = (def: InstrumentDef): JSX.Element =>
    def.id === 'led' && led !== null ? (
      <span className="ichip__glyph" aria-hidden="true">
        <span className={`ichip__led${led ? ' is-on' : ''}`} />
      </span>
    ) : (
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d={def.icon}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    )

  if (cluster) {
    const names = defs.map((d) => d.name).join(', ')
    return (
      <button
        type="button"
        className={`ichips-cluster${showing ? ' is-sel' : ''}`}
        onClick={onCluster}
        role="tab"
        aria-selected={showing}
        aria-label={defs.length ? `Instruments: ${names}` : 'Instruments'}
        title="Instruments"
      >
        {defs.length === 0 ? (
          <span>Instruments</span>
        ) : (
          defs.slice(0, 4).map((d) => (
            <span key={d.id} className="ichips-cluster__g">
              {glyph(d)}
            </span>
          ))
        )}
        {defs.length > 4 && <span className="ichips-cluster__more">+{defs.length - 4}</span>}
      </button>
    )
  }

  return (
    <div className={`ichips${pane ? ' ichips--pane' : ''}`} role="group" aria-label="Instruments">
      {defs.map((def) => {
        const open = showing && isVisible(vis, def.id)
        const state =
          def.id === 'led' && led !== null
            ? led
              ? 'On'
              : 'Off'
            : def.id === 'logger' && (log.recording || log.rows > 0)
              ? `${log.rows} ${log.rows === 1 ? 'row' : 'rows'}`
              : null
        return (
          <button
            key={def.id}
            type="button"
            className={`ichip${open ? ' is-sel' : ''}`}
            onClick={(e) => {
              // Keep the pressed chip in view when the row is scrolled.
              e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
              onPick(def.id)
            }}
            aria-pressed={open}
            title={`${open ? 'Close' : 'Open'} ${def.name}${used.has(def.id) ? ' (used by this file)' : ''}`}
            data-instrument={def.id}
          >
            {glyph(def)}
            <span className="ichip__name">{def.name}</span>
            {state && <span className="ichip__val">{state}</span>}
            {def.id === 'logger' && log.recording && <span className="ichip__rec" aria-hidden="true" />}
            {/* Always there for an instrument the file uses, lit while it runs, so
                Run and Stop don't change the chip's width. */}
            {used.has(def.id) && def.id !== 'led' && (
              <span className={`ichip__live${live.running ? ' is-on' : ''}`} aria-hidden="true" />
            )}
          </button>
        )
      })}
      <button
        type="button"
        className="ichip ichip--add"
        onClick={onBrowse}
        title="All instruments"
        aria-label="Show all instruments"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="M12 5v14M5 12h14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
        {defs.length === 0 && <span className="ichip__name">Instruments</span>}
      </button>
    </div>
  )
}
