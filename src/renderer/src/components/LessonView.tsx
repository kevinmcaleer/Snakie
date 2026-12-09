/**
 * LESSON VIEW (#1416, epic #1412) — one lesson, one step at a time.
 * =============================================================================
 *
 * The design Kev approved on 2026-12-01: a header whose course title opens the
 * lesson list (plus reset code, copy link, teacher notes and all courses), the
 * lesson name and step title, a segment bar with "Step 3 of 7", the step itself,
 * and a footer with a big green Next and a quiet Back.
 *
 * Next is never disabled, not even before a quiz is answered (the project rule:
 * guide, don't grey out). On a lesson's last step it becomes "Next lesson", and
 * on the course's last, "Finish".
 *
 * Used twice: in the Learn side panel (`variant="panel"`) and, on small screens,
 * in the bottom sheet's Lesson tab (`variant="sheet"`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTutorials } from '../store/tutorials'
import { useWorkspace } from '../store/workspace'
import { Markdown, type CodeAction } from './Markdown'
import { QuizBlock } from './QuizBlock'
import { PioChallengeBlock } from './PioChallengeBlock'
import { useActiveChallenge } from '../lib/pio-challenge'
import { splitSegments } from '../../../shared/lesson-steps'
import { formatCourseLink } from '../lib/course-link'
import { loadCourses } from '../lib/courses'
import type { ActionTrust } from '../lib/action-link'
import { lessonFileName } from '../lib/lesson-seed'
import { dispatchRunSource, putInEditor, undoInEditor } from './lesson-editor'
import { LESSON_LEVEL_RAISED_EVENT } from './LessonSeeder'
import './LessonView.css'

const I = {
  list: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
      <circle cx="2.4" cy="4" r=".9" fill="currentColor" />
      <circle cx="2.4" cy="8" r=".9" fill="currentColor" />
      <circle cx="2.4" cy="12" r=".9" fill="currentColor" />
    </svg>
  ),
  down: (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  left: (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  right: (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  tick: (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  hat: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 6l7-3.5L15 6 8 9.5z" />
      <path d="M4 7.5V11c1.2 1.2 2.6 1.8 4 1.8s2.8-.6 4-1.8V7.5M15 6v4" />
    </svg>
  )
}

export function LessonView({ variant = 'panel' }: { variant?: 'panel' | 'sheet' }): JSX.Element | null {
  const t = useTutorials()
  const challenge = useActiveChallenge()
  const { course, lessonIndex, stepIndex, steps, progress, teacher } = t
  const { openBuffer } = useWorkspace()
  const [menuOpen, setMenuOpen] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [resetShown, setResetShown] = useState(false)
  const [raised, setRaised] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const lesson = course && lessonIndex >= 0 ? course.lessons[lessonIndex] : null
  const step = steps[stepIndex]
  const segments = useMemo(() => splitSegments(step?.body ?? ''), [step])

  // Each step starts at its top.
  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 })
    setResetShown(false)
  }, [lessonIndex, stepIndex])
  useEffect(() => setRaised(false), [lessonIndex])
  useEffect(() => {
    const on = (): void => setRaised(true)
    window.addEventListener(LESSON_LEVEL_RAISED_EVENT, on)
    return () => window.removeEventListener(LESSON_LEVEL_RAISED_EVENT, on)
  }, [])
  useEffect(() => {
    if (!note) return
    const id = window.setTimeout(() => setNote(null), 2600)
    return () => window.clearTimeout(id)
  }, [note])
  useEffect(() => {
    if (!menuOpen) return
    const away = (e: PointerEvent): void => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [menuOpen])

  const onCodeAction = useCallback(
    (action: CodeAction, code: string, button: HTMLButtonElement): void => {
      const flash = (label: string): void => {
        const span = button.querySelector('span')
        if (!span) return
        const was = span.textContent
        span.textContent = label
        button.classList.add('is-done')
        window.setTimeout(() => {
          span.textContent = was
          button.classList.remove('is-done')
        }, 1400)
      }
      if (action === 'run') {
        dispatchRunSource(code)
        flash('Running')
        return
      }
      const did = putInEditor(code)
      if (!did && course) openBuffer(lessonFileName(course.id, lessonIndex), code)
      flash(did === 'inserted' ? 'Added' : 'In the editor')
    },
    [course, lessonIndex, openBuffer]
  )

  if (!course || !lesson || !step) return null
  // Action links (#1392): a course that ships inside Snakie may run the starter
  // like Welcome does; one that came from anywhere else gets the shorter list.
  const actions: ActionTrust = loadCourses().includes(course) ? 'bundled' : 'remote'

  const lastLesson = course.lessons.length - 1
  const lastStep = stepIndex >= steps.length - 1
  const checking = !!challenge && !challenge.passed
  const nextLabel = !lastStep ? 'Next' : lessonIndex < lastLesson ? 'Next lesson' : 'Finish'
  const onNext = (): void => {
    if (lastStep && lessonIndex >= lastLesson) {
      t.next() // marks the last lesson done
      t.close()
      return
    }
    t.next()
  }
  const copyLink = (): void => {
    const url = `${window.location.origin}${window.location.pathname}${formatCourseLink(course.id, lessonIndex)}`
    void navigator.clipboard
      ?.writeText(url)
      .then(() => setNote('Link copied'))
      .catch(() => setNote(url))
    setMenuOpen(false)
  }

  return (
    <div className={`lsn lsn--${variant}`} style={{ '--accent': course.accent } as React.CSSProperties}>
      <div className="lsn__head" ref={menuRef}>
        <button
          type="button"
          className={`lsn__menu${menuOpen ? ' is-open' : ''}`}
          onClick={() => setMenuOpen((o) => !o)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          title="Lessons in this course"
        >
          {I.list}
          <span>{course.title}</span>
          {I.down}
        </button>
        {teacher && <span className="lsn__role">Teacher view</span>}
        {menuOpen && (
          <div className="lsn-pop" role="menu">
            <p className="lsn-pop__cap">{course.title}</p>
            {course.lessons.map((l, i) => {
              const done = progress.done.includes(i)
              return (
                <button
                  key={i}
                  type="button"
                  role="menuitem"
                  className={`lsn-pop__item${i === lessonIndex ? ' is-here' : ''}`}
                  onClick={() => {
                    if (i !== lessonIndex) t.goto(i)
                    setMenuOpen(false)
                  }}
                >
                  <span className={`lsn-pop__num${done ? ' is-done' : ''}`} aria-label={done ? 'Finished' : undefined}>
                    {done ? I.tick : i + 1}
                  </span>
                  <span className="lsn-pop__name">{l.title}</span>
                  {i === lessonIndex && (
                    <span className="lsn-pop__hint">
                      Step {stepIndex + 1} of {steps.length}
                    </span>
                  )}
                </button>
              )
            })}
            <div className="lsn-pop__sep" />
            {!!(lesson.code || lesson.blocks) && (
              <button
                type="button"
                role="menuitem"
                className="lsn-pop__item"
                onClick={() => {
                  t.resetLessonCode()
                  setResetShown(true)
                  setMenuOpen(false)
                }}
              >
                Reset this lesson&apos;s code<span className="lsn-pop__hint">you can undo it</span>
              </button>
            )}
            <button type="button" role="menuitem" className="lsn-pop__item" onClick={copyLink}>
              Copy link to this lesson
            </button>
            <button
              type="button"
              role="menuitem"
              className="lsn-pop__item"
              onClick={() => {
                t.setTeacher(!teacher)
                setMenuOpen(false)
              }}
            >
              {teacher ? 'Hide teacher notes' : 'Show teacher notes'}
            </button>
            <button
              type="button"
              role="menuitem"
              className="lsn-pop__item"
              onClick={() => {
                t.close()
                setMenuOpen(false)
              }}
            >
              All courses
            </button>
          </div>
        )}
      </div>

      <div className="lsn__titlebox">
        <p className="lsn__lesson">
          Lesson {lessonIndex + 1} · {lesson.title}
        </p>
        <h1 className="lsn__title">{step.title}</h1>
        <div className="lsn__prog">
          <div className="lsn__segs" role="tablist" aria-label="Steps">
            {steps.map((s, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={i === stepIndex}
                aria-label={`Step ${i + 1}: ${s.title}`}
                title={s.title}
                className={`lsn__seg${i < stepIndex ? ' is-done' : ''}${i === stepIndex ? ' is-here' : ''}`}
                onClick={() => t.gotoStep(i)}
              />
            ))}
          </div>
          <span className="lsn__stepno">
            Step {stepIndex + 1} of {steps.length}
          </span>
        </div>
      </div>

      <div className="lsn__body" ref={bodyRef}>
        {resetShown && (
          <div className="lsn-status" role="status">
            The starter code is back.
            <button type="button" className="lsn-link" onClick={() => { undoInEditor(); setResetShown(false) }}>
              Undo
            </button>
          </div>
        )}
        {raised && (
          <p className="lsn-status" role="status">
            This lesson uses advanced blocks, so they are now switched on in the toolbox. You can switch them off
            again in Settings, Appearance.
          </p>
        )}
        {segments.map((seg, i) => {
          if (seg.kind === 'quiz')
            return <QuizBlock key={`${lessonIndex}:${stepIndex}:${i}`} source={seg.text} idPrefix={`${lessonIndex}:${stepIndex}:${i}`} />
          if (seg.kind === 'pio-challenge')
            return (
              <PioChallengeBlock
                key={`${lessonIndex}:${stepIndex}:${i}`}
                id={`${lessonIndex}:${stepIndex}:${i}`}
                source={seg.text}
              />
            )
          if (seg.kind === 'teacher')
            return teacher ? (
              <div className="lsn-teach" key={i}>
                <div className="lsn-teach__head">
                  {I.hat}Teacher notes<small>Pupils don&apos;t see this</small>
                </div>
                <Markdown source={seg.text} className="lsn-teach__body" actions={actions} breaks={false} />
              </div>
            ) : null
          return <Markdown key={i} source={seg.text} className="lsn__md" onCodeAction={onCodeAction} actions={actions} breaks={false} />
        })}
        {stepIndex === 0 && lesson.tip && (
          <div className="lsn-tip" role="note">
            <b>Tip</b>
            <Markdown source={lesson.tip} className="lsn-tip__md" actions={actions} breaks={false} />
          </div>
        )}
      </div>

      {note && (
        <div className="lsn-toast" role="status">
          {note}
        </div>
      )}
      <div className="lsn__foot">
        <button type="button" className="lsn__back" onClick={t.prev}>
          {I.left}Back
        </button>
        <button type="button" className="lsn__next" onClick={checking ? challenge.run : onNext}>
          {checking ? challenge.button : nextLabel}
          {I.right}
        </button>
      </div>
    </div>
  )
}

/** The compact strip for the bottom sheet's bar: step title + Back / Next, so
 *  they show even when the sheet is at its lowest stop. */
