import { useEffect, useRef, useState, type JSX } from 'react'
import type { PartDefinition } from '../../../shared/part'
import type { GhDeviceCode, GhPartSend, GhSent } from '../../../shared/github-account'
import { localDriverFiles, partShareBundle, type ShareFile } from '../../../shared/part-share'
import { githubStep, signInToGithub } from '../lib/github-sign-in'
import { useRole } from '../lib/role'
import { useGithub } from './PartContribute'
import { announceAccountChange } from './SuiteBar'
import './PartShare.css'

/**
 * SHARE A PART WITH THE COMMUNITY (#1442).
 * =============================================================================
 *
 * Saving keeps a part in My Parts. This card, under the part editor's
 * checklist, sends it to the parts catalogue with the GitHub sign-in Snakie
 * already has. The maker never sees a fork or a pull request: they tick that
 * the photo may be shared, press Share, and watch four plain steps. The
 * catalogue's own check then merges it or says what to fix, and the card
 * reads that back. Students don't see it (no accounts in a classroom).
 * Unique `pshare` BEM prefix.
 */

export type ShareStage = 'idle' | 'signing-in' | 'sending' | 'checking' | 'live' | 'waiting' | 'fix'

export interface ShareStepRow {
  label: string
  state: 'done' | 'now' | 'later' | 'stuck'
}

/** The four lines of progress, for where a share has got to. (pure) */
export function shareSteps(stage: ShareStage, login: string | undefined): ShareStepRow[] {
  const order: ShareStage[] = ['signing-in', 'sending', 'checking', 'live']
  const at = stage === 'waiting' || stage === 'fix' ? 2 : order.indexOf(stage)
  const row = (i: number, label: string): ShareStepRow => ({
    label,
    state:
      stage === 'live' || i < at
        ? 'done'
        : i === at
          ? stage === 'fix' || stage === 'waiting'
            ? 'stuck'
            : 'now'
          : 'later'
  })
  return [
    row(0, login ? `Signed in as ${login}` : 'Sign in to GitHub'),
    row(1, at > 1 || stage === 'live' ? 'Sent your part' : 'Send your part'),
    row(
      2,
      stage === 'fix'
        ? 'The check found something to fix'
        : stage === 'waiting'
          ? 'Waiting for someone to look at it'
          : at > 2 || stage === 'live'
            ? 'Checked'
            : 'Checking it (about a minute)'
    ),
    row(3, 'In the catalogue for everyone')
  ]
}

const open = (url: string): void => {
  void window.api?.openExternal?.(url).catch(() => undefined)
}

export interface PartShareProps {
  part: PartDefinition
  /** The library the part was opened from, to read its driver files. */
  libraryId: string
  /** The part has edits that aren't saved yet. */
  unsaved?: boolean
  /** Save first: resolves true when the save worked. */
  onSave?: () => Promise<boolean>
}

