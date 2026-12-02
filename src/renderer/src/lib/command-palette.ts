/**
 * THE COMMAND PALETTE'S RENDERER SIDE (#1460, epic #1459).
 * =============================================================================
 *
 * The menu commands come from `shared/command-palette.ts`, generated from the
 * menu template. This module holds what the palette needs that a menu can't
 * give it:
 *
 *  - the open event, so anything (the toolbar button, F1, a menu item, a
 *    lesson link) opens the ONE palette;
 *  - the recently used list, remembered per browser;
 *  - SOURCES: other parts of the app add commands by registering a function
 *    that lists them. Side panels, the skin, instruments and help articles are
 *    registered by the shell; the editor's own actions come from the last
 *    focused Monaco, so Monaco's F1 palette is folded into this one rather than
 *    left as a second palette. Ask AI (#1408) registers its entries the same
 *    way, with no change here.
 */
import type { PaletteGuidance, Rankable } from '../../../shared/command-palette'
import { menuGuidance, menuPaletteEntries, pushRecent } from '../../../shared/command-palette'
import { menuStateFrom, type MenuContext } from '../../../shared/menu-commands'

/** One row in the palette. */
export interface PaletteCommand extends Rankable {
  /** The key that runs it directly, already formatted for this platform. */
  keys?: string
  /** A short line under the title saying what it does. */
  hint?: string
  /**
   * Why it can't work right now, and what to do instead. Set = the row still
   * shows and can still be chosen; choosing it offers the next steps rather
   * than running (never greyed out, Snakie 2.0 principle 2).
   */
  guidance?: PaletteGuidance | null
  /** Do it. Called after the palette has closed, so focus goes back first. */
  run: () => void
}

/** A function that lists commands. Called each time the palette opens, so it
 *  can read current state. */
export type PaletteSource = () => readonly PaletteCommand[]

const sources = new Set<PaletteSource>()

/** Add commands to the palette. Returns the function that takes them away. */
export function registerPaletteSource(source: PaletteSource): () => void {
  sources.add(source)
  return () => {
    sources.delete(source)
  }
}

/** Every registered source's commands, now. A source that throws is skipped:
 *  one broken source must not empty the palette. */
export function sourcedCommands(): PaletteCommand[] {
  const out: PaletteCommand[] = []
  for (const s of sources) {
    try {
      out.push(...s())
    } catch (err) {
      console.warn('[palette] a command source failed', err)
    }
  }
  return out
}

// --- Opening -----------------------------------------------------------------

export const OPEN_PALETTE_EVENT = 'snakie:open-command-palette'

/** Open the command palette, optionally with text already typed. */
export function openCommandPalette(query = ''): void {
  window.dispatchEvent(
    new CustomEvent<{ query: string }>(OPEN_PALETTE_EVENT, { detail: { query } })
  )
}

/**
 * Is this keydown one that opens the palette?
 *
 * Ctrl/Cmd+Shift+P is the convention everyone knows from VS Code. On the
 * desktop the View menu's accelerator takes it before any page sees it; this
 * is for the web, where there is no menu bar. F1 is the second door, because
 * Firefox keeps Ctrl+Shift+P for a private window and because F1 is what
 * opened Monaco's palette, which this one replaces.
 */
export function isPaletteShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
): boolean {
  if (e.key === 'F1' && !e.ctrlKey && !e.metaKey && !e.altKey) return true
  return (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.key === 'p' || e.key === 'P')
}

/** The palette's key, as this platform prints it. */
export function paletteKeys(mac: boolean): string {
  return mac ? '⌘⇧P' : 'Ctrl+Shift+P'
}

// --- Recently used -----------------------------------------------------------

const RECENT_KEY = 'snakie.palette.recent'

export function readRecentCommands(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function rememberCommand(id: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(readRecentCommands(), id)))
  } catch {
    // Private window or storage blocked: the palette works, it just forgets.
  }
}

// --- The editor's own actions ------------------------------------------------

/** The bits of a Monaco editor the palette uses (kept structural so this module
 *  doesn't pull Monaco into every bundle that opens the palette). */
