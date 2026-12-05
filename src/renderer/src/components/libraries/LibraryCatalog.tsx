import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  ORIGIN_LABELS,
  categorize,
  compatibility,
  needsOf,
  searchLibraries,
  type Library,
  type LibraryCategory
} from '../../../../shared/libraries/catalogue'
import { useLibraries, type LibrariesApi, type OpenCatalogOptions } from './LibrariesProvider'
import { LibraryAction, LibraryChips } from './library-bits'
import { NoBoardGuide, OnBoardList } from './OnBoardList'
import { dispatchMenuCommand, getActiveEditor } from '../editorBridge'
import '../catalogue-tokens.css'
import './libraries.css'

/**
 * THE LIBRARIES CATALOGUE (#1456)
 * =============================================================================
 *
 * Opens over the app like the Parts catalogue: "On your board" first, then the
 * drivers this project's parts need, Popular, and a shelf for each kind of
 * library. Hover (or tap) a card for the peek, with the one green action:
 * Install on <board>. Search covers names, descriptions, parts and instruments;
 * PyPI and GitHub are one step away under "Can't find it?" (Kev's pick), with
 * the advanced options (other index, .mpy, overwrite) below that.
 */

type SourceFilter = 'all' | 'picks' | 'micropython-lib' | 'parts'
type FitFilter = 'board' | 'any' | 'wifi' | 'bluetooth' | null

const SHELF_SIZE = 8

