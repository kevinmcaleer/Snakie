/**
 * Pure line parser for the Serial Plotter (issue #21), extracted from
 * `Plotter.tsx` so it can be unit-tested without React/canvas (issue #45).
 *
 * The component imports {@link parseLine} from here; behaviour is unchanged.
 *
 * Supported line formats (the caller trims the line first):
 *  - single number:                "12.5"
 *  - comma / space / tab separated: "1, 2, 3"  ·  "1 2 3"  ·  "1\t2\t3"
 *  - labelled pairs:                "temp:21.4, humidity:48"  ·  "x=1 y=2"
 * Tokens with no parsable finite number are ignored.
 */

/** Parse one already-trimmed line into `[label|null, value]` token pairs. */
export function parseLine(line: string): Array<{ label: string | null; value: number }> {
  if (!line) return []
  // Split on commas, tabs and runs of spaces — the common delimiters emitted by
  // `print(a, b, c)` / CSV-style logging on a MicroPython board.
  const tokens = line.split(/[,\t]|\s+/).filter((t) => t.length > 0)
  const out: Array<{ label: string | null; value: number }> = []
  for (const token of tokens) {
    // "label:value" or "label=value" pairs.
    const pair = token.match(/^(.+?)\s*[:=]\s*(-?\d.*)$/)
    if (pair) {
      const value = Number(pair[2])
      if (Number.isFinite(value)) out.push({ label: pair[1].trim(), value })
      continue
    }
    const value = Number(token)
    if (Number.isFinite(value)) out.push({ label: null, value })
  }
  return out
}

/**
 * Is this console line a PROGRAM printing numbers to plot (#1361)? Used to
 * unfold the Plotter for a new user the moment their code has something for it.
 *
 * Stricter than {@link parseLine}: EVERY token must be a number or a
 * `label:number` pair, so "Blinked 5 times" is prose rather than data. The
 * instrument telemetry (`SNK …`, which the simulator also emits on its own),
 * live-pin probes (`<<SNKV>>…`) and REPL prompts are never counted.
 */
export function isPlotPrint(rawLine: string): boolean {
  const line = rawLine.trim()
  if (!line || line.startsWith('SNK') || line.startsWith('<<') || line.startsWith('>>>')) {
    return false
  }
  const tokens = line.split(/[,\t]|\s+/).filter((t) => t.length > 0)
  return tokens.length > 0 && parseLine(line).length === tokens.length
}
