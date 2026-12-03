/**
 * TUTORIAL panel (#479) — the Learn view in the left sidebar.
 * =============================================================================
 *
 * The lesson side of Learn, docked in the activity-bar "Learn" view. The course
 * gallery and a course's splash moved to the full-screen {@link LearnPage}
 * (#1560), which AppShell shows over the workspace whenever Learn is open and
 * no lesson is; starting a lesson folds Learn back into this panel:
 *   - a course, lesson  → the LESSON, one step at a time ({@link LessonView}, #1416)
 *   - the course builder (#1422)
 * This panel also keeps the address bar in step with the lesson (#483).
 *
 * Seeding the starter code moved to {@link LessonSeeder}, mounted in the shell,
 * so it also happens when a phone reads the lesson in the bottom sheet.
 */
import { useEffect, useRef } from 'react'
import { useTutorials } from '../store/tutorials'
import { formatCourseLink, parseCourseLink, resolveLessonIndex } from '../lib/course-link'
import { LessonView } from './LessonView'
import { CourseBuilderPanel } from './CourseBuilderPanel'
import { useCourseBuilder } from '../store/course-builder'
import { openLearnPanel } from '../lib/course-actions'
import './Tutorials.css'
import './LearnPage.css'

export function TutorialPanel(): JSX.Element {
  const { courses, course, lessonIndex, openCourse } = useTutorials()
  const builder = useCourseBuilder()

  // Keep the URL in step with where the user is, so the address bar is always a
  // shareable entry point (#483). `replaceState` — a lesson step is not a
  // navigation, and filling the back button with them would trap the user.
  // A course link in the address on load is still waiting to be opened: don't
  // wipe it before the restore below has read it (this effect runs first, while
  // `course` is still null, which used to strip `#/learn/…` from class links).
  const linkPending = useRef(typeof window !== 'undefined' && !!parseCourseLink(window.location.hash))
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return
    if (linkPending.current) {
      if (!course) return
      linkPending.current = false
    }
    const hash = course ? formatCourseLink(course.id, lessonIndex >= 0 ? lessonIndex : null) : ''
    if (!hash && !window.location.hash.startsWith('#/learn/')) return
    if (window.location.hash === hash) return
    window.history.replaceState(null, '', hash || window.location.pathname + window.location.search)
  }, [course, lessonIndex])

  // Restore a course from the URL on load, and follow back/forward. Unknown ids
  // are IGNORED rather than surfaced as an error: a stale link should leave the
  // gallery usable, which is the issue's "failure paths leave the editor usable".
  useEffect(() => {
    const apply = (): void => {
      const link = parseCourseLink(window.location.hash)
      if (!link) return
      const found = courses.find((c) => c.id === link.courseId)
      if (!found) {
        linkPending.current = false
        return
      }
      // Open straight at the lesson: `goto` reads the course from the last
      // render, which is still the old one (null on load), so it did nothing.
      const idx = resolveLessonIndex(link, found.lessons.length)
      openCourse(found, idx ?? undefined)
    }
    apply()
    window.addEventListener('hashchange', apply)
    return () => window.removeEventListener('hashchange', apply)
    // Courses are loaded once; re-running on every store identity change would
    // yank the user back to the URL's lesson after they clicked Next.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courses])

  // ── The course builder (#1422), unless previewing as a pupil ─────────────
  // Full screen it is a page over the workspace (#1561); folded, it is here.
  if (builder.open && !builder.previewing) {
    if (builder.folded) return <CourseBuilderPanel />
    return (
      <div className="tp tp--behind">
        <p>The course builder is open full screen.</p>
        <button type="button" className="lp__link" onClick={openLearnPanel}>
          Show it
        </button>
      </div>
    )
  }

  // ── Not in a lesson: Learn is the full-screen page (#1560) ───────────────
  // The gallery and a course's splash live on {@link LearnPage}, over the
  // workspace. This panel only shows them for a moment while that opens.
  if (lessonIndex < 0) {
    return (
      <div className="tp tp--behind">
        <p>Learn opens full screen. Start a lesson and it sits here, beside your code.</p>
        <button type="button" className="lp__link" onClick={openLearnPanel}>
          Show Learn
        </button>
      </div>
    )
  }

  return <LessonView variant="panel" />
}
