import type { MenuItemConstructorOptions } from 'electron'
import { appMenuTemplate } from './menu-template'
import {
  EMPTY_MENU_STATE,
  MAIN_MENU_COMMANDS,
  RENDERER_MENU_COMMANDS,
  type MenuCommand,
  type MenuContext,
  type MenuState
} from './menu-commands'
import { formatAccelerator } from './shortcuts'

/**
 * THE COMMAND PALETTE'S COMMAND LIST, DERIVED FROM THE MENU (#1460, epic #1459).
 * =============================================================================
 *
 * The palette must reach every command, and a hand-written list of commands
 * would drift from the menu the same way a hand-written shortcut list did
 * (#920). So, like `shortcuts.ts`, nothing here names a menu item: {@link
 * menuPaletteEntries} walks the very template `Menu.buildFromTemplate` is
 * handed, asks each command item which id it fires (by clicking it into a
 * recorder), and reports its label, where it lives and its key. A new menu item
 * is a new palette entry with no edit here, and `test/commandPalette.test.ts`
 * fails if a command in the table is missing from the palette.
 *
 * The renderer adds what has no menu item (side panels, the skin, instruments,
 * help articles, the editor's own actions) in `lib/command-palette.ts`.
 *
 * CONTEXT, NOT GREY. The menu greys items out (`menuStateFrom`); the palette
 * never does (Snakie 2.0 principle 2). An entry that cannot work right now
 * stays in the list and says why, and choosing it offers the next step instead
 * — {@link menuGuidance} is that explanation, keyed by the same facts the menu
 * greys on, so the two cannot disagree about what is unavailable.
 */

/** One menu command, as the palette lists it. */
export interface MenuPaletteEntry {
  id: MenuCommand
  /** What the row says: the item's label, in sentence case, with its submenu
   *  in front ("Workspace: Code") so a nested item reads on its own. */
  title: string
  /** The top-level menu it lives in — "File", "View", "Device" … */
  category: string
  /** The accelerator exactly as the template declares it. */
  accelerator?: string
  /** The same key for this platform: `⌘⇧P` or `Ctrl+Shift+P`. */
  keys?: string
}

/** Words that keep their capital in sentence case. */
const PROPER = new Set([
  'Snakie',
  'PDF',
  'USB',
  'MicroPython',
  'CircuitPython',
  'AI',
  'I2C',
  'Wi-Fi'
])

/**
 * The menu speaks macOS Title Case ("Find & Replace…"); Snakie's own UI is
 * sentence case ("Find & replace"). Words that are names (Snakie, PDF) keep
 * their capitals, and so does anything already not Title-shaped (an acronym,
 * a path). The trailing ellipsis goes: in a palette every row opens something.
 */
