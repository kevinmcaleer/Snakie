/**
 * The Learn panel's "For teachers" card (#1422) and pupils' "Open a course from
 * a zip" (#1428).
 *
 * Until the teacher role exists (first-run epic) the card shows to everyone,
 * at the foot of the course list; it opens the builder.
 */
import { useState } from 'react'
import { useCourseBuilder, docFromBundled, courseFromDoc } from '../store/course-builder'
import { useTutorials } from '../store/tutorials'
import { newCourse, NotACourseError, pupilCopy, slugify } from '../../../shared/course-doc'
import { courseFromZip } from '../../../shared/course-zip'
import { fileBytes, pickFile } from '../lib/course-actions'
import { MenuItem, PopMenu } from './CourseBuilderPanel'
import { ICopy, IHat, IPlus, IZip } from './course-icons'
import './CourseBuilder.css'

export async function readCourseZip(): Promise<ReturnType<typeof courseFromZip> | { error: string } | null> {
  const f = await pickFile('.zip,application/zip')
  if (!f) return null
  try {
    return courseFromZip(await fileBytes(f))
  } catch (e) {
    return { error: e instanceof NotACourseError ? e.message : 'That zip couldn’t be opened.' }
  }
}

export function TeacherCoursesCard(): JSX.Element {
  const b = useCourseBuilder()
  const t = useTutorials()
  const [copyMenu, setCopyMenu] = useState<DOMRect | null>(null)
  const [error, setError] = useState<string | null>(null)
  return (
    <section className="cb-entry" aria-label="For teachers">
      <p className="cb-entry__cap">For teachers</p>
      {b.courses.map((c) => (
        <button type="button" key={c.id} className="cb-entry__mine" onClick={() => b.openCourse(c.id)}>
          <IHat />
          <div>
            <b>{c.title}</b>
            <small>
              {c.lessons.length === 1 ? '1 lesson' : `${c.lessons.length} lessons`}
              {c.pupilsSee === 'flag' ? ` · pupils up to lesson ${c.current}` : ''}
            </small>
          </div>
        </button>
      ))}
      <button type="button" className="cb-btn cb-btn--go" onClick={() => b.addCourse(newCourse())}>
        <IPlus />
        Make a course
      </button>
      <button type="button" className="cb-btn" onClick={(e) => setCopyMenu(e.currentTarget.getBoundingClientRect())}>
        <ICopy />
        Copy a course to change it
      </button>
      <button
        type="button"
        className="cb-btn"
        onClick={async () => {
          setError(null)
          const r = await readCourseZip()
          if (!r) return
          if ('error' in r) setError(r.error)
          else b.addCourse(r)
        }}
      >
        <IZip />
        Edit a course from a zip
      </button>
      {error && <p className="cb-entry__err" role="alert">{error}</p>}
      {copyMenu && (
        <PopMenu anchor={copyMenu} onClose={() => setCopyMenu(null)} width={300}>
          {t.courses.map((c) => (
            <MenuItem
              key={c.id}
              icon={<ICopy />}
              title={c.title}
              hint={`${c.lessons.length} lessons`}
              onClick={() => {
                setCopyMenu(null)
                b.addCourse(docFromBundled(c))
              }}
            />
          ))}
        </PopMenu>
      )}
    </section>
  )
}

/** For pupils: open a course zip the teacher shared (SharePoint, a shared drive). */
export function OpenCourseZipButton(): JSX.Element {
  const t = useTutorials()
  const [error, setError] = useState<string | null>(null)
  return (
    <div style={{ margin: '0 0 14px' }}>
      <button
        type="button"
        className="cb-btn"
        style={{ width: '100%' }}
        onClick={async () => {
          setError(null)
          const r = await readCourseZip()
          if (!r) return
          if ('error' in r) return setError(r.error)
          // Whatever zip it is, pupils only ever get the pupil copy.
          const pupil = pupilCopy(r)
          if (!pupil.lessons.length) return setError('This course has no lessons pupils can open yet. Ask your teacher for a new zip.')
          t.setTeacher(false)
          t.openCourse(courseFromDoc(pupil, slugify(r.title) || 'course'))
        }}
      >
        <IZip />
        Open a course from a zip
      </button>
      {error && <p className="cb-entry__err" role="alert">{error}</p>}
    </div>
  )
}
