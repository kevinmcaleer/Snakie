/**
 * WHICH SIGN-IN A SEND NEEDS (one sign-in for kevsrobots and GitHub)
 * =============================================================================
 * Sending code, a part fix or a course to GitHub needs a GitHub account. Someone
 * who connected GitHub to their kevsrobots account only signs in to kevsrobots.
 * The three places that send (GithubProject, PartContribute,
 * PublishCourseDialog) all ask here what to offer first, so they agree.
 */
import type { GhDeviceCode, GhStatus } from '../../../shared/github-account'

/**
 * - `ready`: nothing to ask, send it.
 * - `connect`: signed in to kevsrobots, GitHub not connected yet.
 * - `kevsrobots`: signed out of both; that one sign-in covers both.
 * - `github`: kevsrobots can't connect GitHub here, so GitHub on its own.
 */
export type GithubStep = 'ready' | 'connect' | 'kevsrobots' | 'github'

export function githubStep(status: GhStatus | null | undefined): GithubStep {
  if (status?.signedIn) return 'ready'
  if (!status?.kr?.available || !window.api?.github?.connectViaKevsrobots) return 'github'
  return status.kr.signedIn ? 'connect' : 'kevsrobots'
}

/**
 * Sign in and give back who as; throws a sentence to show when it didn't work.
 * Call it straight from the click: the web opens its window here.
 */
export async function signInToGithub(
  step: Exclude<GithubStep, 'ready'>,
  onCode: (code: GhDeviceCode | null) => void
): Promise<GhStatus> {
  const api = window.api.github
  if (step !== 'github' && api.connectViaKevsrobots) {
    const res = await api.connectViaKevsrobots()
    if (!res.ok) throw new Error(res.error)
    return res.value
  }
  try {
    const started = await api.startSignIn()
    if (!started.ok) throw new Error(started.error)
    if (started.value) onCode(started.value)
    const done = await api.finishSignIn()
    if (!done.ok) throw new Error(done.error)
    return done.value
  } finally {
    onCode(null)
  }
}

// --- "Save it to your kevsrobots account", offered once ---------------------------

const OFFER_KEY = 'snakie.github.saveOffer'

export function saveOfferDismissed(): boolean {
  try {
    return localStorage.getItem(OFFER_KEY) === 'no'
  } catch {
    return false
  }
}

export function dismissSaveOffer(): void {
  try {
    localStorage.setItem(OFFER_KEY, 'no')
  } catch {
    // Storage blocked: it may be offered again next time.
  }
}
