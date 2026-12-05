import { useRef, useLayoutEffect, useCallback, useMemo, useState, useEffect, type JSX } from 'react'
import { groupByCategory } from './part-categories'
import { PartFacetPanel } from './PartFacetPanel'
import { activeChips, applyFilters, buildFacets, emptySelection, toggleFacet } from './part-facets'
import { useCoinFlip } from '../hooks/useCoinFlip'
import { PartDetailsView } from './PartDetailsView'
import { PartPeek } from './PartPeek'
import { IS_WEB } from '../lib/env'
import { inviteVerb, partsThatNeedYou } from './part-contribute'
import { partHasRearImage } from '../../../shared/part'
import {
  completenessSummary,
  partCompleteness,
  type CompletenessItemId
} from '../../../shared/part-completeness'
import { PART_TIERS, TIER_COPY, libraryTier, type PartTier } from '../../../shared/part-tier'
import { runsMicroPython, WIRING_ONLY } from '../../../shared/part-community'
import { CompletenessDots, PartTierChip } from './PartTierChip'
import {
  OPEN_PART_EDITOR_EVENT,
  LOCAL_LIBRARY_ID,
  type OpenPartEditorDetail
} from './part-editor-events'
import type { PartDefinition } from '../../../shared/part'
import type { PartLibraryWithParts } from '../../../preload/index.d'
import { useGithub } from './PartContribute'
import { isMaintainer, readyForVerified } from './PartCatalogueBits'
import { entryFor, useCatalogueIndex } from '../lib/catalogue-index'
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

