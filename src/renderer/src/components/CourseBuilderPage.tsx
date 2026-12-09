/**
 * THE FULL-SCREEN COURSE BUILDER (#1561, epic #1563).
 * =============================================================================
 *
 * The builder used to live in the Learn side panel with the lesson in an editor
 * tab, squeezed beside the code. Now it is a page over the workspace, in three
 * columns:
 *
 *   lessons (the outline, the flag)  |  the lesson, written in place  |  what pupils see
 *
 * The right column is a live pupil preview of the lesson being written: the
 * step it shows follows the edits, teacher notes and answer code are left out,
 * and "Try the whole course as a pupil" opens the real preview.
 *
 * "Write beside the code" folds the builder back into the side panel (to copy
 * the open file into a lesson, or watch a "Try it" run); the side panel has a
 * button to come back here. On a phone the three columns become three tabs.
 */
import { challengeGoals, parsePioChallenge } from '../../../shared/pio/challenge'
import { useEffect, useMemo, useState } from 'react'
import { useCourseBuilder } from '../store/course-builder'
import { splitLessonSteps, splitSegments } from '../../../shared/lesson-steps'
import { parseQuiz } from '../../../shared/quiz'
import { useViewportSize } from '../hooks/useViewportSize'
import { CourseBuilderPanel } from './CourseBuilderPanel'
import { LessonEditor } from './LessonEditor'
import { Markdown } from './Markdown'
import { useCoursePreview } from './CoursePreviewBanner'
import { IEye } from './course-icons'
import { LearnBack } from './LearnPage'
import './CourseBuilder.css'
import './CourseBuilderPage.css'

type Pane = 'lessons' | 'write' | 'preview'

