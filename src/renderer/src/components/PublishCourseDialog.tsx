/**
 * PUBLISH A COURSE (#1427, #1428; epic #1421): one link and a QR code, or a zip.
 * =============================================================================
 *
 * Three places a course can live, all giving pupils the same PUPIL copy (no
 * teacher notes, answers, hidden lessons or lessons past the flag):
 *   - kevsrobots.com (recommended): the teacher signs in here and only here;
 *     the link is short (kevsrobots.com/c/CODE) and stays the same on every
 *     republish. Needs the kevsrobots course API; until it is live the dialog
 *     says so and offers the zip.
 *   - GitHub: upload the pupil zip to a repository, paste its link, get a class
 *     link and QR that open it in the web app.
 *   - A zip, for SharePoint or a shared drive; pupils open it from Learn.
 * Pupils never need an account in any of them.
 */
import { useEffect, useMemo, useState } from 'react'
import { useCourseBuilder } from '../store/course-builder'
import { pupilCopy, visibleLessonIndexes } from '../../../shared/course-doc'
import { courseZipName, zipCourse } from '../../../shared/course-zip'
import { COURSE_HOSTING_NOT_READY } from '../../../shared/kevsrobots-account'
import { courseLinkForZip, downloadBytes, qrPng, qrSvg, rawGithubUrl } from '../lib/course-actions'
import { IClose, ICopy, IDown, IDownload, IGithub, IKr, ILock, IProjector, ISend, ITick, IZip } from './course-icons'
import './CourseBuilder.css'

type Host = 'kevsrobots' | 'github' | 'zip'
type Phase =
  | { kind: 'choose' }
  | { kind: 'working'; text: string }
  | { kind: 'error'; text: string; notReady?: boolean }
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
  const [host, setHost] = useState<Host>(doc?.published?.host === 'link' ? 'github' : 'kevsrobots')
  const [phase, setPhase] = useState<Phase>(() =>
    doc?.published && !(doc.changes ?? 0) ? { kind: 'done', url: doc.published.url, again: false } : { kind: 'choose' }
  )
  const [zipLink, setZipLink] = useState('')
  // Open at this week's lesson: the last one pupils can see.
  const [startAt, setStartAt] = useState(() => (doc ? Math.max(1, visibleLessonIndexes(doc).length) : 1))
  const [projector, setProjector] = useState(false)
  const [copied, setCopied] = useState(false)
  if (!doc) return null

  const pupil = pupilCopy(doc)
  const visible = visibleLessonIndexes(doc)
  const hiddenCount = doc.lessons.filter((l) => l.hidden).length
  const later = doc.lessons.length - visible.length - hiddenCount
  const pupilZip = (): Uint8Array => zipCourse(pupil, { pupil: true })
  const downloadPupilZip = (): void => downloadBytes(pupilZip(), courseZipName(doc, true))
  const markPublished = (published: NonNullable<typeof doc.published>): void =>
    b.update((d) => ({ ...d, published, changes: 0 }), { quiet: true })

  const publishKevsrobots = async (): Promise<void> => {
    const api = window.api.kevsrobots
    setPhase({ kind: 'working', text: 'Checking your kevsrobots account…' })
    let status = await api.status()
    if (!status.signedIn) {
      setPhase({ kind: 'working', text: 'Sign in with kevsrobots in the window that opened…' })
      const res = await api.signIn()
      if (!res.ok) return setPhase({ kind: 'error', text: res.error })
      status = res.value
    }
    if (!api.publishCourse) return setPhase({ kind: 'error', text: 'Update Snakie to publish courses to kevsrobots.com.' })
    setPhase({ kind: 'working', text: 'Publishing…' })
    const res = await api.publishCourse({ code: doc.published?.code ?? null, title: doc.title, zip: pupilZip() })
    if (!res.ok) return setPhase({ kind: 'error', text: res.error, notReady: res.error === COURSE_HOSTING_NOT_READY })
    const again = !!doc.published?.code && doc.published.code === res.value.code
    markPublished({ host: 'kevsrobots', url: res.value.url, code: res.value.code, at: Date.now() })
    setPhase({ kind: 'done', url: res.value.url, again })
  }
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
  const go = (): void => {
    if (phase.kind === 'working') return // already on its way
    if (host === 'kevsrobots') void publishKevsrobots()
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
            {phase.again ? 'Published. Same link as last time.' : doc.changes ? 'Published.' : 'Your class link'}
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
        </div>
      </div>
    )
    foot = (
      <>
        <span className="cb-grow">
          {doc.pupilsSee === 'flag' ? 'Move the flag and publish again to open the next lesson. The link stays the same.' : 'Publish again after changes. The link stays the same.'}
        </span>
        <button type="button" className="cb-btn" onClick={() => setPhase({ kind: 'choose' })}>
          Publish again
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
          {hostCard('kevsrobots', <IKr />, 'kevsrobots.com', 'Free. You sign in with a kevsrobots account, only for publishing. A short link pupils can type.', true)}
          {hostCard('github', <IGithub />, 'GitHub', 'Your own repository. Upload the pupil zip there and paste its link here for a class link and QR code.')}
          {hostCard('zip', <IZip />, 'Download a zip', 'For SharePoint or a shared drive. Pupils open it from Learn, no internet needed.')}
        </div>
        {host === 'github' && (
          <div className="cb-note">
            <p>1. <button type="button" className="cb-btn" onClick={downloadPupilZip}><IDownload />Download the pupil zip</button></p>
            <p>2. In your GitHub repository, choose <b>Add file</b>, then <b>Upload files</b>, and drop the zip in. Use the same name each time to keep the same link.</p>
            <p>3. Open the zip on GitHub and paste its address here:</p>
            <input className="cb-input" placeholder="https://github.com/you/your-repo/blob/main/course.zip" value={zipLink} onChange={(e) => setZipLink(e.target.value)} aria-label="Link to the zip on GitHub" />
          </div>
        )}
        {summary}
        {phase.kind === 'working' && <p className="cb-hint" role="status">{phase.text}</p>}
        {phase.kind === 'error' && (
          <div className="cb-note" role="alert">
            <p>
              <b>{phase.text}</b>
            </p>
            {phase.notReady ? (
              <>
                <p>Course hosting on kevsrobots.com is still being switched on. Meanwhile, download the zip for SharePoint or a shared drive, or use GitHub.</p>
                <p>
                  <button type="button" className="cb-btn cb-btn--go" onClick={() => { downloadPupilZip(); setPhase({ kind: 'zip-done' }) }}>
                    <IZip />
                    Download the zip
                  </button>{' '}
                  <button type="button" className="cb-btn" onClick={() => { setHost('github'); setPhase({ kind: 'choose' }) }}>
                    <IGithub />
                    Use GitHub
                  </button>
                </p>
              </>
            ) : null}
          </div>
        )}
      </>
    )
    foot = (
      <>
        <span className="cb-grow">{host === 'zip' ? 'Download again after changes.' : 'Same link every time you publish.'}</span>
        <button type="button" className="cb-btn cb-btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="cb-btn cb-btn--go" onClick={go}>
          {host === 'zip' ? <IZip /> : <ISend />}
          {host === 'kevsrobots' ? (doc.published?.host === 'kevsrobots' ? 'Publish changes' : 'Publish') : host === 'github' ? 'Get the class link' : 'Download zip'}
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
            <h2 id="cb-pub-h">{phase.kind === 'done' ? `${doc.title} is live` : `Publish ${doc.title}`}</h2>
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
