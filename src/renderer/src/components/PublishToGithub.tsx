import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useWorkspace, announceSaved } from '../store/workspace'
import { showStatus } from '../lib/status-bar'
import { reporter } from '../lib/report-error'
import { folderName } from '../lib/project-model'
import { githubStep, signInToGithub, type GithubStep } from '../lib/github-sign-in'
import { suggestRepoName } from '../../../shared/git-publish'
import { validateOwnRepoName } from '../../../shared/github-publish'
import { formatBytes, openRepoInSnakieUrl } from '../../../shared/github-repo'
import type { GhDeviceCode, GhStatus } from '../../../shared/github-account'
import {
  PUBLISH_GITHUB_EVENT,
  PublishedButNotLinked,
  isReadme,
  listProjectFiles,
  projectGithubUrl,
  publishProject,
  tooMuch,
  type ProjectFiles
} from '../lib/github-publish'
import { APP_ORIGIN, CopyRow, GithubMark, Overlay } from './GithubProject'
import { GithubSaveOffer } from './GithubSaveOffer'
import { announceAccountChange } from './SuiteBar'

/**
 * PUBLISH TO GITHUB, on the web.
 * =============================================================================
 * The desktop's version (GitPublishDialog) drives Git and `gh`. Here the whole
 * project goes up through GitHub's API, with the GitHub sign-in Snakie already
 * has. The repository is always public, so the dialog shows every file that
 * will go and leaves `secrets.py` and friends out unless they are ticked.
 */

interface HostProps {
  /** What the project calls itself (robot.yml), for the name and README title. */
  projectName: string | null
  onSaveAsProject: () => void
}

const open = (url: string): void => {
  void window.api.openExternal?.(url)
}

export function PublishToGithubHost(props: HostProps): JSX.Element | null {
  const { currentFolder } = useWorkspace()
  const [showing, setShowing] = useState(false)
  useEffect(() => {
    const on = (): void => setShowing(true)
    window.addEventListener(PUBLISH_GITHUB_EVENT, on)
    return () => window.removeEventListener(PUBLISH_GITHUB_EVENT, on)
  }, [])
  const close = useCallback(() => setShowing(false), [])
  if (!showing) return null
  if (!currentFolder)
    return (
      <Overlay onClose={close} label="Publish to GitHub">
        <h2 className="newproj__title">Publish to GitHub</h2>
        <p className="newproj__lede">
          Save your work as a project first. Then Snakie can put the whole project on GitHub.
        </p>
        <div className="newproj__actions">
          <button type="button" className="btn btn--ghost" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              close()
              props.onSaveAsProject()
            }}
          >
            Save as project…
          </button>
        </div>
      </Overlay>
    )
  return (
    <PublishDialog
      key={currentFolder}
      folder={currentFolder.replace(/[/\\]+$/, '')}
      projectName={props.projectName}
      onClose={close}
    />
  )
}

interface Done {
  owner: string
  name: string
  url: string
  /** The folder couldn't be written to. */
  unlinked: boolean
}

