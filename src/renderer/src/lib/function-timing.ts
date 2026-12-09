import { useSyncExternalStore } from 'react'
import {
  buildTimingProbe,
  explainTimingError,
  parseTimingResult,
  TIMING_CALLS,
  type TimingLabel
} from '../../../shared/function-timing'
import { PROGRAM_RUN_EVENT, type ProgramRunDetail } from '../components/editorBridge'
import { hideAiTab } from './ai-tab'
import { dispatchDeviceAction } from '../components/device-bus'

/**
 * TIMING RESULTS AND THE TIMING TAB (#1477, epic #1471)
 * =============================================================================
 *
 * "Time this function" keeps every run here, per file and function, so a
 * second run after Make faster shows before and after. Two places read it:
 *   - the Timing tab in the console sheet (bars, earlier runs), which shows
 *     itself with each new result, like the Ask AI tab: a store both sheets
 *     read, and a Run goes back to the Console tab;
 *   - the one-line summary above the function in the editor (a code lens).
 *
 * Results stay for the session only: a timing belongs to the board and the
 * code of the moment.
 */

/** One timing run. */
export interface TimingRun {
  id: number
  /** The model the function lives in (a Monaco URI string). */
  file: string
  fnName: string
  label: TimingLabel
  /** The arguments, as typed or found (`frame`). */
  args: string
  board: string
  virtual: boolean
  at: number
  medianUs?: number
  minUs?: number
  calls?: number
  /** Plain words when it failed. */
  error?: string
}

interface State {
  runs: TimingRun[]
  /** The function the tab is about (the latest one timed). */
  focus: { file: string; fnName: string } | null
  shown: boolean
  /** A timing is in flight. */
  busy: { file: string; fnName: string; label: TimingLabel } | null
}

let state: State = { runs: [], focus: null, shown: false, busy: null }
let nextId = 1
const listeners = new Set<() => void>()
function set(next: Partial<State>): void {
  state = { ...state, ...next }
  for (const l of listeners) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function getTimingState(): State {
  return state
}

export function useTimingState(): State {
  return useSyncExternalStore(subscribe, getTimingState, getTimingState)
}

/** Subscribe outside React (the code lens refreshes on every change). */
export function onTimingChange(l: () => void): () => void {
  return subscribe(l)
}

// ── The tab ──────────────────────────────────────────────────────────────────

export function showTimingTab(): void {
  hideAiTab()
  if (!state.shown) set({ shown: true })
}
export function hideTimingTab(): void {
  if (state.shown) set({ shown: false })
}
export function useTimingTabShown(): boolean {
  return useSyncExternalStore(subscribe, () => state.shown, () => state.shown)
}
/** The tab is there once something has been timed this session. */
export function useHasTimings(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => state.runs.length > 0 || state.busy != null,
    () => false
  )
}

let followingRuns = false
let programRunning = false
/** Every Run opens the console, so the Timing tab steps aside (same rule as Ask AI). */
export function followRunsForTiming(): void {
  if (followingRuns || typeof window === 'undefined') return
  followingRuns = true
  window.addEventListener(PROGRAM_RUN_EVENT, (e) => {
    programRunning = !!(e as CustomEvent<ProgramRunDetail>).detail?.running
    if (programRunning) hideTimingTab()
  })
}

/** Is a program Snakie started still running? */
export function isProgramRunning(): boolean {
  return programRunning
}

/**
 * Stop whatever holds the REPL before using the board for something else
 * (timing, Send project #1479): through the toolbar's own Stop when Snakie
 * started it, so the Run / Stop button agrees, then a plain Ctrl-C.
 */
export async function stopRunningProgram(): Promise<void> {
  if (programRunning) {
    dispatchDeviceAction('stop')
    await new Promise((r) => setTimeout(r, 250))
  }
  await window.api.device.interrupt().catch(() => undefined)
}

// ── Reading results ──────────────────────────────────────────────────────────

