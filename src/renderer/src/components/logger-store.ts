/**
 * DATA LOGGER store: the one recording, shared by the Data logger card and the
 * Record this button on the reading instruments (Plotter, Multimeter,
 * Oscilloscope).
 * =============================================================================
 *
 * The recording used to live inside the Data logger component, so it only ran
 * while that card was mounted and nothing else could start it. Here it is a
 * small module-level store: any card can start it, add itself to it, or stop
 * it, and the capture keeps going whichever cards are on screen.
 *
 * Capture is passive, like the Plotter: it listens to the broadcast serial
 * stream and never touches the REPL. Samples land in a mutable session (a fast
 * program sends many a second); React is told a few times a second through
 * {@link useLogger}.
 */
import { useSyncExternalStore } from 'react'
import { parseTelemetry, type Telemetry } from './instrument-telemetry'
import { splitTelemetryLines } from './instrument-telemetry-subscribe'
import {
  addPicked,
  emptySession,
  foldPicked,
  printedPlotReading,
  rowCount,
  togglePicked,
  type LogPicks,
  type LogSession
} from './logger-logic'

/** Asks the shell to bring an instrument on screen. `detail.id` is its id. */
export const OPEN_INSTRUMENT_EVENT = 'snakie:open-instrument'

export interface LoggerState {
  recording: boolean
  /** What the recording keeps. */
  picks: LogPicks
  /** Spreadsheet rows so far. */
  rows: number
  /** ms of recording on this sheet (pauses while stopped). */
  elapsedMs: number
  /** Bumps when the sheet is saved or cleared. */
  sheet: number
}

/** How often React hears about new samples while recording. */
const PUBLISH_MS = 250

let session: LogSession = emptySession()
let state: LoggerState = { recording: false, picks: 'all', rows: 0, elapsedMs: 0, sheet: 0 }
/** `now` at which this sheet's clock read zero (shifted across stops). */
let zeroAt = 0
let lastT = -1
let rows = 0
let dirty = false
let unsubscribeDevice: (() => void) | null = null
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

function set(next: Partial<LoggerState>): void {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

/** Tell React about samples captured since the last publish. */
export function publishLogger(at: number = now()): void {
  if (!state.recording && !dirty) return
  dirty = false
  set({ rows, elapsedMs: state.recording ? Math.max(0, at - zeroAt) : state.elapsedMs })
}

/** Capture one reading (exported so tests can feed the store directly). */
export function ingestReading(r: Telemetry, at: number = now()): void {
  if (!state.recording) return
  const t = Math.max(0, at - zeroAt)
  if (foldPicked(session, r, t, state.picks) > 0) {
    if (t !== lastT) rows++
    lastT = t
    dirty = true
  }
}

function attach(): void {
  if (typeof window !== 'undefined' && window.api?.device?.onData && !unsubscribeDevice) {
    const decoder = new TextDecoder()
    let buffer = ''
    unsubscribeDevice = window.api.device.onData((chunk) => {
      const { lines, rest } = splitTelemetryLines(buffer, decoder.decode(chunk, { stream: true }))
      buffer = rest
      for (const line of lines) {
        // `SNK …` telemetry, or a plain printed number the Plotter would draw.
        const reading = parseTelemetry(line) ?? printedPlotReading(line, state.picks === 'all')
        if (reading) ingestReading(reading)
      }
    })
  }
  if (!timer) timer = setInterval(() => publishLogger(), PUBLISH_MS)
}

function detach(): void {
  unsubscribeDevice?.()
  unsubscribeDevice = null
  if (timer) clearInterval(timer)
  timer = null
}

function askToOpen(id: string): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(OPEN_INSTRUMENT_EVENT, { detail: { id } }))
  }
}

/**
 * Start recording, or add an instrument to the recording that is running.
 *
 * `source` is the instrument whose Record this was pressed. On a fresh sheet
 * the recording keeps just that instrument; on a sheet that already has rows
 * (or a running recording) it is added as another column. With no `source`
 * (the logger's own Record) the ticks are left as they are.
 */
export function startRecording(source?: string, at: number = now()): void {
  let picks = state.picks
  if (source) picks = !state.recording && session.samples.length === 0 ? [source] : addPicked(picks, source)
  if (!state.recording) {
    // Carry on from where the sheet's clock stopped.
    zeroAt = at - state.elapsedMs
    attach()
  }
  set({ recording: true, picks })
  askToOpen('logger')
}

/** Stop the recording. The rows stay on the sheet until saved or cleared. */
export function stopRecording(at: number = now()): void {
  if (!state.recording) return
  const elapsedMs = Math.max(0, at - zeroAt)
  detach()
  dirty = false
  set({ recording: false, rows, elapsedMs })
  askToOpen('logger')
}

/** Tick or untick an instrument in the "What to record" list. */
export function toggleLoggerPick(id: string): void {
  set({ picks: togglePicked(state.picks, id) })
}

/** Record everything the program sends (or go back to choosing). */
export function setLoggerEverything(on: boolean): void {
  set({ picks: on ? 'all' : [] })
}

/** The live session (mutable: read it while rendering, don't keep it). */
export function loggerSession(): LogSession {
  return session
}

/** Hand back the sheet and start a fresh one (Save spreadsheet). */
export function takeLoggerSheet(): LogSession {
  const taken = session
  detach()
  session = emptySession()
  rows = 0
  lastT = -1
  dirty = false
  set({ recording: false, rows: 0, elapsedMs: 0, sheet: state.sheet + 1 })
  return taken
}

/** Put the store back to its starting state (tests). */
export function resetLogger(): void {
  takeLoggerSheet()
  state = { recording: false, picks: 'all', rows: 0, elapsedMs: 0, sheet: 0 }
}

/** Seed the sheet (render tests). */
export function seedLogger(seed: LogSession): void {
  session = seed
  rows = rowCount(seed)
  const last = seed.samples[seed.samples.length - 1]
  lastT = last ? last.t : -1
  set({ rows, elapsedMs: last ? last.t : 0 })
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function loggerState(): LoggerState {
  return state
}

/** The recording's state, re-rendering a few times a second while it runs. */
export function useLogger(): LoggerState {
  return useSyncExternalStore(subscribe, loggerState, loggerState)
}
