import { useSyncExternalStore } from 'react'
import { PROGRAM_RUN_EVENT, type ProgramRunDetail } from '../components/editorBridge'
import { hideAiTab } from './ai-tab'
import { hideTimingTab } from './function-timing'
import { hideAsmTab } from './asm-tab'

/**
 * THE PIO TAB IN THE CONSOLE SHEET (epic #1480, Kev's pick A, 2026-12-09)
 * =============================================================================
 *
 * The PIO workbench is a tab beside Console / Problems / Board / Ask AI. It is
 * not there at all until someone asks for it ("Step through it" beside an
 * `@rp2.asm_pio` function, or the command palette); once asked for it stays,
 * with a ✕ to put it away.
 *
 * This module is the one switch both sheets read (the wide sheet's tabs and
 * the small-screen sheet's bar), and what the editor needs from the workbench:
 * which line is about to run, the faint values at the end of it, and the
 * breakpoints. A Run goes back to the Console tab, as every Run does.
 */

export interface PioEditorMarks {
  /** The source line of the instruction about to run, or null. */
  pcLine: number | null
  /** Faint text at the end of that line: "GP0 = 1 · X = 4 · 2 delay cycles left". */
  ghost: string | null
}

interface PioTabState {
  /** The tab is in the sheet (asked for, not put away). */
  open: boolean
  /** The tab is the one showing. */
  shown: boolean
  /** The program to show, by function name; null = the first in the file. */
  target: string | null
  /** Bumped when "Step through it" asks again, so the panel resets to it. */
  ask: number
  marks: PioEditorMarks
  /** Breakpoint lines in the open file. */
  breakpoints: ReadonlySet<number>
  /** What the tab shows: the state machine, or every PIO command (Kev's pick A). */
  view: PioView
  /** The command picked in the Commands view, by its key (`set`, `.side()`…). */
  pick: string
}

export type PioView = 'machine' | 'commands'

let state: PioTabState = {
  open: false,
  shown: false,
  target: null,
  ask: 0,
  marks: { pcLine: null, ghost: null },
  breakpoints: new Set(),
  view: 'machine',
  pick: 'pull'
}
const listeners = new Set<() => void>()
function set(next: Partial<PioTabState>): void {
  state = { ...state, ...next }
  for (const l of listeners) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  watchRuns()
  return () => {
    listeners.delete(l)
  }
}

/** Follow the tab's state outside React (the editor's marks). */
export function subscribePioTab(l: () => void): () => void {
  return subscribe(l)
}

export function getPioTab(): PioTabState {
  return state
}

export function usePioTab(): PioTabState {
  return useSyncExternalStore(subscribe, getPioTab, getPioTab)
}

/** Event the shell listens for to open the sheet on the PIO tab. */
export const OPEN_PIO_EVENT = 'snakie:open-pio'

/** Open the workbench on `program` (or the first in the file), and show it. */
export function openPioWorkbench(program: string | null = null): void {
  hideAiTab()
  hideTimingTab()
  hideAsmTab()
  set({ open: true, shown: true, target: program, ask: state.ask + 1, view: 'machine' })
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_PIO_EVENT))
}

/** Open the tab on the Commands view, optionally on one command. */
export function openPioCommands(pick?: string): void {
  hideAiTab()
  hideTimingTab()
  hideAsmTab()
  set({ open: true, shown: true, view: 'commands', ...(pick ? { pick } : {}) })
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_PIO_EVENT))
}

/** The Machine / Commands switch. */
export function setPioView(view: PioView): void {
  if (state.view !== view) set({ view })
}

export function setPioPick(pick: string): void {
  if (state.pick !== pick) set({ pick })
}

/** Show the tab again (it was open, another tab was picked). */
export function showPioTab(): void {
  if (!state.open || state.shown) return
  hideAiTab()
  hideTimingTab()
  hideAsmTab()
  set({ shown: true })
}

/** Another tab was picked: keep the tab, stop showing it. */
export function hidePioTab(): void {
  if (!state.shown) return
  set({ shown: false })
}

/** ✕ on the tab: put the workbench away (and its marks in the editor). */
export function closePioWorkbench(): void {
  set({ open: false, shown: false, marks: { pcLine: null, ghost: null } })
}

export function setPioMarks(marks: PioEditorMarks): void {
  if (marks.pcLine === state.marks.pcLine && marks.ghost === state.marks.ghost) return
  set({ marks })
}

export function togglePioBreakpoint(line: number): void {
  const next = new Set(state.breakpoints)
  if (next.has(line)) next.delete(line)
  else next.add(line)
  set({ breakpoints: next })
}

export function clearPioBreakpoints(): void {
  if (state.breakpoints.size) set({ breakpoints: new Set() })
}

let watching = false
function watchRuns(): void {
  if (watching || typeof window === 'undefined') return
  watching = true
  window.addEventListener(PROGRAM_RUN_EVENT, (e) => {
    // Every Run opens the console, so the PIO tab steps aside (it stays in the sheet).
    if ((e as CustomEvent<ProgramRunDetail>).detail?.running) hidePioTab()
  })
}

/** Tests only. */
export function resetPioTabForTests(): void {
  state = {
    open: false,
    shown: false,
    target: null,
    ask: 0,
    marks: { pcLine: null, ghost: null },
    breakpoints: new Set(),
    view: 'machine',
    pick: 'pull'
  }
  for (const l of listeners) l()
}
