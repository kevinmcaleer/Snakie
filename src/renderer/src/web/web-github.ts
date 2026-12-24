/**
 * Sign in with GitHub on the WEB (#1441).
 * =============================================================================
 * Mirrors the desktop (src/main/github/ipc.ts) with the same shared session
 * (shared/github-account.ts). Sign-in opens GitHub in a POPUP, so the editor
 * tab stays put. The popup comes back to app.snakie.org/auth/callback (the page
 * Sign in with kevsrobots already uses), which hands the address over and
 * closes; the code is swapped for a token by the small Worker in
 * `workers/github-auth`, which holds the OAuth app's secret.
 *
 * The token lives in this browser's localStorage, like the kevsrobots one.
 * Signing out forgets it and asks GitHub to revoke it.
 */
import {
  GH_AUTH_WORKER,
  GithubSession,
  exchangeViaWorker,
  githubAuthorizeUrl,
  githubConfigured,
  revokeViaWorker,
  type GhResult,
  type GhStatus,
  type GhTokenStore,
  type GithubApi
} from '../../../shared/github-account'
import { workerZipUrl } from '../../../shared/github-repo'
import {
  parseCallback,
  pkceChallenge,
  randomUrlSafe,
  type KevsrobotsApi
} from '../../../shared/kevsrobots-account'
import { waitForCallback, webKevsrobotsClient } from './web-kevsrobots'

const STORAGE_KEY = 'snakie.github.token'

const store: GhTokenStore = {
  async load() {
    try {
      return localStorage.getItem(STORAGE_KEY)
    } catch {
      return null
    }
  },
  async save(token) {
    try {
      if (token) localStorage.setItem(STORAGE_KEY, token)
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Storage blocked (private window): the sign-in lasts until the tab closes.
    }
  }
}

export function createWebGithubApi(kevsrobots: Pick<KevsrobotsApi, 'signIn'>): GithubApi {
  const fetchFn = (input: string, init?: RequestInit): Promise<Response> => fetch(input, init)
  const session = new GithubSession(
    store,
    fetchFn,
    githubConfigured().web,
    (t) => revokeViaWorker(fetchFn, t),
    webKevsrobotsClient
  )
  let last: GhResult<GhStatus> | null = null

  const startSignIn = async (): Promise<GhResult<null>> => {
    // Open the popup FIRST, inside the click, so the browser doesn't block it.
    const popup = window.open('', 'github-sign-in', 'popup,width=520,height=720')
    if (!popup) {
      return {
        ok: false,
        error:
          'Your browser blocked the sign-in window. Allow pop-ups for app.snakie.org and try again.'
      }
    }
    try {
      const verifier = randomUrlSafe(48)
      const state = randomUrlSafe(16)
      popup.location.href = githubAuthorizeUrl({ state, challenge: await pkceChallenge(verifier) })
      const url = await waitForCallback(popup)
      if (!url) return { ok: false, error: 'Sign-in was cancelled.' }
      const back = parseCallback(url, state)
      if ('error' in back) return { ok: false, error: back.error }
      const token = await exchangeViaWorker(fetchFn, { code: back.code, verifier })
      last = { ok: true, value: await session.signedIn(token) }
      return { ok: true, value: null }
    } catch (err) {
      try {
        popup.close()
      } catch {
        // already closed
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  return {
    status: () => session.status(),
    startSignIn,
    finishSignIn: async () => last ?? { ok: true, value: await session.status() },
    signOut: () => session.signOut(),
    kevsrobots: () => webKevsrobotsClient.githubState(),
    connectViaKevsrobots: async () => {
      // Straight from the click: this opens the popup.
      const res = await kevsrobots.signIn({ connectGithub: true })
      return res.ok ? session.useKevsrobots() : res
    },
    sendPartFix: (fix) => session.sendPartFix(fix),
    sendNewPart: (share) => session.sendNewPart(share),
    shareCourse: (share) => session.shareCourse(share),
    partSends: (partId) => session.partSends(partId),
    approvePartChange: (n) => session.approvePartChange(n),
    makeVerified: (partId) => session.makeVerified(partId),
    repoInfo: (owner, name, asMe) => session.repoInfo(owner, name, asMe),
    repoSnapshot: (owner, name, ref) => session.repoSnapshot(owner, name, ref),
    repoArchive: (owner, name, ref) =>
      session.repoArchive(workerZipUrl(GH_AUTH_WORKER, owner, name, ref), owner, name, ref),
    repoFile: (owner, name, commit, path) => session.repoFile(owner, name, commit, path),
    sendRepoChanges: (req) => session.sendRepoChanges(req),
    publishRepo: (req, onProgress) => session.publishRepo(req, onProgress)
  }
}
