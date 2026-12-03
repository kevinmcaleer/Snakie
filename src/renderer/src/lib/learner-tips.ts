import { useSyncExternalStore } from 'react'
import type { Role } from './role'

/**
 * TIPS WHILE YOU LEARN (#1558)
 * =============================================================================
 *
 * The refactoring engine's hints (`ticks_ms`, a DEBUG flag, `sleep_ms` …) are
 * good advice for makers, but a student who has just run Snakie's own starter
 * program met three of them in Problems and read them as "your first program
 * is wrong". For the student role they start hidden, and Problems says so in
 * one line with a "Show tips" button: nothing is switched off for good, and the
 * choice is remembered on this computer.
 */

export const TIPS_KEY = 'snakie.tips.shown.v1'

function read(): boolean {
  try {
    return localStorage.getItem(TIPS_KEY) === '1'
  } catch {
    return false
  }
}

let shown = typeof window !== 'undefined' ? read() : false
const listeners = new Set<() => void>()

export function tipsShown(): boolean {
  return shown
}

export function setTipsShown(next: boolean): void {
  if (next === shown) return
  shown = next
  try {
    localStorage.setItem(TIPS_KEY, next ? '1' : '0')
  } catch {
    /* storage off: still shown for this session */
  }
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useTipsShown(): boolean {
  return useSyncExternalStore(subscribe, tipsShown, tipsShown)
}

/** Whether refactoring tips are held back for this role. (pure) */
export function tipsHidden(role: Role | null, isShown: boolean): boolean {
  return role === 'student' && !isShown
}
