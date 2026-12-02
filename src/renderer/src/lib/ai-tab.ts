import { useSyncExternalStore } from 'react'
import { PROGRAM_RUN_EVENT, type ProgramRunDetail } from '../components/editorBridge'

/**
 * THE ASK AI TAB IN THE CONSOLE SHEET (#1407, Kev 2026-12-02)
 * =============================================================================
 *
 * Ask AI used to be a panel on the right. It is now a tab in the console sheet,
 * beside Console / Problems / Board: people run code or ask about it, rarely
 * both at once, and the editor keeps its full width.
 *
 * This module is the one switch both sheets read (the wide sheet's own tabs and
 * the small-screen sheet's bar), plus:
 *   - the slot in the sheet's bar where the AI's own controls go while the tab
 *     shows (which AI and model, a new chat), so the chat can portal them there;
 *   - whether a program is running, for the Console tab's "running" badge.
 *
 * A Run goes back to the Console tab, as every Run does (Kev's pick).
 */

let shown = false
const listeners = new Set<() => void>()
function emit(): void {
  for (const l of listeners) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function isAiTabShown(): boolean {
  return shown
}

/** Show the Ask AI tab (the shell also opens the sheet). */
export function showAiTab(): void {
  if (shown) return
  shown = true
  emit()
}

/** Leave the Ask AI tab (another tab was picked, or a Run started). */
export function hideAiTab(): void {
  if (!shown) return
  shown = false
  emit()
}

export function useAiTabShown(): boolean {
  return useSyncExternalStore(subscribe, isAiTabShown, isAiTabShown)
}

// ── The bar slot ────────────────────────────────────────────────────────────

let slot: HTMLElement | null = null
const slotListeners = new Set<() => void>()

/** A sheet bar offers its slot for the AI controls (the latest one wins). */
export function claimAiBarSlot(el: HTMLElement): void {
  if (slot === el) return
  slot = el
  for (const l of slotListeners) l()
}

/** That bar is going away: drop its slot, if it is still the one in use. */
export function releaseAiBarSlot(el: HTMLElement): void {
  if (slot !== el) return
  slot = null
  for (const l of slotListeners) l()
}

function subscribeSlot(l: () => void): () => void {
  slotListeners.add(l)
  return () => {
    slotListeners.delete(l)
  }
}

export function useAiBarSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribeSlot, () => slot, () => slot)
}

// ── Is a program running? ───────────────────────────────────────────────────

let running = false
const runListeners = new Set<() => void>()
let watching = false

function watchRuns(): void {
  if (watching || typeof window === 'undefined') return
  watching = true
  window.addEventListener(PROGRAM_RUN_EVENT, (e) => {
    running = !!(e as CustomEvent<ProgramRunDetail>).detail?.running
    // Every Run opens the console, so the AI tab steps aside.
    if (running) hideAiTab()
    for (const l of runListeners) l()
  })
}

function subscribeRun(l: () => void): () => void {
  watchRuns()
  runListeners.add(l)
  return () => {
    runListeners.delete(l)
  }
}

export function useProgramRunning(): boolean {
  return useSyncExternalStore(subscribeRun, () => running, () => running)
}

/** Start following Runs (once): the shell calls it so a Run always leaves the AI tab. */
export function followRuns(): void {
  watchRuns()
}

/** Tests only. */
export function resetAiTabForTests(): void {
  shown = false
  running = false
  slot = null
  emit()
}
