import { useRef, useLayoutEffect, useCallback, useMemo, useState, useEffect, type JSX, type PointerEvent as ReactPointerEvent } from 'react'
import { groupByCategory } from './part-categories'
import { PartFacetPanel } from './PartFacetPanel'
import {
  activeChips,
  applyFilters,
  buildFacets,
  emptySelection,
  toggleFacet
} from './part-facets'
import { useCoinFlip } from '../hooks/useCoinFlip'
import { PartDetailsView } from './PartDetailsView'
import { partHasRearImage } from '../../../shared/part'
import { completenessSummary, partCompleteness } from '../../../shared/part-completeness'
import { PART_TIERS, TIER_COPY, libraryTier, type PartTier } from '../../../shared/part-tier'
import { runsMicroPython, WIRING_ONLY } from '../../../shared/part-community'
import { CompletenessDots, PartTierChip } from './PartTierChip'
import { OPEN_PART_EDITOR_EVENT, LOCAL_LIBRARY_ID, type OpenPartEditorDetail } from './part-editor-events'
import type { PartDefinition, PartSide } from '../../../shared/part'
import type { PartLibraryWithParts } from '../../../preload/index.d'
import './PartCatalog.css'

/**
 * FULL-SCREEN PART CATALOG (#613).
 * =============================================================================
 * The parts library "expanded to a full screen" — a visual catalog with a SHELF
 * per category, where every part is a stylised **checkbox card**. Click a card
 * anywhere to toggle it (a shopping-cart-style multi-select); a live "N selected"
 * count + an "Add to project →" button in the header drop them all onto the
 * project at once. A light catalog surface over a dimmed backdrop, so it reads the
 * same in both app themes.
 */

/** One selectable catalog entry — a part plus the library it came from. */
export interface CatalogItem {
  libraryId: string
  part: PartDefinition
}

export interface PartCatalogProps {
  libraries: PartLibraryWithParts[]
  onClose: () => void
  /** Viewport centre of the control that opened the catalog, so it can grow out
   *  of it. Absent means no animation rather than one from an arbitrary corner. */
  origin?: { x: number; y: number } | null
  /** Play the closing animation. The caller keeps this mounted until it hears
   *  {@link onClosed} — unmounting on the click leaves nothing to animate. */
  closing?: boolean
  /** The shrink has finished; safe to unmount. */
  onClosed?: () => void
  /** Add every selected part to the project in one batch. */
  onAddMany: (items: CatalogItem[]) => void
  /** Where fetching the community parts has got to (#1440), for the Community
   *  filter's empty state. */
  community?: CommunityStatus
}

export interface CommunityStatus {
  state: 'loading' | 'ok' | 'error'
  retry: () => void
}

const keyOf = (i: CatalogItem): string => `${i.libraryId}::${i.part.id}`