export function PartShare({ part, libraryId, unsaved, onSave }: PartShareProps): JSX.Element | null {
  const { role } = useRole()
  const gh = useGithub()
  const [agreed, setAgreed] = useState(false)
  const [stage, setStage] = useState<ShareStage>('idle')
  const [code, setCode] = useState<GhDeviceCode | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const [notes, setNotes] = useState<string[]>([])
  const [sent, setSent] = useState<GhSent | null>(null)
  const live = useRef(true)
  useEffect(
    () => () => {
      live.current = false
    },
    []
  )

  // Pick up where an earlier share got to. The check runs on GitHub, so closing
  // the editor (or Snakie) never stops it: opening the part again shows how the
  // latest share of it went. Only asks when already signed in, and only once.
  const signedIn = !!gh.status && githubStep(gh.status) === 'ready'
  const partId = partShareBundle(part).id
  const resumed = useRef('')
  const stageNow = useRef<ShareStage>(stage)
  stageNow.current = stage
  useEffect(() => {
    if (!signedIn || !partId || resumed.current === partId) return
    resumed.current = partId
    void window.api?.github
      ?.partSends(partId)
      .catch(() => null)
      .then((res) => {
        if (!live.current || !res || !res.ok) return
        const mine = res.value.sends.find((x) => x.mine)
        if (!mine) return
        // Don't step on a share that started while this was being fetched.
        if (stageNow.current !== 'idle') return
        setSent({ url: mine.url, kind: 'pull' })
        setProblems(mine.state === 'fix' ? mine.reasons : [])
        setNotes(mine.state === 'waiting' ? mine.reasons : [])
        setStage(mine.state)
      })
  }, [signedIn, partId])

  // Follow the catalogue's check until it merges, is held, or wants a fix.
  useEffect(() => {
    if (stage !== 'checking' || !sent) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout>
    const look = async (): Promise<void> => {
      tries++
      const res = await window.api?.github?.partSends(partShareBundle(part).id).catch(() => null)
      if (!live.current) return
      const mine: GhPartSend | undefined =
        res && res.ok ? res.value.sends.find((s) => s.url === sent.url) : undefined
      if (mine && mine.state !== 'checking') {
        setStage(mine.state)
        setProblems(mine.state === 'fix' ? mine.reasons : [])
        setNotes(mine.state === 'waiting' ? mine.reasons : [])
        return
      }
      if (tries < 24) timer = setTimeout(() => void look(), tries < 6 ? 8000 : 20000)
    }
    timer = setTimeout(() => void look(), 8000)
    return () => clearTimeout(timer)
    // `part` is read when the check runs; a later edit doesn't restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, sent])

  if (role === 'student') return null

  const share = async (): Promise<void> => {
    setProblems([])
    setNotes([])
    if (!agreed) {
      setProblems(['Tick the box above first, so we know the photo can be shared.'])
      return
    }
    if (unsaved && onSave && !(await onSave())) return
    // Driver files that sit beside the part go with it.
    const extra: ShareFile[] = []
    for (const src of localDriverFiles(part)) {
      const got = await window.api.parts
        .readDriverSourceBytes?.(libraryId, part.id, src)
        .catch(() => null)
      if (got?.ok && got.bytes) extra.push({ path: src, bytes: got.bytes })
    }
    const bundle = partShareBundle(part, extra)
    if (bundle.problems.length > 0) {
      setProblems(bundle.problems.map((p) => p.message))
      return
    }
    const api = window.api?.github
    if (!api || !gh.status?.available) {
      setProblems(['Sharing needs GitHub sign-in, which isn’t set up in this copy of Snakie.'])
      return
    }
    try {
      const step = githubStep(gh.status)
      if (step !== 'ready') {
        setStage('signing-in')
        gh.set(await signInToGithub(step, setCode))
        if (step !== 'github') announceAccountChange()
      }
      setStage('sending')
      const res = await api.sendNewPart({
        partId: bundle.id,
        partName: part.name,
        files: bundle.files,
        description: part.description
      })
      if (!res.ok) {
        if (res.signedOut) await gh.refresh()
        throw new Error(res.error)
      }
      setSent(res.value)
      setNotes(bundle.leftOut)
      setStage('checking')
    } catch (err) {
      setStage('idle')
      setProblems([err instanceof Error ? err.message : String(err)])
    } finally {
      setCode(null)
    }
  }

  const busy = stage === 'signing-in' || stage === 'sending'
  const started = stage !== 'idle'
  return (
    <section className="pshare" aria-label="Share with the community">
      <h4 className="pshare__title">
        {stage === 'live' ? 'Shared with the community' : 'Share it with the community'}
      </h4>
      <p className="pshare__sub">
        {stage === 'live'
          ? 'It is in the parts catalogue. Other makers will see it next time theirs refreshes.'
          : 'Other makers can find it in the parts catalogue. It goes in under your GitHub name.'}
      </p>
      {(!started || stage === 'live') && (
        <label className="pshare__agree">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>The photo is mine, or the maker lets people use it</span>
        </label>
      )}
      {started && (
        <ol className="pshare__steps">
          {shareSteps(stage, gh.status?.user?.login).map((s) => (
            <li key={s.label} className={`pshare__step pshare__step--${s.state}`}>
              <span className="pshare__mark" aria-hidden="true">
                {s.state === 'done' ? '✓' : s.state === 'stuck' ? '!' : ''}
              </span>
              {s.label}
            </li>
          ))}
        </ol>
      )}
      {code && (
        <div className="pshare__code" role="status">
          <span>Type this code on the GitHub page that just opened:</span>
          <b>{code.userCode}</b>
          <button type="button" className="pshare__link" onClick={() => open(code.verificationUri)}>
            Open the page again
          </button>
        </div>
      )}
      {problems.length > 0 && (
        <ul className="pshare__problems" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <ul className="pshare__notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {stage === 'checking' && (
        <p className="pshare__sub">
          You can close this now. The check runs on GitHub, and this step shows how it went whenever
          you open the part again.
        </p>
      )}
      <div className="pshare__row">
        {(stage === 'idle' || stage === 'fix' || stage === 'live') && (
          <button type="button" className="pshare__btn" onClick={() => void share()}>
            {stage === 'live'
              ? 'Share an update'
              : stage === 'fix'
                ? 'Share it again'
                : unsaved
                  ? 'Save and share'
                  : 'Share'}
          </button>
        )}
        {busy && <span className="pshare__busy">Working on it…</span>}
        {stage === 'sending' && (
          <span className="pshare__busy">Keep Snakie open until it says Sent your part.</span>
        )}
        {sent && (
          <button type="button" className="pshare__link" onClick={() => open(sent.url)}>
            See it on GitHub
          </button>
        )}
      </div>
    </section>
  )
}
