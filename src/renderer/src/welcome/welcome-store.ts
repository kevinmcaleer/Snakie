import { useSyncExternalStore } from 'react'
import { RUN_RECORDED_EVENT } from '../lib/first-minute'
import { blurCatalog } from '../lib/instrument-catalog'
import {
  readWelcomePrefs,
  withStartup,
  withWin,
  writeWelcomePrefs,
  type WelcomePrefs
} from './welcome-state'

/**
 * THE WELCOME TAB'S LIVE STATE (#1391).
 *
 * Welcome is a tab in the editor's strip but not a file: it is never saved,
 * never run and never part of the session restore, so it lives here rather than
 * in the workspace's open-files list. The workspace keeps its own active file
 * while Welcome is in front, which is what lets the toolbar's Run still run
 * main.py from the Welcome tab.
 */

export interface WelcomeState {
  /** Is the Welcome tab in the strip? */
  open: boolean
  /** Is it the tab in front? */
  active: boolean
  prefs: WelcomePrefs
}

/** Raise on `window` to open the Welcome tab from anywhere (Help, the menu). */
export const WELCOME_EVENT = 'snakie:open-welcome'

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

let state: WelcomeState = { open: false, active: false, prefs: readWelcomePrefs(storage()) }
const listeners = new Set<() => void>()

function set(next: Partial<WelcomeState>): void {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function savePrefs(prefs: WelcomePrefs): void {
  writeWelcomePrefs(storage(), prefs)
  set({ prefs })
}

export function getWelcome(): WelcomeState {
  return state
}

/** Open the Welcome tab, in front unless `front` is false. */
export function openWelcome(front = true): void {
  if (front) blurCatalog()
  set({ open: true, active: front || state.active })
}

export function closeWelcome(): void {
  set({ open: false, active: false })
}

/** Put Welcome in front (it opens first if it was closed). */
export function activateWelcome(): void {
  // One page over the editor at a time: the instrument catalogue steps back.
  blurCatalog()
  set({ open: true, active: true })
}

/** A file tab came to the front. */
export function deactivateWelcome(): void {
  if (state.active) set({ active: false })
}

/** The "Show Welcome when Snakie opens" tick box. */
export function setShowOnStartup(ticked: boolean): void {
  savePrefs(withStartup(state.prefs, ticked))
}

export function useWelcome(): WelcomeState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
    () => state
  )
}

if (typeof window !== 'undefined') {
  // The first run that reaches a board is the first win: the Welcome card moves
  // on to the next step, and Welcome stops opening by itself at start-up.
  window.addEventListener(RUN_RECORDED_EVENT, () => {
    if (!state.prefs.won) savePrefs(withWin(state.prefs))
  })
  window.addEventListener(WELCOME_EVENT, () => activateWelcome())
}

/** Open the Welcome tab from anywhere. */
export function showWelcome(): void {
  window.dispatchEvent(new CustomEvent(WELCOME_EVENT))
}
