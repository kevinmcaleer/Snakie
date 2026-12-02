/**
 * THE CONSOLE OPENS ON ITS FIRST WORDS (#1361 follow-up, console sheet #1402).
 * =============================================================================
 *
 * The console sheet starts every session folded down to its bar, so the code
 * has the screen. When a Run makes the program say something, the sheet slides
 * open (animated, so it reads as something you can pull down again), on every
 * Run that prints or draws on an instrument, even if you folded it away
 * before. Only text
 * a person would read counts: the instrument telemetry (`SNK …`) and control
 * echoes are already stripped before this sees anything, and the REPL's own
 * chatter (prompts, the soft-reboot banner, the simulator's stop notice) is
 * not the program speaking, so it does not open the sheet on its own.
 *
 * Pure and DOM-free so the rule is a unit test (test/consoleReveal.test.ts).
 */

import { instrumentsForProgram } from '../components/instruments-registry'

/** Fired on `window` by the console when it shows text a person would read. */
export const CONSOLE_TEXT_EVENT = 'snakie:console-text'

// ANSI escapes (colours, cursor moves) and other control characters.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-_]|[\x00-\x08\x0b-\x1f\x7f]/g

/** Lines the REPL prints for itself, not for the program. */
const CHATTER = [
  /^MPY: soft reboot$/,
  /^MicroPython v\S* on /,
  /^Type "help\(\)" for more information\.?$/,
  /^raw REPL; CTRL-B to exit$/,
  /^\[stopped\b.*\]$/,
  /^OK$/
]

/** Strip a leading REPL prompt (`>>> ` or `... `), repeatedly. */
function stripPrompt(line: string): string {
  let s = line
  for (;;) {
    const next = s.replace(/^\s*(>>>|\.\.\.)\s?/, '')
    if (next === s) return s
    s = next
  }
}

/**
 * Does this console-visible chunk hold anything the program itself said?
 * True once any line, with prompts and REPL chatter taken out, has a visible
 * character.
 */
export function isProgramText(chunk: string): boolean {
  if (!chunk) return false
  const clean = chunk.replace(ANSI, '').replace(/\r/g, '')
  for (const raw of clean.split('\n')) {
    const line = stripPrompt(raw).trim()
    if (!line) continue
    if (CHATTER.some((re) => re.test(line))) continue
    return true
  }
  return false
}

/** Tell the shell the console just showed program text (no-op without a window). */
export function announceConsoleText(chunk: string): void {
  if (!isProgramText(chunk)) return
  try {
    window.dispatchEvent(new CustomEvent(CONSOLE_TEXT_EVENT))
  } catch {
    // No window (tests).
  }
}

/**
 * A Run is starting. A program that draws on an instrument (`inst.plot`,
 * `inst.scope`, …) opens the sheet too, even if it never prints: its chips and
 * cards live there, and a Run that left the sheet folded looked like nothing
 * had happened. Decided from the source, not the data stream, because the
 * virtual board streams demo readings of its own.
 */
export function announceRunStart(source: string): void {
  if (instrumentsForProgram(source).length === 0) return
  try {
    window.dispatchEvent(
      new CustomEvent<ConsoleTextDetail>(CONSOLE_TEXT_EVENT, { detail: { instruments: true } })
    )
  } catch {
    // No window (tests).
  }
}

/** What opened the sheet: the program's words (no detail) or its instruments. */
export interface ConsoleTextDetail {
  instruments?: boolean
}

/**
 * Should the sheet slide open now? Only after a Run, on that Run's first
 * program text, and only when it is folded down at that moment. Every Run gets
 * its turn: fold it away and the next Run that prints opens it again (Kev,
 * 2026-12-02), while a fold DURING a run is left alone.
 */
export function shouldRevealConsole(opts: {
  ranThisSession: boolean
  revealedThisRun: boolean
  sheetFolded: boolean
}): boolean {
  return opts.ranThisSession && !opts.revealedThisRun && opts.sheetFolded
}
