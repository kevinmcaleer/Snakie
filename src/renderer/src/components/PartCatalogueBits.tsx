import { useCallback, useEffect, useState, type JSX } from 'react'
import type { CatalogueIndexEntry } from '../../../shared/part-catalogue-index'
import { canApproveChange, CATALOGUE_MAINTAINERS, creditLine, type PartCredit } from '../../../shared/part-credits'
import { worksWithLabel } from '../../../shared/part-works-with'
import type { GhPartSend, GhStatus } from '../../../shared/github-account'
import './PartCatalogueBits.css'

/**
 * The shared catalogue on the part page (#1445): who made it, what it works
 * with, where your sends are, and Kev's Make Verified. Unique `pcb__` prefix.
 */

/** "Made by Kev · 3D model by Priya and 2 more"; the rest open in place. */
export function CreditLine({ credits }: { credits: PartCredit[] | undefined }): JSX.Element | null {
  const [all, setAll] = useState(false)
  if (!credits?.length) return null
  const line = creditLine(credits, all ? 99 : 3)
  if (!line.text) return null
  return (
    <p className="pcb__credit">
      {line.text}
      {line.more > 0 && (
        <>
          {' '}
          <button type="button" className="pcb__more" onClick={() => setAll(true)}>
            and {line.more} more
          </button>
        </>
      )}
    </p>
  )
}

/** "Works with ✓ Pico ✓ ESP32 ✓ XIAO". */
export function WorksWith({ ids }: { ids: string[] }): JSX.Element | null {
  if (!ids.length) return null
  return (
    <p className="pcb__works">
      <span className="pcb__lab">Works with</span>
      {ids.map((id) => (
        <span className="pcb__badge" key={id}>
          <span aria-hidden="true">✓</span> {worksWithLabel(id)}
        </span>
      ))}
    </p>
  )
}

const SEND_HEAD: Record<GhPartSend['state'], (s: GhPartSend) => string> = {
  live: (s) => (s.mine ? `${s.title}: live` : `${s.title} is live`),
  waiting: (s) => (s.mine ? `${s.title}: waiting for the part's author or Kev` : `${s.title}: waiting for you`),
  fix: (s) => `${s.title}: needs a change`,
  checking: (s) => `${s.title}: being checked`
}

/**
 * Where the signed-in person's sends for this part are, in plain words, and any
 * held change by someone else that they may agree to (the part's author or a
 * maintainer). Shows nothing until there is something to say.
 */
export function PartSends({
  partId,
  credits,
  gh
}: {
  partId: string
  credits: PartCredit[] | undefined
  gh: GhStatus | null
}): JSX.Element | null {
  const [sends, setSends] = useState<GhPartSend[] | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const login = gh?.user?.login ?? ''
  const mayAgree = !!login && canApproveChange(login, credits)

  const pull = useCallback(async (): Promise<void> => {
    const res = await window.api?.github?.partSends?.(partId)
    if (res?.ok) setSends(res.value.sends)
  }, [partId])
  useEffect(() => {
    if (gh?.signedIn) void pull()
  }, [gh?.signedIn, pull])

  const shown = (sends ?? []).filter((s) => s.mine || (mayAgree && s.state === 'waiting'))
  if (!shown.length) return null

  const agree = async (n: number): Promise<void> => {
    setBusy(n)
    const res = await window.api?.github?.approvePartChange?.(n)
    setBusy(null)
    setNote(res?.ok ? 'Agreed. It goes live in a minute or two.' : (res?.error ?? "Couldn't reach GitHub."))
    if (res?.ok) setTimeout(() => void pull(), 60_000)
  }

  return (
    <div className="pcb__sends" aria-live="polite">
      {shown.map((s) => (
        <div className={`pcb__send pcb__send--${s.state}`} key={s.number}>
          <span className="pcb__send-ic" aria-hidden="true">
            {s.state === 'live' ? '✓' : s.state === 'waiting' || s.state === 'fix' ? '⚠' : '…'}
          </span>
          <b>{SEND_HEAD[s.state](s)}</b>
          <div className="pcb__send-body">
            {s.state === 'live' && s.mine && <p>Everyone sees it now. Thank you: you&rsquo;re in the credits.</p>}
            {s.state === 'checking' && <p>The catalogue checks it in a minute or two.</p>}
            {s.reasons.length > 0 && (
              <ul>
                {s.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
            {!s.mine && s.state === 'waiting' && (
              <p className="pcb__send-acts">
                Sent by {s.by}.{' '}
                <button type="button" className="pcb__btn" aria-busy={busy === s.number} onClick={() => busy !== s.number && void agree(s.number)}>
                  {busy === s.number ? 'Agreeing…' : 'Agree to it'}
                </button>{' '}
                <a
                  href={s.url}
                  onClick={(e) => {
                    e.preventDefault()
                    void window.api?.openExternal?.(s.url).catch(() => undefined)
                  }}
                >
                  See the change
                </a>
              </p>
            )}
          </div>
        </div>
      ))}
      {note && <p className="pcb__note">{note}</p>}
    </div>
  )
}

/** Is the signed-in person a catalogue maintainer? */
export function isMaintainer(gh: GhStatus | null): boolean {
  const l = gh?.user?.login?.toLowerCase()
  return !!l && CATALOGUE_MAINTAINERS.includes(l)
}

/** Ready for Verified (#1452): complete, or one thing short, and not reported. */
export function readyForVerified(entry: Pick<CatalogueIndexEntry, 'tier' | 'score'> | null | undefined): boolean {
  if (!entry || entry.tier !== 'community') return false
  return entry.score.done >= entry.score.total - 1
}

/** Kev's one press: list the part in verified.yml. */
export function MakeVerified({ partId, entry }: { partId: string; entry: CatalogueIndexEntry }): JSX.Element {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle')
  const why = [
    entry.usedIn ? `used in ${entry.usedIn} projects` : null,
    `${entry.score.done} of ${entry.score.total} done`
  ]
    .filter(Boolean)
    .join(', ')
  const run = async (): Promise<void> => {
    setState('busy')
    const res = await window.api?.github?.makeVerified?.(partId)
    setState(res?.ok ? 'done' : (res?.error ?? "Couldn't reach GitHub."))
  }
  return (
    <div className="pcb__verify">
      <button type="button" className="pcb__btn" aria-busy={state === 'busy'} onClick={() => state !== 'busy' && state !== 'done' && void run()}>
        {state === 'done' ? '✓ Verified' : state === 'busy' ? 'Making it Verified…' : '★ Make Verified'}
      </button>
      <span className="pcb__note">
        {state === 'done'
          ? 'Listed in verified.yml. Everyone sees it as Verified in a few minutes.'
          : state !== 'idle' && state !== 'busy'
            ? state
            : `Only you see this. ${why[0].toUpperCase()}${why.slice(1)}.`}
      </span>
    </div>
  )
}
