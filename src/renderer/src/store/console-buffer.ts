/**
 * The console store's line buffer, kept React-free so it can be unit-tested.
 *
 * It holds what the console SHOWS, not the raw serial stream: instrument
 * telemetry (`SNK …`) and control echoes (`SNKCMD …`) go through the same
 * {@link makeTelemetryFilter} the Terminal uses and never reach the buffer.
 *
 * That matters because the buffer is bounded. A program feeding the instruments
 * (or the virtual board's demo telemetry) prints several `SNK` lines a second,
 * and when those were retained they pushed every real line out of the last 500
 * within a minute or two. The popped-out console seeds itself from this buffer
 * and filters the telemetry back out, so it opened completely black: no banner,
 * no prompt, no earlier output. The bug report, "send console to chat" and the
 * firmware banner check read the same buffer and lost the same lines.
 */
import { makeTelemetryFilter } from '../components/terminal-telemetry'

/** Hard cap on retained lines, to bound memory on chatty programs. */
export const MAX_CONSOLE_LINES = 500

export interface ConsoleBuffer {
  /** Feed one decoded chunk of device output. */
  push: (text: string) => void
  /** All retained console lines (oldest first) plus any partial last line. */
  getAll: () => string
  /** Output since the last {@link ConsoleBuffer.markRun}, trimmed. */
  getSinceRun: () => string
  /** Remember the current end as the start of a Run. */
  markRun: () => void
}

export function createConsoleBuffer(maxLines = MAX_CONSOLE_LINES): ConsoleBuffer {
  const filter = makeTelemetryFilter()
  let lines: string[] = []
  // The incomplete last line, reassembled across chunks.
  let partial = ''
  // Total lines ever appended (monotonic). The Run marker is one of these
  // indices, so getSinceRun() can slice even after old lines are evicted.
  let total = 0
  let runMark = 0

  const firstRetainedIndex = (): number => total - lines.length

  return {
    push(text: string): void {
      const visible = filter.push(text)
      if (!visible) return
      // Normalise CR/LF so terminal control sequences don't fragment lines.
      const segments = (partial + visible).split(/\r\n|\r|\n/)
      partial = segments.pop() ?? ''
      for (const seg of segments) {
        lines.push(seg)
        total += 1
      }
      if (lines.length > maxLines) lines = lines.slice(lines.length - maxLines)
    },
    getAll(): string {
      const out = [...lines]
      if (partial) out.push(partial)
      return out.join('\n')
    },
    getSinceRun(): string {
      const start = Math.max(runMark, firstRetainedIndex())
      const out = lines.slice(Math.max(0, start - firstRetainedIndex()))
      if (partial) out.push(partial)
      return out.join('\n').trim()
    },
    markRun(): void {
      // Just past the current end, so getSinceRun returns only new output.
      runMark = total
    }
  }
}
