/**
 * Pure readout helpers for the Serial Plotter strip-chart (issue #103),
 * extracted from `Plotter.tsx` so the sample-rate maths + the on-screen
 * `<N> samples · <rate> Hz` label can be unit-tested without React/canvas.
 *
 * The plotter reads `print()` output line-by-line; each parsed line advances the
 * X (sample) axis by one. The handoff shows a `120 samples · 10 Hz` readout in
 * the bottom-right of the blue-phosphor screen — these helpers derive both
 * halves of that string from the live buffer.
 */

/**
 * Estimate the sample rate (Hz) from a list of recent sample timestamps (ms,
 * oldest → newest). Returns 0 when there isn't enough history (< 2 samples) or
 * the timestamps don't span any time. The rate is the number of *intervals*
 * divided by the total elapsed seconds, so N timestamps over T seconds yields
 * `(N - 1) / T` — a stable estimate of the streaming cadence.
 */
export function estimateHz(timestamps: number[]): number {
  if (timestamps.length < 2) return 0
  const first = timestamps[0]
  const last = timestamps[timestamps.length - 1]
  const elapsedMs = last - first
  if (elapsedMs <= 0) return 0
  return ((timestamps.length - 1) / elapsedMs) * 1000
}

/** Round a Hz estimate to a tidy display value (1 decimal under 10 Hz). */
export function formatHz(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '—'
  if (hz >= 10) return `${Math.round(hz)} Hz`
  return `${hz.toFixed(1)} Hz`
}

/** The chart shows the last ten seconds, scrolling as new numbers arrive. */
export const VIEW_MS = 10_000
/** A slow stream still shows this many readings, however long they took. */
export const VIEW_MIN_SAMPLES = 20
/** How many rows of readings the Plotter keeps. */
export const BUFFER_ROWS = 1200

/**
 * The stretch of time the chart draws, from the arrival times (ms) of the rows
 * it holds. Like Thonny's plotter, the view is a fixed width that scrolls: the
 * trace fills in from the left, and once the view is full the newest reading
 * stays at the right edge while old ones slide off the left. So a reading's
 * width on screen does not shrink as more arrive.
 *
 * The view is {@link VIEW_MS} wide, or as long as the last
 * {@link VIEW_MIN_SAMPLES} readings took when they come slower than that. Time
 * is measured to the newest reading, not the clock, so an idle chart stays put.
 */
export function viewWindow(times: readonly number[]): { start: number; span: number } | null {
  const n = times.length
  if (n === 0) return null
  const latest = times[n - 1]
  let span = Math.max(VIEW_MS, latest - times[Math.max(0, n - VIEW_MIN_SAMPLES)])
  // A stream so fast the buffer holds less than the view: show what is held.
  if (n >= BUFFER_ROWS && latest - times[0] < span) span = Math.max(1, latest - times[0])
  // Until the view is full the trace starts at the left edge.
  const start = Math.max(latest - span, times[0])
  return { start, span }
}

/** The first row to draw: the one just before the view, so the line runs in from the edge. */
export function firstVisibleRow(times: readonly number[], start: number): number {
  let i = times.length
  while (i > 0 && times[i - 1] >= start) i--
  return Math.max(0, i - 1)
}

/** A REPL prompt glued to the front of a program's first line (`>>> SNK PLOT 1`). */
export function stripPrompt(line: string): string {
  return line.replace(/^(?:(?:>>>|\.\.\.) ?)+/, '')
}

/** A plot is live while numbers have arrived in the last moment or so. */
export const LIVE_WINDOW_MS = 1500

/** Is the stream live: did the last sample arrive within {@link LIVE_WINDOW_MS}? */
export function isLive(timestamps: number[], now: number): boolean {
  return timestamps.length > 0 && now - timestamps[timestamps.length - 1] <= LIVE_WINDOW_MS
}

/**
 * The line under the plot: live, or idle with what the chart is showing and
 * what to do next. The Plotter never draws anything a program did not print.
 */
export function plotterStatus(live: boolean, sampleCount: number): string {
  if (live) return 'Live'
  return sampleCount > 0 ? 'Idle. Showing the last numbers.' : 'Idle. Print a number to plot it.'
}

/**
 * Build the bottom-right readout string, e.g. `120 samples · 10 Hz`. When the
 * rate can't be derived yet (too few samples) the Hz half is omitted so the
 * label reads simply `0 samples` / `5 samples`.
 */
export function sampleReadout(sampleCount: number, hz: number): string {
  const samples = `${sampleCount} sample${sampleCount === 1 ? '' : 's'}`
  if (!Number.isFinite(hz) || hz <= 0) return samples
  return `${samples} · ${formatHz(hz)}`
}
