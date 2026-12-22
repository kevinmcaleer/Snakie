/**
 * PUBLISH A COURSE (#1427, #1428; epic #1421): one link and a QR code, or a zip.
 * =============================================================================
 *
 * Two places a course can live, both giving pupils the same PUPIL copy (no
 * teacher notes, answers, hidden lessons or lessons past the flag):
 *   - GitHub (recommended): with GitHub sign-in set up (#1562), Snakie puts the
 *     pupil zip in the teacher's own `snakie-courses` repository and keeps it
 *     up to date; otherwise upload it by hand and paste its link. Either way a
 *     class link and QR open it in the web app. Snakie hosts
 *     nothing: the zip's own address is the course's identity, so the same
 *     link keeps working after a re-upload under the same name.
 *   - A zip, for SharePoint or a shared drive; pupils open it from Learn.
 * Pupils never need an account in either.
 */
import { useEffect, useMemo, useState } from 'react'
import { useCourseBuilder } from '../store/course-builder'
import { pupilCopy, slugify, visibleLessonIndexes } from '../../../shared/course-doc'
import { COURSES_REPO, type GhDeviceCode, type GhStatus } from '../../../shared/github-account'
import { courseZipName, zipCourse } from '../../../shared/course-zip'
import { courseLinkForZip, downloadBytes, qrPng, qrSvg, rawGithubUrl } from '../lib/course-actions'
import { IClose, ICopy, IDown, IDownload, IGithub, ILock, IProjector, ISend, ITick, IZip } from './course-icons'
import { githubStep, signInToGithub, type GithubStep } from '../lib/github-sign-in'
import { GithubSaveOffer } from './GithubSaveOffer'
import { announceAccountChange } from './SuiteBar'
import './CourseBuilder.css'

type Host = 'github' | 'zip'
type Phase =
  | { kind: 'choose' }
  | { kind: 'error'; text: string }
  | { kind: 'zip-done' }
  | { kind: 'done'; url: string; again: boolean }

/** The class link with an optional starting lesson (1-based, among what pupils see). */
export function withLesson(url: string, lesson: number): string {
  if (lesson <= 1) return url
  return `${url}${url.includes('?') ? '&' : '?'}lesson=${lesson}`
}

export function ProjectorView({ url, course, lesson, onClose }: { url: string; course: string; lesson?: string; onClose: () => void }): JSX.Element {
  const svg = useMemo(() => qrSvg(url), [url])
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    document.documentElement.requestFullscreen?.().catch(() => undefined)
    return () => {
      window.removeEventListener('keydown', key)
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined)
    }
  }, [onClose])
  const shown = url.replace(/^https?:\/\/(www\.)?/, '')
  return (
    <div className="cb-proj" role="dialog" aria-modal="true" aria-label="Class link for the projector">
      <button type="button" className="cb-btn cb-btn--ghost cb-proj__x" onClick={onClose}>
        <IClose />
        Close (Esc)
      </button>
      <p className="cb-proj__course">{course}</p>
      {lesson && <p className="cb-proj__lesson">{lesson}</p>}
      <div className="cb-qr" dangerouslySetInnerHTML={{ __html: svg }} />
      {shown.length <= 40 && <div className="cb-proj__link">{shown}</div>}
      <p className="cb-proj__hint">Scan with a tablet{shown.length <= 40 ? ', or type the link into Chrome or Edge' : ''}</p>
    </div>
  )
}

