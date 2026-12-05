import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent
} from 'react'
import { Markdown } from './Markdown'
import {
  DEFAULT_EXPANDED,
  DOCS_PAGES,
  RELATED_LESSONS,
  contentsGroups,
  detectProjectParts,
  dialectNote,
  helpTreeFor,
  type HelpNode,
  type ProjectPart
} from './help-content'
import { HELP_ARTICLES } from './help-articles'
import { searchHelp, type HelpDoc, type HelpHit } from './help-search'
import { useHelpDialect } from '../hooks/useHelpDialect'
import { DIALECT_PREFERENCE_LABEL, type DialectPreference } from '../../../shared/dialect-api'
import { DIALECT_LABEL } from '../../../shared/dialect'
import { parsePartHelp, defaultExampleName } from './part-help-meta'
import { subscribeActiveEditor, dispatchOpenView, dispatchShowShortcuts } from './editorBridge'
import { PARTS_CHANGED_EVENT } from './PartsPanel'
import { useWorkspace } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import type { PartLibraryWithParts } from '../../../preload/index.d'
import { openWhatsNew } from '../whatsnew/useWhatsNew'
import { showWelcome } from '../welcome/welcome-store'
import { openHelpTab } from '../help/help-tab-store'
import { loadCourses } from '../lib/courses'
import { formatCourseLink } from '../lib/course-link'
import { COFFEE_URL } from '../../../shared/links'
import './HelpPanel.css'

/** The full online documentation, opened in the browser from the Help panel. */
const DOCS_URL = 'https://docs.snakie.org'

function openExternal(url: string): void {
  void window.api?.openExternal?.(url).catch(() => undefined)
}

/** Search the docs site for what the reader typed (the last search result). */
function docsSearchUrl(q: string): string {
  return `${DOCS_URL}/?q=${encodeURIComponent(q)}`
}

/**
 * Where the reader was (#1511): Help remembers the open article and the scroll
 * position while it is closed (the panel unmounts when another view opens), so
 * a lesson link or a trip to Files doesn't lose their place.
 */
const memory = { selected: null as string | null, scroll: 0, query: '' }

/** One open-a-lesson handle: the course, its lesson index and titles. */
interface LessonRef {
  courseId: string
  courseTitle: string
  index: number
  title: string
}

/** Open a lesson in the Lessons panel (the same route the Welcome tab uses). */
function openLesson(l: LessonRef): void {
  const hash = formatCourseLink(l.courseId, l.index)
  if (window.location.hash !== hash) window.location.hash = hash
  dispatchOpenView('learn')
}

const Chevron = ({ open }: { open: boolean }): JSX.Element => (
  <svg
    className={`help__chev${open ? ' is-open' : ''}`}
    width="12"
    height="12"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 3.5 10.5 8 6 12.5" />
  </svg>
)

const BackIcon = (): JSX.Element => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M10 3 5 8l5 5" />
  </svg>
)

const TabIcon = (): JSX.Element => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="2" y="3" width="12" height="10.5" rx="1.5" />
    <path d="M2 6h12M6 3v3" />
  </svg>
)

const SearchIcon = (): JSX.Element => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3 3" />
  </svg>
)

/** What a part's state says, in words, with its next step (#1515). */
const PART_STATE: Record<ProjectPart['state'], string> = {
  both: 'On the board and in your code',
  code: 'In your code, not on the board yet',
  board: 'On the board, not in your code yet'
}

/**
 * HELP (epic #1508): the Help side view.
 *
 * Contents are plain groups (In this project, Getting started, Instruments,
 * Python reference, the hardware for the Python in use, Board pinouts,
 * Refactoring tips) that open with a chevron. Typing searches the full text of
 * every page, the parts in this project and the lessons. An article reads
 * straight on the panel with a breadcrumb, a Next link, its related lesson and
 * an "Open in a tab" button for long pages.
 *
 * `target` (from an instrument's `?`, right-click help or a deep link, via
 * AppShell) opens a specific article.
 */
