/**
 * HELP content model (epic #1508): the contents the Help panel lists.
 *
 * Static contents (Getting started · Reference · Instruments) plus a runtime
 * "In this project" section built by {@link detectProjectParts} from the active
 * file's hardware usage. Article bodies live in {@link ./help-articles}.
 *
 * ## Dialect (#763, epic #209)
 *
 * Pages carry a {@link DialectScope}, and {@link helpTreeFor} prunes the tree to
 * the runtime in use — so a CircuitPython session is never offered "Pins & GPIO"
 * teaching `machine.Pin`, and a MicroPython one isn't shown `digitalio`. Pages
 * with no scope are plain Python (control flow, types, the panels themselves)
 * and appear on both.
 *
 * An UNESTABLISHED dialect shows everything, because somebody reading before
 * they plug a board in should not be shown one runtime's answer as if it were
 * the only one — see `inScope` in `shared/dialect-api.ts`.
 *
 * To add a page: drop `./help/<id>.md`, add a node here with the right `scope`.
 */
import { INSTRUMENTS, isShipped } from './instruments-registry'
import { inScope, type DialectScope } from '../../../shared/dialect-api'
import type { Dialect } from '../../../shared/dialect'
import { findPart } from '../../../shared/part'
import type { PartDefinition, PartLibraryWithParts } from '../../../preload/index.d'
import { HELP_ARTICLES } from './help-articles'
import { ALL_RULES } from '../../../shared/refactor/rules'
import type { RefactorCategory } from '../../../shared/refactor/types'

export type HelpKind = 'shelf' | 'collection' | 'section' | 'article'

export interface HelpNode {
  id: string
  kind: HelpKind
  title: string
  /** Mono descriptor shown after the title (e.g. a part's import name). */
  meta?: string
  /** Icon accent colour (defaults per kind). */
  accent?: string
  children?: HelpNode[]
  /** "In This Project" rows: a live/connected dot. */
  live?: boolean
  /** Runtime: the part whose declaration the caret is on. */
  atCursor?: boolean
  /** Which runtimes this page is true for. Absent = plain Python, so both. */
  scope?: DialectScope
}

/** Icon accents for the evergreen sections (from the design tokens). */
const A = {
  gettingStarted: '#37884a',
  reference: '#b58a2e',
  language: '#3f74ad',
  micropython: '#3f74ad',
  // Purple sets the CircuitPython book apart at a glance from the blue
  // MicroPython one, which matters most when both are on screen (`unknown`).
  circuitpython: '#7a4fa8',
  pinouts: '#c07a2a',
  instruments: '#2f7c70',
  page: '#8a7f62',
  project: '#2f7c70'
}

/**
 * The "Refactoring" book (epic #634 §2.4), built FROM the rule catalogue rather
 * than listed by hand.
 *
 * Every rule declares its own `helpArticle` id and the preview modal's "Why?"
 * button opens exactly that page, so generating the tree from `ALL_RULES` is
 * what guarantees the two can never drift: add a rule, and its page appears in
 * the contents automatically. (A rule whose `./help/<id>.md` is missing still
 * shows the panel's "not written yet" placeholder, which is the visible nudge.)
 *
 * These pages are the teaching payload of the whole epic — the difference
 * between a linter that says *what* and a tutor that says *why*.
 */
const REFACTOR_BOOKS: {
  category: RefactorCategory
  id: string
  title: string
  scope?: DialectScope
}[] = [
  { category: 'control-flow', id: 'refactor-control-flow', title: 'Nesting and control flow' },
  { category: 'conditionals', id: 'refactor-conditionals', title: 'Conditionals and constants' },
  { category: 'loops', id: 'refactor-loops', title: 'Loops and data' },
  { category: 'extraction', id: 'refactor-extraction', title: 'Extracting and naming' },
  { category: 'functions', id: 'refactor-functions', title: 'Functions, classes and resources' },
  // These two are not "MicroPython flavoured advice" — they are advice that only
  // exists on MicroPython. `const()` is a compiler feature CircuitPython has no
  // equivalent of, `ticks_diff` is a MicroPython API, and viper and PIO are not
  // CircuitPython concepts at all. Showing them to a CircuitPython reader would
  // be teaching them about a language they are not using (#763).
  {
    category: 'micropython',
    id: 'refactor-micropython',
    title: 'MicroPython-specific',
    scope: 'micropython'
  },
  {
    category: 'board',
    id: 'refactor-board',
    title: 'Board-specific optimisation',
    scope: 'micropython'
  }
]

