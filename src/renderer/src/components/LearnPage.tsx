/**
 * THE FULL-SCREEN LEARN PAGE (#1560, epic #1563).
 * =============================================================================
 *
 * Learn opens over the workspace whenever the learner is NOT in a lesson: the
 * course list and a course's splash have room to breathe, and the busy side
 * panel (checklist, demo, blocks, every course, the teacher tools at the very
 * bottom) is gone. Starting a lesson folds Learn back into the side panel, so
 * the lesson sits beside the code as before.
 *
 * The page answers three questions, ordered by role (`lib/learn-page.ts`):
 *   - teacher: Teach a class (their courses, the flag, Make a course) → courses
 *   - student: Keep going → What do you want to learn? → open a class link/zip
 *   - maker:   Keep going → Start a project → courses → turn one into a course
 *   - no role: Keep going → courses → one "Teaching? Make a course" line
 */
import { useMemo, useState, type CSSProperties } from 'react'
import { useTutorials } from '../store/tutorials'
import { useCourseBuilder, docFromBundled, courseFromDoc } from '../store/course-builder'
import { useWorkspaceLayout, WORKSPACE_INFO } from '../store/layout'
import { useRole } from '../lib/role'
import { classLink } from '../lib/role'
import { pupilCopy, slugify, type CourseDoc } from '../../../shared/course-doc'
import type { Course } from '../lib/courses'
import {
  LEARN_GOALS,
  filterCourses,
  flagLabel,
  goalLessons,
  learnSections,
  lessonsDone,
  resumeCourses
} from '../lib/learn-page'
import { CourseIcon } from './ui-icons'
import { ICopy, IHat, IPlus, IZip } from './course-icons'
import { MenuItem, PopMenu } from './CourseBuilderPanel'
import { readCourseZip } from './TeacherCoursesCard'
import { useDemoProject } from './DemoProjectCard'
import { useBlocksStarter } from './BlocksStarterCard'
import { NewCourseDialog } from './NewCourseDialog'
import { BLOCKS_STARTERS } from '../lib/blocks/starters'
import './LearnPage.css'

const lessonsText = (n: number): string => (n === 1 ? '1 lesson' : `${n} lessons`)

const TRACK_TAG: Record<Course['track'], string> = {
  beginner: 'Start here',
  robotics: 'Breadboard',
  urdf: '3D'
}

/**
 * The way back to the workspace underneath (Kev, 2026-12-03: the × by the search
 * box was easy to miss). Names where it goes, and Esc does the same.
 */
export function LearnBack({ onClose }: { onClose: () => void }): JSX.Element {
  const layout = useWorkspaceLayout()
  const where = layout.blocksBoth ? 'Blocks and Code' : WORKSPACE_INFO[layout.active].label
  return (
    <button type="button" className="lp-back" onClick={onClose} title="Back to your work (Esc)">
      <span aria-hidden>‹</span> Back<span className="lp-back__where"> to {where}</span>
    </button>
  )
}

function LearnBar({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    <div className="lp__topbar">
      <LearnBack onClose={onClose} />
      <span className="lp__grow" />
      <kbd className="lp__kbd" aria-hidden>
        Esc
      </kbd>
    </div>
  )
}

type PageProps = {
  onClose: () => void
  /** Shown as an editor tab (Code, Blocks): the tab's × is the way back. */
  inTab?: boolean
}

export function LearnPage({ onClose, inTab }: PageProps): JSX.Element {
  const t = useTutorials()
  if (t.course && t.lessonIndex === -1) return <CourseSplash onClose={onClose} inTab={inTab} />
  return <LearnHome onClose={onClose} inTab={inTab} />
}

// ── Home: the three questions ───────────────────────────────────────────────

