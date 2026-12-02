import { useEffect, useRef } from 'react'
import { ACTION_EVENT, type SnakieAction } from '../lib/action-link'
import { pickRunTarget, setVirtualChosen } from '../lib/board-choice'
import { isVirtualPort } from '../../../shared/virtual-device'
import { requestBoard } from './board-dialog-bus'
import { reporter } from '../lib/report-error'
import { switchToVirtualBoard } from '../lib/virtual-board-action'
import { blurCatalog, openCatalog } from '../lib/instrument-catalog'
import { findExample } from '../examples'
import { useWorkspace } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import { useTutorials } from '../store/tutorials'
import { STARTER_CODE, STARTER_NAME } from '../store/starter-file'
import { deactivateWelcome } from '../welcome/welcome-store'
import { dispatchDeviceAction } from './device-bus'
import { dispatchMenuCommand, dispatchOpenView } from './editorBridge'

/**
 * DOES WHAT AN ACTION LINK SAYS (#1392). Mounted once in the shell; the Welcome
 * tab and the lessons' Markdown only raise {@link ACTION_EVENT}, so markdown
 * anywhere can use action links without reaching into the stores itself.
 *
 * Each action goes through the same door as the control it stands for: Connect
 * through the console's Connect, a command through the menu's dispatcher, a
 * workspace through the layout store's `switchWorkspace`.
 */
export function ActionRunner(): null {
  const { openFiles, setActive, openBuffer } = useWorkspace()
  const layout = useWorkspaceLayout()
  const tutorials = useTutorials()
  // The listener is added once; it reads the latest stores through this ref.
  const latest = useRef({ openFiles, setActive, openBuffer, layout, tutorials })
  latest.current = { openFiles, setActive, openBuffer, layout, tutorials }

  useEffect(() => {
    const bringToFront = (): void => {
      // A file comes to the front: the Welcome and catalogue pages step back.
      deactivateWelcome()
      blurCatalog()
    }
    const bringStarter = (): void => {
      const { openFiles, setActive, openBuffer } = latest.current
      const starter = openFiles.find((f) => f.name === STARTER_NAME)
      if (starter) setActive(starter.id)
      else openBuffer(STARTER_NAME, STARTER_CODE)
      bringToFront()
    }

    /**
     * "Connect a board" means a REAL board. The console's Connect button
     * connects whatever its dropdown shows, which on a first open is the
     * virtual board, so a link would do nothing useful (or nothing at all once
     * the virtual board is running). Instead: a real board that is plugged in
     * is connected, and otherwise the board dialog (#1396) says how to plug
     * one in, search for one, or carry on with the virtual board. Already on a
     * real board, there is nothing to do.
     */
    const connectBoard = async (): Promise<void> => {
      try {
        const status = await window.api.device.getStatus()
        const onBoard = status.state === 'connected' && !!status.path && !isVirtualPort(status.path)
        if (onBoard) return
        const ports = await window.api.device.listPorts()
        const target = pickRunTarget({
          ports,
          lastRealPort: null,
          virtualChosen: false,
          web: !!import.meta.env.VITE_SNAKIE_WEB
        })
        if (target.kind === 'connect' && !isVirtualPort(target.path)) {
          if (status.state === 'connected') await window.api.device.disconnect()
          setVirtualChosen(false)
          await window.api.device.connect(target.path)
        } else {
          await requestBoard(target.kind === 'ask' ? target.reason : 'notfound')
        }
      } catch (err) {
        reporter('connect', { notify: "Couldn't connect to the board." })(err)
      }
    }

    const run = (action: SnakieAction): void => {
      switch (action.kind) {
        case 'run-starter':
          bringStarter()
          // The Welcome card says this runs on the virtual board when no board
          // is plugged in, so pressing it is that choice (#1396 still asks
          // everywhere else). A real board that is plugged in still comes first.
          setVirtualChosen(true)
          // Let the starter become the active file before the toolbar's Run
          // (which runs the active file) picks it up.
          requestAnimationFrame(() => window.setTimeout(() => dispatchDeviceAction('run'), 0))
          return
        case 'open-starter':
          bringStarter()
          return
        case 'open-example': {
          const ex = findExample(action.example)
          if (!ex) return
          latest.current.openBuffer(ex.name, ex.code)
          bringToFront()
          return
        }
        case 'connect':
          void connectBoard()
          return
        case 'virtual-board':
          void switchToVirtualBoard().catch(
            reporter('use the virtual board', { notify: "Couldn't start the virtual board." })
          )
          return
        case 'learn': {
          // Open the course in the lessons store itself, the way a course link
          // does, rather than through the address bar: the Learn panel is not
          // mounted yet, and its first render would clear the hash before
          // reading it. An unknown course just opens Learn at the gallery.
          const { courses, openCourse, goto } = latest.current.tutorials
          const found = action.courseId ? courses.find((c) => c.id === action.courseId) : undefined
          if (found) {
            openCourse(found)
            if (action.lessonIndex !== null && action.lessonIndex < found.lessons.length) goto(action.lessonIndex)
          }
          dispatchOpenView('learn')
          return
        }
        case 'workspace':
          latest.current.layout.switchWorkspace(action.workspace)
          return
        case 'view':
          dispatchOpenView(action.view)
          return
        case 'instruments':
          deactivateWelcome()
          openCatalog()
          return
        case 'command':
          dispatchMenuCommand(action.command)
          return
      }
    }

    const onAction = (e: Event): void => {
      const action = (e as CustomEvent<SnakieAction>).detail
      if (action && typeof action === 'object' && 'kind' in action) run(action)
    }
    window.addEventListener(ACTION_EVENT, onAction)
    return () => window.removeEventListener(ACTION_EVENT, onAction)
  }, [])

  return null
}

export default ActionRunner