export function HelpPanel({ target }: { target?: { id: string; nonce: number } }): JSX.Element {
  const { openFiles, activeId, openBuffer, currentFolder } = useWorkspace()
  const { switchWorkspace } = useWorkspaceLayout()
  const source = openFiles.find((f) => f.id === activeId)?.content ?? ''
  // Which Python the reference pages should teach (#763). Follows the connected
  // board unless the reader has overridden it — see useHelpDialect.
  const { dialect, preference, source: dialectFrom, boardDialect, setPreference } = useHelpDialect()

  // Parts PLACED on the board (robot.yml), so "In this project" covers parts
  // that are wired but not imported yet. Refreshes on cross-window edits.
  const [placedParts, setPlacedParts] = useState<{ lib: string; part: string }[]>([])
  useEffect(() => {
    let live = true
    const load = (): void => {
      window.api.robot
        .load(currentFolder ?? undefined)
        .then((r) => {
          if (live) setPlacedParts((r.parts ?? []).map((p) => ({ lib: p.lib, part: p.part })))
        })
        .catch(() => undefined)
    }
    load()
    const off = window.api.robot.onChanged(load)
    return () => {
      live = false
      off()
    }
  }, [currentFolder])

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(DEFAULT_EXPANDED))
  const [selected, setSelectedState] = useState<string | null>(memory.selected)
  const [query, setQueryState] = useState(memory.query)
  const [libraries, setLibraries] = useState<PartLibraryWithParts[]>([])
  const [cursorLine, setCursorLine] = useState('')
  const [changingDialect, setChangingDialect] = useState(false)
  const [activeHit, setActiveHit] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const articleRef = useRef<HTMLDivElement>(null)

  const setSelected = useCallback((id: string | null) => {
    memory.selected = id
    memory.scroll = 0
    setSelectedState(id)
  }, [])
  const setQuery = useCallback((q: string) => {
    memory.query = q
    setQueryState(q)
    setActiveHit(0)
  }, [])

  // App version, at the foot of the contents (handy in a bug screenshot).
  const [appVersion, setAppVersion] = useState('')
  useEffect(() => {
    void window.api
      ?.appVersion?.()
      .then((v) => setAppVersion(v))
      .catch(() => undefined)
  }, [])

  // Installed libraries (for the part-aware section); refresh on save.
  useEffect(() => {
    const load = (): void => {
      window.api.parts
        .listLibraries()
        .then(setLibraries)
        .catch(() => setLibraries([]))
    }
    load()
    window.addEventListener(PARTS_CHANGED_EVENT, load)
    return () => window.removeEventListener(PARTS_CHANGED_EVENT, load)
  }, [])

  // Track the editor caret's line text so the part under the cursor is tagged.
  useEffect(() => {
    let offCursor = (): void => {}
    const off = subscribeActiveEditor((editor) => {
      offCursor()
      if (!editor) {
        setCursorLine('')
        return
      }
      const read = (): void => {
        const pos = editor.getPosition()
        setCursorLine(pos ? (editor.getModel()?.getLineContent(pos.lineNumber) ?? '') : '')
      }
      read()
      const d = editor.onDidChangeCursorPosition(read)
      offCursor = () => d.dispose()
    })
    return () => {
      offCursor()
      off()
    }
  }, [])

  // Open a specific article when an instrument's `?` (or a deep link) requests it.
  useEffect(() => {
    if (target?.id) {
      setQuery('')
      setSelected(target.id)
    }
  }, [target?.nonce, target?.id, setQuery, setSelected])

  // `/` jumps to search while Help is open (not while typing somewhere else).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (t?.closest?.('.monaco-editor')) return
      e.preventDefault()
      setSelected(null)
      requestAnimationFrame(() => searchRef.current?.focus())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setSelected])

  // The parts in this project + a lookup for their bundled help.
  const projectParts = useMemo<ProjectPart[]>(
    () => detectProjectParts(source, libraries, cursorLine, placedParts),
    [source, libraries, cursorLine, placedParts]
  )
  const partHelp = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of projectParts) m.set(p.articleId, p.part.helpText ?? '')
    return m
  }, [projectParts])

  // The groups, pruned to the runtime in use so a CircuitPython reader is never
  // offered a page that teaches `machine.Pin`.
  const groups = useMemo<HelpNode[]>(() => contentsGroups(helpTreeFor(dialect)), [dialect])

  // Lessons, for search and for "Learn it step by step" (#1514).
  const courses = useMemo(() => loadCourses(), [])
  const lessonFor = useCallback(
    (articleId: string): LessonRef | null => {
      const rel = RELATED_LESSONS[articleId]
      if (!rel) return null
      const course = courses.find((c) => c.id === rel.course)
      const index = course?.lessons.findIndex((l) => l.title === rel.lesson) ?? -1
      if (!course || index < 0) return null
      return { courseId: course.id, courseTitle: course.title, index, title: rel.lesson }
    },
    [courses]
  )

  // Every page with the group it sits in, in reading order (for the breadcrumb,
  // Next and search).
  const pages = useMemo(() => {
    const out: { node: HelpNode; group: string; siblings: HelpNode[] }[] = []
    const walk = (nodes: HelpNode[], group: string): void => {
      const leaves = nodes.filter((n) => n.kind === 'article')
      for (const n of nodes) {
        if (n.kind === 'article') out.push({ node: n, group, siblings: leaves })
        else if (n.children) walk(n.children, n.title)
      }
    }
    for (const g of groups) walk(g.children ?? [], g.title)
    return out
  }, [groups])

  const docs = useMemo<HelpDoc[]>(() => {
    const out: HelpDoc[] = projectParts.map((p) => ({
      id: p.articleId,
      kind: 'part',
      title: p.name,
      where: 'Part in this project',
      body: parsePartHelp(p.part.helpText ?? '').body
    }))
    for (const p of pages) {
      out.push({
        id: p.node.id,
        kind: 'article',
        title: p.node.title,
        where: p.group,
        body: HELP_ARTICLES[p.node.id] ?? '',
        rank: p.node.id.startsWith('refactor-') ? -20 : 0
      })
    }
    for (const c of courses) {
      c.lessons.forEach((l, i) =>
        out.push({
          id: `lesson:${c.id}/${i}`,
          kind: 'lesson',
          title: l.title,
          where: `${c.title} · lesson ${i + 1}`,
          body: l.body
        })
      )
    }
    return out
  }, [projectParts, pages, courses])

  const q = query.trim()
  const hits = useMemo<HelpHit[]>(() => (q ? searchHelp(q, docs) : []), [q, docs])

  const openHit = (hit: HelpHit): void => {
    if (hit.doc.kind === 'lesson') {
      const [courseId, idx] = hit.doc.id.slice('lesson:'.length).split('/')
      const course = courses.find((c) => c.id === courseId)
      if (course)
        openLesson({
          courseId,
          courseTitle: course.title,
          index: Number(idx),
          title: hit.doc.title
        })
      return
    }
    setSelected(hit.doc.id)
  }

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setQuery('')
    } else if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault()
      setActiveHit((i) => Math.min(i + 1, hits.length - 1))
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault()
      setActiveHit((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && hits[activeHit]) {
      e.preventDefault()
      openHit(hits[activeHit])
    }
  }

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // Put the reader back where they were in an article.
  useEffect(() => {
    const el = articleRef.current
    if (!el) return
    el.scrollTop = memory.scroll
    const onScroll = (): void => {
      memory.scroll = el.scrollTop
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [selected])

  // --- Article view -------------------------------------------------------
  if (selected) {
    const page = pages.find((p) => p.node.id === selected)
    const part = projectParts.find((p) => p.articleId === selected)
    const title = page?.node.title ?? part?.name ?? 'Help'
    // A PART article carries optional front matter (#207): a kevsrobots.com
    // guide link + an example to open in a new editor tab.
    const meta = part ? parsePartHelp(partHelp.get(selected) ?? '') : null
    const body = meta ? meta.body : (HELP_ARTICLES[selected] ?? '')
    // A page whose EXAMPLES are MicroPython, opened on a CircuitPython session.
    const note = dialectNote(selected, dialect)
    const crumb = part
      ? 'In this project'
      : page
        ? `${page.group} · ${page.siblings.indexOf(page.node) + 1} of ${page.siblings.length}`
        : 'Help'
    const next = page ? page.siblings[page.siblings.indexOf(page.node) + 1] : undefined
    const lesson = lessonFor(selected)
    return (
      <div className="help">
        <div className="help__head">
          <button
            type="button"
            className="help__back"
            onClick={() => setSelected(null)}
            title="Back to Help"
          >
            <BackIcon />
            Help
          </button>
          <span className="help__head-fill" />
          <button
            type="button"
            className="help__icon-btn"
            onClick={() => openHelpTab(selected, title, (note ? `${note}\n\n` : '') + body)}
            title="Open in a tab"
            aria-label="Open in a tab"
          >
            <TabIcon />
          </button>
        </div>
        <div className="help__article" ref={articleRef}>
          <p className="help__crumb">{crumb}</p>
          <h1 className="help__title">{title}</h1>
          {meta && (meta.guideUrl || meta.exampleCode) && (
            <div className="help__part-actions">
              {meta.guideUrl && (
                <button
                  type="button"
                  className="help__secondary help__secondary--link"
                  onClick={() => openExternal(meta.guideUrl as string)}
                  title={meta.guideUrl}
                >
                  Full guide on kevsrobots.com ↗
                </button>
              )}
              {meta.exampleCode && (
                <button
                  type="button"
                  className="help__secondary"
                  onClick={() =>
                    openBuffer(
                      meta.exampleName || defaultExampleName(selected),
                      meta.exampleCode as string
                    )
                  }
                  title="Open this part's example in a new editor tab"
                >
                  Open the example
                </button>
              )}
            </div>
          )}
          {note && (
            <div className="help-dialect__note" role="note">
              <Markdown source={note} />
            </div>
          )}
          {body ? (
            <Markdown source={body} />
          ) : (
            <p className="help__empty">
              There’s no page for this yet. The{' '}
              <button
                type="button"
                className="help__inline-link"
                onClick={() => openExternal(DOCS_URL)}
              >
                full documentation
              </button>{' '}
              may cover it.
            </p>
          )}
          {lesson && (
            <div className="help__lesson">
              <b>Learn it step by step</b>
              <span>
                “{lesson.title}” in {lesson.courseTitle} walks through this one step at a time.
              </span>
              <button
                type="button"
                className="help__inline-link"
                onClick={() => openLesson(lesson)}
              >
                Start the lesson
              </button>
            </div>
          )}
          {next && (
            <button type="button" className="help__next" onClick={() => setSelected(next.id)}>
              <small>Next</small>
              {next.title} ›
            </button>
          )}
          <button
            type="button"
            className="help__inline-link help__docs-link"
            onClick={() => openExternal(`${DOCS_URL}/${DOCS_PAGES[selected] ?? ''}`)}
            title={`${DOCS_URL}/${DOCS_PAGES[selected] ?? ''}`}
          >
            More on docs.snakie.org ↗
          </button>
        </div>
      </div>
    )
  }

  // --- Contents / search ----------------------------------------------------
  const dialectLine =
    dialect === 'unknown'
      ? boardDialect
        ? 'Showing MicroPython and CircuitPython help, as the board didn’t say which it runs.'
        : 'Showing MicroPython and CircuitPython help until a board connects.'
      : dialectFrom === 'board'
        ? `Showing ${DIALECT_LABEL[dialect]} help, from your board.`
        : `Showing ${DIALECT_LABEL[dialect]} help, as you chose.`

  const renderRows = (nodes: HelpNode[], depth: number): JSX.Element[] =>
    nodes.map((n) => {
      if (n.kind === 'article') {
        return (
          <button
            key={n.id}
            type="button"
            role="treeitem"
            className="help__row"
            style={{ paddingLeft: 26 + depth * 14 }}
            onClick={() => setSelected(n.id)}
          >
            {n.title}
          </button>
        )
      }
      const open = expanded.has(n.id)
      return (
        <div key={n.id} role="group">
          <button
            type="button"
            role="treeitem"
            aria-expanded={open}
            className="help__subhead"
            style={{ paddingLeft: 10 + depth * 14 }}
            onClick={() => toggle(n.id)}
          >
            <Chevron open={open} />
            {n.title}
          </button>
          {open && n.children && renderRows(n.children, depth + 1)}
        </div>
      )
    })

  const projectOpen = expanded.has('in-this-project')
  const grouped = (kind: HelpHit['doc']['kind']): HelpHit[] =>
    hits.filter((h) => h.doc.kind === kind)
  const hitIndex = (h: HelpHit): number => hits.indexOf(h)
  const renderHit = (h: HelpHit): JSX.Element => (
    <button
      key={h.doc.id}
      type="button"
      className={`help__hit${hitIndex(h) === activeHit ? ' is-active' : ''}`}
      onClick={() => openHit(h)}
      onMouseEnter={() => setActiveHit(hitIndex(h))}
    >
      <b>{h.doc.title}</b>
      <span className="help__hit-where">{h.doc.where}</span>
      {h.snippet && (
        <span className="help__hit-snip">
          {h.snippet.before}
          <mark>{h.snippet.match}</mark>
          {h.snippet.after}
        </span>
      )}
    </button>
  )

  return (
    <div className="help">
      <div className="help__head">
        <span className="help__head-title">Help</span>
      </div>
      <div className="help__search">
        <SearchIcon />
        <input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
          placeholder="Search help"
          aria-label="Search help, parts and lessons"
        />
        <kbd>{q ? 'Esc' : '/'}</kbd>
      </div>
      <div className="help-dialect">
        <span>{dialectLine}</span>{' '}
        <button
          type="button"
          className="help__inline-link"
          aria-expanded={changingDialect}
          onClick={() => setChangingDialect((v) => !v)}
        >
          {changingDialect ? 'Done' : 'Change'}
        </button>
        {changingDialect && (
          <div
            className="help-dialect__row"
            role="group"
            aria-label="Which Python the help teaches"
          >
            {(['auto', 'micropython', 'circuitpython'] as DialectPreference[]).map((p) => (
              <button
                key={p}
                type="button"
                className={`help-dialect__pill${preference === p ? ' is-on' : ''}`}
                aria-pressed={preference === p}
                onClick={() => {
                  setPreference(p)
                  setChangingDialect(false)
                }}
                title={
                  p === 'auto'
                    ? 'Follow whichever Python the connected board runs'
                    : `Always show ${DIALECT_PREFERENCE_LABEL[p]} help and completions`
                }
              >
                {p === 'auto' ? 'Follow the board' : DIALECT_PREFERENCE_LABEL[p]}
              </button>
            ))}
          </div>
        )}
      </div>

      {q ? (
        <div className="help__scroll" role="listbox" aria-label="Search results">
          {hits.length === 0 && (
            <p className="help__none">
              Nothing in Help matches “{q}”. Try another word, or search the full documentation.
            </p>
          )}
          {grouped('part').length > 0 && <div className="help__rhead">In this project</div>}
          {grouped('part').map(renderHit)}
          {grouped('article').length > 0 && (
            <div className="help__rhead">Help pages · {grouped('article').length}</div>
          )}
          {grouped('article').map(renderHit)}
          {grouped('lesson').length > 0 && <div className="help__rhead">Lessons</div>}
          {grouped('lesson').map(renderHit)}
          <div className="help__more">
            <button
              type="button"
              className="help__link"
              onClick={() => openExternal(docsSearchUrl(q))}
            >
              Search docs.snakie.org for “{q}”<span>↗</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="help__scroll" role="tree" aria-label="Help contents">
          <div className="help__more help__more--top">
            <button
              type="button"
              className="help__link"
              onClick={() => openExternal(DOCS_URL)}
              title={DOCS_URL}
            >
              Full documentation<span>docs.snakie.org ↗</span>
            </button>
            <button type="button" className="help__link" onClick={showWelcome}>
              Welcome tour
            </button>
            <button type="button" className="help__link" onClick={openWhatsNew}>
              What’s new
            </button>
            <button type="button" className="help__link" onClick={dispatchShowShortcuts}>
              Keyboard shortcuts
            </button>
          </div>

          <div className="help__project">
            <button
              type="button"
              role="treeitem"
              aria-expanded={projectOpen}
              className="help__group"
              onClick={() => toggle('in-this-project')}
            >
              <Chevron open={projectOpen} />
              In this project
            </button>
            {projectOpen &&
              (projectParts.length > 0 ? (
                <>
                  <p className="help__hint">Parts in your project. Their pages follow your code.</p>
                  {projectParts.map((p) => (
                    <div key={p.articleId} className="help__part">
                      <button
                        type="button"
                        className="help__part-open"
                        onClick={() => setSelected(p.articleId)}
                      >
                        <span className={`help__dot help__dot--${p.state}`} aria-hidden="true" />
                        <span className="help__part-text">
                          <span className="help__part-name">{p.name}</span>
                          <span className="help__part-state">{PART_STATE[p.state]}</span>
                        </span>
                        {p.atCursor && <span className="help__chip">At cursor</span>}
                      </button>
                      {p.state === 'code' && (
                        <button
                          type="button"
                          className="help__inline-link help__part-next"
                          onClick={() => switchWorkspace('board')}
                        >
                          Add it in Electronics
                        </button>
                      )}
                      {p.state === 'board' &&
                        (() => {
                          const m = parsePartHelp(p.part.helpText ?? '')
                          return m.exampleCode ? (
                            <button
                              type="button"
                              className="help__inline-link help__part-next"
                              onClick={() =>
                                openBuffer(
                                  m.exampleName || defaultExampleName(p.articleId),
                                  m.exampleCode as string
                                )
                              }
                            >
                              Open the example
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="help__inline-link help__part-next"
                              onClick={() => setSelected(p.articleId)}
                            >
                              See how to use it
                            </button>
                          )
                        })()}
                    </div>
                  ))}
                </>
              ) : (
                <p className="help__hint">
                  No parts yet. Add one in Electronics and its help appears here.{' '}
                  <button
                    type="button"
                    className="help__inline-link"
                    onClick={() => switchWorkspace('board')}
                  >
                    Open Electronics
                  </button>
                </p>
              ))}
          </div>

          {groups.map((g) => {
            const open = expanded.has(g.id)
            return (
              <div key={g.id} role="group">
                <button
                  type="button"
                  role="treeitem"
                  aria-expanded={open}
                  className="help__group"
                  onClick={() => toggle(g.id)}
                >
                  <Chevron open={open} />
                  {g.title}
                </button>
                {open && g.children && renderRows(g.children, 0)}
              </div>
            )
          })}

          {appVersion && (
            <div className="help__more">
              <div className="help__version" title="App version">
                Snakie {appVersion}
              </div>
              {/* Small screens have no status bar, so its coffee cup is here. */}
              <button
                type="button"
                className="help__coffee"
                onClick={() => void window.api.openExternal(COFFEE_URL)}
              >
                ☕ Buy me a coffee
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