export function LessonSheetNav(): JSX.Element | null {
  const t = useTutorials()
  const challenge = useActiveChallenge()
  const { course, lessonIndex, stepIndex, steps } = t
  const step = steps[stepIndex]
  if (!course || lessonIndex < 0 || !step) return null
  const lastStep = stepIndex >= steps.length - 1
  const lastLesson = lessonIndex >= course.lessons.length - 1
  const checking = !!challenge && !challenge.passed
  return (
    <div className="lsn-nav" onPointerDown={(e) => e.stopPropagation()}>
      <div className="lsn-nav__text">
        <span className="lsn-nav__meta">
          Step {stepIndex + 1} of {steps.length}
        </span>
        <span className="lsn-nav__title">{step.title}</span>
      </div>
      <button type="button" className="lsn__back lsn__back--small" onClick={t.prev} aria-label="Back">
        {I.left}
      </button>
      <button
        type="button"
        className="lsn__next lsn__next--small"
        onClick={() => {
          if (checking) return challenge.run()
          t.next()
          if (lastStep && lastLesson) t.close()
        }}
      >
        {checking ? challenge.button : !lastStep ? 'Next' : lastLesson ? 'Finish' : 'Next lesson'}
        {I.right}
      </button>
    </div>
  )
}

/** "Step 2 of 3" for the sheet's Back to lesson button. */
export function LessonStepLabel(): JSX.Element | null {
  const { course, lessonIndex, stepIndex, steps } = useTutorials()
  if (!course || lessonIndex < 0 || !steps[stepIndex]) return null
  return (
    <>
      Step {stepIndex + 1} of {steps.length}
    </>
  )
}
