import { useMemo, type JSX, type MouseEvent } from 'react'
import { parseActionLink, type SnakieAction } from '../lib/action-link'
import { renderWelcomeHtml } from './welcome-html'
import { formatCourseLink } from '../lib/course-link'
import { dispatchDeviceAction } from '../components/device-bus'
import { dispatchOpenView } from '../components/editorBridge'
import { useWorkspace } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import { STARTER_CODE, STARTER_NAME } from '../store/starter-file'
import { setVirtualChosen } from '../lib/board-choice'
import { selectSections, splitAtRoles, welcomeMarkdown } from './welcome-content'
import { deactivateWelcome, setShowOnStartup, useWelcome } from './welcome-store'
import { showsOnStartup } from './welcome-state'
import { SNAKIE_MARK_BODY, SNAKIE_MARK_VIEWBOX } from '../components/snakie-mark'
import './WelcomePage.css'

/**
 * THE WELCOME TAB (#1391, epic #1389) — markdown in reading mode, with action
 * links (#1392) that do things inside Snakie. It fills the editor area while its
 * tab is in front and is never a dialog: everything else stays where it was.
 */

const WELCOME_MARK = SNAKIE_MARK_BODY.replace(/snakie-mark/g, 'snakie-mark-welcome')

export function WelcomePage(): JSX.Element {
  const { prefs } = useWelcome()
  const { openFiles, setActive, openBuffer } = useWorkspace()
  const layout = useWorkspaceLayout()

  const [top, bottom] = useMemo(() => {
    const md = selectSections(welcomeMarkdown(null), prefs.won)
    const [a, b] = splitAtRoles(md)
    return [renderWelcomeHtml(a), renderWelcomeHtml(b)]
  }, [prefs.won])

  const bringStarter = (): void => {
    const starter = openFiles.find((f) => f.name === STARTER_NAME)
    if (starter) setActive(starter.id)
    else openBuffer(STARTER_NAME, STARTER_CODE)
    deactivateWelcome()
  }

  const run = (action: SnakieAction): void => {
    switch (action.kind) {
      case 'run-starter':
        bringStarter()
        // The card says this runs on the virtual board when no board is plugged
        // in, so pressing it is that choice (#1396 still asks everywhere else).
        // A real board that is plugged in still comes first.
        setVirtualChosen(true)
        // Let the starter become the active file before the toolbar's Run
        // (which runs the active file) picks it up.
        requestAnimationFrame(() => window.setTimeout(() => dispatchDeviceAction('run'), 0))
        return
      case 'open-starter':
        bringStarter()
        return
      case 'connect':
        dispatchDeviceAction('connect')
        return
      case 'learn':
        if (action.courseId) {
          const hash = formatCourseLink(action.courseId, action.lessonIndex)
          if (window.location.hash !== hash) window.location.hash = hash
        }
        dispatchOpenView('learn')
        return
      case 'workspace':
        layout.switchWorkspace(action.workspace)
        return
      case 'view':
        dispatchOpenView(action.view)
        return
    }
  }

  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    const a = (e.target as HTMLElement).closest?.('a') as HTMLAnchorElement | null
    if (!a) return
    const href = a.dataset.action
    if (href) {
      e.preventDefault()
      const action = parseActionLink(href)
      if (action) run(action)
      return
    }
    const ext = a.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(ext) && window.api?.openExternal) {
      e.preventDefault()
      void window.api.openExternal(ext).catch(() => undefined)
    }
  }

  return (
    <div className={`welcome${prefs.won ? ' welcome--won' : ''}`} role="tabpanel" aria-label="Welcome">
      <div className="welcome__col" onClick={onClick}>
        <svg
          className="welcome__logo"
          width="40"
          height="40"
          viewBox={SNAKIE_MARK_VIEWBOX}
          aria-hidden="true"
          focusable="false"
          // Snakie's own artwork (shared with the toolbar and the PDF cover),
          // with its gradient renamed: on a phone the toolbar's copy is hidden,
          // and a reference to a gradient inside a hidden svg draws nothing.
          dangerouslySetInnerHTML={{ __html: WELCOME_MARK }}
        />
        <div className="welcome__md" dangerouslySetInnerHTML={{ __html: top }} />
        {bottom && <div className="welcome__md" dangerouslySetInnerHTML={{ __html: bottom }} />}
        <div className="welcome__foot">
          <label>
            <input
              type="checkbox"
              checked={showsOnStartup(prefs)}
              onChange={(e) => setShowOnStartup(e.target.checked)}
            />
            Show Welcome when Snakie opens
          </label>
          <span>Bring it back any time from Help</span>
        </div>
      </div>
    </div>
  )
}

export default WelcomePage