export interface PaletteEditor {
  getSupportedActions: () => {
    id: string
    label: string
    isSupported: () => boolean
    run: () => Promise<void> | void
  }[]
  focus: () => void
  onDidFocusEditorText: (cb: () => void) => { dispose: () => void }
  onDidDispose: (cb: () => void) => { dispose: () => void }
}

let lastEditor: PaletteEditor | null = null

/**
 * Let the palette offer `editor`'s actions (Format document, Fold all, Go to
 * line …) while it is the editor last typed in. Returns the disposables.
 */
export function trackPaletteEditor(editor: PaletteEditor): { dispose: () => void }[] {
  if (!lastEditor) lastEditor = editor
  return [
    editor.onDidFocusEditorText(() => {
      lastEditor = editor
    }),
    editor.onDidDispose(() => {
      if (lastEditor === editor) lastEditor = null
    })
  ]
}

/** Monaco's own palette: replaced by this one, so not listed in it. */
const SKIPPED_EDITOR_ACTIONS = new Set(['editor.action.quickCommand'])

/** The editor's actions as palette rows. Search-only: there are a lot of them,
 *  and an empty palette should lead with Snakie's own commands. */
export function editorPaletteCommands(): PaletteCommand[] {
  const editor = lastEditor
  if (!editor) return []
  let actions: ReturnType<PaletteEditor['getSupportedActions']>
  try {
    actions = editor.getSupportedActions()
  } catch {
    return []
  }
  return actions
    .filter((a) => a.label && !SKIPPED_EDITOR_ACTIONS.has(a.id) && a.isSupported())
    .map((a) => ({
      id: `editor:${a.id}`,
      // Snakie's own context-menu actions say "(Snakie)" to stand out among
      // Monaco's; in the palette everything is Snakie's.
      title: a.label.replace(/\s*\(Snakie\)$/, '').replace(/(…|\.\.\.)$/, ''),
      category: 'Editor',
      searchOnly: true,
      run: () => {
        editor.focus()
        void a.run()
      }
    }))
}

// --- The menu's commands -----------------------------------------------------

/** What running a menu command from the palette needs. */
export interface MenuRunDeps {
  /** Renderer commands: the menu's own dispatcher (`dispatchMenuCommand`). */
  runRenderer: (id: string) => void
  /** Main-process commands, which the menu runs in main. */
  openBoardWindow: () => void
  checkForUpdates: () => void
}

/** The web build: no Board View window, and nothing to update. */
const WEB_GUIDANCE: Record<string, PaletteGuidance> = {
  'view.boardWindow': {
    reason:
      'Board view opens in its own window in the Snakie desktop app. Here, your board shows in the floating board viewer.',
    next: []
  },
  'app.checkForUpdates': {
    reason:
      'The web app is always the newest version. Reload the page if it has been open a while.',
    next: []
  }
}

/**
 * Every menu command as a palette row, each with the guidance it needs in
 * context `ctx`. The palette's own command is left out: it is already open.
 */
export function menuPaletteCommands(o: {
  isMac: boolean
  isWeb: boolean
  ctx: MenuContext
  deps: MenuRunDeps
}): PaletteCommand[] {
  const state = menuStateFrom(o.ctx)
  return menuPaletteEntries({ isMac: o.isMac, state })
    .filter((e) => e.id !== 'view.commandPalette')
    .map((e) => ({
      id: e.id,
      title: e.title,
      category: e.category,
      // The web build has no menu bar to own these keys yet (#1461), so only
      // the desktop shows them: a key that does nothing is worse than none.
      ...(o.isWeb ? {} : { keys: e.keys }),
      guidance: (o.isWeb ? WEB_GUIDANCE[e.id] : undefined) ?? menuGuidance(e.id, o.ctx),
      run: () => {
        if (e.id === 'view.boardWindow') o.deps.openBoardWindow()
        else if (e.id === 'app.checkForUpdates') o.deps.checkForUpdates()
        else o.deps.runRenderer(e.id)
      }
    }))
}
