import { useEffect, useState, type JSX } from 'react'
import type { GhStatus } from '../../../shared/github-account'
import { dismissSaveOffer, saveOfferDismissed } from '../lib/github-sign-in'
import { announceAccountChange } from './SuiteBar'
import './GithubSaveOffer.css'

/**
 * After a send with this computer's own GitHub sign-in: offer, once, to save
 * the account to kevsrobots, so the next computer needs no GitHub sign-in.
 * Shows nothing when that isn't possible, is already done, or was declined.
 */
export function GithubSaveOffer({ status }: { status: GhStatus | null }): JSX.Element | null {
  const [state, setState] = useState<'hidden' | 'offer' | 'saving' | 'saved'>('hidden')
  const [problem, setProblem] = useState<string | null>(null)
  const login = status?.via === 'github' ? status.user?.login : undefined

  useEffect(() => {
    if (!login || saveOfferDismissed()) return
    let live = true
    void window.api.github
      ?.kevsrobots?.()
      .then((kr) => live && kr.available && !kr.login && setState('offer'))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [login])

  if (state === 'hidden' || !login) return null
  if (state === 'saved')
    return (
      <p className="ghsave ghsave--done" role="status">
        Saved. Next time, signing in to kevsrobots is all you need.
      </p>
    )
  const save = (): void => {
    if (state === 'saving') return
    setState('saving')
    setProblem(null)
    void window.api.github
      .connectViaKevsrobots?.()
      .then((res) => {
        if (!res.ok) throw new Error(res.error)
        dismissSaveOffer()
        setState('saved')
        announceAccountChange()
      })
      .catch((err: unknown) => {
        setState('offer')
        setProblem(err instanceof Error ? err.message : String(err))
      })
  }
  return (
    <div className="ghsave">
      <b>Skip the GitHub sign-in next time</b>
      <span>
        Save {login} to your kevsrobots account. Then one sign-in works on every computer you use.
      </span>
      {problem && (
        <span className="ghsave__problem" role="alert">
          {problem}
        </span>
      )}
      <div className="ghsave__acts">
        <button type="button" className="btn btn--ghost" onClick={save} aria-busy={state === 'saving' || undefined}>
          {state === 'saving' ? 'Finish in the kevsrobots window…' : 'Save to kevsrobots'}
        </button>
        <button
          type="button"
          className="ghsave__no"
          onClick={() => {
            dismissSaveOffer()
            setState('hidden')
          }}
        >
          No thanks
        </button>
      </div>
    </div>
  )
}
