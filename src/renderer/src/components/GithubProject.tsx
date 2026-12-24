import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { useWorkspace, FILE_SAVED_EVENT } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import { showStatus } from '../lib/status-bar'
import { reporter } from '../lib/report-error'
import { IS_WEB } from '../lib/env'
import {
  GITHUB_COPY_CHANGED_EVENT,
  OPEN_GITHUB_EVENT,
  changeCount,
  copyChanged,
  getLatest,
  inFolder,
  openCopy,
  readCopy,
  repoInfo,
  sendChanges,
  takePendingOpenGithub,
  type CopyPlace,
  type GithubCopy,
  type OpenGithubRequest,
  type OpenProgress
} from '../lib/github-project'
import {
  branchLabel,
  formatBytes,
  openInSnakieBadge,
  openRepoInSnakieUrl,
  parseGithubLink,
  repoPageUrl,
  type RepoInfo,
  type RepoLink
} from '../../../shared/github-repo'
import { isSecretFile } from '../../../shared/github-publish'
import type { GhDeviceCode, GhStatus } from '../../../shared/github-account'
import { githubStep, signInToGithub, type GithubStep } from '../lib/github-sign-in'
import { GithubSaveOffer } from './GithubSaveOffer'
import { announceAccountChange } from './SuiteBar'
import './GithubProject.css'

/**
 * OPEN A PROJECT FROM GITHUB — the UI.
 * =============================================================================
 *
 *  - {@link OpenFromGithubHost}: the "Open from GitHub" dialog, mounted once in
 *    the top bar and opened by the project menu, the palette or a shared
 *    `?repo=owner/name` link.
 *  - {@link GithubCopyCard}: at the top of the Files panel when the open project
 *    is a copy of a GitHub repo: where it came from, Get latest, View on
 *    GitHub, Share a link, and a green Send changes once something changed.
 *  - Send changes: straight onto the branch when it's yours, otherwise a pull
 *    request from your fork, so the owner decides.
 */

export const APP_ORIGIN = 'https://app.snakie.org'

const GH_MARK = (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
    <path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.05-.49.05-.49.8.06 1.23.83 1.23.83.71 1.23 1.87.87 2.33.67.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0z" />
  </svg>
)
export const GithubMark = (): JSX.Element => GH_MARK

const open = (url: string): void => {
  void window.api.openExternal?.(url)
}

export function Overlay(props: {
  onClose: () => void
  busy?: boolean
  label: string
  children: ReactNode
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  // Take the focus (unless a field inside already has it), so Esc closes it.
  useEffect(() => {
    if (ref.current && !ref.current.contains(document.activeElement)) ref.current.focus()
  }, [])
  return (
    <div
      className="newproj-overlay ghp-overlay"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !props.busy) props.onClose()
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        className="newproj ghp"
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !props.busy) props.onClose()
        }}
      >
        {props.children}
      </div>
    </div>
  )
}

// --- Open from GitHub ---------------------------------------------------------------

function RepoCard({ info, link }: { info: RepoInfo; link: RepoLink }): JSX.Element {
  return (
    <div className="ghp-repo">
      <span className="ghp-repo__av" aria-hidden="true">
        {info.owner.slice(0, 1).toUpperCase()}
      </span>
      <div className="ghp-repo__body">
        <b>
          {info.owner} / {info.name}
        </b>
        {info.description && <span className="ghp-repo__desc">{info.description}</span>}
        {info.partial && (
          <span className="ghp-repo__desc">
            GitHub is too busy to describe it right now, but it opens just the same.
          </span>
        )}
        <span className="ghp-repo__meta">
          {info.stars >= 0 && <span>★ {info.stars}</span>}
          <span>
            {(link.ref ?? info.defaultBranch) === 'HEAD'
              ? 'Default branch'
              : `Branch ${link.ref ?? info.defaultBranch}`}
          </span>
          {link.path && <span>Opens {link.path}</span>}
        </span>
      </div>
    </div>
  )
}