export function CourseBuilderPage({ onClose }: { onClose: () => void }): JSX.Element | null {
  const b = useCourseBuilder()
  const compact = useViewportSize() !== 'wide'
  const [pane, setPane] = useState<Pane>('write')
  // Picking a lesson on a phone shows it.
  const lessonId = b.lesson?.id
  useEffect(() => {
    if (compact && lessonId) setPane('write')
    // Only when the lesson changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonId])
  if (!b.open) return null

  return (
    <div className="cbp" role="region" aria-label={`Course builder: ${b.open.title}`} data-pane={compact ? pane : undefined}>
      <div className="cbp__bar">
        <LearnBack onClose={onClose} />
        {compact ? (
          <span className="cbp__tabs" role="tablist" aria-label="Builder">
            {(['lessons', 'write', 'preview'] as const).map((p) => (
              <button key={p} type="button" role="tab" aria-selected={pane === p} className="cbp__tab" onClick={() => setPane(p)}>
                {p === 'lessons' ? 'Lessons' : p === 'write' ? 'Write' : 'Pupils see'}
              </button>
            ))}
          </span>
        ) : (
          <span className="cbp__hint">Changes save on this computer as you type.</span>
        )}
        <span className="cbp__grow" />
        {!compact && (
          <button type="button" className="cb-btn cb-btn--ghost" onClick={() => b.setFolded(true)} title="Put the builder in the side panel, with the lesson in an editor tab beside your code">
            Write beside the code
          </button>
        )}
      </div>
      <div className="cbp__cols">
        <div className="cbp__col cbp__col--lessons">
          <CourseBuilderPanel />
        </div>
        <div className="cbp__col cbp__col--write">
          {b.lesson ? (
            <LessonEditor />
          ) : (
            <p className="cb-doc__empty cbp__pick">Pick a lesson on the left, or add one.</p>
          )}
        </div>
        <div className="cbp__col cbp__col--preview">
          <PupilPreview />
        </div>
      </div>
    </div>
  )
}

/** The lesson as a pupil will see it, updated as the teacher types. */
function PupilPreview(): JSX.Element {
  const b = useCourseBuilder()
  const preview = useCoursePreview()
  const [notice, setNotice] = useState<string | null>(null)
  const lesson = b.lesson
  const index = b.lessonIndex
  const steps = useMemo(
    () => (lesson ? splitLessonSteps(lesson.body, lesson.title) : []),
    [lesson]
  )
  const [step, setStep] = useState(0)
  useEffect(() => setStep(0), [lesson?.id])
  const at = Math.max(0, Math.min(step, steps.length - 1))
  const cur = steps[at]
  const segments = useMemo(() => (cur ? splitSegments(cur.body) : []), [cur])
  const doc = b.open
  const seen = doc ? (doc.pupilsSee === 'all' ? doc.lessons.length : doc.current) : 0
  const later = doc?.pupilsSee === 'flag' && index >= seen

  return (
    <div className="cbp-prev">
      <p className="cbp-prev__cap">
        <IEye />
        What pupils see
        <span className="cbp__grow" />
        <span className="cbp-prev__live">Live</span>
      </p>
      {!lesson ? (
        <p className="cb-hint">Pick a lesson to see it the way pupils will.</p>
      ) : (
        <div className="cbp-prev__card">
          {(lesson.hidden || later) && (
            <p className="cbp-prev__note">
              {lesson.hidden
                ? 'Hidden: pupils don’t get this lesson until you show it with its eye.'
                : 'After the flag: pupils don’t get this lesson until you move the flag past it.'}
            </p>
          )}
          <p className="cbp-prev__crumb">
            Lesson {index + 1} · {lesson.title}
          </p>
          <h3 className="cbp-prev__step">{cur?.title || lesson.title}</h3>
          <div className="cbp-prev__dots" aria-label={`Step ${at + 1} of ${steps.length || 1}`}>
            {(steps.length ? steps : [null]).map((_, i) => (
              <button
                key={i}
                type="button"
                className={i <= at ? 'on' : undefined}
                aria-label={`Show step ${i + 1}`}
                onClick={() => setStep(i)}
              />
            ))}
          </div>
          {at === 0 && lesson.code?.trim() && (
            <div className="cbp-prev__starter">
              <small>Opens in the pupil’s editor</small>
              <pre>{lesson.code.trim()}</pre>
            </div>
          )}
          {segments.map((seg, i) => {
            if (seg.kind === 'teacher') return null
            if (seg.kind === 'pio-challenge')
              return (
                <div className="cbp-prev__quiz" key={i}>
                  <b>Challenge, checked by Snakie</b>
                  {challengeGoals(parsePioChallenge(seg.text)).map((g) => (
                    <span key={g}>○ {g}</span>
                  ))}
                </div>
              )
            if (seg.kind === 'quiz') {
              const q = parseQuiz(seg.text).questions[0]
              return q ? (
                <div className="cbp-prev__quiz" key={i}>
                  <b>{q.prompt}</b>
                  {q.answers.map((a, k) => (
                    <span key={k}>○ {a.text}</span>
                  ))}
                </div>
              ) : null
            }
            return <Markdown key={i} source={seg.text} className="cbp-prev__md" actions="remote" breaks={false} />
          })}
          {!segments.length && !(at === 0 && lesson.code?.trim()) && (
            <p className="cb-hint">Nothing on this step yet. What you write in the middle shows here.</p>
          )}
          <div className="cbp-prev__nav">
            <button type="button" className="cb-btn" onClick={() => setStep(Math.max(0, at - 1))}>
              Back
            </button>
            <span className="cbp__grow" />
            <span className="cbp-prev__count">
              Step {at + 1} of {steps.length || 1}
            </span>
            <button type="button" className="cb-btn" onClick={() => setStep(Math.min(steps.length - 1, at + 1))}>
              Next
            </button>
          </div>
          <p className="cbp-prev__left">Teacher notes and answer code are left out.</p>
        </div>
      )}
      <button
        type="button"
        className="cb-btn cbp-prev__full"
        onClick={() => {
          setNotice(null)
          if (preview.start() === 'nothing-visible')
            setNotice('Pupils can’t see any lessons yet. Move the flag below a lesson, or show a hidden lesson with its eye.')
        }}
      >
        <IEye />
        Try the whole course as a pupil
      </button>
      {notice && <p className="cb-hint">{notice}</p>}
    </div>
  )
}
