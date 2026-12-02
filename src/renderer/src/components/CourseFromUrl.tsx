/**
 * CLASS LINKS (#1427, epic #1421): `?course=` opens a published course.
 * =============================================================================
 *
 *   ?course=https://…/x.zip   a course zip on GitHub (raw, blob or gist)
 *   &lesson=N                 start at lesson N (1-based)
 *
 * Pupils need no account: the zip is fetched as a static file. Whatever comes
 * back, pupils only ever get the pupil copy (no teacher notes or answers). A
 * link that fails says why in a small notice and leaves the app usable.
 */
import { useEffect, useState } from 'react'
import { useTutorials } from '../store/tutorials'
import { courseFromDoc } from '../store/course-builder'
import { NotACourseError, pupilCopy, slugify } from '../../../shared/course-doc'
import { courseFromZip } from '../../../shared/course-zip'
import { courseZipSource, openLearnPanel } from '../lib/course-actions'
import { switchAiOffForClass } from '../lib/ai-access'
import './CourseBuilder.css'

export function CourseFromUrl(): JSX.Element | null {
  const t = useTutorials()
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const raw = q.get('course')
    if (!raw) return
    const src = courseZipSource(raw)
    if (!src) {
      setNotice('This class link points somewhere Snakie can’t open a course from. Ask your teacher for a new link.')
      return
    }
    const lesson = Math.max(1, Number(q.get('lesson')) || 1) - 1
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(src.url)
        if (!res.ok) throw new Error(res.status === 404 ? 'This course isn’t there any more. Ask your teacher for the new link.' : `The course didn’t load (the server said ${res.status}). Try again in a moment.`)
        const doc = courseFromZip(new Uint8Array(await res.arrayBuffer()))
        const pupil = pupilCopy(doc)
        if (cancelled) return
        if (!pupil.lessons.length) throw new Error('This course has no lessons open yet. Your teacher will open them soon.')
        t.setTeacher(false)
        // A teacher who switched AI off (#1410): off for the rest of this tab,
        // even after the lesson is closed.
        if (pupil.ai === 'off') switchAiOffForClass()
        t.openCourse(courseFromDoc(pupil, slugify(pupil.title) || src.id), Math.min(lesson, pupil.lessons.length - 1))
        openLearnPanel()
      } catch (e) {
        if (cancelled) return
        setNotice(
          e instanceof NotACourseError
            ? e.message
            : e instanceof TypeError
              ? 'The course couldn’t be fetched. Check you’re online, or ask your teacher to check the link.'
              : (e as Error).message
        )
      }
    })()
    return () => {
      cancelled = true
    }
    // Once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!notice) return null
  return (
    <div className="cb-toast" role="alert" style={{ position: 'fixed', left: 16, right: 'auto', bottom: 48, maxWidth: 480, zIndex: 400 }}>
      <span>{notice}</span>
      <button type="button" className="cb-icon" aria-label="Dismiss" onClick={() => setNotice(null)}>
        ×
      </button>
    </div>
  )
}
