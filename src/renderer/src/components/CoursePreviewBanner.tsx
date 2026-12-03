/**
 * PREVIEW AS PUPIL (#1424, epic #1421).
 * =============================================================================
 *
 * Opens the course in the real lessons panel exactly as a pupil gets it (the
 * pupil copy: no hidden lessons, nothing past the flag, no teacher notes or
 * answers) with the teacher view turned off, and shows a calm banner above the
 * toolbar with one button back to the builder, at the lesson you left.
 */
import { useCallback, useEffect } from 'react'
import { useCourseBuilder, courseFromDoc } from '../store/course-builder'
import { useTutorials } from '../store/tutorials'
import { pupilCopy, slugify, visibleLessonIndexes } from '../../../shared/course-doc'
import { openLearnPanel } from '../lib/course-actions'
import { useWorkspace } from '../store/workspace'
import './CourseBuilder.css'

let teacherBefore: boolean | null = null

/** The preview's course id: the course's name, so the code tab reads `pico-robots-03.py`. */
export const previewCourseId = (title: string): string => slugify(title)

export function useCoursePreview(): {
  start: () => 'ok' | 'nothing-visible'
  end: () => void
} {
  const b = useCourseBuilder()
  const t = useTutorials()
  const ws = useWorkspace()
  const start = useCallback((): 'ok' | 'nothing-visible' => {
    const doc = b.open
    if (!doc) return 'nothing-visible'
    const pupil = pupilCopy(doc)
    if (!pupil.lessons.length) return 'nothing-visible'
    // Open at the lesson you're editing, if pupils can see it.
    const visible = visibleLessonIndexes(doc)
    const at = Math.max(0, visible.indexOf(b.lessonIndex))
    if (teacherBefore === null) teacherBefore = t.teacher
    t.setTeacher(false)
    t.openCourse(courseFromDoc(pupil, previewCourseId(doc.title)), at)
    b.setPreviewing(true)
    openLearnPanel()
    return 'ok'
  }, [b, t])
  const end = useCallback(() => {
    // The preview opened each lesson's starter code as an unsaved tab
    // (`<course>-01.py`, …). Close the ones nobody changed, so they don't stay
    // behind in the builder and show up in "Use <file>" on the starter buttons.
    let closed = false
    if (b.open) {
      const prefix = `${previewCourseId(b.open.title)}-`
      for (const f of ws.openFiles)
        if (!f.path && !f.dirty && f.name.startsWith(prefix) && /-\d{2,}\.py$/.test(f.name)) {
          ws.closeFile(f.id)
          closed = true
        }
    }
    if (teacherBefore !== null) t.setTeacher(teacherBefore)
    teacherBefore = null
    t.close()
    b.setPreviewing(false)
    b.setTabFocused(true)
    // Closing the active tab moves the editor to another file, and a file
    // coming to the front steps away from the lesson tab (EditorArea). Bring
    // the lesson back to the front once that has happened.
    if (closed) window.setTimeout(() => b.setTabFocused(true), 50)
    openLearnPanel()
  }, [b, t, ws])
  return { start, end }
}

export function CoursePreviewBanner(): JSX.Element | null {
  const b = useCourseBuilder()
  const t = useTutorials()
  const { end } = useCoursePreview()
  const previewing = b.previewing && !!b.open
  const n = b.open ? visibleLessonIndexes(b.open).length : 0
  // Closing the course from the lessons panel also ends the preview.
  useEffect(() => {
    if (b.previewing && !t.course) end()
  }, [b.previewing, t.course, end])
  if (!previewing) return null
  return (
    <div className="cb-banner" role="status">
      <b>Previewing as a pupil</b>
      <span>
        {n === 1 ? 'Lesson 1 is visible.' : `${n} lessons are visible.`} Teacher notes and answers are left out.
      </span>
      <button type="button" className="cb-btn cb-btn--go" onClick={end}>
        Back to the builder
      </button>
    </div>
  )
}
