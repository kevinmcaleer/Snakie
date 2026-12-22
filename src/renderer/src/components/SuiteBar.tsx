import { useCallback, useEffect, useRef, useState } from 'react'
import '../vendor/kr-suite.js'
import type { KrAccount, KrSuiteUser } from '../vendor/kr-suite.js'
import type { KrStatus } from '../../../shared/kevsrobots-account'
import type { KrGithub } from '../../../shared/kevsrobots-account'
import { signInToGithub } from '../lib/github-sign-in'
import './SuiteBar.css'

/**
 * THE KEVSROBOTS ACCOUNT BUTTON (kevsrobots.com#581, #1310)
 * =========================================================
 * The suite's `<kr-account>` (`vendor/kr-suite.js`, a bundled copy so it works
 * offline and on the desktop), at the far right of the toolbar. The app
 * switcher beside the logo is `KrAppSwitcher`.
 *
 * Login only when publishing (#1395): signed out, there is no account button
 * at all. Snakie asks for an account only when someone chooses to share (the
 * Share sheet, Send to kevsrobots), and that dialog says what will be shared
 * and with whom. Once signed in, the button appears so they can see who they
 * are and sign out, and whether GitHub is connected to that account. Signing in
 * is only for sharing; kevsrobots never gets the code. The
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

/** Is the account button on the toolbar? Only when signed in. (pure) */
export function accountButtonShown(status: KrStatus): boolean {
  return status.signedIn
}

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
  const [busy, setBusy] = useState(false)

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

  const shown = accountButtonShown(status)

  useEffect(() => {
    if (ref.current) ref.current.user = suiteUser(status)
  }, [status, shown])

  useEffect(() => {
    const el = ref.current
    if (!el || !api) return
    const signIn = (): void => {
      // Straight from the click: the web build opens its sign-in popup here.
      setBusy(true)
      void api
        .signIn()
        .then((res) => {
          if (res.ok) setStatus(res.value)
        })
        .finally(() => {
          setBusy(false)
          announceAccountChange()
        })
    }
    const signOut = (): void => {
      setBusy(true)
      void api
        .signOut()
        .catch(() => undefined)
        .finally(() => {
          setBusy(false)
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
      busy={busy ? '' : undefined}
    >
      <GithubMenuItem status={status} />
      <span slot="note">Used only to share to your kevsrobots projects. Your code is never sent.</span>
    </kr-account>
  )
}