export function OpenFromGithubHost(): JSX.Element | null {
  const [req, setReq] = useState<OpenGithubRequest | null>(null)
  useEffect(() => {
    const pending = takePendingOpenGithub()
    if (pending) setReq(pending)
    const on = (): void => {
      const r = takePendingOpenGithub()
      if (r) setReq(r)
    }
    window.addEventListener(OPEN_GITHUB_EVENT, on)
    return () => window.removeEventListener(OPEN_GITHUB_EVENT, on)
  }, [])
  if (!req) return null
  return (
    <OpenFromGithubDialog key={JSON.stringify(req)} request={req} onClose={() => setReq(null)} />
  )
}

function progressText(p: OpenProgress | null): string {
  if (!p) return 'Opening…'
  if (p.phase === 'cloning') return 'Copying it with Git…'
  if (p.phase === 'downloading') return 'Downloading from GitHub…'
  if (p.phase === 'writing') return `Saving ${p.done} of ${p.total} files…`
  return 'Opening…'
}

function OpenFromGithubDialog({
  request,
  onClose
}: {
  request: OpenGithubRequest
  onClose: () => void
}): JSX.Element {
  const { openFolderPath, openFile } = useWorkspace()
  const { switchWorkspace } = useWorkspaceLayout()
  const [text, setText] = useState(request.link ?? '')
  const [info, setInfo] = useState<RepoInfo | null>(null)
  const [looking, setLooking] = useState(false)
  const [place, setPlace] = useState<CopyPlace>('snakie')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<OpenProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const link = parseGithubLink(text)

  useEffect(() => {
    if (!request.fromLink) inputRef.current?.focus()
  }, [request.fromLink])

  // Look the project up as soon as the link reads as one.
  const key = link ? `${link.owner}/${link.name}` : ''
  useEffect(() => {
    setInfo(null)
    setError(null)
    if (!key) return
    let live = true
    setLooking(true)
    const [owner, name] = key.split('/')
    const t = setTimeout(() => {
      repoInfo(owner, name)
        .then((i) => live && setInfo(i))
        .catch((err) => live && setError(err instanceof Error ? err.message : String(err)))
        .finally(() => live && setLooking(false))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [key])

  const go = async (): Promise<void> => {
    if (!link) {
      setError(
        text.trim()
          ? "That isn't a GitHub link. It should look like github.com/owner/project."
          : 'Paste a link to a GitHub project first.'
      )
      inputRef.current?.focus()
      return
    }
    if (!info) {
      if (!looking)
        setError(error ?? 'Snakie is still looking that project up. Try again in a moment.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const opened = await openCopy(link, info, place, setProgress)
      if (!opened) {
        setBusy(false)
        return // picker cancelled
      }
      openFolderPath(opened.folder)
      switchWorkspace('code')
      if (opened.firstFile)
        await openFile('local', inFolder(opened.folder, opened.firstFile)).catch(() => undefined)
      copyChanged()
      const skipped = opened.snapshot?.skipped.length ?? 0
      showStatus(
        opened.reopened
          ? `Opened your copy of ${info.owner}/${info.name}. Get latest brings in anything new.`
          : `Opened ${info.owner}/${info.name}${opened.snapshot ? ` (${opened.snapshot.files.length} files, ${formatBytes(opened.snapshot.totalBytes)})` : ''}. It's your copy: change anything.${skipped ? ` ${skipped} file${skipped === 1 ? ' was' : 's were'} left out.` : ''}`
      )
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      reporter('open from github')(err)
      setBusy(false)
    }
  }

  return (
    <Overlay onClose={onClose} busy={busy} label="Open from GitHub">
      <form
        className="ghp__form"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <h2 className="newproj__title">
          {request.fromLink ? 'Open this project from GitHub?' : 'Open from GitHub'}
        </h2>
        <p className="newproj__lede">
          {request.fromLink
            ? 'Someone shared a link to a project. You get your own copy to look through: nothing runs until you press Run.'
            : 'Paste a link to a GitHub project, folder or file. You get your own copy to change and run. The original on GitHub stays as it is.'}
        </p>
        {!request.fromLink && (
          <label className="ghp-in">
            {GH_MARK}
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="github.com/owner/project"
              aria-label="GitHub link"
              autoComplete="off"
              spellCheck={false}
              inputMode="url"
            />
          </label>
        )}
        {info && link && <RepoCard info={info} link={link} />}
        {looking && !info && <p className="ghp-note">Looking it up…</p>}
        <span className="ghp-label">Where your copy goes</span>
        <div className="ghp-opts" role="radiogroup" aria-label="Where your copy goes">
          {(
            [
              [
                'snakie',
                'Let Snakie keep it',
                `Ready straight away. Saves as you work, ${IS_WEB ? 'in this browser' : 'in Snakie'}.`
              ],
              ['choose', 'In a folder I choose', 'Pick a folder on this computer first.']
            ] as const
          ).map(([id, title, blurb]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={place === id}
              className={`ghp-opt${place === id ? ' ghp-opt--on' : ''}`}
              onClick={() => setPlace(id)}
            >
              <span className="ghp-opt__r" aria-hidden="true" />
              <b>{title}</b>
              <small>{blurb}</small>
            </button>
          ))}
        </div>
        {error && <p className="newproj__error">{error}</p>}
        <div className="ghp__foot">
          <span className="ghp__hint">
            {busy ? progressText(progress) : 'Public projects open without signing in.'}
          </span>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" aria-busy={busy || undefined}>
            {busy ? 'Opening…' : 'Open project'}
          </button>
        </div>
      </form>
    </Overlay>
  )
}

// --- The card at the top of the Files panel --------------------------------------------

export function GithubCopyCard(): JSX.Element | null {
  const { currentFolder } = useWorkspace()
  const [copy, setCopy] = useState<GithubCopy | null>(null)
  const [busy, setBusy] = useState<'latest' | null>(null)
  const [menu, setMenu] = useState(false)
  const [sending, setSending] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const seq = useRef(0)

  const reread = useCallback(async (): Promise<void> => {
    const n = ++seq.current
    if (!currentFolder) {
      setCopy(null)
      return
    }
    const c = await readCopy(currentFolder).catch(() => null)
    if (n === seq.current) setCopy(c)
  }, [currentFolder])

  useEffect(() => {
    setNote(null)
    void reread()
  }, [reread])
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const soon = (): void => {
      clearTimeout(t)
      t = setTimeout(() => void reread(), 600)
    }
    window.addEventListener(FILE_SAVED_EVENT, soon)
    window.addEventListener(GITHUB_COPY_CHANGED_EVENT, soon)
    return () => {
      clearTimeout(t)
      window.removeEventListener(FILE_SAVED_EVENT, soon)
      window.removeEventListener(GITHUB_COPY_CHANGED_EVENT, soon)
    }
  }, [reread])

  if (!copy) return null
  const { origin } = copy
  const n = changeCount(copy.changes)

  const latest = async (): Promise<void> => {
    setBusy('latest')
    setNote(null)
    try {
      const r = await getLatest(copy)
      const count = r.updated.length + r.removed.length
      setNote(
        count === 0 && r.kept.length === 0
          ? 'Already up to date.'
          : `${count ? `Brought in ${count} change${count === 1 ? '' : 's'} from GitHub.` : ''}${r.kept.length ? ` Kept your version of ${r.kept.join(', ')}, which changed on GitHub too.` : ''}`.trim()
      )
      // The tree and any open tabs re-read the files.
      window.dispatchEvent(
        new CustomEvent(FILE_SAVED_EVENT, {
          detail: { source: 'local', path: copy.folder, content: '' }
        })
      )
      copyChanged()
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="ghp-card" aria-label="Project from GitHub">
      <div className="ghp-card__t">
        {GH_MARK}
        <span>
          {origin.published ? 'On GitHub at' : 'From'} {origin.owner}/{origin.name}
        </span>
      </div>
      <div className="ghp-card__s">
        {origin.ref === 'HEAD' ? 'Default branch' : `Branch ${origin.ref}`} ·{' '}
        {n === 0
          ? origin.published
            ? 'everything is up to date'
            : `your copy${copy.kind === 'clone' ? ' (a Git clone)' : ''}, no changes yet`
          : `${n} file${n === 1 ? '' : 's'} changed by you`}
      </div>
      <div className="ghp-card__a">
        {n > 0 && (
          <button
            type="button"
            className="btn btn--primary ghp-card__b"
            onClick={() => setSending(true)}
          >
            Send changes…
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost ghp-card__b"
          onClick={() => void latest()}
          aria-busy={busy === 'latest' || undefined}
        >
          {busy === 'latest' ? 'Getting…' : 'Get latest'}
        </button>
        <button
          type="button"
          className="btn btn--ghost ghp-card__b"
          onClick={() => open(repoPageUrl(origin.owner, origin.name, origin.ref))}
        >
          View on GitHub
        </button>
        <div className="ghp-card__more">
          <button
            type="button"
            className="btn btn--ghost ghp-card__b"
            aria-label="More"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
          >
            ⋯
          </button>
          {menu && (
            <div className="ghp-menu" role="menu" onPointerLeave={() => setMenu(false)}>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false)
                  setSharing(true)
                }}
              >
                Share a link to this project…
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false)
                  setSending(true)
                }}
              >
                Send changes to GitHub…
              </button>
            </div>
          )}
        </div>
      </div>
      {note && (
        <p className="ghp-card__note" role="status">
          {note}
        </p>
      )}
      {sending && (
        <SendChangesDialog
          copy={copy}
          onClose={() => setSending(false)}
          onSent={(msg) => {
            setNote(msg)
            copyChanged()
          }}
        />
      )}
      {sharing && (
        <ShareLinkDialog
          owner={origin.owner}
          name={origin.name}
          onClose={() => setSharing(false)}
        />
      )}
    </div>
  )
}