export function sentenceCase(label: string): string {
  const trimmed = label.replace(/(…|\.\.\.)$/, '').trim()
  return trimmed
    .split(' ')
    .map((word, i) => {
      if (i === 0 || PROPER.has(word)) return word
      // Only "Title" shaped words: one capital then lower case letters.
      return /^[A-Z][a-z'’]+$/.test(word) ? word.toLowerCase() : word
    })
    .join(' ')
}

/** Titles for top-level menus built from a `role` (see `shortcuts.ts`). */
const ROLE_TITLES: Record<string, string> = { help: 'Help', windowMenu: 'Window' }

/** The command id a template item fires, found by clicking it into a recorder. */
function commandIdOf(
  item: MenuItemConstructorOptions,
  record: { id: MenuCommand | null }
): MenuCommand | null {
  if (typeof item.click !== 'function') return null
  record.id = null
  // `click` is typed with Electron's arguments; the template's own items ignore
  // them, so calling it bare is what `onCommand` sees.
  ;(item.click as () => void)()
  return record.id
}

/**
 * Every command in the application menu, as palette entries, in menu order.
 *
 * @param state the renderer's menu state — only its recent-folder labels are
 *   read, so Open Recent lists the folders themselves. Enabled flags are NOT
 *   applied: the palette explains rather than hides (see {@link menuGuidance}).
 */
export function menuPaletteEntries(o: {
  appName?: string
  isMac: boolean
  state?: MenuState
}): MenuPaletteEntry[] {
  const record: { id: MenuCommand | null } = { id: null }
  const template = appMenuTemplate({
    appName: o.appName ?? 'Snakie',
    isMac: o.isMac,
    state: o.state ?? EMPTY_MENU_STATE,
    onCommand: (id) => {
      record.id = id
    }
  })
  const out: MenuPaletteEntry[] = []
  const walk = (items: MenuItemConstructorOptions[], category: string, parents: string[]): void => {
    for (const item of items) {
      const label = typeof item.label === 'string' ? item.label : ''
      const id = commandIdOf(item, record)
      if (id && label) {
        // A recent folder's label is a path, not words: leave it as it is.
        const own = id.startsWith('file.openRecent.') ? label : sentenceCase(label)
        const title = [...parents.map(sentenceCase), own].join(': ')
        const accelerator = typeof item.accelerator === 'string' ? item.accelerator : undefined
        out.push({
          id,
          title,
          category,
          ...(accelerator ? { accelerator, keys: formatAccelerator(accelerator, o.isMac) } : {})
        })
      }
      if (Array.isArray(item.submenu))
        walk(item.submenu, category, label ? [...parents, label] : parents)
    }
  }
  for (const menu of template) {
    const category =
      (typeof menu.label === 'string' && menu.label) ||
      (typeof menu.role === 'string' && ROLE_TITLES[menu.role]) ||
      ''
    // The macOS app menu is named after the app; its commands (Check for
    // Updates) belong under Help in a palette, where Windows and Linux keep them.
    const shown = category === (o.appName ?? 'Snakie') ? 'Help' : category
    if (Array.isArray(menu.submenu)) walk(menu.submenu, shown, [])
  }
  return out
}

/** Every command id the menu can fire, main and renderer. */
const ALL_COMMANDS: readonly string[] = [...MAIN_MENU_COMMANDS, ...RENDERER_MENU_COMMANDS]

/** Why a command can't run now, and what to do instead. */
export interface PaletteGuidance {
  /** One plain sentence: what is missing. */
  reason: string
  /**
   * Palette command ids that get the user there, best first. Ids this build
   * doesn't have are dropped by the palette, so a next step can name a command
   * that is still on its way (Use the Virtual Board, #1400).
   */
  next: string[]
}

const NO_FILE: PaletteGuidance = {
  reason: 'No file is open.',
  next: ['file.new', 'file.openFile']
}

const NO_BOARD: PaletteGuidance = {
  reason: 'No board is connected.',
  next: ['device.connect', 'device.useVirtual']
}

/**
 * Why `id` can't work in context `ctx`, or `null` when it can.
 *
 * Keyed by the same facts `menuStateFrom` greys the menu on, and a test checks
 * that every item it greys out has guidance here, so the palette never offers
 * a dead row.
 */
export function menuGuidance(id: string, ctx: MenuContext): PaletteGuidance | null {
  switch (id) {
    case 'file.save':
    case 'file.saveAs':
    case 'file.closeTab':
    case 'tools.find':
    case 'device.run':
      return ctx.hasActiveFile ? null : NO_FILE
    case 'device.connect':
      return ctx.connected
        ? { reason: 'A board is already connected.', next: ['device.disconnect'] }
        : null
    case 'device.disconnect':
    case 'device.stop':
    case 'device.softReset':
      return ctx.connected ? null : NO_BOARD
    case 'device.syncNow':
      if (!ctx.connected) return NO_BOARD
      return ctx.hasSyncedFiles
        ? null
        : {
            reason:
              'Nothing is marked to sync yet. Turn on sync for a file or folder in the Files panel.',
            next: ['panel.files']
          }
    default:
      return null
  }
}

/** Is `id` a menu command this build knows? */
export function isKnownMenuCommand(id: string): id is MenuCommand {
  return ALL_COMMANDS.includes(id)
}

// --- Search ------------------------------------------------------------------

/** A fuzzy match: how good it is, and which characters of the text matched. */
export interface FuzzyMatch {
  score: number
  /** Indices into the text, for highlighting. */
  indices: number[]
}

const isWordStart = (text: string, i: number): boolean =>
  i === 0 ||
  /[\s:/.\-_▸(]/.test(text[i - 1]) ||
  (/[a-z]/.test(text[i - 1]) && /[A-Z]/.test(text[i]))

/**
 * Match `query` against `text` as a subsequence, the way VS Code's palette
 * does: "wsc" finds "Workspace: Code". Case-insensitive. Higher is better:
 * consecutive characters and characters at the start of a word earn more, so
 * "run" ranks Run above "Return to welcome". Spaces in the query are ignored
 * so "soft re" still finds Soft reset. `null` when it doesn't match at all.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const q = query.toLowerCase().replace(/\s+/g, '')
  if (!q) return { score: 0, indices: [] }
  const t = text.toLowerCase()
  // Whole substring first: the strongest, simplest signal.
  const at = t.indexOf(q)
  if (at >= 0) {
    const indices = Array.from({ length: q.length }, (_, k) => at + k)
    return { score: 100 + q.length * 4 + (isWordStart(text, at) ? 30 : 0) - at * 0.5, indices }
  }
  const indices: number[] = []
  let score = 0
  let ti = 0
  let prev = -2
  // A scattered match must still look like what was meant: it starts at the
  // start of a word, and only a few letters may land mid-word away from the
  // letter before. Without this "save" finds "Slice with a memoryview".
  let loose = 0
  const maxLoose = Math.floor(q.length / 3)
  for (const ch of q) {
    // Prefer the next word-start occurrence of this character over a mid-word one.
    let found = -1
    for (let k = ti; k < t.length; k++) {
      if (t[k] !== ch) continue
      if (found < 0) found = k
      if (k === prev + 1 || isWordStart(text, k)) {
        found = k
        break
      }
    }
    if (found < 0) return null
    const start = isWordStart(text, found)
    if (indices.length === 0 && !start) return null
    if (found !== prev + 1 && !start && ++loose > maxLoose) return null
    score += 1
    if (found === prev + 1) score += 5
    if (isWordStart(text, found)) score += 8
    indices.push(found)
    prev = found
    ti = found + 1
  }
  // A shorter text matched by the same query is the more specific hit.
  return { score: score - text.length * 0.05, indices }
}

/** What {@link rankEntries} needs to know about an entry. */
export interface Rankable {
  id: string
  title: string
  category: string
  /** Extra words that should find it ("dark", "theme" for the skin). */
  keywords?: readonly string[]
  /** Only listed once something is typed — e.g. the hundreds of help articles. */
  searchOnly?: boolean
}

/** One ranked result. */
export interface Ranked<T extends Rankable> {
  entry: T
  /** Matched characters of `entry.title`, for highlighting. */
  indices: number[]
  /** Whether it is in the recently used list. */
  recent: boolean
}

/**
 * Rank `entries` for `query`. Recently used commands come first: with no
 * query they lead the list in the order used, and with one they get a nudge,
 * so the command someone runs every day is the one Enter picks.
 */
export function rankEntries<T extends Rankable>(
  entries: readonly T[],
  query: string,
  recentIds: readonly string[] = []
): Ranked<T>[] {
  const recentRank = new Map(recentIds.map((id, i) => [id, i]))
  const q = query.trim()
  if (!q) {
    const listed = entries.filter((e) => !e.searchOnly)
    const recent = listed
      .filter((e) => recentRank.has(e.id))
      .sort((a, b) => (recentRank.get(a.id) ?? 0) - (recentRank.get(b.id) ?? 0))
    const rest = listed.filter((e) => !recentRank.has(e.id))
    return [
      ...recent.map((entry) => ({ entry, indices: [], recent: true })),
      ...rest.map((entry) => ({ entry, indices: [], recent: false }))
    ]
  }
  const scored: { r: Ranked<T>; score: number; order: number }[] = []
  entries.forEach((entry, order) => {
    const onTitle = fuzzyMatch(q, entry.title)
    // The category and keywords find an entry too ("device stop", "dark"),
    // but a hit on the title itself beats them.
    const onAll = onTitle
      ? null
      : fuzzyMatch(q, `${entry.category} ${entry.title} ${(entry.keywords ?? []).join(' ')}`)
    const m = onTitle ?? onAll
    if (!m) return
    const recent = recentRank.has(entry.id)
    const score =
      m.score -
      (onTitle ? 0 : 20) +
      (recent ? 25 - (recentRank.get(entry.id) ?? 0) : 0) -
      (entry.searchOnly ? 15 : 0)
    scored.push({ r: { entry, indices: onTitle ? m.indices : [], recent }, score, order })
  })
  scored.sort((a, b) => b.score - a.score || a.order - b.order)
  return scored.map((s) => s.r)
}

/** How many recently used commands the palette remembers. */
export const RECENT_LIMIT = 8

/** Put `id` at the front of the recent list. */
export function pushRecent(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, RECENT_LIMIT)
}
