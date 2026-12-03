/**
 * Tutorials store (#479) — state for the Learn side panel.
 * =============================================================================
 *
 * Holds which course is open, which lesson you're on and, since the lessons
 * panel (#1416, epic #1412), which STEP of it. `course === null` shows the
 * course gallery; with a course, `lessonIndex === -1` is the SPLASH (intro card)
 * and `0..n-1` are the lessons. A lesson's steps come from its markdown
 * headings (see shared/lesson-steps.ts).
 *
 * Progress is remembered per course in localStorage — where you were, which
 * lessons you finished and which quiz questions you got right — so a reload, or
 * coming back next week, picks up where you left off.
 *
 * Kept separate from the editor: {@link ../components/LessonSeeder} seeds the
 * editor buffer from the lesson's starter `code` when the lesson changes.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { setOpenCourseAiOff } from '../lib/ai-access'
import { loadCourses, type Course } from '../lib/courses'
import { splitLessonSteps, type LessonStep } from '../../../shared/lesson-steps'

export interface CourseProgress {
  lesson: number
  step: number
  /** Lessons finished (Next pressed on their last step). */
  done: number[]
  /** Quiz questions answered right, keyed `lesson:step:block:question`. */
  quiz: Record<string, boolean>
}

const PROGRESS_KEY = 'snakie.lessons.progress'

type ProgressMap = Record<string, CourseProgress>

function readProgress(): ProgressMap {
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY)
    const v = raw ? (JSON.parse(raw) as unknown) : null
    return v && typeof v === 'object' ? (v as ProgressMap) : {}
  } catch {
    return {}
  }
}

function writeProgress(map: ProgressMap): void {
  try {
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(map))
  } catch {
    // Storage off or full: progress just isn't remembered.
  }
}

const emptyProgress = (): CourseProgress => ({ lesson: 0, step: 0, done: [], quiz: {} })

interface TutorialsApi {
  courses: Course[]
  course: Course | null
  /** -1 = splash, 0..n-1 = a lesson. */
  lessonIndex: number
  /** The step within the lesson (0-based). */
  stepIndex: number
  /** The open lesson's steps (empty on the splash and gallery). */
  steps: LessonStep[]
  /** This course's remembered progress (fresh when there is none). */
  progress: CourseProgress
  /** Any course's remembered progress, or null if it was never started (#1560). */
  progressOf: (id: string) => CourseProgress | null
  /** Open a course at its splash, or straight at a lesson (`at`). */
  openCourse: (course: Course, at?: number) => void
  /** Leave the splash: back to where you were, or lesson 1. */
  start: () => void
  /** Next step; on a lesson's last step, the next lesson (marking it done). */
  next: () => void
  /** Previous step; on a lesson's first step, the previous lesson's last step. */
  prev: () => void
  /** Jump to a lesson (at its first step, or where you left it). */
  goto: (i: number) => void
  gotoStep: (i: number) => void
  /** Return to the course gallery (clears the open course). */
  close: () => void
  /** Record a quiz answer. */
  answerQuiz: (key: string, right: boolean) => void
  /** Ask for the lesson's starter code back (LessonSeeder does it). */
  resetLessonCode: () => void
  resetNonce: number
  /** Show teachers' notes (the teacher view). */
  teacher: boolean
  setTeacher: (on: boolean) => void
}

const Ctx = createContext<TutorialsApi | null>(null)

const stepsCache = new WeakMap<object, LessonStep[]>()
export function lessonSteps(course: Course | null, index: number): LessonStep[] {
  const lesson = course && index >= 0 ? course.lessons[index] : null
  if (!lesson) return []
  let s = stepsCache.get(lesson)
  if (!s) {
    s = splitLessonSteps(lesson.body, lesson.title)
    stepsCache.set(lesson, s)
  }
  return s
}