/** One section per rule family, ordered by catalogue number within each. */
function refactorSections(): HelpNode[] {
  const out: HelpNode[] = []
  for (const book of REFACTOR_BOOKS) {
    const rules = ALL_RULES.filter((r) => r.category === book.category).sort(
      (a, b) => a.catalogue - b.catalogue
    )
    if (rules.length === 0) continue
    // Two rules can legitimately share an article; show it once.
    const seen = new Set<string>()
    const children: HelpNode[] = []
    for (const rule of rules) {
      if (seen.has(rule.helpArticle)) continue
      seen.add(rule.helpArticle)
      children.push({
        id: rule.helpArticle,
        kind: 'article',
        title: rule.title,
        accent: A.page,
        scope: book.scope
      })
    }
    out.push({
      id: book.id,
      kind: 'section',
      title: book.title,
      accent: A.page,
      scope: book.scope,
      children
    })
  }
  return out
}

/**
 * Names that only exist on MicroPython. Kept in step with the same list in
 * `test/helpContent.test.ts`, which is what enforces the rule that a
 * CircuitPython-visible page containing any of them must carry a note.
 */
const MICROPYTHON_ONLY_CODE = [
  /\bmachine\b/,
  /\bPin\(/,
  /\bPin\.[A-Z]/,
  /\bADC\(/,
  /\bPWM\(/,
  /\bsleep_ms\b/,
  /\bsleep_us\b/,
  /\bticks_(ms|us|cpu|diff|add)\b/,
  /\bduty_u16\b/,
  /\bread_u16\b/,
  /\buasyncio\b/,
  /\bmip\.install\b/
]

/** Does this article's fenced Python contain a MicroPython-only name? */
function articleUsesMicroPython(markdown: string): boolean {
  const blocks = markdown.match(/```(?:python|py)?\n[\s\S]*?```/g) ?? []
  return blocks.some((block) => MICROPYTHON_ONLY_CODE.some((re) => re.test(block)))
}

/** Article ids for rules whose family is shown on every runtime. */
function crossDialectRefactorArticles(): string[] {
  const scoped = new Set(
    REFACTOR_BOOKS.filter((b) => b.scope).map((b) => b.category as RefactorCategory)
  )
  return ALL_RULES.filter((r) => !scoped.has(r.category)).map((r) => r.helpArticle)
}

/** The evergreen contents (everything except the runtime "In This Project"). */
export const HELP_SECTIONS: HelpNode[] = [
  {
    id: 'getting-started',
    kind: 'section',
    title: 'Getting started',
    accent: A.gettingStarted,
    children: [
      { id: 'gs-connect', kind: 'article', title: 'Connect your board', accent: '#3f74ad' },
      { id: 'gs-virtual-board', kind: 'article', title: 'The virtual board', accent: '#3f74ad' },
      // "Write & run code" means something different on each runtime: MicroPython
      // runs what Snakie sends, CircuitPython boots code.py and re-runs it on
      // every save. Two pages rather than one hedged page.
      {
        id: 'gs-run',
        kind: 'article',
        title: 'Write and run code',
        accent: '#37a04f',
        scope: 'micropython'
      },
      {
        id: 'cp-code-py',
        kind: 'article',
        title: 'Write and run code (code.py)',
        accent: '#37a04f',
        scope: 'circuitpython'
      },
      {
        id: 'cp-readonly',
        kind: 'article',
        title: 'The read-only filesystem',
        accent: '#c2483a',
        scope: 'circuitpython'
      },
      { id: 'gs-instruments', kind: 'article', title: 'Using instruments', accent: '#8b5fc0' },
      { id: 'gs-board-view', kind: 'article', title: 'The board view', accent: '#2f7c70' },
      { id: 'gs-files', kind: 'article', title: 'Files and sync', accent: '#c07a2a' },
      {
        id: 'gs-firmware',
        kind: 'article',
        title: 'Flash MicroPython firmware',
        accent: '#c2483a',
        scope: 'micropython'
      },
      {
        id: 'cp-firmware',
        kind: 'article',
        title: 'Flash CircuitPython firmware',
        accent: '#c2483a',
        scope: 'circuitpython'
      },
      {
        id: 'gs-packages',
        kind: 'article',
        title: 'Install packages (mip)',
        accent: '#3f74ad',
        scope: 'micropython'
      },
      {
        id: 'cp-libraries',
        kind: 'article',
        title: 'Install libraries (the bundle)',
        accent: '#3f74ad',
        scope: 'circuitpython'
      },
      { id: 'gs-validation', kind: 'article', title: 'Problems and validation', accent: '#b58a2e' },
      { id: 'gs-git', kind: 'article', title: 'Version control (Git)', accent: '#37884a' },
      { id: 'gs-chat', kind: 'article', title: 'AI chat and autocomplete', accent: '#8b5fc0' },
      { id: 'gs-updater', kind: 'article', title: 'Keeping Snakie up to date', accent: '#8a7f62' }
    ]
  },
  {
    id: 'instruments',
    kind: 'section',
    title: 'Instruments',
    accent: A.instruments,
    // One article per registered instrument; the "?" button on each instrument
    // opens `inst-<id>`. The page icon takes the instrument's accent.
    // Hidden instruments (#1386) have no entry point, so no article in the list.
    children: INSTRUMENTS.filter(isShipped).map((d) => ({
      id: `inst-${d.id}`,
      kind: 'article' as const,
      title: d.name,
      accent: d.accent
    }))
  },
  {
    id: 'reference',
    kind: 'collection',
    title: 'Reference',
    accent: A.reference,
    children: [
      // Plain Python — identical on both runtimes, so it is NOT duplicated per
      // dialect. Keep it that way: anything that would need a different example
      // on CircuitPython belongs in one of the two hardware sections below.
      {
        id: 'ref-python',
        kind: 'section',
        title: 'Python reference',
        accent: A.language,
        children: [
          { id: 'ref-print', kind: 'article', title: 'print and the REPL', accent: A.page },
          { id: 'ref-flow', kind: 'article', title: 'Control flow', accent: A.page },
          { id: 'ref-functions', kind: 'article', title: 'Functions', accent: A.page },
          { id: 'ref-types', kind: 'article', title: 'Values and types', accent: A.page },
          // The Dictionaries drawer (#1120, epic #1119) — a whole category that
          // did not exist, so the reference gets a page of its own rather than
          // a paragraph inside "Values & types".
          { id: 'ref-dicts', kind: 'article', title: 'Dictionaries', accent: A.page },
          { id: 'ref-builtins', kind: 'article', title: 'Built-in functions', accent: A.page },
          // Bits, hex and masking (#1127, epic #1119). Plain Python, so it sits
          // here rather than in the MicroPython section — but it is here
          // BECAUSE of MicroPython: a status register is the first place most
          // learners meet `&`, and the Maths drawer's bitwise blocks all point
          // at this page.
          { id: 'ref-bits', kind: 'article', title: 'Bits and bitwise maths', accent: A.page },
          { id: 'ref-classes', kind: 'article', title: 'Classes', accent: A.page },
          { id: 'ref-exceptions', kind: 'article', title: 'Errors and exceptions', accent: A.page },
          { id: 'ref-imports', kind: 'article', title: 'Imports and modules', accent: A.page },
          // Files and `with` (#1132, epic #1119). It sits in the plain-Python
          // section because `open` is core to both runtimes — but it carries
          // CircuitPython's read-only filesystem in a section of its own,
          // because that is the one thing about it that is not the same.
          { id: 'ref-files', kind: 'article', title: 'Files on the board', accent: A.page },
          // The seam between the two worlds (#1018): it sits in the Python
          // section rather than a Blocks one because that is where a learner
          // who has started reading the code will already be.
          //
          // SCOPED to MicroPython even though it lives in the plain-Python
          // section: the Blocks generator targets `machine`, `snakie` and
          // `instruments`, so its examples are MicroPython and a CircuitPython
          // reader would be shown code that cannot run on their board.
          {
            id: 'blocks-python',
            kind: 'article',
            title: 'Writing Python in blocks',
            accent: A.page,
            scope: 'micropython'
          }
        ]
      },
      {
        id: 'ref-micropython',
        kind: 'section',
        title: 'MicroPython hardware',
        accent: A.micropython,
        scope: 'micropython',
        children: [
          { id: 'ref-pins', kind: 'article', title: 'Pins and GPIO', accent: A.page },
          { id: 'ref-timing', kind: 'article', title: 'Timing', accent: A.page },
          { id: 'ref-i2c', kind: 'article', title: 'I²C', accent: A.page },
          { id: 'ref-spi', kind: 'article', title: 'SPI', accent: A.page },
          { id: 'ref-uart', kind: 'article', title: 'UART', accent: A.page },
          { id: 'ref-pwm', kind: 'article', title: 'PWM', accent: A.page }
        ]
      },
      {
        id: 'ref-circuitpython',
        kind: 'section',
        title: 'CircuitPython hardware',
        accent: A.circuitpython,
        scope: 'circuitpython',
        children: [
          { id: 'cp-board', kind: 'article', title: 'board — this board’s pins', accent: A.page },
          {
            id: 'cp-digitalio',
            kind: 'article',
            title: 'Pins and GPIO (digitalio)',
            accent: A.page
          },
          { id: 'cp-analogio', kind: 'article', title: 'Analogue (analogio)', accent: A.page },
          { id: 'cp-pwmio', kind: 'article', title: 'PWM (pwmio)', accent: A.page },
          { id: 'cp-busio', kind: 'article', title: 'I²C, SPI and UART (busio)', accent: A.page },
          { id: 'cp-timing', kind: 'article', title: 'Timing', accent: A.page },
          {
            id: 'cp-from-micropython',
            kind: 'article',
            title: 'Coming from MicroPython',
            accent: A.page
          }
        ]
      },
      {
        id: 'ref-pinouts',
        kind: 'section',
        title: 'Board pinouts',
        accent: A.pinouts,
        children: [{ id: 'ref-pinout', kind: 'article', title: 'Board pinouts', accent: A.page }]
      }
    ]
  },
  {
    // Epic #634. Right-clicking a smell opens the matching page here, but the
    // book stands on its own too — it is a short course in why MicroPython code
    // goes wrong, which is worth reading before you hit the problem.
    id: 'refactoring',
    kind: 'collection',
    title: 'Refactoring tips',
    accent: A.reference,
    children: refactorSections()
  }
]

/** Node ids that start EXPANDED (the rest collapse): the reader's own parts and
 *  the getting-started pages; the reference opens when asked (#1511). */
export const DEFAULT_EXPANDED = new Set(['in-this-project', 'getting-started'])

/**
 * The contents as the panel lists them (#1511): plain groups, one level. The
 * Reference collection is a filing detail, so its books (Python reference,
 * MicroPython hardware, Board pinouts…) become top-level groups of their own;
 * a book with a single page (pinouts) is that page's group all the same.
 */
export function contentsGroups(tree: HelpNode[]): HelpNode[] {
  return tree.flatMap((n) => (n.id === 'reference' && n.children ? n.children : [n]))
}

/**
 * The docs.snakie.org guide that goes deeper than a Help page (#1513). Help
 * keeps the short answer; the guide is the long form. Paths are the docs site's
 * page paths (MkDocs directory URLs). A page with no guide links to the docs home.
 */
export const DOCS_PAGES: Record<string, string> = {
  'gs-connect': 'guides/connect-board/',
  'gs-run': 'guides/run-and-stop/',
  'cp-code-py': 'guides/run-and-stop/',
  'gs-board-view': 'guides/board-view/',
  'gs-files': 'guides/manage-files/',
  'gs-firmware': 'guides/flash-firmware/',
  'cp-firmware': 'guides/flash-firmware/',
  'gs-packages': 'guides/install-packages/',
  'cp-libraries': 'guides/install-packages/',
  'gs-git': 'guides/version-control/',
  'gs-instruments': 'guides/instruments/',
  'gs-chat': 'guides/code-help/',
  'gs-updater': 'get-started/install/',
  'ref-pinout': 'reference/supported-boards/',
  'inst-poses': 'guides/motion-studio/',
  'inst-servo': 'tutorials/pose-and-drive-a-servo/',
  'inst-plotter': 'tutorials/plot-a-sensor/'
}

/**
 * Lessons that teach what a Help page explains (#1514). Help answers "how do I"
 * and "what is"; a lesson walks you through it. Keyed by article id, naming the
 * course and the lesson by TITLE so a reordered course still resolves (and a
 * test fails loudly when a lesson is renamed).
 */
export const RELATED_LESSONS: Record<string, { course: string; lesson: string }> = {
  'gs-connect': { course: 'robotics', lesson: 'Meet the virtual board' },
  'gs-virtual-board': { course: 'robotics', lesson: 'Meet the virtual board' },
  'gs-run': { course: 'beginner', lesson: 'Hello, Snakie' },
  'gs-board-view': { course: 'robotics', lesson: 'See your board' },
  'ref-print': { course: 'beginner', lesson: 'Hello, Snakie' },
  'ref-flow': { course: 'beginner', lesson: 'Making decisions' },
  'ref-functions': { course: 'beginner', lesson: 'Functions' },
  'ref-types': { course: 'beginner', lesson: 'Variables' },
  'ref-pins': { course: 'beginner', lesson: 'Talking to pins' },
  'ref-timing': { course: 'beginner', lesson: 'while and sleep' },
  'ref-pwm': { course: 'robotics', lesson: 'Fading with PWM' },
  'inst-servo': { course: 'robotics', lesson: 'Drive a servo' },
  'inst-buzzer': { course: 'robotics', lesson: 'Make some noise' },
  'inst-plotter': { course: 'robotics', lesson: 'Plot a sensor' },
  'inst-meter': { course: 'robotics', lesson: 'The multimeter' },
  'inst-poses': { course: 'urdf', lesson: 'Save a pose' }
}

/**
 * The contents as one runtime sees them.
 *
 * Prunes every node whose {@link HelpNode.scope} excludes `dialect`, depth
 * first, and drops a branch that ends up empty — so a MicroPython session never
 * sees an empty "CircuitPython Hardware" book. `unknown` keeps everything (see
 * the module note): with no board attached, showing one runtime's pages as if
 * they were the only ones is the mistake, not showing both.
 */
export function helpTreeFor(dialect: Dialect, nodes: HelpNode[] = HELP_SECTIONS): HelpNode[] {
  const out: HelpNode[] = []
  for (const node of nodes) {
    if (!inScope(node.scope, dialect)) continue
    if (!node.children) {
      out.push(node)
      continue
    }
    const children = helpTreeFor(dialect, node.children)
    // A branch that has lost all its pages has nothing left to open.
    if (children.length === 0) continue
    out.push({ ...node, children })
  }
  return out
}

/**
 * Articles that are reachable on every dialect but whose EXAMPLES are
 * MicroPython — the instrument pages, because Snakie's on-device instrument
 * library is built on `machine` and has not been ported yet (#760).
 *
 * Rather than hide the panels' documentation from a CircuitPython user, or
 * quietly show them `machine.Pin` as if it would run, the article view prints
 * {@link dialectNote} above the body. The unit test keeps this list honest: any
 * CircuitPython-visible page containing MicroPython-only code must be in it.
 */
export const MICROPYTHON_EXAMPLE_ARTICLES = new Set([
  ...INSTRUMENTS.map((d) => `inst-${d.id}`),
  // The general refactoring pages (guard clauses, loops, extraction) teach
  // principles that are true in any Python — so a CircuitPython reader should
  // have them — but their worked examples are robot code, and robot code on
  // this app means `machine.Pin`. Rather than water the examples down into
  // something nobody writes, flag the ones that actually contain MicroPython
  // so the note appears above them. Detected rather than listed, so a new page
  // cannot quietly slip through (the truly MicroPython-only families are
  // scoped out of the CircuitPython tree entirely — see REFACTOR_BOOKS).
  ...crossDialectRefactorArticles().filter((id) => articleUsesMicroPython(HELP_ARTICLES[id] ?? ''))
])

/**
 * The warning to print above an article whose code won't run on this dialect,
 * or `null` when there is nothing to say. Pure, so the wording is pinned by a
 * test rather than buried in JSX.
 */
export function dialectNote(articleId: string, dialect: Dialect): string | null {
  if (dialect !== 'circuitpython') return null
  if (!MICROPYTHON_EXAMPLE_ARTICLES.has(articleId)) return null
  return "The examples on this page are MicroPython — Snakie's on-device instrument library uses `machine`, which CircuitPython doesn't have. The panel itself works the same way; the code to drive it doesn't run on this board yet."
}

/** A part surfaced in "In This Project". */
export interface ProjectPart {
  /** The library part it maps to (for its bundled help). */
  part: PartDefinition
  articleId: string
  name: string
  meta: string
  accent: string
  live: boolean
  /**
   * Where the part is (#1515): `both` = placed on the board and used in the
   * code, `code` = imported but not placed yet, `board` = placed but not in the
   * code yet. Each state says so in words and offers the next step.
   */
  state: 'both' | 'code' | 'board'
  /** True when the caret is on the line that uses it. */
  atCursor: boolean
}

/** Tokens that identify a part in code — its import module + id, lower-cased. */
function partTokens(p: PartDefinition): string[] {
  const toks = [p.id, p.library?.module].filter(Boolean).map((s) => String(s).toLowerCase())
  return [...new Set(toks)]
}

/**
 * Detect the hardware parts the active file uses, for the "In This Project"
 * section. Matches a part when the source imports its module/id (e.g.
 * `from servo import Servo`, `import vl53l0x`) — the same signal the Board View
 * uses. `cursorLine` (the caret's 1-based line text) drives the "at cursor" badge.
 */
export function detectProjectParts(
  source: string,
  libraries: PartLibraryWithParts[],
  cursorLine?: string,
  /** Parts PLACED on the board (robot.yml `{lib, part}` pairs) — included even
   *  with no matching import, so the embedded Board mode's part help resolves
   *  here (modes review: one help surface). Rendered as non-live entries. */
  placed?: { lib: string; part: string }[]
): ProjectPart[] {
  const lower = (source ?? '').toLowerCase()
  const curLower = (cursorLine ?? '').toLowerCase()
  const out: ProjectPart[] = []
  const seen = new Set<string>()
  if (source) {
    for (const lib of libraries) {
      for (const part of lib.parts) {
        const toks = partTokens(part)
        if (toks.length === 0) continue
        // Match an `import <tok>` / `from <tok> import` usage anywhere in the file.
        const used = toks.some((t) => new RegExp(`\\b(?:import|from)\\s+${t}\\b`).test(lower))
        if (!used || seen.has(part.id)) continue
        seen.add(part.id)
        const onBoard = (placed ?? []).some((rp) => rp.part === part.id)
        out.push({
          part,
          articleId: `part-${part.id}`,
          name: part.name,
          meta: part.library?.module ?? part.id,
          accent: part.pcbColor || A.project,
          live: true,
          state: onBoard ? 'both' : 'code',
          atCursor: toks.some((t) => curLower.includes(t))
        })
      }
    }
  }
  // Board-placed parts join the section too (deduped against import matches).
  for (const rp of placed ?? []) {
    if (seen.has(rp.part)) continue
    const part = findPart(libraries, rp.lib, rp.part)
    if (!part) continue
    seen.add(part.id)
    out.push({
      part,
      articleId: `part-${part.id}`,
      name: part.name,
      meta: 'on the board',
      accent: part.pcbColor || A.project,
      live: false,
      state: 'board',
      atCursor: false
    })
  }
  return out
}