function PublishDialog({
  folder,
  projectName,
  onClose
}: {
  folder: string
  projectName: string | null
  onClose: () => void
}): JSX.Element {
  const { openFiles, saveFile } = useWorkspace()
  const title = projectName || folderName(folder)
  /** Undefined while Snakie looks. */
  const [already, setAlready] = useState<string | null | undefined>(undefined)
  const [listing, setListing] = useState<ProjectFiles | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const [name, setName] = useState(() => suggestRepoName(title))
  const [description, setDescription] = useState('')
  const [wantReadme, setWantReadme] = useState(true)
  const [gh, setGh] = useState<GhStatus | null>(null)
  const [code, setCode] = useState<GhDeviceCode | null>(null)
  const [busy, setBusy] = useState<'signing-in' | 'publishing' | null>(null)
  const [progress, setProgress] = useState<[number, number] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  // Unsaved tabs are saved before publishing, so list them as they are now.
  const dirty = openFiles.filter(
    (f) => f.source === 'local' && f.dirty && !f.binary && f.path.startsWith(`${folder}/`)
  )
  const unsaved = useRef(new Map(dirty.map((f) => [f.path, f.content])))

  useEffect(() => {
    let live = true
    void (async () => {
      const url = await projectGithubUrl(folder)
      if (!live) return
      setAlready(url)
      if (url) return
      const robot = await window.api.robot.load(folder).catch(() => null)
      if (live && robot?.description) setDescription((d) => d || robot.description!.trim())
      try {
        const got = await listProjectFiles(folder, unsaved.current)
        if (!live) return
        setListing(got)
        setPick(new Set(got.files.filter((f) => !f.secret).map((f) => f.path)))
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    void window.api.github
      ?.status()
      .then((s) => live && setGh(s))
      .catch(() => live && setGh({ signedIn: false, available: false }))
    return () => {
      live = false
    }
  }, [folder])

  const files = useMemo(() => listing?.files ?? [], [listing])
  const picked = useMemo(() => files.filter((f) => pick.has(f.path)), [files, pick])
  const hasReadme = files.some((f) => isReadme(f.path))
  const kept = files.filter((f) => f.secret && !pick.has(f.path))
  const risky = picked.filter((f) => f.secret || f.passwordLine !== null)
  const check = validateOwnRepoName(name)
  const step = githubStep(gh)
  const who = gh?.user?.login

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

  const publish = async (): Promise<void> => {
    if (busy) return
    if (!check.ok) {
      setError(check.error ?? null)
      nameRef.current?.focus()
      return
    }
    // Signing in to kevsrobots may bring GitHub with it: show who it goes to first.
    if (step === 'kevsrobots') {
      await signIn(step)
      return
    }
    if (!listing) {
      setError((e) => e ?? 'Snakie is still reading the project. Try again in a moment.')
      return
    }
    if (!picked.length) {
      setError(
        files.length
          ? 'Tick at least one file to publish.'
          : 'This project has no files yet. Save some code in it, then publish.'
      )
      return
    }
    const over = tooMuch(picked)
    if (over) {
      setError(over)
      return
    }
    let status = gh
    if (!status?.signedIn) {
      if (status && !status.available) {
        setError('Sign in with GitHub isn’t set up in this build of Snakie, so it can’t publish yet.')
        return
      }
      status = await signIn(step === 'ready' ? 'github' : step)
      if (!status?.signedIn) return
    }
    setBusy('publishing')
    setError(null)
    try {
      for (const f of dirty) await saveFile(f.id)
      const made = await publishProject(
        folder,
        {
          name,
          description,
          files: picked,
          keepOff: kept.map((f) => f.path),
          readmeTitle: !hasReadme && wantReadme ? title : undefined
        },
        (n, total) => setProgress([n, total])
      )
      // The Files panel re-reads the folder (a README or .gitignore may be new).
      announceSaved('local', folder, '')
      setDone({ ...made, unlinked: false })
      showStatus(`Published to ${made.owner}/${made.name} on GitHub.`)
    } catch (err) {
      if (err instanceof PublishedButNotLinked) {
        setDone({ ...err.result, unlinked: true })
        return
      }
      setError(err instanceof Error ? err.message : String(err))
      reporter('publish to github')(err)
      // The sign-in may have ended: offer the right next step.
      void window.api.github
        .status()
        .then(setGh)
        .catch(() => undefined)
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  if (done)
    return (
      <Overlay onClose={onClose} label="Published to GitHub">
        <h2 className="newproj__title">It’s on GitHub</h2>
        <p className="newproj__lede">
          {title} is at {done.owner}/{done.name}, where anyone can see it.{' '}
          {done.unlinked
            ? 'Snakie couldn’t write to the project folder to remember that, so to send later changes, open it with Open from GitHub.'
            : 'When you change something, press Send changes in the Files panel.'}
        </p>
        <span className="ghp-label">Link that opens it in Snakie</span>
        <CopyRow text={openRepoInSnakieUrl(APP_ORIGIN, done.owner, done.name)} label="link" />
        <GithubSaveOffer status={gh} />
        <div className="newproj__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn--primary" onClick={() => open(done.url)}>
            See it on GitHub
          </button>
        </div>
      </Overlay>
    )

  if (already)
    return (
      <Overlay onClose={onClose} label="Already on GitHub">
        <h2 className="newproj__title">Already on GitHub</h2>
        <p className="newproj__lede">
          {title} is linked to {already.replace('https://github.com/', '')}. To send what you’ve
          changed since, use Send changes in the Files panel, or Git if you cloned it yourself.
        </p>
        <div className="newproj__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn--primary" onClick={() => open(already)}>
            See it on GitHub
          </button>
        </div>
      </Overlay>
    )

  const total = picked.reduce((n, f) => n + f.bytes.length, 0)
  return (
    <Overlay onClose={onClose} busy={!!busy} label="Publish to GitHub">
      <form
        className="ghp__form"
        onSubmit={(e) => {
          e.preventDefault()
          void publish()
        }}
      >
        <h2 className="newproj__title">Publish to GitHub</h2>
        <p className="newproj__lede">
          Puts this project in a new public repository, so anyone can see it, copy it and open it in
          Snakie. For a private one, use Snakie’s desktop app.
        </p>
        <div className="ghp-note ghp-note--box">
          <GithubMark />
          <span>
            {step === 'connect' ? (
              <>
                <b>Connect GitHub to publish</b>
                You do this once. It’s saved to your kevsrobots account, so you won’t be asked again
                on this or any other computer.
              </>
            ) : step === 'kevsrobots' ? (
              <>
                <b>Sign in to publish</b>
                If your kevsrobots account has GitHub connected, that one sign-in is enough. If not,
                you connect it on the way.
              </>
            ) : gh?.signedIn ? (
              <>
                <b>{who ? `Publishing as ${who}` : 'Signed in to GitHub'}</b>
                {gh.via === 'kevsrobots' && 'Connected through your kevsrobots account.'}
              </>
            ) : (
              <>
                <b>Sign in with GitHub to publish</b>
                The repository goes in your own GitHub account.
              </>
            )}
          </span>
        </div>

        <label className="ghp-label" htmlFor="ghp-pub-name">
          Name
        </label>
        <div className="ghp-in">
          <input
            id="ghp-pub-name"
            ref={nameRef}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            aria-invalid={!check.ok}
            aria-describedby="ghp-pub-where"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>
        <p className="ghp-note" id="ghp-pub-where">
          {check.ok ? `github.com/${who ?? 'you'}/${name.trim()}` : check.error}
        </p>

        <label className="ghp-label" htmlFor="ghp-pub-desc">
          What is it? (optional)
        </label>
        <div className="ghp-in ghp-in--text">
          <input
            id="ghp-pub-desc"
            value={description}
            maxLength={350}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="A little robot that follows a line"
            autoComplete="off"
          />
        </div>

        <span className="ghp-label">
          {listing
            ? `Files (${picked.length} of ${files.length}, ${formatBytes(total)})`
            : 'Files'}
        </span>
        {!listing && !error && <p className="ghp-note">Reading the project…</p>}
        {files.length > 0 && (
          <div className="ghp-files">
            {files.map((f) => (
              <label key={f.path}>
                <input
                  type="checkbox"
                  checked={pick.has(f.path)}
                  onChange={(e) => {
                    const next = new Set(pick)
                    if (e.target.checked) next.add(f.path)
                    else next.delete(f.path)
                    setPick(next)
                  }}
                />
                <code>{f.path}</code>
                <span>{f.secret ? 'usually holds passwords' : formatBytes(f.bytes.length)}</span>
              </label>
            ))}
          </div>
        )}
        {listing && !hasReadme && (
          <label className="ghp-check">
            <input
              type="checkbox"
              checked={wantReadme}
              onChange={(e) => setWantReadme(e.target.checked)}
            />
            <span>Add a README page with an Open in Snakie button</span>
          </label>
        )}
        {kept.length > 0 && (
          <p className="ghp-note">
            {kept.map((f) => f.path).join(', ')} {kept.length === 1 ? 'stays' : 'stay'} on this
            computer. Snakie adds {kept.length === 1 ? 'it' : 'them'} to .gitignore so{' '}
            {kept.length === 1 ? 'it isn’t' : 'they aren’t'} sent later either.
          </p>
        )}
        {!!listing?.tooBig.length && (
          <p className="ghp-note">
            Too big to publish, so left out:{' '}
            {listing.tooBig.map((f) => `${f.path} (${formatBytes(f.size)})`).join(', ')}.
          </p>
        )}
        {risky.length > 0 && (
          <p className="ghp-warn" role="alert">
            <b>There may be a password in here.</b> Look at{' '}
            {risky
              .map((f) => (f.passwordLine ? `${f.path} line ${f.passwordLine}` : f.path))
              .join(', ')}
            . Once it’s public, treat it as seen by strangers, even if you delete it later. Move
            passwords into a secrets.py file and Snakie leaves it out.
          </p>
        )}
        {code && (
          <p className="ghp-note">
            On GitHub, type <b className="ghp-devcode">{code.userCode}</b> at{' '}
            {code.verificationUri.replace(/^https:\/\//, '')}.
          </p>
        )}
        {error && (
          <p className="newproj__error" role="alert">
            {error}
          </p>
        )}
        <div className="ghp__foot">
          <span className="ghp__hint" role="status">
            {busy === 'publishing' ? (
              progress && progress[0] < progress[1] ? (
                `Sending ${progress[0] + 1} of ${progress[1]} files…`
              ) : (
                'Talking to GitHub…'
              )
            ) : step === 'connect' || step === 'kevsrobots' ? (
              <button type="button" className="ghp-link" onClick={() => void signIn('github')}>
                Use GitHub on this computer only
              </button>
            ) : null}
          </span>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              if (!busy) onClose()
            }}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" aria-busy={!!busy || undefined}>
            {busy === 'signing-in'
              ? 'Signing in…'
              : busy === 'publishing'
                ? 'Publishing…'
                : step === 'kevsrobots'
                  ? 'Sign in with kevsrobots'
                  : risky.length
                    ? 'Publish anyway'
                    : step === 'connect'
                      ? 'Connect GitHub and publish'
                      : gh?.signedIn
                        ? 'Publish'
                        : 'Sign in and publish'}
          </button>
        </div>
      </form>
    </Overlay>
  )
}