export function LibraryCatalog({
  initial,
  onClose
}: {
  initial: OpenCatalogOptions
  onClose: () => void
}): JSX.Element | null {
  const libs = useLibraries()
  const [query, setQuery] = useState(initial.query ?? '')
  const [source, setSource] = useState<SourceFilter>('all')
  const [fit, setFit] = useState<FitFilter>(null)
  const [category, setCategory] = useState<LibraryCategory | null>(null)
  const [peek, setPeek] = useState<{ lib: Library; rect: DOMRect | null; pinned: boolean } | null>(
    null
  )
  const [more, setMore] = useState<{ query: string; busy: boolean; found: Library[] } | null>(null)
  const [advanced, setAdvanced] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const narrow = useNarrow()

  useEffect(() => {
    if (!narrow) searchRef.current?.focus()
  }, [narrow])

  // Opened to show one library (from the error card): peek it straight away.
  useEffect(() => {
    if (!libs || !initial.focus) return
    const lib = libs.findForImport(initial.focus)
    if (lib) setPeek({ lib, rect: null, pinned: true })
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (peek) setPeek(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [peek, onClose])

  const filtered = useMemo(() => {
    if (!libs) return []
    let list = query.trim() ? searchLibraries(libs.catalogue, query) : libs.catalogue
    if (source === 'picks') list = list.filter((l) => l.pick)
    else if (source === 'micropython-lib')
      list = list.filter((l) => l.origin === 'micropython-lib' || l.install.kind === 'package')
    else if (source === 'parts') list = list.filter((l) => l.parts.length > 0 || !!l.instrument)
    if (fit === 'board') list = list.filter((l) => compatibility(l, libs.board).fits)
    else if (fit === 'any') list = list.filter((l) => l.needs.length === 0)
    else if (fit === 'wifi') list = list.filter((l) => l.needs.includes('wifi'))
    else if (fit === 'bluetooth') list = list.filter((l) => l.needs.includes('bluetooth'))
    return list
  }, [libs, query, source, fit])

  const byCategory = useMemo(() => {
    const m = new Map<LibraryCategory, Library[]>()
    for (const c of CATEGORY_ORDER) m.set(c, [])
    for (const l of filtered) m.get(l.category)!.push(l)
    return m
  }, [filtered])

  const searchMore = useCallback(async (): Promise<void> => {
    const q = query.trim()
    if (!q) {
      searchRef.current?.focus()
      setMore({ query: '', busy: false, found: [] })
      return
    }
    setMore({ query: q, busy: true, found: [] })
    const found: Library[] = []
    // A github:/gitlab:/URL spec installs as typed.
    if (/^(github:|gitlab:|https?:\/\/)/i.test(q))
      found.push(specLibrary(q, 'Install exactly this spec with mip.'))
    try {
      for (const p of await window.api.packages.search(q)) {
        if (found.some((f) => f.id === p.name.toLowerCase())) continue
        found.push(
          specLibrary(p.name, p.description, p.version, p.source === 'pypi' ? 'pypi' : 'snakie')
        )
      }
    } catch {
      /* shown as "nothing found" */
    }
    setMore({ query: q, busy: false, found })
  }, [query])

  // Hover peek: open after a short dwell, close when the pointer leaves both.
  const hoverTimer = useRef<number>(0)
  const leaveTimer = useRef<number>(0)
  const showPeek = (lib: Library, el: HTMLElement, pinned: boolean): void => {
    window.clearTimeout(leaveTimer.current)
    setPeek({ lib, rect: el.getBoundingClientRect(), pinned })
  }
  const cardHandlers = (lib: Library): React.HTMLAttributes<HTMLDivElement> => ({
    onMouseEnter: (e) => {
      if (narrow) return
      const el = e.currentTarget
      window.clearTimeout(hoverTimer.current)
      hoverTimer.current = window.setTimeout(() => showPeek(lib, el, false), 550)
    },
    onMouseLeave: () => {
      window.clearTimeout(hoverTimer.current)
      leaveTimer.current = window.setTimeout(() => setPeek((p) => (p && !p.pinned ? null : p)), 220)
    },
    onClick: (e) => {
      if ((e.target as HTMLElement).closest('button')) return
      showPeek(lib, e.currentTarget, true)
    }
  })

  if (!libs) return null
  const browsing = !query.trim() && source === 'all' && !fit && !category
  const boardName = libs.board?.short ?? (libs.virtual ? 'virtual board' : 'your board')

  const card = (lib: Library): JSX.Element => (
    <div
      key={lib.id}
      className={`lib-card${peek?.lib.id === lib.id ? ' is-peeked' : ''}`}
      {...cardHandlers(lib)}
      role="group"
      aria-label={lib.name}
    >
      <div className="lib-card__head">
        {lib.parts[0]?.image && <img className="lib-card__thumb" src={lib.parts[0].image} alt="" />}
        <span className="lib-card__name">{lib.name}</span>
        {lib.version && <span className="lib-card__ver">{lib.version}</span>}
      </div>
      <p className="lib-card__desc">{lib.description || lib.title || 'No description yet.'}</p>
      <LibraryChips lib={lib} board={libs.board} />
      <div className="lib-card__foot">
        <LibraryAction lib={lib} libs={libs} />
      </div>
    </div>
  )

  const shelf = (
    title: string,
    list: Library[],
    hint?: string,
    cat?: LibraryCategory
  ): JSX.Element | null =>
    list.length === 0 ? null : (
      <section className="lib-shelf" key={title}>
        <h3 className="lib-shelf__title">
          {title} <small>{list.length}</small>
          {hint && <span className="lib-shelf__hint">{hint}</span>}
          {cat && list.length > SHELF_SIZE && (
            <button type="button" className="lib-shelf__all" onClick={() => setCategory(cat)}>
              Show all {list.length}
            </button>
          )}
        </h3>
        <div className="lib-grid">{list.slice(0, cat ? SHELF_SIZE : undefined).map(card)}</div>
      </section>
    )

  const counts = {
    board: libs.catalogue.filter((l) => compatibility(l, libs.board).fits).length,
    any: libs.catalogue.filter((l) => l.needs.length === 0).length,
    wifi: libs.catalogue.filter((l) => l.needs.includes('wifi')).length,
    bluetooth: libs.catalogue.filter((l) => l.needs.includes('bluetooth')).length
  }

  const segments: [SourceFilter, string][] = [
    ['all', 'All'],
    ['picks', 'Snakie picks'],
    ['micropython-lib', 'micropython-lib'],
    ['parts', 'Part drivers']
  ]

  const list = category ? (byCategory.get(category) ?? []) : filtered

  return (
    <div className="lib-cat" role="dialog" aria-modal="true" aria-label="Libraries">
      <div className="lib-cat__backdrop" onClick={onClose} />
      <div className="lib-cat__panel">
        <header className="lib-cat__head">
          <h2 className="lib-cat__title">Libraries</h2>
          <label className="lib-cat__search">
            <SearchIcon />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder="Search libraries: oled, mqtt, servo…"
              aria-label="Search libraries"
              onChange={(e) => {
                setQuery(e.target.value)
                setCategory(null)
                setMore(null)
              }}
            />
          </label>
          <div className="lib-seg" role="tablist" aria-label="Which libraries">
            {segments.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={source === id}
                className={source === id ? 'is-on' : ''}
                onClick={() => setSource(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="lib-grow" />
          {libs.connected ? (
            <span className="lib-cat__board" title="The board libraries install onto">
              <span className="lib-dot" aria-hidden="true" />
              <b>{libs.board?.short ?? (libs.virtual ? 'Virtual board' : 'Board')}</b>
              {libs.virtual ? ' virtual' : ' connected'}
            </span>
          ) : (
            <button
              type="button"
              className="lib-cat__board lib-cat__board--none"
              onClick={libs.connectBoard}
            >
              No board yet
            </button>
          )}
          <button
            type="button"
            className="lib-cat__close"
            onClick={onClose}
            aria-label="Close the catalogue"
            title="Close (Esc)"
          >
            ✕
          </button>
        </header>

        <div className="lib-cat__body">
          <aside className="lib-rail" aria-label="Filters">
            <h4>Works on</h4>
            <Facet
              on={fit === 'board'}
              label={libs.board ? `Your ${libs.board.short}` : 'Your board'}
              n={counts.board}
              onClick={() => setFit(fit === 'board' ? null : 'board')}
            />
            <Facet
              on={fit === 'any'}
              label="Any board"
              n={counts.any}
              onClick={() => setFit(fit === 'any' ? null : 'any')}
            />
            <Facet
              on={fit === 'wifi'}
              label="Needs Wi-Fi"
              n={counts.wifi}
              onClick={() => setFit(fit === 'wifi' ? null : 'wifi')}
            />
            <Facet
              on={fit === 'bluetooth'}
              label="Needs Bluetooth"
              n={counts.bluetooth}
              onClick={() => setFit(fit === 'bluetooth' ? null : 'bluetooth')}
            />
            <h4>What it does</h4>
            {CATEGORY_ORDER.map((c) => (
              <Facet
                key={c}
                on={category === c}
                label={CATEGORY_LABELS[c]}
                n={byCategory.get(c)?.length ?? 0}
                onClick={() => setCategory(category === c ? null : c)}
              />
            ))}
            <div className="lib-rail__more">
              Can&rsquo;t find it?
              <button type="button" className="lib-link" onClick={() => void searchMore()}>
                Search PyPI and GitHub too ›
              </button>
              <button
                type="button"
                className="lib-link lib-link--quiet"
                onClick={() => setAdvanced((v) => !v)}
                aria-expanded={advanced}
              >
                Advanced: other index, .mpy, overwrite
              </button>
              {advanced && <AdvancedOptions libs={libs} />}
            </div>
          </aside>

          <main className="lib-cat__main">
            {narrow && (
              <div className="lib-chiprow" role="toolbar" aria-label="What it does">
                <button
                  type="button"
                  className={fit === 'board' ? 'is-on' : ''}
                  onClick={() => setFit(fit === 'board' ? null : 'board')}
                >
                  {libs.board ? `Your ${libs.board.short}` : 'Your board'}
                </button>
                {CATEGORY_ORDER.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={category === c ? 'is-on' : ''}
                    onClick={() => setCategory(category === c ? null : c)}
                  >
                    {CATEGORY_LABELS[c]}
                  </button>
                ))}
              </div>
            )}

            {libs.dialect === 'circuitpython' && (
              <p className="lib-note">
                This board runs CircuitPython, so the micropython-lib list is left out: those
                libraries won&rsquo;t import on it. Snakie&rsquo;s own drivers below still install
                from the Adafruit bundle.
              </p>
            )}

            {browsing && (
              <section className="lib-shelf">
                <h3 className="lib-shelf__title">
                  On your board{' '}
                  {libs.onBoard && <small>{libs.onBoard.length + libs.ownFiles.length}</small>}
                  {libs.connected && (
                    <span className="lib-shelf__hint">
                      {boardName}
                      {libs.builtIn.length > 0
                        ? ` · plus ${libs.builtIn.length} built into its firmware`
                        : ''}
                    </span>
                  )}
                  {libs.flash && (
                    <span className="lib-storage">
                      Storage
                      <span className="lib-storage__bar" aria-hidden="true">
                        <i
                          style={{
                            width: `${Math.min(100, Math.round((libs.flash.usedKb / libs.flash.totalKb) * 100))}%`
                          }}
                        />
                      </span>
                      {formatKb(libs.flash.usedKb)} of {formatKb(libs.flash.totalKb)} used
                    </span>
                  )}
                </h3>
                {libs.connected ? <OnBoardList libs={libs} /> : <NoBoardGuide libs={libs} />}
              </section>
            )}

            {more && (
              <section className="lib-shelf">
                <h3 className="lib-shelf__title">
                  More sources
                  <span className="lib-shelf__hint">
                    {more.busy
                      ? `Searching PyPI for "${more.query}"…`
                      : !more.query
                        ? 'Type a name in the search box first, then press "Search PyPI and GitHub too" again.'
                        : more.found.length === 0
                          ? `Nothing on PyPI called "${more.query}". A github: link installs too: paste it in the search box.`
                          : 'From PyPI and links. Not checked by Snakie: read what a library does before you install it.'}
                  </span>
                </h3>
                {more.found.length > 0 && <div className="lib-grid">{more.found.map(card)}</div>}
              </section>
            )}

            {browsing ? (
              <>
                {shelf(
                  'For your parts',
                  libs.forParts,
                  'drivers for the parts you placed in Electronics'
                )}
                {shelf(
                  'Popular',
                  libs.catalogue.filter((l) => l.popular)
                )}
                {CATEGORY_ORDER.map((c) =>
                  shelf(CATEGORY_LABELS[c], byCategory.get(c) ?? [], undefined, c)
                )}
              </>
            ) : list.length > 0 ? (
              <section className="lib-shelf">
                <h3 className="lib-shelf__title">
                  {category
                    ? CATEGORY_LABELS[category]
                    : query.trim()
                      ? `Libraries for "${query.trim()}"`
                      : 'Libraries'}{' '}
                  <small>{list.length}</small>
                  {(category || fit || source !== 'all') && (
                    <button
                      type="button"
                      className="lib-shelf__all"
                      onClick={() => {
                        setCategory(null)
                        setFit(null)
                        setSource('all')
                      }}
                    >
                      Show everything
                    </button>
                  )}
                </h3>
                <div className="lib-grid">{list.map(card)}</div>
              </section>
            ) : (
              <div className="lib-empty">
                <p>
                  No library here matches{query.trim() ? ` "${query.trim()}"` : ' these filters'}.
                  It may be on PyPI or GitHub.
                </p>
                <button
                  type="button"
                  className="lib-btn lib-btn--soft"
                  onClick={() => void searchMore()}
                >
                  Search PyPI and GitHub too
                </button>
              </div>
            )}
          </main>
        </div>

        {peek && (
          <Peek
            lib={peek.lib}
            rect={peek.rect}
            narrow={narrow}
            libs={libs}
            onClose={() => setPeek(null)}
            onEnter={() => window.clearTimeout(leaveTimer.current)}
            onLeave={() => {
              if (!peek.pinned) leaveTimer.current = window.setTimeout(() => setPeek(null), 220)
            }}
          />
        )}

        {libs.justInstalled && <Toast libs={libs} />}
      </div>
    </div>
  )
}

function Facet({
  on,
  label,
  n,
  onClick
}: {
  on: boolean
  label: string
  n: number
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      className={`lib-facet${on ? ' is-on' : ''}`}
      aria-pressed={on}
      onClick={onClick}
    >
      <span>{label}</span>
      <b>{n}</b>
    </button>
  )
}

function AdvancedOptions({ libs }: { libs: LibrariesApi }): JSX.Element {
  return (
    <div className="lib-adv">
      <label>
        <input
          type="checkbox"
          checked={libs.options.overwrite}
          onChange={(e) => libs.setOptions({ overwrite: e.target.checked })}
        />
        Overwrite files already on the board
      </label>
      <label>
        <input
          type="checkbox"
          checked={libs.options.mpy}
          onChange={(e) => libs.setOptions({ mpy: e.target.checked })}
        />
        Ask for compiled .mpy files (faster, but can&rsquo;t be read)
      </label>
      <label className="lib-adv__field">
        Other package index
        <input
          type="text"
          value={libs.options.index}
          placeholder="https://micropython.org/pi/v2"
          onChange={(e) => libs.setOptions({ index: e.target.value })}
        />
      </label>
    </div>
  )
}

function Peek({
  lib,
  rect,
  narrow,
  libs,
  onClose,
  onEnter,
  onLeave
}: {
  lib: Library
  rect: DOMRect | null
  narrow: boolean
  libs: LibrariesApi
  onClose: () => void
  onEnter: () => void
  onLeave: () => void
}): JSX.Element {
  const [copied, setCopied] = useState(false)
  const importLine = `import ${lib.name}`
  const fitChip = compatibility(lib, libs.board)
  const style: React.CSSProperties = {}
  if (!narrow) {
    const W = 460
    const left = rect
      ? Math.min(Math.max(16, rect.left + rect.width / 2 - W / 2), window.innerWidth - W - 16)
      : window.innerWidth / 2 - W / 2
    const top = rect ? Math.min(Math.max(16, rect.top - 24), window.innerHeight - 440) : 120
    style.left = left
    style.top = Math.max(16, top)
  }
  const addImport = (): void => {
    const ed = getActiveEditor()
    const model = ed?.getModel()
    if (!ed || !model) return
    const text = model.getValue()
    if (new RegExp(`^\\s*(import|from)\\s+${lib.name.replace('.', '\\.')}\\b`, 'm').test(text))
      return
    // After the last import at the top, or on line 1.
    const lines = text.split('\n')
    let at = 0
    for (let i = 0; i < Math.min(lines.length, 60); i++)
      if (/^(import|from)\s/.test(lines[i])) at = i + 1
    ed.executeEdits('libraries', [
      {
        range: { startLineNumber: at + 1, startColumn: 1, endLineNumber: at + 1, endColumn: 1 },
        text: `${importLine}\n`
      }
    ])
    onClose()
  }
  return (
    <>
      {narrow && <div className="lib-peek-scrim" onClick={onClose} />}
      <div
        className={`lib-peek${narrow ? ' lib-peek--sheet' : ''}`}
        style={style}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        role="dialog"
        aria-label={`${lib.name} details`}
      >
        {narrow && <div className="lib-peek__grip" aria-hidden="true" />}
        <h2 className="lib-peek__name">{lib.name}</h2>
        <div className="lib-peek__sub">
          <span>
            {CATEGORY_LABELS[lib.category]} ·{' '}
            {lib.pick && lib.origin === 'micropython-lib'
              ? 'micropython-lib'
              : ORIGIN_LABELS[lib.origin]}
          </span>
          {lib.instrument && <span className="lib-chip lib-chip--info">{lib.instrument}</span>}
          <span className={`lib-chip lib-chip--${fitChip.tone}`}>
            {fitChip.tone === 'ok' ? '✓ ' : ''}
            {fitChip.text}
          </span>
        </div>
        <p className="lib-peek__lead">{lib.description || lib.title || 'No description yet.'}</p>
        <div className="lib-peek__facts">
          {lib.version && (
            <span>
              <b>{lib.version}</b> version
            </span>
          )}
          {lib.install.kind === 'part' && (
            <span>
              <b>
                {lib.install.drivers.length} file{lib.install.drivers.length === 1 ? '' : 's'}
              </b>{' '}
              from the part
            </span>
          )}
          <span>
            Goes in <b className="lib-mono">/lib</b>
          </span>
          {lib.parts.length > 0 && (
            <span>
              Drives <b>{lib.parts.map((p) => p.name).join(', ')}</b>
            </span>
          )}
        </div>
        <div className="lib-peek__snip">
          <code>{importLine}</code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(importLine).then(
                () => setCopied(true),
                () => undefined
              )
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="lib-peek__acts">
          <LibraryAction lib={lib} libs={libs} size="lg" />
          <button
            type="button"
            className="lib-btn lib-btn--lg"
            onClick={addImport}
            title="Add the import line to the file you have open"
          >
            Add to my code
          </button>
          <span className="lib-grow" />
          {lib.docs && (
            <a className="lib-link" href={lib.docs} target="_blank" rel="noreferrer">
              Docs ↗
            </a>
          )}
        </div>
        <div className="lib-peek__esc">
          {narrow ? (
            'Tap outside to close'
          ) : (
            <>
              Move away or press <kbd>Esc</kbd> to close
            </>
          )}
        </div>
      </div>
    </>
  )
}

function Toast({ libs }: { libs: LibrariesApi }): JSX.Element | null {
  const lib = libs.justInstalled
  useEffect(() => {
    if (!lib) return
    const t = window.setTimeout(libs.dismissJustInstalled, 9000)
    return () => window.clearTimeout(t)
  }, [lib, libs.dismissJustInstalled])
  if (!lib) return null
  const pkg = libs.onBoard?.find((p) => p.name.toLowerCase() === lib.id)
  return (
    <div className="lib-toast" role="status">
      <span>
        <b>{lib.name}</b> is on your board
        {pkg ? `, in ${pkg.path.replace(/\/[^/]*$/, '') || '/'}` : ''}.
      </span>
      <button
        type="button"
        className="lib-btn lib-btn--sm lib-btn--go"
        onClick={() => {
          libs.dismissJustInstalled()
          dispatchMenuCommand('device.run')
        }}
      >
        ▶ Run again
      </button>
      {pkg && (
        <button
          type="button"
          className="lib-btn lib-btn--sm"
          onClick={() => {
            libs.dismissJustInstalled()
            void libs.remove(pkg)
          }}
        >
          Undo
        </button>
      )}
    </div>
  )
}

/** A library from PyPI or a typed spec, for the "More sources" shelf. */
function specLibrary(
  spec: string,
  description: string,
  version?: string,
  origin: 'pypi' | 'snakie' = 'pypi'
): Library {
  return {
    id: spec.toLowerCase(),
    name: spec,
    description,
    version,
    origin,
    category: categorize(spec, description),
    needs: needsOf(spec),
    parts: [],
    install: { kind: 'package', spec }
  }
}

function formatKb(kb: number): string {
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`
}

function useNarrow(): boolean {
  const q = '(max-width: 640px)'
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.(q).matches
  )
  useEffect(() => {
    const m = window.matchMedia?.(q)
    if (!m) return
    const on = (): void => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return !!narrow
}

function SearchIcon(): JSX.Element {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3.5 3.5" />
    </svg>
  )
}