export function PartCatalog({
  libraries,
  onClose,
  onAddMany,
  origin,
  closing,
  onClosed,
  community
}: PartCatalogProps): JSX.Element {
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
  const openDetails = (
    item: CatalogItem,
    from: { x: number; y: number } | null,
    invite: CompletenessItemId | null = null
  ): void => {
    setDetailsInvite(invite)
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

  // THE PEEK (stage two of three: grid → peek → full page). Resting the pointer
  // on a card for a moment, or tapping it, grows it into a preview with a + for
  // the picks tray and a chevron to the full page. `anchor` is the card's box in
  // the panel; null means the touch form, a bottom sheet.
  const [peek, setPeek] = useState<{
    item: CatalogItem
    anchor: { left: number; top: number; width: number; height: number } | null
    bounds?: { width: number; height: number }
  } | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimers = useCallback((): void => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    if (leaveTimer.current) clearTimeout(leaveTimer.current)
    hoverTimer.current = leaveTimer.current = null
  }, [])
  useEffect(() => clearTimers, [clearTimers])
  const openPeek = useCallback(
    (item: CatalogItem, card: HTMLElement | null, sheet: boolean): void => {
      clearTimers()
      const panel = panelRef.current?.getBoundingClientRect()
      const r = card?.getBoundingClientRect()
      if (sheet || !panel || !r) {
        setPeek({ item, anchor: null })
        return
      }
      setPeek({
        item,
        anchor: {
          left: r.left - panel.left,
          top: r.top - panel.top,
          width: r.width,
          height: r.height
        },
        bounds: { width: panel.width, height: panel.height }
      })
    },
    [clearTimers]
  )
  const closePeek = useCallback((): void => {
    clearTimers()
    setPeek(null)
  }, [clearTimers])
  /** Moving off a card or the peek closes it after a beat, so the pointer can
   *  cross the gap between the two without the peek vanishing under it. */
  const leaveSoon = useCallback((): void => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = null
    if (leaveTimer.current) clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => setPeek((p) => (p && p.anchor ? null : p)), 260)
  }, [])
  const stay = useCallback((): void => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current)
    leaveTimer.current = null
  }, [])
  // "Add to project" with nothing picked explains itself rather than sitting
  // greyed out (Kev's rule: never disable, guide to the next step).
  const [addHint, setAddHint] = useState(false)
  // The missing detail to open on the part page, when it was opened from the
  // "Parts that need you" shelf's button.
  const [detailsInvite, setDetailsInvite] = useState<CompletenessItemId | null>(null)

  // De-dupe the libraries by id, and list LOCAL (user) libraries first so their
  // part wins a duplicate-id tie in the "All libraries" view.
  const libs = useMemo(() => {
    const byId = new Map<string, PartLibraryWithParts>()
    for (const l of libraries) if (!byId.has(l.id)) byId.set(l.id, l)
    return [...byId.values()].sort(
      (a, b) => (a.source === 'local' ? 0 : 1) - (b.source === 'local' ? 0 : 1)
    )
  }, [libraries])

  // Esc backs out one stage: the hint, then the peek, then a part's details,
  // then the catalog. Esc
  // from the details view has to land you back in the grid you were browsing —
  // closing both would throw away the selection you opened the details to make.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (addHint) setAddHint(false)
      else if (peek) closePeek()
      else if (details) closeDetails()
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, details, closeDetails, peek, closePeek, addHint])

  // Every part across every library, flattened, carrying its library id + the
  // family/name the category grouping reads.
  const allItems = useMemo(
    () =>
      libs.flatMap((lib) =>
        (lib.parts ?? []).map((part) => ({
          libraryId: lib.id,
          part,
          family: part.family,
          name: part.name
        }))
      ),
    [libs]
  )

  // How far to trust each library's parts (#1440): Verified / Community / Mine.
  const tierByLib = useMemo(() => new Map(libs.map((l) => [l.id, libraryTier(l)])), [libs])
  const tierOf = useCallback(
    (libId: string): PartTier => tierByLib.get(libId) ?? 'local',
    [tierByLib]
  )
  const [tier, setTier] = useState<PartTier | 'all'>('all')
  // "Needs help": only parts still missing something (#1436, mockup 3B).
  const [needsHelp, setNeedsHelp] = useState(false)
  // "Ready for Verified" (#1452): only the catalogue maintainer sees it.
  const gh = useGithub()
  const maintainer = isMaintainer(gh.status)
  const catIndex = useCatalogueIndex()
  const [readyOnly, setReadyOnly] = useState(false)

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
    if (tier !== 'all') items = items.filter((i) => tierOf(i.libraryId) === tier)
    if (needsHelp) items = items.filter((i) => partCompleteness(i.part).missing.length > 0)
    if (readyOnly && maintainer) items = items.filter((i) => readyForVerified(entryFor(catIndex, i.part.id)))
    return items
  }, [allItems, libraryId, tier, tierOf, needsHelp, readyOnly, maintainer, catIndex])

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

  // "Parts that need you": shared parts still missing something people feel,
  // on a shelf of their own at the top while browsing everything.
  const needYou = useMemo(
    () =>
      !filtering && tier === 'all' && !needsHelp
        ? partsThatNeedYou(visibleItems, (i) => tierOf(i.libraryId) === 'local')
        : [],
    [filtering, tier, needsHelp, visibleItems, tierOf]
  )

  const toggle = (i: CatalogItem): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      const k = keyOf(i)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })

  const selectedItems = useMemo(
    () => allItems.filter((i) => selected.has(keyOf(i))),
    [allItems, selected]
  )

  const add = (): void => {
    if (selectedItems.length === 0) {
      // Never a dead button: say what to do instead.
      setAddHint((v) => !v)
      return
    }
    onAddMany(selectedItems.map(({ libraryId, part }) => ({ libraryId, part })))
    onClose()
  }

  const makeOwnPart = (): void => {
    onClose()
    window.dispatchEvent(
      new CustomEvent<OpenPartEditorDetail>(OPEN_PART_EDITOR_EVENT, {
        detail: { libraryId: LOCAL_LIBRARY_ID, part: null }
      })
    )
  }

  /** Open the user's own copy of a part in the part editor, to add what it lacks. */
  const editCopy = (item: CatalogItem): void => {
    onClose()
    window.dispatchEvent(
      new CustomEvent<OpenPartEditorDetail>(OPEN_PART_EDITOR_EVENT, {
        detail: { libraryId: LOCAL_LIBRARY_ID, part: { ...item.part } }
      })
    )
  }

  /** The handlers every card shares: rest to peek, tap to peek, tick to pick. */
  const cardProps = (item: CatalogItem): CardHandlers => ({
    checked: selected.has(keyOf(item)),
    peeking: peek?.item === item || (peek != null && keyOf(peek.item) === keyOf(item)),
    onToggle: () => toggle(item),
    onRest: (el) => {
      if (leaveTimer.current) clearTimeout(leaveTimer.current)
      leaveTimer.current = null
      if (peek && keyOf(peek.item) === keyOf(item)) return
      if (hoverTimer.current) clearTimeout(hoverTimer.current)
      hoverTimer.current = setTimeout(() => openPeek(item, el, false), PEEK_DELAY_MS)
    },
    onLeave: leaveSoon,
    onTap: (el, touch) => openPeek(item, el, touch || narrowScreen())
  })

  const openFromPeek = (): void => {
    if (!peek) return
    const { item, anchor } = peek
    closePeek()
    openDetails(
      item,
      anchor ? { x: anchor.left + anchor.width / 2, y: anchor.top + anchor.height / 2 } : null
    )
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
          <span className="pcat__title">Parts</span>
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
            <button
              type="button"
              className={`pcat__tier pcat__tier--help${needsHelp ? ' is-on' : ''}`}
              aria-pressed={needsHelp}
              title="Parts still missing something you could add: a 3-D model, a photo, pin names…"
              onClick={() => setNeedsHelp((v) => !v)}
            >
              Needs help
            </button>
            {maintainer && (
              <button
                type="button"
                className={`pcat__tier${readyOnly ? ' is-on' : ''}`}
                aria-pressed={readyOnly}
                title="Community parts that are complete, or one thing short, ready for you to make Verified"
                onClick={() => setReadyOnly((v) => !v)}
              >
                Ready for Verified
              </button>
            )}
          </div>
          <span className="pcat__spacer" />
          <span className="pcat__count" aria-live="polite">
            {selected.size === 0 ? 'Nothing picked yet' : `${selected.size} picked`}
          </span>
          {/* Always live (never `disabled`): with nothing picked it explains how
              to pick, instead of sitting greyed out with no reason given. */}
          <button
            type="button"
            className={`pcat__add${selected.size === 0 ? ' is-empty' : ''}`}
            onClick={add}
            aria-expanded={selected.size === 0 ? addHint : undefined}
          >
            {selected.size === 0 ? 'Add to project →' : `Add ${selected.size} to project →`}
          </button>
          <button
            type="button"
            className="pcat__close"
            onClick={onClose}
            aria-label="Close catalog"
            title="Close (Esc)"
          >
            ✕
          </button>
          {addHint && selected.size === 0 && (
            <div className="pcat__hint" role="status">
              <b>Nothing picked yet</b>
              <span>
                Rest on a part (or tap it) and press <b>+ Add</b>, or tick a few corners. Then add
                them all at once.
              </span>
              <span className="pcat__hint-acts">
                <button type="button" className="pcat__hint-btn" onClick={() => setAddHint(false)}>
                  Got it
                </button>
                <button type="button" className="pcat__hint-btn" onClick={makeOwnPart}>
                  Make my own part
                </button>
              </span>
            </div>
          )}
        </header>

        {/* The picks tray: what + Add collects, so several parts can be chosen
            without leaving the catalogue, then added together. */}
        {selectedItems.length > 0 && (
          <div className="pcat__tray" aria-label="Your picks">
            <span className="pcat__tray-label">Your picks</span>
            <div className="pcat__tray-list">
              {selectedItems.map((item) => (
                <span className="pcat__pick" key={keyOf(item)}>
                  {item.part.imageData ? (
                    <img src={item.part.imageData} alt="" draggable={false} />
                  ) : (
                    <i style={{ background: item.part.pcbColor || '#2f6b4e' }} aria-hidden="true" />
                  )}
                  <span className="pcat__pick-name">{item.part.name}</span>
                  <button
                    type="button"
                    className="pcat__pick-x"
                    onClick={() => toggle(item)}
                    aria-label={`Take ${item.part.name} out of your picks`}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
            <button
              type="button"
              className="pcat__tray-clear"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
          </div>
        )}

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

          {/* A floating peek is pinned to where its card WAS: scrolling moves
              the card away, so the peek goes too. */}
          <div className="pcat__shelves" onScroll={() => peek?.anchor && closePeek()}>
            {filtered.length === 0 && (
              <div className="pcat__empty">
                {query || activeChips(facetSel).length > 0 ? (
                  query ? (
                    `No parts match “${query}”.`
                  ) : (
                    'No parts match these filters.'
                  )
                ) : tier === 'local' ? (
                  <>
                    You haven&apos;t made a part yet. Describe one you own and it will show here.{' '}
                    <button type="button" className="pcat__empty-btn" onClick={makeOwnPart}>
                      Make a part
                    </button>
                  </>
                ) : tier === 'community' && community?.state === 'loading' ? (
                  'Fetching community parts from the parts catalogue…'
                ) : tier === 'community' && community?.state === 'error' ? (
                  <>
                    Snakie couldn&apos;t reach the parts catalogue. Check you&apos;re online, then
                    try again.{' '}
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
                    tier={tierOf(item.libraryId)}
                    showType
                    {...cardProps(item)}
                  />
                ))}
              </div>
            )}
            {needYou.length > 0 && (
              <section className="pcon__shelf" aria-label="Parts that need you">
                <div className="pcon__shelf-head">
                  <h3 className="pcon__shelf-title">Parts that need you</h3>
                  <span className="pcon__shelf-sub">
                    Each one is missing something you could add, and you&apos;re credited on the
                    part.
                  </span>
                  <button
                    type="button"
                    className="pcon__shelf-all"
                    onClick={() => setNeedsHelp(true)}
                  >
                    See all that need help
                  </button>
                </div>
                <div className="pcon__shelf-grid">
                  {needYou.map(({ item, missing }) => (
                    <div className="pcon__hcard" key={keyOf(item)}>
                      <button
                        type="button"
                        className="pcon__hcard-ph"
                        onClick={() => openDetails(item, null)}
                        aria-label={`More about ${item.part.name}`}
                      >
                        {item.part.imageData ? (
                          <img src={item.part.imageData} alt="" />
                        ) : (
                          <span
                            className="pcat__card-noimg"
                            style={{ background: item.part.pcbColor || '#2f6b4e' }}
                            aria-hidden="true"
                          >
                            {(item.part.name || '?').slice(0, 2).toUpperCase()}
                          </span>
                        )}
                      </button>
                      <div className="pcon__hcard-tx">
                        <span className="pcon__hcard-name">{item.part.name}</span>
                        <ul className="pcon__wants">
                          {missing.slice(0, 3).map((m) => (
                            <li key={m.id}>
                              <span className="pcon__todo" aria-hidden="true" />
                              {m.label}
                            </li>
                          ))}
                        </ul>
                        <button
                          type="button"
                          className="pcon__row-btn"
                          onClick={() => openDetails(item, null, missing[0].id)}
                        >
                          {inviteVerb(missing[0].id)} {missing[0].label.toLowerCase()}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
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
                        tier={tierOf(item.libraryId)}
                        {...cardProps(item)}
                      />
                    ))}
                  </div>
                </section>
              ))}
          </div>
        </div>

        {peek && !peek.anchor && <div className="ppk-scrim" onClick={closePeek} aria-hidden />}
        {peek && (
          <PartPeek
            key={keyOf(peek.item)}
            part={peek.item.part}
            tier={tierOf(peek.item.libraryId)}
            picked={selected.has(keyOf(peek.item))}
            onTogglePick={() => toggle(peek.item)}
            onMore={openFromPeek}
            onClose={closePeek}
            anchor={peek.anchor}
            bounds={peek.bounds}
            onPointerEnter={stay}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') leaveSoon()
            }}
          />
        )}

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
            invites
            openInvite={detailsInvite}
            onEditCopy={IS_WEB ? undefined : () => editCopy(details)}
            onAddNow={() => {
              onAddMany([{ libraryId: details.libraryId, part: details.part }])
              onClose()
            }}
          />
        )}
      </div>
    </div>
  )
}

