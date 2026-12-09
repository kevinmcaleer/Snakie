/**
 * The challenge on the lesson step that is showing (epic #1480, Learning PIO).
 *
 * A challenge block registers itself here so the lesson footer's big green
 * button can become its "Check my blink" until it passes, then go back to
 * Next (Kev's approved mockup). Next is still one tap away: the block has a
 * quiet "Skip for now", and the step bar works as always. Results are kept
 * here by challenge key, so the panel and the phone sheet show the same one.
 */
import { useSyncExternalStore } from 'react'
import type { ChallengeResult } from '../../../shared/pio/challenge'

export interface ActiveChallenge {
  key: string
  button: string
  passed: boolean
  run: () => void
}

/** Every mounted block, newest last; the footer follows the newest. */
let mounted: ActiveChallenge[] = []
let current: ActiveChallenge | null = null
const results = new Map<string, ChallengeResult>()
const listeners = new Set<() => void>()
const emit = (): void => {
  const last = mounted[mounted.length - 1] ?? null
  current = last && { ...last, passed: results.get(last.key)?.passed ?? false }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function registerChallenge(entry: Omit<ActiveChallenge, 'passed'>): () => void {
  const e = { ...entry, passed: false }
  mounted = [...mounted, e]
  emit()
  return () => {
    mounted = mounted.filter((m) => m !== e)
    emit()
  }
}

export function setChallengeResult(key: string, result: ChallengeResult): void {
  results.set(key, result)
  emit()
}

export function useActiveChallenge(): ActiveChallenge | null {
  return useSyncExternalStore(subscribe, () => current)
}

export function useChallengeResult(key: string): ChallengeResult | null {
  return useSyncExternalStore(subscribe, () => results.get(key) ?? null)
}