export function TutorialsProvider({ children }: { children: ReactNode }): JSX.Element {
  const courses = useMemo(() => loadCourses(), [])
  const [course, setCourse] = useState<Course | null>(null)
  const [lessonIndex, setLessonIndex] = useState(-1)
  const [stepIndex, setStepIndex] = useState(0)
  const [progressMap, setProgressMap] = useState<ProgressMap>(readProgress)
  const [resetNonce, setResetNonce] = useState(0)
  const [teacher, setTeacherState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('snakie.lessons.teacher') === 'true'
    } catch {
      return false
    }
  })

  const progress = (course && progressMap[course.id]) || emptyProgress()
  const progressOf = useCallback((id: string): CourseProgress | null => progressMap[id] ?? null, [progressMap])

  const patch = useCallback(
    (fn: (p: CourseProgress) => CourseProgress): void => {
      if (!course) return
      setProgressMap((m) => {
        const nextMap = { ...m, [course.id]: fn(m[course.id] ?? emptyProgress()) }
        writeProgress(nextMap)
        return nextMap
      })
    },
    [course]
  )

  /** Move to (lesson, step), clamped, and remember it. */
  const moveTo = useCallback(
    (lesson: number, step: number): void => {
      if (!course) return
      const l = Math.max(-1, Math.min(course.lessons.length - 1, lesson))
      const n = lessonSteps(course, l).length
      const s = l < 0 ? 0 : Math.max(0, Math.min(n - 1, step))
      setLessonIndex(l)
      setStepIndex(s)
      if (l >= 0) patch((p) => ({ ...p, lesson: l, step: s }))
    },
    [course, patch]
  )

  // A course whose teacher switched AI off (#1410) switches it off while open.
  useEffect(() => {
    setOpenCourseAiOff(course?.ai === 'off')
  }, [course])

  const openCourse = useCallback((c: Course, at?: number) => {
    setCourse(c)
    // Splash first, unless the caller names a lesson (a preview, a class link).
    setLessonIndex(at != null && at >= 0 && at < c.lessons.length ? at : -1)
    setStepIndex(0)
  }, [])
  const start = useCallback(() => {
    const p = course ? progressMap[course.id] : undefined
    moveTo(p ? p.lesson : 0, p ? p.step : 0)
  }, [course, progressMap, moveTo])
  const goto = useCallback(
    (i: number) => {
      const p = course ? progressMap[course.id] : undefined
      moveTo(i, p && p.lesson === i ? p.step : 0)
    },
    [course, progressMap, moveTo]
  )
  const gotoStep = useCallback((i: number) => moveTo(lessonIndex, i), [lessonIndex, moveTo])
  const next = useCallback(() => {
    if (!course) return
    if (lessonIndex < 0) return moveTo(0, 0)
    const n = lessonSteps(course, lessonIndex).length
    if (stepIndex < n - 1) return moveTo(lessonIndex, stepIndex + 1)
    const finished = lessonIndex
    patch((p) => ({ ...p, done: p.done.includes(finished) ? p.done : [...p.done, finished] }))
    if (lessonIndex < course.lessons.length - 1) moveTo(lessonIndex + 1, 0)
  }, [course, lessonIndex, stepIndex, moveTo, patch])
  const prev = useCallback(() => {
    if (!course || lessonIndex < 0) return
    if (stepIndex > 0) return moveTo(lessonIndex, stepIndex - 1)
    if (lessonIndex === 0) {
      setLessonIndex(-1)
      setStepIndex(0)
      return
    }
    moveTo(lessonIndex - 1, lessonSteps(course, lessonIndex - 1).length - 1)
  }, [course, lessonIndex, stepIndex, moveTo])
  const close = useCallback(() => {
    setCourse(null)
    setLessonIndex(-1)
    setStepIndex(0)
  }, [])
  const answerQuiz = useCallback(
    (key: string, right: boolean) => patch((p) => ({ ...p, quiz: { ...p.quiz, [key]: right || !!p.quiz[key] } })),
    [patch]
  )
  const resetLessonCode = useCallback(() => setResetNonce((n) => n + 1), [])
  const setTeacher = useCallback((on: boolean) => {
    setTeacherState(on)
    try {
      window.localStorage.setItem('snakie.lessons.teacher', String(on))
    } catch {
      // not remembered
    }
  }, [])

  const steps = useMemo(() => lessonSteps(course, lessonIndex), [course, lessonIndex])

  const api = useMemo<TutorialsApi>(
    () => ({
      courses,
      course,
      lessonIndex,
      stepIndex,
      steps,
      progress,
      progressOf,
      openCourse,
      start,
      next,
      prev,
      goto,
      gotoStep,
      close,
      answerQuiz,
      resetLessonCode,
      resetNonce,
      teacher,
      setTeacher
    }),
    [courses, course, lessonIndex, stepIndex, steps, progress, progressOf, openCourse, start, next, prev, goto, gotoStep, close, answerQuiz, resetLessonCode, resetNonce, teacher, setTeacher]
  )
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>
}

export function useTutorials(): TutorialsApi {
  const v = useContext(Ctx)
  if (!v) throw new Error('useTutorials must be used within a TutorialsProvider')
  return v
}