// --- Share a link ----------------------------------------------------------------------

export function CopyRow({ text, label }: { text: string; label: string }): JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <div className="ghp-code">
      <code>{text}</code>
      <button
        type="button"
        className="btn btn--ghost ghp-card__b"
        aria-label={`Copy ${label}`}
        onClick={() => {
          void navigator.clipboard
            ?.writeText(text)
            .then(() => {
              setDone(true)
              setTimeout(() => setDone(false), 1500)
            })
            .catch(() => showStatus('Couldn’t copy. Select the text and copy it instead.'))
        }}
      >
        {done ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

function ShareLinkDialog({
  owner,
  name,
  onClose
}: {
  owner: string
  name: string
  onClose: () => void
}): JSX.Element {
  const url = openRepoInSnakieUrl(APP_ORIGIN, owner, name)
  return (
    <Overlay onClose={onClose} label="Share a link to this project">
      <h2 className="newproj__title">Share a link to this project</h2>
      <p className="newproj__lede">
        Anyone who opens it gets their own copy of {owner}/{name} in Snakie, on the web or in the
        desktop app. It shows what&apos;s on GitHub, so send your changes first if you want them in.
      </p>
      <CopyRow text={url} label="link" />
      <span className="ghp-label">Button for the project&apos;s README</span>
      <span className="ghp-badge" aria-hidden="true">
        <i>▶ Open in</i>
        <b>Snakie</b>
      </span>
      <CopyRow text={openInSnakieBadge(APP_ORIGIN, owner, name)} label="README button" />
      <div className="newproj__actions">
        <button type="button" className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Overlay>
  )
}

// --- Send changes ----------------------------------------------------------------------

function SendChangesDialog({
  copy,
  onClose,
  onSent
}: {
  copy: GithubCopy
  onClose: () => void
  onSent: (message: string) => void
}): JSX.Element {
  const { origin, changes } = copy
  const rows = [
    ...changes.changed.map((p) => [p, 'changed'] as const),
    ...changes.added.map((p) => [p, 'new'] as const),
    ...changes.removed.map((p) => [p, 'deleted'] as const)
  ]
  // A new secrets.py or .env usually holds a password: sending it is a deliberate tick.
  const [pick, setPick] = useState<Set<string>>(
    () => new Set(rows.filter(([p, kind]) => kind !== 'new' || !isSecretFile(p)).map(([p]) => p))
  )
  const [message, setMessage] = useState('')
  const [gh, setGh] = useState<GhStatus | null>(null)
  const [canPush, setCanPush] = useState<boolean | null>(null)
  const [code, setCode] = useState<GhDeviceCode | null>(null)
  const [busy, setBusy] = useState<'signing-in' | 'sending' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ url: string; mode: 'commit' | 'pull' } | null>(null)

  useEffect(() => {
    let live = true
    void window.api.github
      ?.status()
      .then((s) => live && setGh(s))
      .catch(() => live && setGh({ signedIn: false, available: false }))
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    if (!gh?.signedIn) return
    let live = true
    repoInfo(origin.owner, origin.name, true)
      .then((i) => live && setCanPush(i.canPush))
      .catch(() => live && setCanPush(false))
    return () => {
      live = false
    }
  }, [gh?.signedIn, origin.owner, origin.name])

  const signIn = async (how: Exclude<GithubStep, 'ready'>): Promise<GhStatus | null> => {
    setBusy('signing-in')
    setError(null)
    try {
      const status = await signInToGithub(how, setCode)
      setGh(status)
      if (how !== 'github') announceAccountChange()
      return status
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return null
    } finally {
      setBusy(null)
    }
  }

  const step = githubStep(gh)
  const send = async (asPullRequest: boolean): Promise<void> => {
    // Signing in to kevsrobots may already bring GitHub with it: do that first,
    // then show who it will be sent as before anything goes.
    if (step === 'kevsrobots') {
      await signIn(step)
      return
    }
    if (pick.size === 0) {
      setError('Tick at least one file to send.')
      return
    }
    if (!message.trim()) {
      setError('Say in a few words what you changed, so the owner knows what it is.')
      return
    }
    let status = gh
    if (!status?.signedIn) {
      if (status && !status.available) {
        setError(
          'Sign in with GitHub isn’t set up in this build of Snakie, so it can’t send changes yet.'
        )
        return
      }
      status = await signIn(step === 'ready' ? 'github' : step)
      if (!status?.signedIn) return
    }
    setBusy('sending')
    setError(null)
    try {
      const res = await sendChanges(copy, message, pick, asPullRequest)
      setDone({ url: res.url, mode: res.mode })
      onSent(
        res.mode === 'commit'
          ? `Sent to ${origin.owner}/${origin.name} (${branchLabel(origin.ref)}).`
          : `Suggested to ${origin.owner}/${origin.name} as a pull request. The owner decides whether to take it.`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      reporter('send changes to github')(err)
      // The sign-in may have ended: offer the right next step.
      void window.api.github
        .status()
        .then(setGh)
        .catch(() => undefined)
    } finally {
      setBusy(null)
    }
  }

  if (done) {
    return (
      <Overlay onClose={onClose} label="Changes sent">
        <h2 className="newproj__title">
          {done.mode === 'commit' ? 'Sent to GitHub' : 'Changes suggested'}
        </h2>
        <p className="newproj__lede">
          {done.mode === 'commit'
            ? `Your changes are on ${branchLabel(origin.ref)} in ${origin.owner}/${origin.name}.`
            : `Snakie opened a pull request on ${origin.owner}/${origin.name}. Its owner can take your changes, ask about them or say no. Your copy keeps them either way.`}
        </p>
        <GithubSaveOffer status={gh} />
        <div className="newproj__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn--primary" onClick={() => open(done.url)}>
            {done.mode === 'commit' ? 'See it on GitHub' : 'See the pull request'}
          </button>
        </div>
      </Overlay>
    )
  }

  const who = gh?.user?.login
  const own = canPush === true
  const viaKr = gh?.via === 'kevsrobots'
  return (
    <Overlay onClose={onClose} busy={!!busy} label="Send changes to GitHub">
      <h2 className="newproj__title">Send changes to GitHub</h2>
      <div className="ghp-note ghp-note--box">
        {GH_MARK}
        <span>
          {step === 'connect' ? (
            <>
              <b>Connect GitHub to send this</b>
              {`You do this once. It's saved to your kevsrobots account${gh?.kr?.username ? ` (${gh.kr.username})` : ''}, so you won't be asked again on this or any other computer.`}
            </>
          ) : step === 'kevsrobots' ? (
            <>
              <b>Sign in to send this</b>
              If your kevsrobots account has GitHub connected, that one sign-in is enough. If not,
              you connect it on the way.
            </>
          ) : !gh?.signedIn ? (
            <>
              <b>Sign in with GitHub to send changes</b>
              {`If ${origin.owner}/${origin.name} isn't yours, Snakie suggests your changes to its owner (a pull request), and they choose whether to take them.`}
            </>
          ) : own ? (
            <>
              <b>
                {viaKr && who
                  ? `Sending as ${who}`
                  : `You can change ${origin.owner}/${origin.name}`}
              </b>
              {viaKr && 'Connected through your kevsrobots account. '}
              {`Your changes go straight onto ${branchLabel(origin.ref)}. If someone else changed it since, Snakie sends a pull request instead.`}
            </>
          ) : (
            <>
              <b>{who ? `${viaKr ? 'Sending' : 'Signed in'} as ${who}` : 'Signed in'}</b>
              {viaKr && 'Connected through your kevsrobots account. '}
              {`${origin.name} isn't yours, so Snakie suggests your changes to its owner (a pull request). They choose whether to take them.`}
            </>
          )}
        </span>
      </div>
      <span className="ghp-label">Changes</span>
      <div className="ghp-files">
        {rows.map(([p, kind]) => (
          <label key={p}>
            <input
              type="checkbox"
              checked={pick.has(p)}
              onChange={(e) => {
                const next = new Set(pick)
                if (e.target.checked) next.add(p)
                else next.delete(p)
                setPick(next)
              }}
            />
            <code>{p}</code>
            <span>{kind === 'new' && isSecretFile(p) ? 'new, usually holds passwords' : kind}</span>
          </label>
        ))}
      </div>
      <label className="ghp-label" htmlFor="ghp-msg">
        What did you change?
      </label>
      <textarea
        id="ghp-msg"
        className="ghp-ta"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Slow the motors down near walls"
        rows={3}
      />
      {code && (
        <p className="ghp-note">
          On GitHub, type <b className="ghp-devcode">{code.userCode}</b> at{' '}
          <a
            href={code.verificationUri}
            onClick={(e) => (e.preventDefault(), open(code.verificationUri))}
          >
            {code.verificationUri.replace(/^https:\/\//, '')}
          </a>
          . Snakie carries on once you have.
        </p>
      )}
      {error && <p className="newproj__error">{error}</p>}
      <div className="ghp__foot">
        <span className="ghp__hint">
          {step === 'connect' || step === 'kevsrobots' ? (
            <button type="button" className="ghp-link" onClick={() => void signIn('github')}>
              Use GitHub on this computer only
            </button>
          ) : own ? (
            <button
              type="button"
              className="ghp-link"
              onClick={() => void send(true)}
              disabled={!!busy}
            >
              Send as a pull request instead
            </button>
          ) : (
            'Your copy keeps your changes whatever happens.'
          )}
        </span>
        <button type="button" className="btn btn--ghost" onClick={onClose} disabled={!!busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void send(false)}
          aria-busy={!!busy || undefined}
        >
          {busy === 'signing-in'
            ? 'Signing in…'
            : busy === 'sending'
              ? 'Sending…'
              : step === 'connect'
                ? 'Connect GitHub and send'
                : step === 'kevsrobots'
                  ? 'Sign in with kevsrobots'
                  : !gh?.signedIn
                    ? 'Sign in and send'
                    : own
                      ? origin.ref === 'HEAD'
                        ? 'Send changes'
                        : `Send to ${origin.ref}`
                      : 'Suggest changes'}
        </button>
      </div>
    </Overlay>
  )
}
