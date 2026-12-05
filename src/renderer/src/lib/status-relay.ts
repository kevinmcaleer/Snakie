import { useSyncExternalStore } from 'react'
import type { UpdateStatus } from '../../../preload/index.d'

/**
 * STATUS RELAY (small screens, 2026-12-05)
 * =============================================================================
 *
 * On small screens (compact and phone) the status bar is hidden, so the few
 * things only it knew move elsewhere: the app version and update state go to
 * Settings (with a dot on the gear while an update is ready), and the "newer
 * firmware" notice becomes a dot on the side bar's Board button. The status bar
 * still owns those checks (it stays mounted at every size); it publishes what
 * it found here so the side bar and Settings can show it without running the
 * checks a second time.
 */

export interface StatusRelay {
  /** The app version, '' until it is known. */
  version: string
  /** The latest update lifecycle push, if any. */
  update: UpdateStatus | null
  /** Newer firmware exists for the connected board and wasn't dismissed. */
  firmwareUpdate: boolean
}

let state: StatusRelay = { version: '', update: null, firmwareUpdate: false }
const listeners = new Set<() => void>()

export function publishStatus(patch: Partial<StatusRelay>): void {
  const next = { ...state, ...patch }
  if (
    next.version === state.version &&
    next.update === state.update &&
    next.firmwareUpdate === state.firmwareUpdate
  )
    return
  state = next
  listeners.forEach((l) => l())
}

export function getStatusRelay(): StatusRelay {
  return state
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useStatusRelay(): StatusRelay {
  return useSyncExternalStore(subscribe, getStatusRelay, getStatusRelay)
}

/** An app update the person can act on (download, or restart to install). */
export function updateReady(update: UpdateStatus | null): boolean {
  return update?.state === 'available' || update?.state === 'downloaded'
}

/** Asks the status bar to open the Board menu beside an anchor (the side bar's
 *  Board button). The status bar owns the menu: it holds the board's state. */
export const BOARD_MENU_EVENT = 'snakie:board-menu'

export interface BoardMenuDetail {
  /** The anchor's rectangle, so the menu opens beside it. */
  rect: { top: number; left: number; right: number; bottom: number }
}

export function openBoardMenu(anchor: Element): void {
  const r = anchor.getBoundingClientRect()
  window.dispatchEvent(
    new CustomEvent<BoardMenuDetail>(BOARD_MENU_EVENT, {
      detail: { rect: { top: r.top, left: r.left, right: r.right, bottom: r.bottom } }
    })
  )
}