/** How long the pointer rests on a card before it grows into a peek. Long enough
 *  that sweeping across the grid doesn't fire a peek on every card. */
export const PEEK_DELAY_MS = 900

/** A phone-width window gets the bottom-sheet peek even with a mouse. */
function narrowScreen(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 640
}

interface CardHandlers {
  checked: boolean
  /** Its peek is open. */
  peeking: boolean
  onToggle: () => void
  /** The mouse came to rest on it: start the peek timer. */
  onRest: (el: HTMLElement) => void
  onLeave: () => void
  /** Clicked or tapped: peek straight away. */
  onTap: (el: HTMLElement, touch: boolean) => void
}

/** One card. The card itself opens the peek; the round tick in its corner picks
 *  it without opening anything, for choosing several in a row. */
function CatalogCard({
  item,
  checked,
  peeking,
  onToggle,
  onRest,
  onLeave,
  onTap,
  tier,
  showType = false
}: CardHandlers & {
  item: CatalogItem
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
  const showScore = tier !== 'verified' && score.missing.length > 0
  // Hover turns the board over — but only when there is a back to SEE. A part
  // with rear pins and no rear photo would spin to a blank face, which reads as
  // the image failing to load.
  const rearImage = partHasRearImage(part) ? part.rear?.imageData : undefined
  const { face, flipping, flipTo } = useCoinFlip()
  const shown = face === 'rear' ? (rearImage ?? part.imageData) : part.imageData
  const lastPointer = useRef<string>('mouse')
  return (
    <div
      className={`pcat__card${checked ? ' is-checked' : ''}${peeking ? ' is-peeking' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Preview ${part.name}`}
      aria-haspopup="dialog"
      onPointerDown={(e) => {
        lastPointer.current = e.pointerType
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return
        if (rearImage) flipTo('rear')
        onRest(e.currentTarget)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return
        if (rearImage) flipTo('front')
        onLeave()
      }}
      onClick={(e) =>
        onTap(e.currentTarget, lastPointer.current === 'touch' || lastPointer.current === 'pen')
      }
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter') {
          e.preventDefault()
          onTap(e.currentTarget, false)
        } else if (e.key === ' ') {
          e.preventDefault()
          onToggle()
        }
      }}
    >
      <button
        type="button"
        className="pcat__check"
        aria-pressed={checked}
        aria-label={checked ? `Take ${part.name} out of your picks` : `Pick ${part.name}`}
        title={checked ? 'Picked' : 'Pick it'}
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
      >
        <svg viewBox="0 0 24 24" className="pcat__check-tick" focusable="false" aria-hidden="true">
          <path
            d="M5 12.5l4.2 4.2L19 7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <div className="pcat__card-top">
        <span className="pcat__card-name">{part.name}</span>
      </div>
      <div className={`pcat__card-img${flipping ? ' is-flipping' : ''}`}>
        {shown ? (
          <img src={shown} alt="" draggable={false} />
        ) : (
          <span
            className="pcat__card-noimg"
            style={{ background: part.pcbColor || '#2f6b4e' }}
            aria-hidden="true"
          >
            {(part.name || '?').slice(0, 2).toUpperCase()}
          </span>
        )}
        <span className="pcat__rest" aria-hidden="true" />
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
    </div>
  )
}
