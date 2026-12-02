import { useSyncExternalStore } from 'react'
import type { PinEvent } from '../../../shared/sim-pins'
import { PROGRAM_RUN_EVENT, type ProgramRunDetail } from '../components/editorBridge'

/**
 * WHAT THE SIMULATED BOARD'S PINS ARE DOING (#1362).
 *
 * One app-wide subscription to the simulator's pin events (`device.onPin`) and
 * to Run / Stop (`PROGRAM_RUN_EVENT`), so every board view on screen (the dock,
 * the phone's floating board, the sheet's Board tab) agrees. A new run starts
 * from a clean slate, and so does Stop: the simulator restarts its interpreter
 * to stop a program, which leaves every pin off.
 */
export interface LivePins {
  /** A program is running (Run pressed, not yet stopped). */
  running: boolean
  /** Bumps on every Run, so a view can tell one run from the next. */
  run: number
  /** The latest event per pin name, since the run began. */
  pins: ReadonlyMap<string, PinEvent>
}

let state: LivePins = { running: false, run: 0, pins: new Map() }
const subs = new Set<() => void>()
let attached = false

function set(next: LivePins): void {
  state = next
  subs.forEach((cb) => cb())
}

/** Record one pin event. Exported for tests. */
export function notePinEvent(event: PinEvent): void {
  const pins = new Map(state.pins)
  pins.set(event.pin, event)
  set({ ...state, pins })
}

// A loop with no sleep can set a pin thousands of times a second; the screen
// only needs the latest per frame, so events are batched to one update a frame.
let queued: PinEvent[] = []
let flushing = false
function queuePinEvent(event: PinEvent): void {
  queued.push(event)
  if (flushing) return
  flushing = true
  const flush = (): void => {
    flushing = false
    const batch = queued
    queued = []
    if (!batch.length) return
    const pins = new Map(state.pins)
    for (const e of batch) pins.set(e.pin, e)
    set({ ...state, pins })
  }
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush)
  else setTimeout(flush, 16)
}

/** Run started (`true`) or ended (`false`). Exported for tests. */
export function noteProgramRun(running: boolean): void {
  queued = []
  if (running) set({ running: true, run: state.run + 1, pins: new Map() })
  else if (state.running || state.pins.size) set({ ...state, running: false, pins: new Map() })
}

function attach(): void {
  if (attached || typeof window === 'undefined') return
  attached = true
  window.addEventListener(PROGRAM_RUN_EVENT, (e) => {
    noteProgramRun(!!(e as CustomEvent<ProgramRunDetail>).detail?.running)
  })
  const device = window.api?.device as { onPin?: (cb: (e: PinEvent) => void) => () => void } | undefined
  device?.onPin?.(queuePinEvent)
}

function subscribe(cb: () => void): () => void {
  attach()
  subs.add(cb)
  return () => subs.delete(cb)
}

/** The current snapshot, outside React. */
export function livePins(): LivePins {
  return state
}

/** The simulated board's live pins. */
export function useLivePins(): LivePins {
  return useSyncExternalStore(subscribe, livePins, livePins)
}

/** Reset to the empty state. Tests only. */
export function resetLivePinsForTest(): void {
  state = { running: false, run: 0, pins: new Map() }
}
