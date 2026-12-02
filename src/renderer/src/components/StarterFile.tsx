import { useEffect, useRef } from 'react'
import { useWorkspace } from '../store/workspace'
import { RESTORE_GUARD_KEY } from '../store/session-restore'
import {
  STARTER_CODE,
  STARTER_NAME,
  hasOpenLink,
  settleStarter,
  shouldOpenStarter,
  starterSettled,
  starterUntouched
} from '../store/starter-file'
import { shouldOpenWelcome, welcomeAfterRestore } from '../welcome/welcome-state'
import { getWelcome, openWelcome } from '../welcome/welcome-store'
import { useWorkspaceLayout } from '../store/layout'
import { useCourseBuilder } from '../store/course-builder'
import { getHelpTab } from '../help/help-tab-store'

/**
 * Opens the starter program on a brand-new user's first launch — see
 * store/starter-file.ts for when, and why only once — and the Welcome tab in
 * front of it (welcome/welcome-state.ts says when). Renders nothing.
 *
 * NEVER AN EMPTY EDITOR. A returning user gets back the tabs they had open
 * (store/session-restore.ts); when there is nothing to give back, or they
 * close their last tab, Welcome comes to the front instead of a blank editor:
 * it has the blink program one tap away and their recent projects.
 */
/** The longest Welcome waits for the starter to come to the front first. */
const STARTER_FRONT_WAIT_MS = 5000

export function StarterFile(): null {
  const { openFiles, openBuffer, activeId } = useWorkspace()
  const layout = useWorkspaceLayout()
  const lessonTabOpen = useCourseBuilder().tabOpen
  const tabs = useRef(openFiles.length)
  tabs.current = openFiles.length
  const ran = useRef(false)
  // Has the launch (restore, starter, Welcome) finished deciding?
  const started = useRef(false)
  const shown = useRef(false)
  // Has a file come to the front, as seen from an EFFECT? EditorArea takes the
  // front from Welcome in its own effect when the active file changes, and all
  // of a commit's effects run together, so once ours has run, theirs has too.
  // (Watching the render, or counting frames, lost that race on a slow
  // Chromebook about one open in six: #1394.)
  const activeSeen = useRef(false)
  const onActive = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!activeId) return
    activeSeen.current = true
    onActive.current?.()
    onActive.current = null
  }, [activeId])

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    let storage: Storage | null
    try {
      storage = window.localStorage
    } catch {
      storage = null
    }
    // No storage means no way to settle the starter, so it is never offered;
    // Welcome still opens (a guest profile is exactly who needs it).
    const settled = storage ? starterSettled(storage) : true
    // Read the address now: an "Open in Snakie" link is taken off it once opened.
    const openLink = hasOpenLink(window.location.search, window.location.hash)
    const frame = (): Promise<unknown> => new Promise((r) => requestAnimationFrame(r))
    void (async () => {
      // Let the session restore finish first — it decides how many tabs there are.
      await frame()
      for (let i = 0; i < 50 && storage; i++) {
        let busy = false
        try {
          busy = storage.getItem(RESTORE_GUARD_KEY) !== null
        } catch {
          busy = false
        }
        if (!busy) break
        await new Promise((r) => setTimeout(r, 100))
      }
      if (!settled && storage) {
        if (shouldOpenStarter({ settled: false, openTabs: tabs.current, openLink })) {
          openBuffer(STARTER_NAME, STARTER_CODE)
          shown.current = true
        } else settleStarter(storage)
      }
      // The Welcome tab (#1391) opens in front of the starter, so wait for the
      // starter to become the active file first: a file coming to the front
      // takes the front from Welcome, and it must not take it straight back.
      if (shouldOpenWelcome(getWelcome().prefs, openLink)) {
        if (shown.current && !activeSeen.current) {
          await new Promise<void>((resolve) => {
            onActive.current = resolve
            // Never wait forever: Welcome opening over nothing is still right.
            setTimeout(resolve, STARTER_FRONT_WAIT_MS)
          })
        }
        openWelcome(true)
      } else if (welcomeAfterRestore({ openTabs: tabs.current, openLink })) {
        // A returning user with nothing to restore: Welcome, not a blank editor.
        openWelcome(true)
      }
      started.current = true
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on first mount
  }, [])

  // Closing the last tab brings Welcome to the front rather than leaving a
  // blank editor. The Blocks workspace has its own way in (BlocksStart), so it
  // keeps that.
  const lastCount = useRef(openFiles.length)
  useEffect(() => {
    const before = lastCount.current
    lastCount.current = openFiles.length
    if (!started.current || before === 0 || openFiles.length > 0) return
    // Another tab (a lesson, a Help page) is still there to show.
    if (layout.active === 'blocks' || lessonTabOpen || getHelpTab().open) return
    if (!getWelcome().active) openWelcome(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on the tab count only
  }, [openFiles.length])

  // The starter stays on offer until the user has done something with Snakie:
  // an untouched starter is gone after a reload (unsaved buffers are not
  // restored), and a first-timer who reloads should not land on an empty
  // editor. Editing it, closing it or opening anything else settles it.
  useEffect(() => {
    if (!shown.current) return
    if (starterUntouched(openFiles)) return
    shown.current = false
    try {
      settleStarter(window.localStorage)
    } catch {
      /* storage unavailable — nothing to remember */
    }
  }, [openFiles])

  return null
}
