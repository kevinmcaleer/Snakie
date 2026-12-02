import { useSyncExternalStore } from 'react'
import { blurCatalog } from '../lib/instrument-catalog'
import { deactivateWelcome } from '../welcome/welcome-store'

/**
 * THE HELP TAB (#1511, epic #1508): a Help article opened as a tab beside the
 * files, for pages too long to read in the side panel.
 *
 * Like the Welcome tab it is not a file (never saved, run or restored), so it
 * has its own small store, and it sits OVER the editor so Monaco keeps its
 * state. One slot: opening another article replaces the page in the tab.
 */
export interface HelpTabState {
  open: boolean
  active: boolean
  /** The article id, so the tab can say which page it shows. */
  id: string
  title: string
  /** Markdown, captured when it was opened (part pages come from the project). */
  body: string
}

let state: HelpTabState = { open: false, active: false, id: '', title: '', body: '' }
const listeners = new Set<() => void>()

function set(next: Partial<HelpTabState>): void {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

export function getHelpTab(): HelpTabState {
  return state
}

/** Open an article in the Help tab, in front of the editor. */
export function openHelpTab(id: string, title: string, body: string): void {
  // One page over the editor at a time.
  blurCatalog()
  deactivateWelcome()
  set({ open: true, active: true, id, title, body })
}

export function activateHelpTab(): void {
  if (!state.open) return
  blurCatalog()
  deactivateWelcome()
  set({ active: true })
}

/** A file, Welcome, the catalogue or a lesson came to the front. */
export function deactivateHelpTab(): void {
  if (state.active) set({ active: false })
}

export function closeHelpTab(): void {
  set({ open: false, active: false })
}

export function useHelpTab(): HelpTabState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
    () => state
  )
}
