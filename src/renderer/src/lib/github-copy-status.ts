import { useEffect, useSyncExternalStore } from 'react'
import { FILE_SAVED_EVENT, useWorkspace } from '../store/workspace'
import { GITHUB_COPY_CHANGED_EVENT, readCopy, type GithubCopy } from './github-project'

/**
 * WHAT THE OPEN PROJECT HAS CHANGED SINCE GITHUB
 * =============================================================================
 * Read in one place, because two things show it: the count on the activity
 * bar's Source icon (always on screen) and the Source control panel. Working it
 * out hashes the project's files, so it must not happen once per reader.
 */
export interface GithubCopyStatus {
  /** The folder `copy` was read for; null with no project open. */
  folder: string | null
  /** The GitHub copy open there; null when it isn't one; undefined while Snakie looks. */
  copy: GithubCopy | null | undefined
}

let state: GithubCopyStatus = { folder: null, copy: null }
const listeners = new Set<() => void>()

function publish(next: GithubCopyStatus): void {
  state = next
  listeners.forEach((l) => l())
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

const snapshot = (): GithubCopyStatus => state

export function useGithubCopyStatus(): GithubCopyStatus {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Keeps the status up to date. Mounted once, by the shell. */
export function GithubCopyWatcher(): null {
  const { currentFolder } = useWorkspace()
  useEffect(() => {
    // Only the newest read counts; leaving the folder retires them all.
    let latest = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async (): Promise<void> => {
      const n = ++latest
      const copy = currentFolder ? await readCopy(currentFolder).catch(() => null) : null
      if (n === latest) publish({ folder: currentFolder, copy })
    }
    const soon = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => void read(), 600)
    }
    publish({ folder: currentFolder, copy: currentFolder ? undefined : null })
    void read()
    window.addEventListener(FILE_SAVED_EVENT, soon)
    window.addEventListener(GITHUB_COPY_CHANGED_EVENT, soon)
    return () => {
      latest = -1
      clearTimeout(timer)
      window.removeEventListener(FILE_SAVED_EVENT, soon)
      window.removeEventListener(GITHUB_COPY_CHANGED_EVENT, soon)
    }
  }, [currentFolder])
  return null
}
