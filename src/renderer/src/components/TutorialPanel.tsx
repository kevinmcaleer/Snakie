/**
 * TUTORIAL panel (#479) — the Learn view in the left sidebar.
 * =============================================================================
 *
 * The whole tutorial experience, docked in the activity-bar "Learn" view (no more
 * floating dialog / full-window overlay). Three states, driven by the tutorials
 * store:
 *   - no course chosen  → the course GALLERY (tiles grouped by track)
 *   - a course, splash  → the intro SPLASH card
 *   - a course, lesson  → the LESSON, one step at a time ({@link LessonView}, #1416)
 *
 * Seeding the starter code moved to {@link LessonSeeder}, mounted in the shell,
 * so it also happens when a phone reads the lesson in the bottom sheet.
 */
import { useEffect, useRef } from 'react'
import { useTutorials } from '../store/tutorials'
import { formatCourseLink, parseCourseLink, resolveLessonIndex } from '../lib/course-link'
import { BuildChecklist } from './BuildChecklist'
import { DemoProjectCard } from './DemoProjectCard'
import { BlocksStarterCard } from './BlocksStarterCard'
import { LessonView } from './LessonView'
import { CourseBuilderPanel } from './CourseBuilderPanel'
import { OpenCourseZipButton, TeacherCoursesCard } from './TeacherCoursesCard'
import { useCourseBuilder } from '../store/course-builder'
import type { CourseTrack } from '../lib/courses'
import { CourseIcon } from './ui-icons'
import './Tutorials.css'

const TRACK_LABEL: Record<CourseTrack, string> = {
  beginner: 'Start here',
  robotics: 'Robotics on the breadboard',
  urdf: 'Build a robot in 3-D'
}

export function TutorialPanel(): JSX.Element {
  const { courses, course, lessonIndex, progress, openCourse, start, goto, close } = useTutorials()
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
  if (builder.open && !builder.previewing) return <CourseBuilderPanel />

  // ── Gallery: pick a course ────────────────────────────────────────────────
  if (!course) {
    const tracks: CourseTrack[] = ['beginner', 'robotics', 'urdf']
    return (
      <div className="tp">
        <div className="tp__intro">
          <h1 className="tp__title">Learn Snakie</h1>
          <p className="tp__sub">Pick a project and follow along — each runs on the simulator, no hardware needed.</p>
        </div>
        <BuildChecklist />
        {/* A working robot before any lesson: the fastest way to see that the
            three workspaces are one project (#483). */}
        {/* Blocks before the robot: the on-ramp is the first thing a beginner
            should meet, and it needs no hardware at all (#1016). */}
        <BlocksStarterCard />
        <DemoProjectCard />
        {courses.length === 0 && <p className="tp__empty">No tutorials are bundled in this build yet.</p>}
        {tracks.map((t) => {
          const list = courses.filter((c) => c.track === t)
          if (!list.length) return null
          return (
            <section key={t} className="tp__section">
              <h2 className="tp__section-title">{TRACK_LABEL[t]}</h2>
              <div className="tp__grid">
                {list.map((c) => (
                  <button
                    key={c.id}
                    className="tp__card"
                    style={{ '--accent': c.accent } as React.CSSProperties}
                    onClick={() => openCourse(c)}
                  >
                    <span className="tp__card-emoji" aria-hidden>
                      <CourseIcon emoji={c.emoji} size={30} />
                    </span>
                    <span className="tp__card-body">
                      <span className="tp__card-title">{c.title}</span>
                      <span className="tp__card-desc">{c.description}</span>
                      <span className="tp__card-meta">{c.lessons.length} lessons</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )
        })}
        {/* A course a teacher shared as a zip (#1428), then the builder (#1422). */}
        <OpenCourseZipButton />
        <TeacherCoursesCard />
      </div>
    )
  }

  // ── A lesson: one step at a time (#1416) ──────────────────────────────────
  if (lessonIndex >= 0) return <LessonView variant="panel" />

  // ── A course is open: its splash ──────────────────────────────────────────
  const accent = { '--accent': course.accent } as React.CSSProperties
  const resumeAt = progress.lesson > 0 || progress.step > 0 ? progress.lesson : -1

  return (
    <div className="tp" style={accent}>
      <header className="tp__bar">
        <span className="tp__bar-emoji" aria-hidden>
          {course.emoji}
        </span>
        <span className="tp__bar-title">{course.title}</span>
        <button className="tp__all" onClick={close} title="All tutorials" aria-label="Back to all tutorials">
          ☰ All
        </button>
      </header>

      {lessonIndex === -1 ? (
        <div className="tp__splash">
          <div className="tp__splash-emoji" aria-hidden>
            {course.emoji}
          </div>
          <h2 className="tp__splash-title">{course.title}</h2>
          <p className="tp__splash-desc">{course.description}</p>
          <p className="tp__splash-meta">{course.lessons.length} lessons</p>
          <ol className="tp__toc" aria-label="Lessons in this course">
            {course.lessons.map((l, i) => (
              <li key={i}>
                <button className="tp__toc-item" onClick={() => goto(i)}>
                  <span className="tp__toc-num">{i + 1}</span>
                  <span className="tp__toc-name">{l.title}</span>
                </button>
              </li>
            ))}
          </ol>
          <button className="tp__start" onClick={start}>
            {resumeAt >= 0 ? `Carry on: lesson ${resumeAt + 1} →` : 'Start →'}
          </button>
        </div>
      ) : null}
    </div>
  )
}
