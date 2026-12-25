import { useSyncExternalStore } from 'react'

/**
 * WHEN THE PROJECT'S FILES CHANGE UNDERNEATH THE APP
 * =============================================================================
 * Get latest, a Git pull and a branch switch replace files the app has already
 * read. Build, Electronics and the open tabs each hold their own copy, and most
 * of them save the WHOLE file back, so a copy left over from before the update
 * would quietly undo it.
 *
 * So everything that replaces project files goes through {@link updateProjectFiles}:
 *
 *  1. SETTLE. Whatever is still waiting to be saved is saved first. The update
 *     then sees it as the user's own change, and the checks it already makes
 *     (Git refusing to overwrite, Get latest keeping your version) protect it.
 *  2. RUN the update, with nothing else allowed to write (`ProjectUpdateHost`).
 *  3. RELOAD. Tabs re-read their files, and the robot views start afresh from
 *     disk: they are keyed on {@link useProjectRevision}, because their undo
 *     steps, timeline and loaded meshes all belong to the old files.
 */

type Hook = () => unknown

const settleHooks = new Set<Hook>()
const reloadHooks = new Set<Hook>()
const listeners = new Set<() => void>()

let revision = 0
let label: string | null = null
let phase: 'idle' | 'settling' | 'running' = 'idle'

function changed(): void {
  listeners.forEach((l) => l())
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

function add(set: Set<Hook>, hook: Hook): () => void {
  set.add(hook)
  return () => void set.delete(hook)
}

/** Save anything still pending. Throwing stops the update before it starts. */
export const onSettleProject = (hook: Hook): (() => void) => add(settleHooks, hook)

/** Re-read from disk: the files have been replaced. */
export const onReloadProject = (hook: Hook): (() => void) => add(reloadHooks, hook)

/** Goes up each time the project's files are replaced. Use it as a `key`. */
export function useProjectRevision(): number {
  const get = (): number => revision
  return useSyncExternalStore(subscribe, get, get)
}

/** What is being brought in right now, in words, or null. */
export function useProjectUpdate(): string | null {
  const get = (): string | null => label
  return useSyncExternalStore(subscribe, get, get)
}

/** True while files are being replaced, when a save would write an old copy. */
export function isReplacingProjectFiles(): boolean {
  return phase === 'running'
}

export async function updateProjectFiles<T>(
  what: string,
  run: () => Promise<T>,
  /** Whether the result touched any files. When it didn't, nothing reloads. */
  touched: (result: T) => boolean = () => true
): Promise<T> {
  if (phase !== 'idle') throw new Error('Snakie is still updating this project. Try again in a moment.')
  phase = 'settling'
  label = what
  changed()
  let reload = false
  try {
    // Twice: the first round's saves can set off writes of their own (saving a
    // robot regenerates skeleton.json), which the second round waits for.
    for (let round = 0; round < 2; round++) for (const hook of [...settleHooks]) await hook()
    phase = 'running'
    // An update that fails part-way may still have replaced files.
    reload = true
    const result = await run()
    reload = touched(result)
    return result
  } finally {
    if (reload) {
      for (const hook of [...reloadHooks]) {
        try {
          await hook()
        } catch {
          // One view failing to re-read must not leave the others on old files.
        }
      }
      revision++
    }
    phase = 'idle'
    label = null
    changed()
  }
}