export function PublishCourseDialog({ onClose }: { onClose: () => void }): JSX.Element | null {
  const b = useCourseBuilder()
  const doc = b.open
  const [host, setHost] = useState<Host>('github')
  const [phase, setPhase] = useState<Phase>(() =>
    doc?.published && !(doc.changes ?? 0) ? { kind: 'done', url: doc.published.url, again: false } : { kind: 'choose' }
  )
  const [zipLink, setZipLink] = useState('')
  // Open at this week's lesson: the last one pupils can see.
  const [startAt, setStartAt] = useState(() => (doc ? Math.max(1, visibleLessonIndexes(doc).length) : 1))
  const [projector, setProjector] = useState(false)
  const [copied, setCopied] = useState(false)
  // GitHub sign-in (#1562, the same one as "Help finish this part"): when it is
  // set up, Snakie keeps the course in the teacher's snakie-courses repository.
  const [gh, setGh] = useState<GhStatus | null>(null)
  const [byHand, setByHand] = useState(false)
  const [busy, setBusy] = useState<null | 'signing-in' | 'sharing'>(null)
  const [code, setCode] = useState<GhDeviceCode | null>(null)
  const [viaGithub, setViaGithub] = useState(false)
  useEffect(() => {
    let live = true
    void window.api?.github
      ?.status()
      .then((st) => live && setGh(st))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  if (!doc) return null
  const auto = host === 'github' && !!gh?.available && !byHand
  const step = githubStep(gh)

  const pupil = pupilCopy(doc)
  const visible = visibleLessonIndexes(doc)
  const hiddenCount = doc.lessons.filter((l) => l.hidden).length
  const later = doc.lessons.length - visible.length - hiddenCount
  const pupilZip = (): Uint8Array => zipCourse(pupil, { pupil: true })
  const downloadPupilZip = (): void => downloadBytes(pupilZip(), courseZipName(doc, true))
  const markPublished = (published: NonNullable<typeof doc.published>): void =>
    b.update((d) => ({ ...d, published, changes: 0 }), { quiet: true })

  const publishGithub = (): void => {
    const raw = rawGithubUrl(zipLink)
    if (!/^https:\/\/(raw\.githubusercontent\.com|gist\.githubusercontent\.com)\//.test(raw))
      return setPhase({
        kind: 'error',
        text: 'Paste the link to the zip on GitHub. Open the zip in your repository and copy the address bar, or use its Raw button.'
      })
    const url = courseLinkForZip(raw)
    const again = doc.published?.url === url
    markPublished({ host: 'link', url, at: Date.now() })
    setPhase({ kind: 'done', url, again })
  }
  /** The zip's name in snakie-courses: the one it was shared under before, so the link stays. */
  const shareSlug = (): string => {
    const prev = doc.published?.url
      ? /snakie-courses\/[^/]+\/([^/?&#]+)\.zip/.exec(decodeURIComponent(doc.published.url))
      : null
    return prev?.[1] ?? (slugify(doc.title) || doc.id)
  }
  const signIn = async (how: Exclude<GithubStep, 'ready'>): Promise<void> => {
    setBusy('signing-in')
    setGh(await signInToGithub(how, setCode))
    if (how !== 'github') announceAccountChange()
  }
  const shareViaGithub = async (only?: 'github'): Promise<void> => {
    const api = window.api?.github
    if (!api || busy) return
    setPhase({ kind: 'choose' })
    try {
      if (step !== 'ready') await signIn(only ?? step)
      // That sign-in may have brought GitHub with it: show who it goes to first.
      if (only || step === 'kevsrobots') return
      setBusy('sharing')
      const res = await api.shareCourse({ slug: shareSlug(), title: doc.title, zip: pupilZip() })
      if (!res.ok) {
        if (res.signedOut) setGh(await api.status())
        throw new Error(res.error)
      }
      const url = courseLinkForZip(res.value.rawUrl)
      const again = doc.published?.url === url
      markPublished({ host: 'link', url, at: Date.now() })
      setViaGithub(true)
      setPhase({ kind: 'done', url, again })
    } catch (err) {
      setCode(null)
      setPhase({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(null)
    }
  }
  const go = (): void => {
    if (auto) void shareViaGithub()
    else if (host === 'github') publishGithub()
    else {
      downloadPupilZip()
      setPhase({ kind: 'zip-done' })
    }
  }

  const hostCard = (id: Host, icon: JSX.Element, title: string, text: string, rec = false): JSX.Element => (
    <button type="button" role="radio" aria-checked={host === id} className={`cb-host${host === id ? ' is-on' : ''}`} onClick={() => setHost(id)}>
      <span className={`cb-radio${host === id ? ' is-on' : ''}`} />
      <div>
        <b>
          {icon}
          {title}
          {rec && <span className="cb-rec">Recommended</span>}
        </b>
        <p>{text}</p>
      </div>
    </button>
  )

  const summary = (
    <div className="cb-summary">
      <b>What pupils get</b>
      <ul>
        <li className="is-yes">
          <ITick />
          <span>
            {visible.length === 0
              ? 'No lessons yet. Move the green flag down, or show a hidden lesson, so pupils have something to open.'
              : `${visible.length === 1 ? '1 lesson' : `${visible.length} lessons`}, with their starter code and quizzes`}
          </span>
        </li>
        <li className="is-no">
          <ILock />
          <span>
            Not your teacher notes or answer code
            {hiddenCount ? `, the ${hiddenCount === 1 ? 'hidden lesson' : `${hiddenCount} hidden lessons`}` : ''}
            {later > 0 ? `, or ${later === 1 ? 'the lesson' : `the ${later} lessons`} after the flag` : ''}
          </span>
        </li>
      </ul>
    </div>
  )

  let body: JSX.Element
  let foot: JSX.Element
  if (phase.kind === 'done') {
    const url = withLesson(phase.url, startAt)
    const svg = qrSvg(url)
    const shown = url.replace(/^https?:\/\/(www\.)?/, '')
    body = (
      <div className="cb-pub">
        <div className="cb-qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <div>
          <div className="cb-pub__ok">
            <ITick />
            {phase.again ? 'Shared. Same link as last time.' : doc.changes ? 'Shared.' : 'Your class link'}
          </div>
          <div className="cb-link">
            <b title={url}>{shown}</b>
            <button
              type="button"
              className="cb-btn cb-btn--go"
              onClick={() => {
                void navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false))
              }}
            >
              {copied ? <ITick /> : <ICopy />}
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          <p className="cb-hint" style={{ margin: 0 }}>
            Paste it into Google Classroom or Teams, or put the QR code on the board. Pupils need no account.
          </p>
          <div className="cb-pub__opts">
            <label htmlFor="cb-start">Open at</label>
            <span className="cb-tool__sel">
              <select id="cb-start" value={startAt} onChange={(e) => setStartAt(Number(e.target.value))} style={{ font: 'inherit', color: 'inherit', background: 'none', border: 0 }}>
                {pupil.lessons.map((l, i) => (
                  <option key={l.id} value={i + 1}>
                    Lesson {i + 1} · {l.title}
                  </option>
                ))}
              </select>
              <IDown />
            </span>
          </div>
          <div className="cb-pub__acts">
            <button type="button" className="cb-btn" onClick={() => setProjector(true)}>
              <IProjector />
              Show on the projector
            </button>
            <button type="button" className="cb-btn" onClick={() => void qrPng(url).then((png) => downloadBytes(png, `${courseZipName(doc, true).replace(/\.zip$/, '')}-qr.png`, 'image/png'))}>
              <IDownload />
              Save QR code
            </button>
            <button type="button" className="cb-btn" onClick={downloadPupilZip}>
              <IZip />
              Download zip too
            </button>
          </div>
          {viaGithub && <GithubSaveOffer status={gh} />}
        </div>
      </div>
    )
    foot = (
      <>
        <span className="cb-grow">
          {doc.pupilsSee === 'flag' ? 'Move the flag and share again to open the next lesson. The link stays the same.' : 'Share again after changes. The link stays the same.'}
          {viaGithub ? ' Changes reach pupils within about five minutes.' : ''}
        </span>
        <button type="button" className="cb-btn" onClick={() => setPhase({ kind: 'choose' })}>
          Share again
        </button>
        <button type="button" className="cb-btn cb-btn--go" onClick={onClose}>
          Done
        </button>
      </>
    )
  } else if (phase.kind === 'zip-done') {
    body = (
      <div className="cb-note">
        <p>
          <b>{courseZipName(doc, true)}</b> is in your downloads.
        </p>
        <p>Put it on SharePoint, Google Drive or a shared drive. Pupils open Snakie, go to Learn and press <b>Open a course from a zip</b>. No internet is needed once they have the file.</p>
        <p>After changes, download it again and replace the old file.</p>
      </div>
    )
    foot = (
      <>
        <span className="cb-grow" />
        <button type="button" className="cb-btn cb-btn--go" onClick={onClose}>
          Done
        </button>
      </>
    )
  } else {
    body = (
      <>
        <p style={{ margin: '0 0 12px', color: 'var(--txt2)' }}>Pick where the course lives. You get one link and a QR code. Pupils need no account.</p>
        <div role="radiogroup" aria-label="Where the course lives">
          {hostCard(
            'github',
            <IGithub />,
            'GitHub',
            gh?.available
              ? 'Free, in your own GitHub account. Snakie keeps the course there and gives you a class link and QR code.'
              : 'Free, in your own repository. Upload the pupil zip there and paste its link here for a class link and QR code.',
            true
          )}
          {hostCard('zip', <IZip />, 'Download a zip', 'For SharePoint or a shared drive. Pupils open it from Learn, no internet needed.')}
        </div>
        {auto && (
          <div className="cb-note">
            <p>
              Snakie keeps the course in a <b>{COURSES_REPO}</b> repository in your GitHub account
              {gh?.user ? <> (<b>{gh.user.login}</b>)</> : ''} and updates it for you. Free, and the link never changes.
            </p>
            {step === 'github' && <p>The first time, you sign in to GitHub once.</p>}
            {step === 'connect' && (
              <p>You connect GitHub once. It’s saved to your kevsrobots account, so you won’t be asked again on any computer.</p>
            )}
            {step === 'kevsrobots' && (
              <p>If your kevsrobots account has GitHub connected, that one sign-in is enough. If not, you connect it on the way.</p>
            )}
            {(step === 'connect' || step === 'kevsrobots') && (
              <p>
                <button type="button" className="cb-btn cb-btn--ghost" onClick={() => void shareViaGithub('github')}>
                  Use GitHub on this computer only
                </button>
              </p>
            )}
            <p>
              <button type="button" className="cb-btn cb-btn--ghost" onClick={() => setByHand(true)}>
                Upload it to GitHub yourself instead
              </button>
            </p>
          </div>
        )}
        {code && (
          <div className="cb-note" role="status">
            <p>
              Type this code on the GitHub page that just opened: <b className="cb-ghcode">{code.userCode}</b>
            </p>
            <p>
              <button type="button" className="cb-btn cb-btn--ghost" onClick={() => window.open(code.verificationUri, '_blank', 'noopener')}>
                Open the page again
              </button>
            </p>
          </div>
        )}
        {busy === 'signing-in' && !code && <p className="cb-hint">Finish signing in in the window that opened…</p>}
        {busy === 'sharing' && <p className="cb-hint">Putting the course on GitHub…</p>}
        {host === 'github' && !auto && (
          <div className="cb-note">
            <p>1. <button type="button" className="cb-btn" onClick={downloadPupilZip}><IDownload />Download the pupil zip</button></p>
            <p>2. In your GitHub repository, choose <b>Add file</b>, then <b>Upload files</b>, and drop the zip in. Use the same name each time to keep the same link.</p>
            <p>3. Open the zip on GitHub and paste its address here:</p>
            <input className="cb-input" placeholder="https://github.com/you/your-repo/blob/main/course.zip" value={zipLink} onChange={(e) => setZipLink(e.target.value)} aria-label="Link to the zip on GitHub" />
          </div>
        )}
        {summary}
        {phase.kind === 'error' && (
          <div className="cb-note" role="alert">
            <p>
              <b>{phase.text}</b>
            </p>
          </div>
        )}
      </>
    )
    foot = (
      <>
        <span className="cb-grow">
          {host === 'zip' ? 'Download again after changes.' : auto ? 'Share again after changes: same link.' : 'Upload with the same name to keep the same link.'}
        </span>
        <button type="button" className="cb-btn cb-btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="cb-btn cb-btn--go" onClick={go}>
          {host === 'zip' ? <IZip /> : <ISend />}
          {host === 'zip'
            ? 'Download zip'
            : !auto
              ? 'Get the class link'
              : busy
                ? 'Sharing…'
                : step === 'ready'
                  ? 'Share with class'
                  : step === 'connect'
                    ? 'Connect GitHub and share'
                    : step === 'kevsrobots'
                      ? 'Sign in with kevsrobots'
                      : 'Sign in with GitHub and share'}
        </button>
      </>
    )
  }

  const lessonTitle = pupil.lessons[startAt - 1]
  return (
    <>
      <div className="cb-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className={`cb-modal${phase.kind === 'done' ? ' cb-modal--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="cb-pub-h" onKeyDown={(e) => e.key === 'Escape' && !projector && onClose()}>
          <div className="cb-modal__head">
            <h2 id="cb-pub-h">{phase.kind === 'done' ? `${doc.title} is live` : `Share ${doc.title} with your class`}</h2>
            <button type="button" className="cb-icon" aria-label="Close" onClick={onClose}>
              <IClose />
            </button>
          </div>
          <div className="cb-modal__body">{body}</div>
          <div className="cb-modal__foot">{foot}</div>
        </div>
      </div>
      {projector && phase.kind === 'done' && (
        <ProjectorView
          url={withLesson(phase.url, startAt)}
          course={doc.title}
          lesson={lessonTitle ? `Lesson ${startAt} · ${lessonTitle.title}` : undefined}
          onClose={() => setProjector(false)}
        />
      )}
    </>
  )
}