export function PartCatalog({ libraries, onClose, onAddMany, origin, closing, onClosed, community }: PartCatalogProps): JSX.Element {
  // The panel is inset from the viewport, so the button's viewport position has
  // to be re-expressed in the PANEL's own box before it can be a transform-origin.
  // Measured rather than assumed: the inset is a CSS margin, and reading it back
  // off the element keeps the two from drifting apart.
  const panelRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = panelRef.current
    if (!el || !origin) return
    const r = el.getBoundingClientRect()
    el.style.setProperty('--pcat-ox', `${origin.x - r.left}px`)
    el.style.setProperty('--pcat-oy', `${origin.y - r.top}px`)
  }, [origin])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  // Which library to show — 'all' (de-duped) or a single library id.
  const [libraryId, setLibraryId] = useState<string>('all')
  // The part whose full details are open (#748), or null for the grid. A DETOUR:
  // the details render OVER the grid, which stays mounted, so closing them
  // restores the selection, the filters and the scroll position by never having
  // torn them down.
  const [details, setDetails] = useState<CatalogItem | null>(null)
  // Where the details should look like they grew from — the disclosure's centre,
  // relative to the panel. Kept beside `details` rather than inside it so the
  // existing reads stay put; it is presentation, not identity.
  const [detailsOrigin, setDetailsOrigin] = useState<{ x: number; y: number } | null>(null)
  // Closing runs the grow backwards, so the view has to OUTLIVE the click that
  // dismissed it — unmount on click and there is nothing left to animate.
  const [closingDetails, setClosingDetails] = useState(false)
  const openDetails = (item: CatalogItem, from: { x: number; y: number } | null): void => {
    setClosingDetails(false)
    setDetailsOrigin(from)
    setDetails(item)
  }
  const dropDetails = useCallback((): void => {
    setClosingDetails(false)
    setDetails(null)
  }, [])
  // Insurance. The unmount hangs off `animationend`, and if that never arrives —
  // the element hidden mid-flight, a browser quirk — the details would be stuck
  // on screen AND unclickable (the closing state takes pointer events off). A
  // dismissal must never be able to strand the user, so time it out regardless.
  useEffect(() => {
    if (!closingDetails) return
    const t = setTimeout(dropDetails, 450)
    return () => clearTimeout(t)
  }, [closingDetails, dropDetails])

  const closeDetails = useCallback((): void => {
    // Nothing to shrink back INTO without an origin, and a stated preference for
    // less motion means go straight there.
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!detailsOrigin || still) dropDetails()
    else setClosingDetails(true)
  }, [detailsOrigin, dropDetails])

  // De-dupe the libraries by id, and list LOCAL (user) libraries first so their
  // part wins a duplicate-id tie in the "All libraries" view.
  const libs = useMemo(() => {
    const byId = new Map<string, PartLibraryWithParts>()
    for (const l of libraries) if (!byId.has(l.id)) byId.set(l.id, l)
    return [...byId.values()].sort((a, b) => (a.source === 'local' ? 0 : 1) - (b.source === 'local' ? 0 : 1))
  }, [libraries])

  // Esc backs out one step: out of a part's details first, then the catalog. Esc
  // from the details view has to land you back in the grid you were browsing —
  // closing both would throw away the selection you opened the details to make.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (details) closeDetails()
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, details, closeDetails])

  // Every part across every library, flattened, carrying its library id + the
  // family/name the category grouping reads.
  const allItems = useMemo(
    () =>
      libs.flatMap((lib) =>
        (lib.parts ?? []).map((part) => ({ libraryId: lib.id, part, family: part.family, name: part.name }))
      ),
    [libs]
  )

  // How far to trust each library's parts (#1440): Verified / Community / Mine.
  const tierByLib = useMemo(() => new Map(libs.map((l) => [l.id, libraryTier(l)])), [libs])
  const tierOf = useCallback((libId: string): PartTier => tierByLib.get(libId) ?? 'local', [tierByLib])
  const [tier, setTier] = useState<PartTier | 'all'>('all')

  // The items for the chosen library — a single library, or (for 'all') every
  // library de-duped by part id so a part shared across libraries appears once.
  // Then the tier filter, which applies before the facets so their counts match.
  const visibleItems = useMemo(() => {
    let items = allItems
    if (libraryId !== 'all') items = items.filter((i) => i.libraryId === libraryId)
    else {
      const seen = new Set<string>()
      items = items.filter((i) => (seen.has(i.part.id) ? false : (seen.add(i.part.id), true)))
    }
    return tier === 'all' ? items : items.filter((i) => tierOf(i.libraryId) === tier)
  }, [allItems, libraryId, tier, tierOf])

  const q = query.trim().toLowerCase()
  // Facets (#740) — type / manufacturer / tag, ANDed with the search box. This
  // is the full-screen view, which has the room for them; the docked panel
  // deliberately does not show them.
  const [facetSel, setFacetSel] = useState(emptySelection)
  const [showAllTags, setShowAllTags] = useState(false)
  const facets = useMemo(() => buildFacets(visibleItems, facetSel, q), [visibleItems, facetSel, q])
  const filtered = useMemo(
    () => applyFilters(visibleItems, facetSel, q),
    [visibleItems, facetSel, q]
  )

  // Group the filtered parts into shelves by category (same order as the panel).
  const shelves = useMemo(() => groupByCategory(filtered), [filtered])
  // Shelves are for BROWSING. Once a filter is on — a facet or the search box —
  // the result set is the answer, and re-sectioning it fights the sidebar that
  // already breaks the same parts down by type: filtering to one tag could leave
  // five parts across four headings, three of them holding a single card (#747).
  const filtering = q.length > 0 || activeChips(facetSel).length > 0

  const toggle = (i: CatalogItem): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      const k = keyOf(i)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })

  const selectedItems = useMemo(() => allItems.filter((i) => selected.has(keyOf(i))), [allItems, selected])

  const add = (): void => {
    if (selectedItems.length === 0) return
    onAddMany(selectedItems.map(({ libraryId, part }) => ({ libraryId, part })))
    onClose()
  }

  return (
    <div className="pcat" role="dialog" aria-modal="true" aria-label="Parts catalog">
      <div className="pcat__backdrop" onClick={onClose} aria-hidden />
      <div
        className={`pcat__panel${closing ? ' is-closing' : origin ? ' is-growing' : ''}`}
        ref={panelRef}
        // Only the panel's OWN animation ends the close: the details view and
        // the card flips animate inside it and bubble their events up here.
        onAnimationEnd={(e) => {
          if (closing && e.target === e.currentTarget) onClosed?.()
        }}
      >
        <header className="pcat__head">
          <span className="pcat__title">Parts Catalog</span>
          {libs.length > 1 && (
            <select
              className="pcat__lib"
              value={libraryId}
              onChange={(e) => setLibraryId(e.target.value)}
              aria-label="Filter by library"
              title="Show one library"
            >
              <option value="all">All libraries</option>
              {libs.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name || l.id}
                </option>
              ))}
            </select>
          )}
          <input
            className="pcat__search"
            type="search"
            placeholder="Search parts…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search parts"
          />
          {/* Tier filter (#1440). Every tier is always offered; an empty one
              says where its parts come from instead of being greyed out. */}
          <div className="pcat__tiers" role="group" aria-label="Show parts by who checked them">
            {(['all', ...PART_TIERS] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`pcat__tier${tier === t ? ' is-on' : ''}`}
                aria-pressed={tier === t}
                title={t === 'all' ? 'Every part' : TIER_COPY[t].explain}
                onClick={() => setTier(t)}
              >
                {t === 'all' ? 'All' : TIER_COPY[t].filter}
              </button>
            ))}
          </div>
          <span className="pcat__spacer" />
          <span className="pcat__count" aria-live="polite">
            {selected.size} selected
          </span>
          <button type="button" className="pcat__add" disabled={selected.size === 0} onClick={add}>
            Add to project →
          </button>
          <button type="button" className="pcat__close" onClick={onClose} aria-label="Close catalog" title="Close (Esc)">
            ✕
          </button>
        </header>

        {/* Sidebar + results, Printables-style: the filters stand in their own
            column so the grid keeps its full width and the facet list can be as
            long as it likes without pushing the parts down the page. */}
        <div className="pcat__body">
          <aside className="pcat__sidebar">
            <PartFacetPanel
              facets={facets}
              chips={activeChips(facetSel)}
              showAllTags={showAllTags}
              onToggleShowAll={() => setShowAllTags((v) => !v)}
              onToggle={(axis, value) => setFacetSel((sel) => toggleFacet(sel, axis, value))}
              onClear={() => setFacetSel(emptySelection())}
              total={filtered.length}
            />
          </aside>

          <div className="pcat__shelves">
            {filtered.length === 0 && (
              <div className="pcat__empty">
                {query || activeChips(facetSel).length > 0 ? (
                  query ? `No parts match “${query}”.` : 'No parts match these filters.'
                ) : tier === 'local' ? (
                  <>
                    You haven&apos;t made a part yet. Describe one you own and it will show here.{' '}
                    <button
                      type="button"
                      className="pcat__empty-btn"
                      onClick={() => {
                        onClose()
                        window.dispatchEvent(
                          new CustomEvent<OpenPartEditorDetail>(OPEN_PART_EDITOR_EVENT, {
                            detail: { libraryId: LOCAL_LIBRARY_ID, part: null }
                          })
                        )
                      }}
                    >
                      Make a part
                    </button>
                  </>
                ) : tier === 'community' && community?.state === 'loading' ? (
                  'Fetching community parts from the parts catalogue…'
                ) : tier === 'community' && community?.state === 'error' ? (
                  <>
                    Snakie couldn&apos;t reach the parts catalogue. Check you&apos;re online, then try again.{' '}
                    <button type="button" className="pcat__empty-btn" onClick={community.retry}>
                      Try again
                    </button>
                  </>
                ) : tier === 'community' ? (
                  'No community parts yet. Parts other makers share through the parts catalogue will show here.'
                ) : (
                  'No parts match these filters.'
                )}
              </div>
            )}
            {/* Filtered ⇒ ONE grid. The card carries the type the shelf heading
                used to supply, so collapsing loses nothing. */}
            {filtering && filtered.length > 0 && (
              <div className="pcat__grid">
                {filtered.map((item) => (
                  <CatalogCard
                    key={keyOf(item)}
                    item={item}
                    checked={selected.has(keyOf(item))}
                    onToggle={() => toggle(item)}
                    onOpen={(from) => openDetails(item, from)}
                    tier={tierOf(item.libraryId)}
                    showType
                  />
                ))}
              </div>
            )}
            {!filtering &&
              shelves.map((shelf) => (
              <section className="pcat__shelf" key={shelf.category}>
                <h3 className="pcat__shelf-name">
                  {shelf.category}
                  <span className="pcat__shelf-count">{shelf.items.length}</span>
                </h3>
                <div className="pcat__grid">
                  {shelf.items.map((item) => (
                    <CatalogCard
                      key={keyOf(item)}
                      item={item}
                      checked={selected.has(keyOf(item))}
                      onToggle={() => toggle(item)}
                      onOpen={(from) => openDetails(item, from)}
                      tier={tierOf(item.libraryId)}
                    />
                  ))}
                </div>
                </section>
              ))}
          </div>
        </div>

        {/* A part's full details, over the grid rather than instead of it (#748). */}
        {details && (
          <PartDetailsView
            key={keyOf(details)}
            libraryId={details.libraryId}
            part={details.part}
            selected={selected.has(keyOf(details))}
            onToggleSelected={() => toggle(details)}
            origin={detailsOrigin}
            closing={closingDetails}
            onClosed={dropDetails}
            onClose={closeDetails}
            tier={tierOf(details.libraryId)}
          />
        )}
      </div>
    </div>
  )
}

