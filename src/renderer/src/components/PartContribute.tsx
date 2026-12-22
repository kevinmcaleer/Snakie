import { Suspense, lazy, useEffect, useRef, useState, type JSX } from 'react'
import type {
  CompletenessItem,
  CompletenessItemId,
  PartCompleteness
} from '../../../shared/part-completeness'
import type { PartDefinition } from '../../../shared/part'
import {
  BETTERCAD_URL,
  contributeCopy,
  inviteAccept,
  inviteField,
  inviteVerb,
  isLink,
  rawLink,
  sizeNote,
  suggestionUrl
} from './part-contribute'
import { meshKind } from './robot-mesh'
import type { GhDeviceCode, GhSent, GhStatus } from '../../../shared/github-account'
import { githubStep, signInToGithub, type GithubStep } from '../lib/github-sign-in'
import { GithubSaveOffer } from './GithubSaveOffer'
import { announceAccountChange } from './SuiteBar'
import './catalogue-tokens.css'
import './PartContribute.css'

const PartMeshView = lazy(() => import('./PartMeshView').then((m) => ({ default: m.PartMeshView })))

/**
 * HELPING FINISH A PART (epic #1436), in as few steps as possible.
 * =============================================================================
 *
 * `HelpFinish` sits on the part page: a ring for how complete the part is and
 * the things still missing. Pressing Add on one opens the answer RIGHT THERE in
 * the row: a file picker or a link for a model or photo (previewed before it
 * goes anywhere), two numbers for a size, a sentence or a few lines for the
 * rest. One Send opens the suggestion on the parts catalogue with it written in.
 *
 * It works the same on the web and the desktop: nothing here needs a parts
 * folder. The desktop also offers the part editor, as a quiet link, for someone
 * who wants to finish the part properly in their own copy. Unique `pcon__` BEM
 * prefix.
 */

const open = (url: string): void => {
  void window.api?.openExternal?.(url).catch(() => undefined)
}

/** The completeness ring: done of total, drawn as an arc. */
export function CompletenessRing({ done, total }: { done: number; total: number }): JSX.Element {
  const c = 2 * Math.PI * 15
  return (
    <svg
      className="pcon__ring"
      viewBox="0 0 36 36"
      role="img"
      aria-label={`${done} of ${total} details added`}
    >
      <circle cx="18" cy="18" r="15" className="pcon__ring-track" />
      <circle
        cx="18"
        cy="18"
        r="15"
        className="pcon__ring-arc"
        strokeDasharray={`${(c * done) / Math.max(total, 1)} ${c}`}
        transform="rotate(-90 18 18)"
      />
      <text x="18" y="22" textAnchor="middle" className="pcon__ring-text">
        {done}/{total}
      </text>
    </svg>
  )
}

export interface HelpFinishProps {
  part: PartDefinition
  score: PartCompleteness
  /** The row whose form is open, if any. */
  open: CompletenessItemId | null
  onOpen: (id: CompletenessItemId | null) => void
  /** Desktop only: finish it in your own copy in the part editor. */
  onEditCopy?: () => void
  /**
   * "Improve this part" (#1450): list everything, done items too, so a better
   * photo or a pin fix has a place to go even on a complete part.
   */
  improve?: boolean
}

/** "Help finish this part": shown on the part page while anything is missing. */
export function HelpFinish({
  part,
  score,
  open: openId,
  onOpen,
  onEditCopy,
  improve
}: HelpFinishProps): JSX.Element | null {
  if (score.missing.length === 0 && !improve) return null
  const done = score.items.filter((i) => i.done)
  const doneLabels = done.map((i) => i.label.toLowerCase())
  const n = score.missing.length
  const rows = improve ? [...score.missing, ...done] : score.missing
  return (
    <div className="pcon__finish" id="help-finish">
      <div className="pcon__finish-head">
        <CompletenessRing done={score.done} total={score.total} />
        <div>
          <h3 className="pcon__finish-title">{improve ? 'Improve this part' : 'Help finish this part'}</h3>
          <p className="pcon__finish-sub">
            {improve
              ? 'Add what is missing or send a better one. Adding goes live once it is checked; a change to pins or drivers waits for the part’s author or Kev.'
              : `${n === 1 ? 'One thing would make it complete.' : `${n} things would make it complete.`} Anyone can add them.`}
          </p>
        </div>
      </div>
      <ul className="pcon__rows">
        {rows.map((m) => (
          <FinishRow
            key={m.id}
            part={part}
            item={m}
            done={m.done}
            isOpen={openId === m.id}
            onOpen={() => onOpen(openId === m.id ? null : m.id)}
            onEditCopy={onEditCopy}
          />
        ))}
      </ul>
      {doneLabels.length > 0 && !improve && (
        <p className="pcon__done">
          <span aria-hidden="true">✓</span> Already has: {doneLabels.join(', ')}
        </p>
      )}
    </div>
  )
}

