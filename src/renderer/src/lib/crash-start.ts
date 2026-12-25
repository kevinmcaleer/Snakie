/**
 * STARTING AGAIN AFTER A CRASH (web).
 * =============================================================================
 *
 * Snakie reopens your last project when it starts. If opening that project is
 * what brings the page down, every visit goes the same way: Safari retries once,
 * then shows "A problem repeatedly occurred" and there is no way back in, short
 * of clearing the site's data and losing the projects kept in it.
 *
 * So each start that opens a project leaves a marker, cleared once the page has
 * been up for {@link STABLE_MS} or is left normally. A crash does neither. The
 * next start in that tab finds the marker, HOLDS the project (starts without
 * it) and `HeldProjectNotice` offers to open it again. The hold is kept until
 * the person opens a project or turns the offer down, so a new tab is safe too.
 *
 * The marker is in `sessionStorage`, because another tab starting at the same
 * moment is not a crash. The session-restore guard (#266) covers a FILE that
 * breaks startup; this covers the project around it.
 */
import { IS_WEB } from './env'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const STARTING_KEY = 'snakie.project.starting'
export const HELD_KEY = 'snakie.project.held'
/** The last opened folder, reopened at launch (#177). */
export const LAST_FOLDER_KEY = 'snakie.lastFolder'
/** Up this long with the project open: it isn't what brings the page down. */
export const STABLE_MS = 15_000

/**
 * What this start should do, from what the last one left behind. Returns the
 * project to hold back (null: open as usual) and records it.
 */
export function decideStart(tab: Store, kept: Store): string | null {
  const last = kept.getItem(LAST_FOLDER_KEY)
  const crashed = tab.getItem(STARTING_KEY)
  tab.removeItem(STARTING_KEY)
  if (crashed && crashed === last) kept.setItem(HELD_KEY, crashed)
  const held = kept.getItem(HELD_KEY)
  if (held && held === last) return held
  if (held) kept.removeItem(HELD_KEY) // about some earlier project
  return null
}

let held: string | null = null
let timer: number | undefined

function disarm(): void {
  window.clearTimeout(timer)
  try {
    window.sessionStorage.removeItem(STARTING_KEY)
  } catch {
    /* storage off: nothing was armed */
  }
}

/** `folder` is about to be opened: a crash from here on is put down to it. */
export function armProject(folder: string): void {
  if (!IS_WEB) return
  held = null
  try {
    window.localStorage.removeItem(HELD_KEY)
    // A page in the background is closed by the phone whenever it likes.
    if (document.visibilityState === 'hidden') return
    window.sessionStorage.setItem(STARTING_KEY, folder)
  } catch {
    return
  }
  window.clearTimeout(timer)
  timer = window.setTimeout(disarm, STABLE_MS)
}

/** The project this start is holding back, or null. */
export function heldProject(): string | null {
  return held
}

/** Turned down: don't offer or reopen it. It stays in the Recent list. */
export function dropHeldProject(): void {
  held = null
  try {
    window.localStorage.removeItem(HELD_KEY)
    window.localStorage.removeItem(LAST_FOLDER_KEY)
  } catch {
    /* storage off */
  }
}

if (IS_WEB && typeof window !== 'undefined') {
  try {
    held = decideStart(window.sessionStorage, window.localStorage)
    const last = window.localStorage.getItem(LAST_FOLDER_KEY)
    if (!held && last) armProject(last)
  } catch {
    /* storage off: no project to reopen either */
  }
  window.addEventListener('pagehide', disarm)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') disarm()
  })
}