function LearnHome({ onClose, inTab }: PageProps): JSX.Element {
  const { role } = useRole()
  const t = useTutorials()
  const [goal, setGoal] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const shown = useMemo(() => filterCourses(t.courses, goal, search), [t.courses, goal, search])
  const resume = useMemo(() => resumeCourses(t.courses, t.progressOf), [t.courses, t.progressOf])
  const goalDef = goal ? LEARN_GOALS.find((g) => g.id === goal) : undefined

  const sub =
    role === 'teacher'
      ? 'Make and share courses for your class, and see what is ready to use.'
      : role === 'maker'
        ? 'Projects to start from, and courses when you want to learn something new.'
        : 'Short lessons beside your code. Pick up where you left off, or start something new.'

  const sections = learnSections(role)
  return (
    <div className="lp" role="region" aria-label="Learn">
      {!inTab && <LearnBar onClose={onClose} />}
      <div className="lp__wrap">
        <header className="lp__top">
          <div className="lp__grow">
            <h1 className="lp__title">Learn</h1>
            <p className="lp__sub">{sub}</p>
          </div>
          <input
            className="lp__search"
            type="search"
            placeholder="Search courses and lessons"
            aria-label="Search courses and lessons"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </header>

        {sections.map((s) => {
          if (s === 'teach') return <TeachSection key={s} />
          if (s === 'projects') return <ProjectsSection key={s} onClose={onClose} />
          if (s === 'resume') return resume.length ? <ResumeSection key={s} items={resume} /> : null
          return (
            <section key={s} className="lp__section" aria-label="Courses">
              <h2 className="lp__h2">{role === 'teacher' ? 'What your class can learn' : 'What do you want to learn?'}</h2>
              <p className="lp__h2sub">
                {role === 'teacher'
                  ? 'Every course runs on the virtual board, so no kit is needed. Try one as a pupil, or copy it to change it.'
                  : 'Pick what you want to make. Every course runs on the virtual board, so you don’t need a board.'}
              </p>
              <div className="lp__chips" role="group" aria-label="Goals">
                <button type="button" className="lp__chip" aria-pressed={goal === null} onClick={() => setGoal(null)}>
                  All
                </button>
                {LEARN_GOALS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="lp__chip"
                    aria-pressed={goal === g.id}
                    onClick={() => setGoal(goal === g.id ? null : g.id)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <div className="lp__grid">
                {shown.map((c) => {
                  const total = c.lessons.length
                  const done = lessonsDone(t.progressOf(c.id), total)
                  const matching = goalDef ? goalLessons(c, goalDef) : 0
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="lp__card lp__course"
                      style={{ '--accent': c.accent } as CSSProperties}
                      onClick={() => t.openCourse(c)}
                    >
                      <span className="lp__card-ic" aria-hidden>
                        <CourseIcon emoji={c.emoji} size={28} />
                      </span>
                      <b className="lp__card-title">{c.title}</b>
                      <span className="lp__card-desc">{c.description}</span>
                      <span className="lp__meta">
                        <span className="lp__tag">{TRACK_TAG[c.track]}</span>
                        <span>
                          {goalDef && matching < total ? `${matching} of ${lessonsText(total)} on this` : lessonsText(total)}
                        </span>
                        {done > 0 && (
                          <>
                            <span className="lp__bar" aria-hidden>
                              <i style={{ width: `${Math.round((done / total) * 100)}%` }} />
                            </span>
                            <span>
                              {done} of {total} done
                            </span>
                          </>
                        )}
                      </span>
                    </button>
                  )
                })}
              </div>
              {shown.length === 0 && (
                <p className="lp__empty">
                  Nothing matches that yet.{' '}
                  <button
                    type="button"
                    className="lp__link"
                    onClick={() => {
                      setGoal(null)
                      setSearch('')
                    }}
                  >
                    Show every course
                  </button>
                </p>
              )}
            </section>
          )
        })}

        <LearnFoot />
      </div>
    </div>
  )
}

// ── Keep going ─────────────────────────────────────────────────────────────

function ResumeSection({ items }: { items: ReturnType<typeof resumeCourses<Course>> }): JSX.Element {
  const t = useTutorials()
  return (
    <section className="lp__section" aria-label="Keep going">
      <h2 className="lp__h2">Keep going</h2>
      {items.map(({ course, next, done }) => {
        const total = course.lessons.length
        return (
          <div key={course.id} className="lp__resume" style={{ '--accent': course.accent } as CSSProperties}>
            <span className="lp__card-ic" aria-hidden>
              <CourseIcon emoji={course.emoji} size={30} />
            </span>
            <div className="lp__grow">
              <b className="lp__card-title">{course.title}</b>
              <p className="lp__card-desc">
                Next: lesson {next + 1}, {course.lessons[next]?.title}. You’ve done {done} of {total}.
              </p>
              <span className="lp__meta">
                <span className="lp__bar" aria-hidden>
                  <i style={{ width: `${Math.round((done / total) * 100)}%` }} />
                </span>
                <span>
                  {done} of {total}
                </span>
              </span>
            </div>
            <button type="button" className="lp__btn lp__btn--go" onClick={() => t.openCourse(course, next)}>
              Continue lesson {next + 1}
            </button>
          </div>
        )
      })}
    </section>
  )
}

// ── Teach a class ──────────────────────────────────────────────────────────

function TeachSection(): JSX.Element {
  const b = useCourseBuilder()
  return (
    <section className="lp__section" aria-label="Teach a class">
      <h2 className="lp__h2">Teach a class</h2>
      <p className="lp__h2sub">Your courses, where your class is up to, and the link to share.</p>
      <div className="lp__teach">
        {b.courses.map((c) => (
          <TeachCard key={c.id} doc={c} />
        ))}
        <MakeCourseCard />
      </div>
    </section>
  )
}

function TeachCard({ doc }: { doc: CourseDoc }): JSX.Element {
  const b = useCourseBuilder()
  const [copied, setCopied] = useState(false)
  const total = doc.lessons.length
  const seen = doc.pupilsSee === 'all' ? total : Math.min(doc.current, total)
  const status = doc.published
    ? doc.changes
      ? 'Changed since sharing'
      : 'Shared'
    : 'Not shared yet'
  const canOpenNext = doc.pupilsSee === 'flag' && doc.current < total
  return (
    <div className="lp__card lp__teach-card">
      <div className="lp__row">
        <span className="lp__hat" aria-hidden>
          <IHat size={18} />
        </span>
        <b className="lp__card-title lp__grow">{doc.title || 'Untitled course'}</b>
        <span className="lp__tag">{doc.published ? 'Shared' : 'Draft'}</span>
      </div>
      <p className="lp__card-desc">
        {lessonsText(total)} · {status.toLowerCase()}
      </p>
      <span className={`lp__flag${doc.pupilsSee === 'all' ? ' lp__flag--all' : ''}`}>{flagLabel(doc)}</span>
      <span className="lp__dots" aria-hidden>
        {doc.lessons.map((l, i) => (
          <i key={l.id} className={i < seen ? 'on' : undefined} />
        ))}
      </span>
      <div className="lp__row lp__row--wrap">
        {canOpenNext && (
          <button
            type="button"
            className="lp__btn lp__btn--sm"
            onClick={() => b.update((d) => ({ ...d, current: d.current + 1 }), { id: doc.id })}
          >
            Open lesson {doc.current + 1} for pupils
          </button>
        )}
        {doc.published ? (
          <button
            type="button"
            className="lp__btn lp__btn--sm"
            onClick={() => {
              void navigator.clipboard?.writeText(doc.published!.url).then(() => setCopied(true))
            }}
          >
            {copied ? 'Link copied' : 'Class link'}
          </button>
        ) : (
          <button type="button" className="lp__btn lp__btn--sm" onClick={() => b.openCourse(doc.id)}>
            Share with class
          </button>
        )}
        <button type="button" className="lp__btn lp__btn--sm" onClick={() => b.openCourse(doc.id)}>
          Edit
        </button>
      </div>
    </div>
  )
}

function MakeCourseCard(): JSX.Element {
  const b = useCourseBuilder()
  const t = useTutorials()
  const [copyMenu, setCopyMenu] = useState<DOMRect | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  return (
    <div className="lp__card lp__new">
      {making && <NewCourseDialog onClose={() => setMaking(false)} />}
      <b className="lp__card-title">Make a course</b>
      <p className="lp__card-desc">Start blank, or copy one of the courses below and change it. Pupils need no account.</p>
      <div>
        <button type="button" className="lp__btn lp__btn--go" onClick={() => setMaking(true)}>
          <IPlus /> Make a course
        </button>
      </div>
      <span className="lp__links">
        <button type="button" className="lp__link" onClick={(e) => setCopyMenu(e.currentTarget.getBoundingClientRect())}>
          Copy a course
        </button>
        {' · '}
        <button
          type="button"
          className="lp__link"
          onClick={async () => {
            setError(null)
            const r = await readCourseZip()
            if (!r) return
            if ('error' in r) setError(r.error)
            else b.addCourse(r)
          }}
        >
          Open a course zip
        </button>
      </span>
      {error && (
        <p className="lp__err" role="alert">
          {error}
        </p>
      )}
      {copyMenu && (
        <PopMenu anchor={copyMenu} onClose={() => setCopyMenu(null)} width={300}>
          {t.courses.map((c) => (
            <MenuItem
              key={c.id}
              icon={<ICopy />}
              title={c.title}
              hint={lessonsText(c.lessons.length)}
              onClick={() => {
                setCopyMenu(null)
                b.addCourse(docFromBundled(c))
              }}
            />
          ))}
        </PopMenu>
      )}
    </div>
  )
}

// ── Start a project (makers) ───────────────────────────────────────────────

function ProjectsSection({ onClose }: { onClose: () => void }): JSX.Element {
  const demo = useDemoProject()
  const blocks = useBlocksStarter()
  const { switchWorkspace } = useWorkspaceLayout()
  const starter = BLOCKS_STARTERS[0]
  return (
    <section className="lp__section" aria-label="Start a project">
      <h2 className="lp__h2">Start a project</h2>
      <p className="lp__h2sub">Working examples you can open, change and run.</p>
      <div className="lp__grid">
        <div className="lp__card">
          <span className="lp__card-ic" aria-hidden>
            🦾
          </span>
          <b className="lp__card-title">Servo arm</b>
          <span className="lp__card-desc">
            A two-joint arm, wired, modelled and coded. Open it in Electronics, Build and Code.
          </span>
          {demo.error && <span className="lp__err">{demo.error}</span>}
          <span className="lp__meta">
            <button
              type="button"
              className="lp__btn lp__btn--go lp__btn--sm"
              onClick={() => {
                if (!demo.busy) void demo.open()
              }}
            >
              {demo.busy ? 'Creating…' : 'Open the servo arm'}
            </button>
          </span>
        </div>
        {starter && (
          <div className="lp__card">
            <span className="lp__card-ic" aria-hidden>
              🧩
            </span>
            <b className="lp__card-title">Start with blocks</b>
            <span className="lp__card-desc">Snap blocks together and watch Snakie write the MicroPython beside them.</span>
            {blocks.error && <span className="lp__err">Couldn’t open that: {blocks.error}</span>}
            <span className="lp__meta">
              <button
                type="button"
                className="lp__btn lp__btn--sm"
                onClick={() => blocks.start(starter.name, starter.workspace)}
              >
                {blocks.busy ? 'Opening…' : starter.title}
              </button>
            </span>
          </div>
        )}
        <div className="lp__card">
          <span className="lp__card-ic" aria-hidden>
            ✅
          </span>
          <b className="lp__card-title">My robot, step by step</b>
          <span className="lp__card-desc">
            The robot build checklist: board, servo, 3D body, joints, poses, code. It lives in Build.
          </span>
          <span className="lp__meta">
            <button
              type="button"
              className="lp__btn lp__btn--sm"
              onClick={() => {
                onClose()
                switchWorkspace('robot')
              }}
            >
              Show in Build
            </button>
          </span>
        </div>
      </div>
    </section>
  )
}

// ── The foot line ──────────────────────────────────────────────────────────

function LearnFoot(): JSX.Element {
  const { role } = useRole()
  const t = useTutorials()
  const [note, setNote] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  const openZip = async (): Promise<void> => {
    setNote(null)
    const r = await readCourseZip()
    if (!r) return
    if ('error' in r) return setNote(r.error)
    // Whatever zip it is, pupils only ever get the pupil copy.
    const pupil = pupilCopy(r)
    if (!pupil.lessons.length) return setNote('This course has no lessons pupils can open yet. Ask your teacher for a new zip.')
    t.setTeacher(false)
    t.openCourse(courseFromDoc(pupil, slugify(r.title) || 'course'))
  }
  let body: JSX.Element
  if (role === 'teacher') {
    const link = classLink()
    body = (
      <span>
        Pupils’ bookmark: <code>{link.replace(/^https:\/\//, '')}</code>{' '}
        <button
          type="button"
          className="lp__link"
          onClick={() => void navigator.clipboard?.writeText(link).then(() => setNote('Bookmark copied.'))}
        >
          Copy
        </button>
      </span>
    )
  } else if (role === 'maker') {
    body = (
      <span>
        Made something worth teaching?{' '}
        <button type="button" className="lp__link" onClick={() => setMaking(true)}>
          Turn a project into a course ›
        </button>
      </span>
    )
  } else {
    body = (
      <span>
        Got a course from your teacher?{' '}
        <button type="button" className="lp__link" onClick={() => void openZip()}>
          <IZip /> Open a course zip ›
        </button>
        {role === null && (
          <>
            {' · '}Teaching?{' '}
            <button type="button" className="lp__link" onClick={() => setMaking(true)}>
              Make a course ›
            </button>
          </>
        )}
      </span>
    )
  }
  return (
    <footer className="lp__foot">
      {making && <NewCourseDialog initialStart="blank" onClose={() => setMaking(false)} />}
      {body}
      {note && (
        <span className="lp__note" role="status">
          {note}
        </span>
      )}
    </footer>
  )
}

// ── A course's splash, full screen ─────────────────────────────────────────

function CourseSplash({ onClose, inTab }: PageProps): JSX.Element | null {
  const { course, progress, start, goto, close } = useTutorials()
  if (!course) return null
  const resumeAt = progress.lesson > 0 || progress.step > 0 ? progress.lesson : -1
  return (
    <div className="lp" role="region" aria-label={course.title} style={{ '--accent': course.accent } as CSSProperties}>
      {!inTab && <LearnBar onClose={onClose} />}
      <div className="lp__wrap lp__wrap--narrow">
        <header className="lp__top">
          <button type="button" className="lp__btn lp__btn--sm" onClick={close}>
            ‹ All courses
          </button>
        </header>
        <div className="lp__splash">
          <span className="lp__splash-ic" aria-hidden>
            <CourseIcon emoji={course.emoji} size={48} />
          </span>
          <h1 className="lp__title">{course.title}</h1>
          <p className="lp__sub">{course.description}</p>
          <button type="button" className="lp__btn lp__btn--go lp__start" onClick={start}>
            {resumeAt >= 0 ? `Carry on: lesson ${resumeAt + 1}` : 'Start the first lesson'}
          </button>
          <p className="lp__h2sub">Lessons open beside your code, one step at a time.</p>
          <ol className="lp__toc" aria-label="Lessons in this course">
            {course.lessons.map((l, i) => (
              <li key={i}>
                <button type="button" className="lp__toc-item" onClick={() => goto(i)}>
                  <span className="lp__toc-num">{i + 1}</span>
                  <span className="lp__grow">{l.title}</span>
                  {progress.done.includes(i) && <span className="lp__tag">Done</span>}
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}