function FinishRow({
  part,
  item,
  done,
  isOpen,
  onOpen,
  onEditCopy
}: {
  part: PartDefinition
  item: CompletenessItem
  /** Already there: offer a better one rather than a first one. */
  done?: boolean
  isOpen: boolean
  onOpen: () => void
  onEditCopy?: () => void
}): JSX.Element {
  const copy = contributeCopy(item.id)
  const rowRef = useRef<HTMLLIElement | null>(null)
  // Opened from elsewhere (the "Add a 3-D model" on the stage, or the shelf):
  // bring the form into view, so the press visibly lands somewhere.
  useEffect(() => {
    if (isOpen) rowRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [isOpen])
  return (
    <li className={`pcon__row${isOpen ? ' is-open' : ''}`} ref={rowRef}>
      <div className="pcon__row-top">
        <span className={`pcon__todo${done ? ' is-done' : ''}`} aria-hidden="true">
          {done ? '✓' : null}
        </span>
        <span className="pcon__row-lab">
          {item.label}
          <small>{copy.why}</small>
        </span>
        <button
          type="button"
          className={isOpen ? 'pcon__row-close' : 'pcon__row-btn'}
          aria-expanded={isOpen}
          onClick={onOpen}
        >
          {isOpen ? 'Close' : done ? (contributeCopy(item.id).kind === 'file' ? 'Replace' : 'Fix') : inviteVerb(item.id)}
        </button>
      </div>
      {isOpen && <FinishForm part={part} item={item} onEditCopy={onEditCopy} />}
    </li>
  )
}

/** The answer to one missing item, inline: pick or paste, see it, Send. */
function FinishForm({
  part,
  item,
  onEditCopy
}: {
  part: PartDefinition
  item: CompletenessItem
  onEditCopy?: () => void
}): JSX.Element {
  const field = inviteField(item.id)
  const copy = contributeCopy(item.id)
  const [file, setFile] = useState<File | null>(null)
  const [fileUrl, setFileUrl] = useState<string | null>(null)
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null)
  const [link, setLink] = useState('')
  const [linkBytes, setLinkBytes] = useState<ArrayBuffer | null>(null)
  const [linkState, setLinkState] = useState<'idle' | 'loading' | 'ok' | 'failed'>('idle')
  const [text, setText] = useState('')
  const [w, setW] = useState('')
  const [h, setH] = useState('')
  const [nudge, setNudge] = useState(false)
  const [sent, setSent] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const takesFile = field === 'model' || field === 'photo'

  // A picked file: a local URL for a photo, the bytes for a model.
  useEffect(() => {
    if (!file) return
    if (field === 'photo') {
      const url = URL.createObjectURL(file)
      setFileUrl(url)
      return () => URL.revokeObjectURL(url)
    }
    let live = true
    void file.arrayBuffer().then((b) => live && setBytes(b))
    return () => {
      live = false
    }
  }, [file, field])

  // A pasted model link: fetch it (a GitHub page via its raw file) to preview.
  useEffect(() => {
    setLinkBytes(null)
    if (field !== 'model' || !isLink(link) || !meshKind(rawLink(link))) {
      setLinkState('idle')
      return
    }
    let live = true
    setLinkState('loading')
    fetch(rawLink(link))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => {
        if (!live) return
        setLinkBytes(b)
        setLinkState('ok')
      })
      .catch(() => live && setLinkState('failed'))
    return () => {
      live = false
    }
  }, [link, field])

  const note = field === 'size' ? sizeNote(w, h) : takesFile ? link.trim() : text.trim()
  const ready = !!note || !!file

  const gh = useGithub()
  const [busy, setBusy] = useState<null | 'signing-in' | 'sending'>(null)
  const [code, setCode] = useState<GhDeviceCode | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<GhSent | null>(null)

  /** The file to send: the one picked, or the model a link was fetched as. */
  const fileToSend = async (): Promise<{ name: string; bytes: Uint8Array } | undefined> => {
    if (file) return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
    if (linkBytes && field === 'model') {
      const name = decodeURIComponent(
        rawLink(link).split(/[?#]/)[0].split('/').pop() || 'model.stl'
      )
      return { name, bytes: new Uint8Array(linkBytes) }
    }
    return undefined
  }

  const step = githubStep(gh.status)
  const signIn = async (how: Exclude<GithubStep, 'ready'>): Promise<void> => {
    setBusy('signing-in')
    gh.set(await signInToGithub(how, setCode))
    if (how !== 'github') announceAccountChange()
  }

  const sendSignedIn = async (): Promise<void> => {
    const api = window.api?.github
    if (!api) return
    if (step !== 'ready') await signIn(step)
    // That sign-in may have brought GitHub with it: show who it goes as first.
    if (step === 'kevsrobots') return
    setBusy('sending')
    const res = await api.sendPartFix({
      partId: part.id,
      partName: part.name,
      itemId: item.id,
      itemLabel: item.label,
      note,
      file: await fileToSend()
    })
    if (!res.ok) {
      if (res.signedOut) await gh.refresh()
      throw new Error(res.error)
    }
    setSentTo(res.value)
  }

  const run = (what: () => Promise<void>): void => {
    if (busy) return
    setProblem(null)
    void what()
      .catch((err: unknown) => setProblem(err instanceof Error ? err.message : String(err)))
      .finally(() => {
        setBusy(null)
        setCode(null)
      })
  }

  const send = (): void => {
    if (busy) return
    if (!ready) {
      // Never a dead button: say what's needed instead.
      setNudge(true)
      if (takesFile) inputRef.current?.click()
      return
    }
    setProblem(null)
    if (gh.status?.available) {
      run(sendSignedIn)
      return
    }
    // Sign-in isn't set up in this build: the prefilled page on GitHub.
    open(suggestionUrl(part, item, note, file?.name))
    setSent(true)
  }

  const pick = (f: File | null | undefined): void => {
    if (!f) return
    setFile(f)
    setBytes(null)
    setNudge(false)
    setSent(false)
  }

  const previewBytes = bytes ?? linkBytes
  const previewName = file?.name ?? rawLink(link)
  const photoSrc = fileUrl ?? (field === 'photo' && isLink(link) ? link.trim() : null)

  return (
    <div className="pcon__form">
      {takesFile && (
        <div
          className="pcon__drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            pick(e.dataTransfer.files?.[0])
          }}
        >
          <input
            ref={inputRef}
            type="file"
            className="pcon__file"
            accept={inviteAccept(field)}
            onChange={(e) => pick(e.target.files?.[0])}
            aria-label={`Choose a ${field === 'model' ? 'model' : 'photo'} file`}
          />
          <button type="button" className="pcon__pick" onClick={() => inputRef.current?.click()}>
            {file
              ? 'Choose another'
              : field === 'model'
                ? 'Choose a model file'
                : 'Choose or take a photo'}
          </button>
          <span className="pcon__drop-or">
            {file ? (
              <b>{file.name}</b>
            ) : (
              <>{field === 'model' ? 'STL or GLB, or drop it here' : 'or drop it here'}</>
            )}
          </span>
          <label className="pcon__or-link">
            <span>or paste a link</span>
            <input
              type="url"
              className="pcon__input"
              value={link}
              onChange={(e) => {
                setLink(e.target.value)
                setNudge(false)
                setSent(false)
              }}
              placeholder={
                field === 'model'
                  ? 'github.com/…/board.stl, Printables, GrabCAD…'
                  : copy.placeholder
              }
            />
          </label>
        </div>
      )}

      {field === 'model' && previewBytes && (
        <div className="pcon__preview pcon__preview--model">
          <Suspense fallback={<span className="pcon__preview-note">Loading the preview…</span>}>
            <PartMeshView
              path={previewName}
              label={`Your model for ${part.name}`}
              bytes={previewBytes}
            />
          </Suspense>
        </div>
      )}
      {field === 'model' && linkState === 'loading' && (
        <p className="pcon__preview-note">Fetching the model…</p>
      )}
      {field === 'model' && linkState === 'failed' && (
        <p className="pcon__preview-note">
          Snakie can&apos;t preview that link, but it will be sent just as it is.
        </p>
      )}
      {field === 'photo' && photoSrc && (
        <div className="pcon__preview">
          <img src={photoSrc} alt={`Your ${item.label.toLowerCase()} for ${part.name}`} />
        </div>
      )}

      {field === 'size' && (
        <div className="pcon__size">
          <label>
            <span>Width</span>
            <input
              className="pcon__input"
              inputMode="decimal"
              value={w}
              onChange={(e) => setW(e.target.value)}
            />
          </label>
          <span aria-hidden="true">×</span>
          <label>
            <span>Height</span>
            <input
              className="pcon__input"
              inputMode="decimal"
              value={h}
              onChange={(e) => setH(e.target.value)}
            />
          </label>
          <span className="pcon__unit">mm</span>
        </div>
      )}
      {field === 'short' && (
        <input
          className="pcon__input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={copy.placeholder}
          aria-label={copy.placeholder}
        />
      )}
      {field === 'long' && (
        <textarea
          className="pcon__note"
          rows={item.id === 'help' ? 5 : 3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={copy.placeholder}
          aria-label={copy.placeholder}
        />
      )}

      {nudge && (
        <p className="pcon__nudge" role="status">
          {takesFile
            ? `Choose a file or paste a link, then press Send.`
            : 'Type it in above, then press Send.'}
        </p>
      )}
      {code && (
        <div className="pcon__code" role="status">
          <span>Type this code on the GitHub page that just opened:</span>
          <b className="pcon__code-value">{code.userCode}</b>
          <button
            type="button"
            className="pcon__text-btn"
            onClick={() => open(code.verificationUri)}
          >
            Open the page again
          </button>
        </div>
      )}
      {busy === 'signing-in' && !code && (
        <p className="pcon__sent">Finish signing in in the window that opened…</p>
      )}
      {busy === 'sending' && <p className="pcon__sent">Sending it to the parts catalogue…</p>}
      {problem && (
        <p className="pcon__nudge" role="alert">
          {problem}
        </p>
      )}
      {sentTo && (
        <p className="pcon__sent pcon__sent--done" role="status">
          Sent, thank you! Kev will look at it soon.{' '}
          <button type="button" className="pcon__text-btn" onClick={() => open(sentTo.url)}>
            {sentTo.kind === 'pull' ? 'See your pull request' : 'See your suggestion'}
          </button>
        </p>
      )}
      {sentTo && <GithubSaveOffer status={gh.status} />}
      {sent && (
        <p className="pcon__sent" role="status">
          {file
            ? `GitHub is open with your suggestion written in. Drag ${file.name} onto it, then press Submit. Thank you!`
            : 'GitHub is open with your suggestion written in. Press Submit there to send it. Thank you!'}
        </p>
      )}

      <div className="pcon__foot">
        <span className="pcon__foot-note">
          {gh.status?.signedIn && gh.status.user ? (
            <>
              Sends from <b>@{gh.status.user.login}</b> on GitHub
              {gh.status.via === 'kevsrobots' ? ', connected through your kevsrobots account. ' : '. '}
              {gh.status.via !== 'kevsrobots' && (
                <>
                  <button type="button" className="pcon__text-btn" onClick={() => void gh.signOut()}>
                    Sign out
                  </button>{' '}
                </>
              )}
            </>
          ) : step === 'connect' || step === 'kevsrobots' ? (
            <>
              {step === 'connect'
                ? 'You connect GitHub once, and it’s saved to your kevsrobots account. '
                : 'One sign-in: if your kevsrobots account has GitHub connected, that’s enough. If not, you connect it on the way. '}
              <button
                type="button"
                className="pcon__text-btn"
                onClick={() => run(() => signIn('github'))}
              >
                Use GitHub on this computer only
              </button>
              .{' '}
            </>
          ) : gh.status?.available ? (
            <>The first time, you sign in with GitHub. </>
          ) : null}
          Kev checks every suggestion, and you&apos;re credited on the part.
          {field === 'model' && (
            <>
              {' '}
              No model yet?{' '}
              <button type="button" className="pcon__text-btn" onClick={() => open(BETTERCAD_URL)}>
                Draw one in BetterCAD
              </button>
            </>
          )}
          {onEditCopy && (
            <>
              {' '}
              <button type="button" className="pcon__text-btn" onClick={onEditCopy}>
                Or finish it in the part editor
              </button>
            </>
          )}
        </span>
        <button type="button" className="pcon__go" onClick={send}>
          {busy === 'signing-in'
            ? 'Signing in…'
            : busy === 'sending'
              ? 'Sending…'
              : sent || sentTo
                ? 'Send again'
                : step === 'connect'
                  ? 'Connect GitHub and send'
                  : step === 'kevsrobots'
                    ? 'Sign in with kevsrobots'
                    : 'Send'}
        </button>
      </div>
    </div>
  )
}

/**
 * One detail's answer on its own, for places outside the part page: the part
 * editor on the web, where a model can't be linked into a folder but can still
 * be sent to the parts catalogue in the same few steps.
 */
export function SuggestDetail({
  part,
  item
}: {
  part: PartDefinition
  item: CompletenessItem
}): JSX.Element {
  return (
    <div className="pcon__alone">
      <FinishForm part={part} item={item} />
    </div>
  )
}

/** Whether GitHub sign-in is available here, and who is signed in. */
export function useGithub(): {
  status: GhStatus | null
  set: (s: GhStatus) => void
  /** Ask again who is signed in, after a sign-in ended. */
  refresh: () => Promise<void>
  signOut: () => Promise<void>
} {
  const [status, setStatus] = useState<GhStatus | null>(null)
  const refresh = async (): Promise<void> => {
    const next = await window.api?.github?.status().catch(() => null)
    if (next) setStatus(next)
  }
  useEffect(() => {
    let live = true
    void window.api?.github
      ?.status()
      .then((s) => live && setStatus(s))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return {
    status,
    set: setStatus,
    refresh,
    signOut: async () => {
      await window.api?.github?.signOut()
      await refresh()
    }
  }
}
