/**
 * Learn as an editor tab (Kev, 2026-12-03). In Code and Blocks, full-screen
 * Learn and the course builder open in the editor, with a tab in the strip
 * beside the files; closing the tab, or picking another one, goes back to the
 * code. (Electronics and Build have no tab strip, so the page covers the
 * workspace there with a "Back to …" bar.)
 *
 * AppShell decides when Learn is showing and publishes it here; the editor
 * area draws the page and the tab strip draws the tab.
 */
import { useSyncExternalStore } from 'react'

export type LearnTabPage = 'learn' | 'builder'

export interface LearnTabState {
  /** What the tab shows, or null when Learn isn't showing as a tab. */
  page: LearnTabPage | null
  /** Back to the code: folds Learn away. */
  close: () => void
}

let state: LearnTabState = { page: null, close: () => {} }
const listeners = new Set<() => void>()

export function setLearnTab(page: LearnTabPage | null, close: () => void): void {
  if (state.page === page && state.close === close) return
  state = { page, close }
  listeners.forEach((l) => l())
}

export function useLearnTab(): LearnTabState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}
