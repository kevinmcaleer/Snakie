import { useEffect, useRef } from 'react'

/**
 * AN INSTRUMENT KEEPS ITS DATA WHEN IT IS UNDOCKED OR DOCKED AGAIN.
 * =============================================================================
 *
 * Undocking moves an instrument into its own window (an OS window on desktop, a
 * browser popup on the web): a different page, so the card is built afresh and
 * used to start empty. The Plotter lost its trace, the LED forgot it was
 * switched on by hand.
 *
 * The two windows share `localStorage`, on desktop and web alike, so the card
 * that is going away leaves a snapshot there and the one that replaces it picks
 * it up. A snapshot is only good for a few seconds: it is a handoff between two
 * windows, not something remembered between sessions, so yesterday's trace
 * never appears in today's Plotter.
 */

const PREFIX = 'snakie.instrument.handoff.'
/** How long a snapshot stays good. Opening a window takes well under this. */
export const HANDOFF_FRESH_MS = 10_000
/** How often a live card refreshes its snapshot (a window can close without warning). */
const SAVE_EVERY_MS = 1_000

type Store = Pick<Storage, 'getItem' | 'setItem'>

/** Leave a snapshot for the card that takes over. Never throws (storage may be full or off). */
export function leaveHandoff(store: Store, id: string, state: unknown, now: number): void {
  try {
    store.setItem(PREFIX + id, JSON.stringify({ at: now, state }))
  } catch {
    // No storage: the next card simply starts empty, as it used to.
  }
}

/** The snapshot left for this instrument, if there is a fresh one. */
export function takeHandoff<T>(store: Store, id: string, now: number): T | null {
  try {
    const raw = store.getItem(PREFIX + id)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: unknown; state?: T }
    if (typeof parsed.at !== 'number' || parsed.state === undefined) return null
    const age = now - parsed.at
    return age >= 0 && age <= HANDOFF_FRESH_MS ? parsed.state : null
  } catch {
    return null
  }
}

function storage(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

/**
 * Carry an instrument's state across docking. `restore` is called once, on
 * mount, with the snapshot the last card left (if it is fresh). `snapshot` is
 * read about once a second and when the card goes away.
 */
export function useInstrumentHandoff<T>(
  id: string,
  snapshot: () => T,
  restore: (state: T) => void
): void {
  const snap = useRef(snapshot)
  snap.current = snapshot
  const rest = useRef(restore)
  rest.current = restore

  useEffect(() => {
    const store = storage()
    if (!store) return undefined
    const taken = takeHandoff<T>(store, id, Date.now())
    if (taken !== null) rest.current(taken)
    const save = (): void => leaveHandoff(store, id, snap.current(), Date.now())
    const timer = window.setInterval(save, SAVE_EVERY_MS)
    window.addEventListener('pagehide', save)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [id])
}
