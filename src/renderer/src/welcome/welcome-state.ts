/**
 * THE WELCOME TAB'S RULES (#1391, epic #1389) — pure, storage-injected.
 * =============================================================================
 *
 * Welcome is an ordinary tab that opens beside the starter `main.py`. It is
 * never a dialog and never blocks the editor. These rules answer:
 *
 *  - Does Welcome open when Snakie starts? Until the user's first win (a run
 *    that reached a board), yes. After that, only if they ticked "Show Welcome
 *    when Snakie opens". An explicit tick or untick always wins.
 *  - Is the tick box ticked? It shows what will happen at the next start.
 *
 * An "Open in Snakie" link always beats Welcome: the link's code is the first
 * thing the user sees, and Welcome stays one click away in Help.
 *
 * Storage can be missing or wiped (school guest profiles clear it at sign-out).
 * With nothing stored the user is treated as new, which is right for a guest
 * profile: Welcome opens, and it is one click to close.
 */

export const WELCOME_KEY = 'snakie.welcome.v1'

/** What the user chose for "Show Welcome when Snakie opens". */
export type WelcomeStartup = 'auto' | 'always' | 'never'

export interface WelcomePrefs {
  startup: WelcomeStartup
  /** Has a run ever reached a board here? */
  won: boolean
}

export const DEFAULT_PREFS: WelcomePrefs = { startup: 'auto', won: false }

type Store = Pick<Storage, 'getItem' | 'setItem'>

/** Read the stored preferences; anything unreadable is the default. */
export function readWelcomePrefs(store: Pick<Storage, 'getItem'> | null): WelcomePrefs {
  if (!store) return { ...DEFAULT_PREFS }
  try {
    const raw = store.getItem(WELCOME_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    const v = JSON.parse(raw) as Partial<WelcomePrefs>
    const startup: WelcomeStartup =
      v.startup === 'always' || v.startup === 'never' ? v.startup : 'auto'
    return { startup, won: v.won === true }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

/** Store the preferences. False when that could not be written. */
export function writeWelcomePrefs(store: Store | null, prefs: WelcomePrefs): boolean {
  if (!store) return false
  try {
    store.setItem(WELCOME_KEY, JSON.stringify(prefs))
    return true
  } catch {
    return false
  }
}

/** Is the "Show Welcome when Snakie opens" box ticked? */
export function showsOnStartup(prefs: WelcomePrefs): boolean {
  if (prefs.startup === 'always') return true
  if (prefs.startup === 'never') return false
  return !prefs.won
}

/** Should Welcome open as Snakie starts? (pure) */
export function shouldOpenWelcome(prefs: WelcomePrefs, openLink: boolean): boolean {
  return !openLink && showsOnStartup(prefs)
}

/**
 * After the session restore, should Welcome open because nothing came back?
 * (pure) An empty editor is never the answer: with no tabs to show, Welcome is
 * what Snakie shows, whatever the start-up tick box says (the box decides
 * whether Welcome joins tabs that DID come back). An "Open in Snakie" link
 * still wins: its file is on its way.
 */
export function welcomeAfterRestore(opts: { openTabs: number; openLink: boolean }): boolean {
  return opts.openTabs === 0 && !opts.openLink
}

/** The preferences after the user ticks or unticks the box. */
export function withStartup(prefs: WelcomePrefs, ticked: boolean): WelcomePrefs {
  return { ...prefs, startup: ticked ? 'always' : 'never' }
}

/** The preferences after a run reached a board. */
export function withWin(prefs: WelcomePrefs): WelcomePrefs {
  return prefs.won ? prefs : { ...prefs, won: true }
}
