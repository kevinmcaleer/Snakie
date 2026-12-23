import { useCallback, useEffect, useRef, useState } from 'react'
import '../vendor/kr-suite.js'
import type { KrAccount, KrSuiteUser } from '../vendor/kr-suite.js'
import type { KrStatus } from '../../../shared/kevsrobots-account'
import type { KrGithub } from '../../../shared/kevsrobots-account'
import { signInToGithub } from '../lib/github-sign-in'
import { useRole, type Role } from '../lib/role'
import './SuiteBar.css'

/**
 * THE KEVSROBOTS ACCOUNT BUTTON (kevsrobots.com#581, #1310)
 * =========================================================
 * The suite's `<kr-account>` (`vendor/kr-suite.js`, a bundled copy so it works
 * offline and on the desktop), at the far right of the toolbar. The app
 * switcher beside the logo is `KrAppSwitcher`.
 *
 * Always there, except for students (Kev, 2026-12-23): signed out it is a plain
 * person icon whose card offers "Sign in with kevsrobots"; signed in it shows
 * who they are, whether GitHub is connected, and Sign out. It never asks on its
 * own (#1395). Set up for students, it stays away until someone signs in by
 * sharing. Signing in is only for sharing; kevsrobots never gets the code. The
 * full list of places that ask for an account is docs/design/sign-in.md.
 */

/** Fired after signing in or out anywhere in Snakie, so the account button follows. */
export const KR_ACCOUNT_CHANGED = 'snakie:kevsrobots-account'

export function announceAccountChange(): void {
  window.dispatchEvent(new CustomEvent(KR_ACCOUNT_CHANGED))
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'kr-account': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        app?: string
        theme?: string
        busy?: string
      }
    }
  }
}

/** `light` or `dark`, following Snakie's own theme on the document root. */
function useSuiteTheme(): 'light' | 'dark' {
  const read = (): 'light' | 'dark' =>
    document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
  const [theme, setTheme] = useState(read)
  useEffect(() => {
    const obs = new MutationObserver(() => setTheme(read()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])
  return theme
}

/** Is the account button on the toolbar? Students only see it once signed in. (pure) */
export function accountButtonShown(status: KrStatus, role: Role | null): boolean {
  return status.signedIn || role !== 'student'
}

const SIGN_IN_NOTE =
  'Share projects to kevsrobots, and connect GitHub to save your code there. Snakie works without an account, and kevsrobots never gets your code.'

/** What the account button shows for a sign-in status. */
export function suiteUser(status: KrStatus): KrSuiteUser | null {
  if (!status.signedIn) return null
  // Signed in, but kevsrobots couldn't be reached to say who as: still signed in.
  if (!status.user) return { name: 'kevsrobots account' }
  return {
    name: status.user.name,
    username: status.user.username,
    avatarUrl: status.user.picture
  }
}

const ACCOUNT_URL = 'https://www.kevsrobots.com/account'

/** The account menu's GitHub line: who it is, or a way to connect it. */
function GithubMenuItem({ status }: { status: KrStatus }): JSX.Element | null {
  const [kr, setKr] = useState<KrGithub | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const login = status.user?.github
  useEffect(() => {
    if (login) return
    let live = true
    void window.api?.github
      ?.kevsrobots?.()
      .then((s) => live && setKr(s))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [login, status])

  if (login)
    return (
      <button
        type="button"
        slot="items"
        className="suite-github"
        onClick={() => void window.api?.openExternal?.(ACCOUNT_URL).catch(() => undefined)}
      >
        <b>GitHub: {login}</b>
        <small>Connected. Used when you press Send or Share.</small>
      </button>
    )
  if (!kr?.available) return null
  const connect = (): void => {
    setNote('Finish in the window that opened…')
    void signInToGithub('connect', () => undefined)
      .then(() => {
        setNote(null)
        announceAccountChange()
      })
      .catch((err: unknown) => setNote(err instanceof Error ? err.message : String(err)))
  }
  return (
    <button type="button" slot="items" className="suite-github" onClick={connect}>
      <b>Connect GitHub</b>
      <small role="status">{note ?? 'Send code without a second sign-in.'}</small>
    </button>
  )
}

export function SuiteAccount(): JSX.Element | null {
  const api = window.api?.kevsrobots
  const theme = useSuiteTheme()
  const ref = useRef<KrAccount | null>(null)
  const [status, setStatus] = useState<KrStatus>({ signedIn: false })
  const [signingOut, setSigningOut] = useState(false)
  /** How signing in is going, in place of the usual line on the card. */
  const [note, setNote] = useState<string | null>(null)
  const { role } = useRole()

  const refresh = useCallback(async (): Promise<void> => {
    if (!api) return
    try {
      setStatus(await api.status())
    } catch {
      setStatus({ signedIn: false })
    }
  }, [api])

  useEffect(() => {
    void refresh()
    const onChange = (): void => void refresh()
    window.addEventListener(KR_ACCOUNT_CHANGED, onChange)
    return () => window.removeEventListener(KR_ACCOUNT_CHANGED, onChange)
  }, [refresh])

  const shown = accountButtonShown(status, role)

  useEffect(() => {
    if (ref.current) ref.current.user = suiteUser(status)
  }, [status, shown])

  useEffect(() => {
    const el = ref.current
    if (!el || !api) return
    const signIn = (): void => {
      // Straight from the click: the web build opens its sign-in popup here.
      // The button stays live: on the desktop, pressing it again reopens the page.
      setNote('Finish signing in in the browser window that opened.')
      void api
        .signIn()
        .then((res) => {
          if (res.ok) {
            setStatus(res.value)
            setNote(null)
            announceAccountChange()
          } else {
            setNote(res.error)
            el.show()
          }
        })
        .catch((err: unknown) => {
          setNote(err instanceof Error ? err.message : String(err))
          el.show()
        })
    }
    const signOut = (): void => {
      setSigningOut(true)
      void api
        .signOut()
        .catch(() => undefined)
        .finally(() => {
          setSigningOut(false)
          setStatus({ signedIn: false })
          announceAccountChange()
        })
    }
    el.addEventListener('kr-sign-in', signIn)
    el.addEventListener('kr-sign-out', signOut)
    return () => {
      el.removeEventListener('kr-sign-in', signIn)
      el.removeEventListener('kr-sign-out', signOut)
    }
  }, [api, shown])

  if (!api || !shown) return null
  return (
    <kr-account
      ref={ref as React.Ref<HTMLElement>}
      className="suite-account"
      app="snakie"
      theme={theme}
      busy={signingOut ? '' : undefined}
    >
      {status.signedIn && <GithubMenuItem status={status} />}
      <span slot="note" role="status">
        {note ?? SIGN_IN_NOTE}
      </span>
    </kr-account>
  )
}
