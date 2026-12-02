import { useMemo, type JSX, type MouseEvent } from 'react'
import { dispatchAction, parseActionLink } from '../lib/action-link'
import { renderWelcomeHtml } from './welcome-html'
import { roleSection, selectSections, splitAtRoles, welcomeMarkdown } from './welcome-content'
import { RoleChoice } from './RoleChoice'
import { useRole } from '../lib/role'
import { setShowOnStartup, useWelcome } from './welcome-store'
import { showsOnStartup } from './welcome-state'
import { SNAKIE_MARK_BODY, SNAKIE_MARK_VIEWBOX } from '../components/snakie-mark'
import '../components/ActionLink.css'
import './WelcomePage.css'

/**
 * THE WELCOME TAB (#1391, epic #1389) — markdown in reading mode, with action
 * links (#1392) that do things inside Snakie. It fills the editor area while its
 * tab is in front and is never a dialog: everything else stays where it was.
 */

const WELCOME_MARK = SNAKIE_MARK_BODY.replace(/snakie-mark/g, 'snakie-mark-welcome')

export function WelcomePage(): JSX.Element {
  const { prefs } = useWelcome()
  const { role } = useRole()

  const [top, bottom] = useMemo(() => {
    const md = selectSections(welcomeMarkdown(null), prefs.won)
    // The start card is the same for everyone; below the role choice, the
    // role's own suggestions (#1393).
    const below = selectSections(roleSection(md, role), prefs.won)
    return [renderWelcomeHtml(splitAtRoles(md)[0]), renderWelcomeHtml(below)]
  }, [prefs.won, role])

  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    const a = (e.target as HTMLElement).closest?.('a') as HTMLAnchorElement | null
    if (!a) return
    const href = a.dataset.action
    if (href) {
      e.preventDefault()
      // Welcome is Snakie's own content, so its links are bundled-trust.
      const action = parseActionLink(href, 'bundled')
      if (action) dispatchAction(action)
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
        <RoleChoice />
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
