import { useSyncExternalStore } from 'react'
import { PROGRAM_RUN_EVENT, type ProgramRunDetail } from '../components/editorBridge'
import { hideAiTab } from './ai-tab'
import { hideTimingTab } from './function-timing'
import { hidePioTab } from './pio-tab'

/**
 * THE ASM TAB IN THE CONSOLE SHEET (epic #1471, Kev's picks 2026-12-09)
 * =============================================================================
 *
 * The assembler workbench is a tab beside Console / Problems / Board / PIO /
 * Ask AI, and works exactly like the PIO one (pio-tab.ts): not there until
 * someone asks for it ("Step through it" beside an `@micropython.asm_thumb`
 * function, or the command palette), then it stays, with a ✕ to put it away.
 * Only one of PIO, Asm, Timing and Ask AI shows at a time. A Run goes back to
 * the Console tab, as every Run does.
 */

export interface AsmEditorMarks {
  /** The source line of the instruction about to run, or null. */
  pcLine: number | null
  /** Faint text at the end of that line: "← r0 = frame+5 · r1 = 184". */
  ghost: string | null
}

interface AsmTabState {
  /** The tab is in the sheet (asked for, not put away). */
  open: boolean
  /** The tab is the one showing. */
  shown: boolean
  /** The function to show, by name; null = the first in the file. */
  target: string | null
  /** Bumped when "Step through it" asks again, so the panel resets to it. */
  ask: number
  marks: AsmEditorMarks
  /** Breakpoint lines in the open file. */
  breakpoints: ReadonlySet<number>
}

let state: AsmTabState = {
  open: false,
  shown: false,
  target: null,
  ask: 0,
  marks: { pcLine: null, ghost: null },
  breakpoints: new Set()
}
const listeners = new Set<() => void>()
function set(next: Partial<AsmTabState>): void {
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
export function subscribeAsmTab(l: () => void): () => void {
  return subscribe(l)
}

export function getAsmTab(): AsmTabState {
  return state
}

export function useAsmTab(): AsmTabState {
  return useSyncExternalStore(subscribe, getAsmTab, getAsmTab)
}

/** Event the shell listens for to open the sheet on the Asm tab. */
export const OPEN_ASM_EVENT = 'snakie:open-asm'

/** Open the workbench on `program` (or the first in the file), and show it. */
export function openAsmWorkbench(program: string | null = null): void {
  hideAiTab()
  hideTimingTab()
  hidePioTab()
  set({ open: true, shown: true, target: program, ask: state.ask + 1 })
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_ASM_EVENT))
}

/** Show the tab again (it was open, another tab was picked). */
export function showAsmTab(): void {
  if (!state.open || state.shown) return
  hideAiTab()
  hideTimingTab()
  hidePioTab()
  set({ shown: true })
}

/** Another tab was picked: keep the tab, stop showing it. */
export function hideAsmTab(): void {
  if (!state.shown) return
  set({ shown: false })
}

/** ✕ on the tab: put the workbench away (and its marks in the editor). */
export function closeAsmWorkbench(): void {
  set({ open: false, shown: false, marks: { pcLine: null, ghost: null } })
}

export function setAsmMarks(marks: AsmEditorMarks): void {
  if (marks.pcLine === state.marks.pcLine && marks.ghost === state.marks.ghost) return
  set({ marks })
}

export function toggleAsmBreakpoint(line: number): void {
  const next = new Set(state.breakpoints)
  if (next.has(line)) next.delete(line)
  else next.add(line)
  set({ breakpoints: next })
}

export function clearAsmBreakpoints(): void {
  if (state.breakpoints.size) set({ breakpoints: new Set() })
}

let watching = false
function watchRuns(): void {
  if (watching || typeof window === 'undefined') return
  watching = true
  window.addEventListener(PROGRAM_RUN_EVENT, (e) => {
    // Every Run opens the console, so the Asm tab steps aside (it stays in the sheet).
    if ((e as CustomEvent<ProgramRunDetail>).detail?.running) hideAsmTab()
  })
}

/** Tests only. */
export function resetAsmTabForTests(): void {
  state = {
    open: false,
    shown: false,
    target: null,
    ask: 0,
    marks: { pcLine: null, ghost: null },
    breakpoints: new Set()
  }
  for (const l of listeners) l()
}