/** Runs for one function, oldest first. */
export function runsFor(file: string, fnName: string): TimingRun[] {
  return state.runs.filter((r) => r.file === file && r.fnName === fnName)
}

/** The latest good run per label, in ladder order. */
export function latestByLabel(runs: readonly TimingRun[]): TimingRun[] {
  const order: TimingLabel[] = ['bytecode', 'native', 'viper', 'assembler']
  const out: TimingRun[] = []
  for (const label of order) {
    const hit = [...runs].reverse().find((r) => r.label === label && r.medianUs != null)
    if (hit) out.push(hit)
  }
  return out
}

/**
 * The comparison to headline: the slowest label against the latest other one.
 * With one label there is nothing to compare, just the number.
 */
export function headline(runs: readonly TimingRun[]): { before?: TimingRun; after: TimingRun } | null {
  const good = latestByLabel(runs)
  if (good.length === 0) return null
  if (good.length === 1) return { after: good[0] }
  const latest = [...runs].reverse().find((r) => r.medianUs != null)!
  const base = good[0].label === latest.label ? good[1] : good[0]
  return { before: base, after: latest }
}

/** `412 µs`, `1.20 ms`. */
export function formatUs(us: number): string {
  if (us < 10) return `${us.toFixed(2)} µs`
  if (us < 100) return `${us.toFixed(1)} µs`
  if (us < 1000) return `${Math.round(us)} µs`
  return `${(us / 1000).toFixed(us < 10000 ? 2 : 1)} ms`
}

/** `4.3× faster`, `1.2× slower`, `about the same`. */
export function speedWords(beforeUs: number, afterUs: number): string {
  if (afterUs <= 0 || beforeUs <= 0) return ''
  const r = beforeUs / afterUs
  if (r >= 1.1) return `${r.toFixed(1)}× faster`
  if (r <= 0.91) return `${(1 / r).toFixed(1)}× slower`
  return 'about the same'
}

/** The label as people read it: `@native`, `plain Python`. */
export function labelWords(label: TimingLabel): string {
  return label === 'bytecode' ? 'Plain Python' : label === 'assembler' ? 'Assembler' : `@${label}`
}

// ── Running ──────────────────────────────────────────────────────────────────

export interface TimingJob {
  file: string
  fnName: string
  label: TimingLabel
  harness: string
  args: string
  board: string
  virtual: boolean
}

/**
 * Time one function on the connected board, record the run, and show the
 * Timing tab. Never throws: a failure is a run with an `error`.
 */
export async function timeOnBoard(job: TimingJob): Promise<TimingRun> {
  hideAiTab()
  set({ busy: { file: job.file, fnName: job.fnName, label: job.label }, focus: { file: job.file, fnName: job.fnName }, shown: true })
  const base = {
    id: nextId++,
    file: job.file,
    fnName: job.fnName,
    label: job.label,
    args: job.args,
    board: job.board,
    virtual: job.virtual,
    at: Date.now()
  }
  let run: TimingRun
  try {
    // A running program holds the REPL (usually a `while True:`), so stop it
    // first: through the toolbar's own Stop when Snakie started it (so the
    // Run / Stop button agrees), and a plain Ctrl-C either way.
    await stopRunningProgram()
    const out = await window.api.device.eval(buildTimingProbe(job.harness, job.fnName, job.args, TIMING_CALLS))
    const res = parseTimingResult(out)
    run = res.ok
      ? { ...base, medianUs: res.medianUs, minUs: res.minUs, calls: res.calls }
      : { ...base, error: explainTimingError(res.error, job.fnName) }
  } catch (e) {
    run = { ...base, error: e instanceof Error ? e.message : 'The board could not run the timing.' }
  }
  set({ runs: [...state.runs, run], busy: null, focus: { file: job.file, fnName: job.fnName }, shown: true })
  return run
}

/** Tests only. */
export function resetTimingForTests(): void {
  state = { runs: [], focus: null, shown: false, busy: null }
  nextId = 1
  for (const l of listeners) l()
}
