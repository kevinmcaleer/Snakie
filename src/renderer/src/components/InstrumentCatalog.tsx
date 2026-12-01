import { useMemo, useState } from 'react'
import { instrumentById, type InstrumentDef } from './instruments-registry'
import { dispatchRevealInstruments } from './editorBridge'
import {
  SHELVES,
  catalogMatches,
  shelfCounts,
  suggestFor,
  type CatalogFilter
} from '../lib/instrument-catalog'
import './InstrumentCatalog.css'

/**
 * THE INSTRUMENT CATALOGUE (#1387, epic #1384) — the full-page list of
 * instruments, opened from the rail's "All instruments" button (or the phone
 * sheet's "Browse all instruments"). It replaces the dock's two rows of
 * unlabelled icons: every instrument is findable by its name, what it does and
 * what it needs, without hovering, which never happens on touch.
 *
 * Cards come from the registry; hidden instruments (#1386) never appear. Nothing
 * is greyed out: an instrument that needs a real board still opens, and its card
 * says so up front (the audit, #1385, found the simulator cannot answer those).
 */

// Still previews, one per instrument id (assets/instrument-previews/<id>.webp).
const PREVIEWS: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob('../assets/instrument-previews/*.webp', {
      eager: true,
      query: '?url',
      import: 'default'
    }) as Record<string, string>
  ).map(([path, url]) => [path.replace(/^.*\/(.+)\.webp$/, '$1'), url])
)

/** The preview image URL for an instrument, or undefined when it has none. */
export function previewFor(id: string): string | undefined {
  return PREVIEWS[id]
}

export interface InstrumentCatalogProps {
  /** The file whose instruments to suggest. */
  fileName?: string
  source: string
  isPython: boolean
  /** Instruments already showing in the dock (their button says Show). */
  shown: Record<string, boolean>
}

export function InstrumentCatalog({
  fileName,
  source,
  isPython,
  shown
}: InstrumentCatalogProps): JSX.Element {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<CatalogFilter>('all')
  const counts = useMemo(() => shelfCounts(), [])
  const matches = useMemo(() => catalogMatches(query, filter), [query, filter])
  const suggestions = useMemo(() => suggestFor(source, isPython), [source, isPython])
  const browsing = query.trim() === '' && filter === 'all'

  const card = (def: InstrumentDef, reason?: string): JSX.Element => {
    const isShown = !!shown[def.id]
    const preview = previewFor(def.id)
    return (
      <article className="icat-card" key={def.id} aria-label={def.name}>
        <div className="icat-card__preview" aria-hidden="true">
          {preview && <img src={preview} alt="" loading="lazy" draggable={false} />}
        </div>
        <div className="icat-card__body">
          <h4 className="icat-card__name">
            {def.name}
            {reason && <span className="icat-card__why">{reason}</span>}
          </h4>
          <p className="icat-card__desc">{def.description}</p>
          <p className="icat-card__needs">
            <PlugIcon />
            <span>{def.catalog.needs}</span>
          </p>
          <div className="icat-card__foot">
            <span className="icat-card__where">
              {def.catalog.simulator === 'ready' ? (
                <>
                  <TickIcon /> Simulator ready
                </>
              ) : (
                <>
                  <ChipIcon /> Needs a board
                </>
              )}
            </span>
            <button
              type="button"
              className={`icat-card__open${isShown ? ' icat-card__open--shown' : ''}`}
              onClick={() => dispatchRevealInstruments([def.id])}
              aria-label={isShown ? `Show ${def.name} in the dock` : `Open ${def.name}`}
            >
              {isShown ? 'Show in dock' : 'Open'}
            </button>
          </div>
        </div>
      </article>
    )
  }

  const suggested = suggestions
    .map((s) => ({ s, def: instrumentById(s.id) }))
    .filter((x): x is { s: (typeof suggestions)[number]; def: InstrumentDef } => !!x.def)

  return (
    <div className="icat" role="region" aria-label="Instruments">
      <div className="icat__head">
        <h2 className="icat__title">Instruments</h2>
        <input
          type="search"
          className="icat__search"
          placeholder="Search instruments, parts or sensors"
          aria-label="Search instruments"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <p className="icat__sub">
          Live views of what your board is doing. Open one and it sits on the right while your
          program runs.
        </p>
        <div className="icat__chips" role="group" aria-label="Show">
          {(
            [{ id: 'all', label: 'All' }, ...SHELVES] as Array<{ id: CatalogFilter; label: string }>
          ).map((c) => (
            <button
              key={c.id}
              type="button"
              className={`icat__chip${filter === c.id ? ' is-on' : ''}`}
              aria-pressed={filter === c.id}
              onClick={() => setFilter(c.id)}
            >
              {c.label}
              <span className="icat__chip-count">{counts[c.id]}</span>
            </button>
          ))}
        </div>
      </div>

      {browsing && suggested.length > 0 && (
        <section className="icat__suggest" aria-label={`Suggested for ${fileName ?? 'this file'}`}>
          <h3 className="icat__shelf-h">
            Suggested for {fileName ?? 'this file'}
            <span>{suggested.length}</span>
          </h3>
          <div className="icat__grid">{suggested.map(({ s, def }) => card(def, s.reason))}</div>
        </section>
      )}

      {SHELVES.map((shelf) => {
        const items = matches.filter((d) => d.catalog.shelf === shelf.id)
        if (items.length === 0) return null
        return (
          <section className="icat__shelf" key={shelf.id} aria-label={shelf.label}>
            <h3 className="icat__shelf-h">
              {shelf.label}
              <span>{items.length}</span>
            </h3>
            <div className="icat__grid">{items.map((d) => card(d))}</div>
          </section>
        )
      })}

      {matches.length === 0 && (
        <div className="icat__empty">
          <p>
            No instrument matches “{query.trim()}”. Try a part name, like “servo” or “BME280”, or
            browse them all.
          </p>
          <button
            type="button"
            className="icat-card__open"
            onClick={() => {
              setQuery('')
              setFilter('all')
            }}
          >
            Show all instruments
          </button>
        </div>
      )}
    </div>
  )
}

function PlugIcon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function TickIcon(): JSX.Element {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 12l5 5L20 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function ChipIcon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5" y="5" width="14" height="14" rx="2" />
      <path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" strokeLinecap="round" />
    </svg>
  )
}

export default InstrumentCatalog
