import type { JSX } from 'react'
import { ROLES, ROLE_TEXT, setRole, unfoldRoleChoice, useRole, type Role } from '../lib/role'

/**
 * THE ROLE QUESTION ON THE WELCOME TAB (#1393): three quiet choices, all
 * optional. Picking one swaps what Welcome suggests below and sets the
 * starting density; nothing else changes. Once a role is set, or once the user
 * starts typing or connects a board, it folds to one line.
 */
export function RoleChoice(): JSX.Element {
  const { role, source, folded } = useRole()
  const pick = (r: Role): void => setRole(r === role ? null : r)

  if (role && (folded || source === 'link')) {
    return (
      <p className="welcome-role__set">
        Set up for {ROLE_TEXT[role].plural}
        {source === 'link' ? ' by your link' : ''}.{' '}
        <button type="button" className="welcome-role__link" onClick={unfoldRoleChoice}>
          Change
        </button>
      </p>
    )
  }

  if (!role && folded) {
    return (
      <p className="welcome-role__set">
        What brings you here?{' '}
        {ROLES.map((r, i) => (
          <span key={r}>
            {i > 0 && ' · '}
            <button type="button" className="welcome-role__link" onClick={() => pick(r)}>
              {ROLE_TEXT[r].name}
            </button>
          </span>
        ))}
      </p>
    )
  }

  return (
    <section className="welcome-role" aria-label="What brings you here">
      <p className="welcome-role__q">
        What brings you here? <span>Optional</span>
      </p>
      <div className="welcome-role__opts" role="radiogroup" aria-label="What brings you here">
        {ROLES.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={role === r}
            className={`welcome-role__opt${role === r ? ' is-on' : ''}`}
            onClick={() => pick(r)}
          >
            {ROLE_TEXT[r].name}
            <small>{ROLE_TEXT[r].blurb}</small>
          </button>
        ))}
      </div>
      <p className="welcome-role__hint">
        This only changes what this page suggests and how roomy the buttons are. Every part of
        Snakie stays open to everyone.
      </p>
    </section>
  )
}