/** One selectable item card — the whole card is the checkbox hit target. */
function CatalogCard({
  item,
  checked,
  onToggle,
  onOpen,
  tier,
  showType = false
}: {
  item: CatalogItem
  checked: boolean
  onToggle: () => void
  /** Open this part's full details (#748) — the hover disclosure. */
  onOpen: (from: { x: number; y: number } | null) => void
  /** How far to trust it (#1440). */
  tier: PartTier
  /** Show the part's type on the card. Set in the FLAT (filtered) grid, where
   *  there is no shelf heading saying it (#747). */
  showType?: boolean
}): JSX.Element {
  const { part } = item
  // Completeness (#1438): only shown while something is left to add, and never
  // on a verified part, which stays quiet.
  const score = useMemo(() => partCompleteness(part), [part])
  const showScore = tier !== 'verified' && score.missing.length > 0  // Hover turns the board over — but only when there is a back to SEE. A part
  // with rear pins and no rear photo would spin to a blank face, which reads as
  // the image failing to load.
  const rearImage = partHasRearImage(part) ? part.rear?.imageData : undefined
  const { face, flipping, flipTo } = useCoinFlip()
  const shown = face === 'rear' ? (rearImage ?? part.imageData) : part.imageData
  // Touch has no hover: a tap would flip the board AND tick the checkbox, and
  // nothing would ever flip it back.
  const hover = (next: PartSide) => (e: ReactPointerEvent) => {
    if (!rearImage || e.pointerType === 'touch') return
    flipTo(next)
  }
  return (
    <label
      className={`pcat__card${checked ? ' is-checked' : ''}`}
      onPointerEnter={hover('rear')}
      onPointerLeave={hover('front')}
    >
      <input type="checkbox" className="pcat__card-input" checked={checked} onChange={onToggle} />
      <span className="pcat__check" aria-hidden="true">
        <svg viewBox="0 0 24 24" className="pcat__check-tick" focusable="false">
          <path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <div className="pcat__card-top">
        <span className="pcat__card-name">{part.name}</span>
      </div>
      <div className={`pcat__card-img${flipping ? ' is-flipping' : ''}`}>
        {shown ? (
          <img src={shown} alt="" draggable={false} />
        ) : (
          <span className="pcat__card-noimg" style={{ background: part.pcbColor || '#2f6b4e' }} aria-hidden="true">
            {(part.name || '?').slice(0, 2).toUpperCase()}
          </span>
        )}
        {/* The disclosure (#748): revealed on hover, its OWN hit area. A click here
            must open the details and NOT tick the card — it is nested in the label
            that IS the checkbox, so it stops the event dead rather than trusting
            the browser's "interactive descendant" rule to do it. */}
        <button
          type="button"
          className="pcat__more"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            // Measure the button against the PANEL, not the viewport: the details
            // are absolutely positioned inside the panel, so that is the box its
            // transform-origin is expressed in.
            const b = e.currentTarget.getBoundingClientRect()
            const panel = e.currentTarget.closest('.pcat__panel')?.getBoundingClientRect()
            onOpen(
              panel
                ? { x: b.left + b.width / 2 - panel.left, y: b.top + b.height / 2 - panel.top }
                : null
            )
          }}
          title={`More about ${part.name}`}
          aria-label={`More about ${part.name}`}
        >
          <svg viewBox="0 0 24 24" className="pcat__more-i" aria-hidden="true" focusable="false">
            <path d="M6 9l6 7 6-7z" fill="currentColor" />
          </svg>
        </button>
      </div>
      <div className="pcat__card-body">
        {showType && part.family && <div className="pcat__card-type">{part.family}</div>}
        {part.description && <div className="pcat__card-desc">{part.description}</div>}
        <div className="pcat__card-meta">
          <PartTierChip tier={tier} />
          {showScore && <CompletenessDots done={score.done} total={score.total} />}
        </div>
        {showScore && <div className="pcat__card-next">{completenessSummary(score)}</div>}
        {!runsMicroPython(part) && <div className="pcat__card-next">{WIRING_ONLY}</div>}
      </div>
    </label>
  )
}
