/**
 * COURSE BUILDER store (#1422, epic #1421): the teacher's own courses.
 * =============================================================================
 *
 * Holds every course the teacher is making, which one is open in the builder,
 * which lesson is open in the lesson tab, and whether we're previewing it as a
 * pupil. Courses are kept in this browser's storage (web and desktop alike) and
 * leave as a zip or a published link; see shared/course-doc.ts for the format.
 *
 * Deletes are undoable for as long as the "Undo" toast shows.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  clampCurrent,
  courseFromFiles,
  lessonTemplate,
  newCourse,
  newId,
  type CourseDoc,
  type CourseLessonDoc
} from '../../../shared/course-doc'
import { coerceBlocks, coerceBoard, coerceLevel, coerceView, coerceViewMode, type Course } from '../lib/courses'

const STORE_KEY = 'snakie.courses.mine'
const OPEN_KEY = 'snakie.courses.open'

function readCourses(): CourseDoc[] {
  try {
    const raw = window.localStorage.getItem(STORE_KEY)
    const v = raw ? (JSON.parse(raw) as unknown) : null
    return Array.isArray(v) ? (v as CourseDoc[]) : []
  } catch {
    return []
  }
}

function writeCourses(list: CourseDoc[]): boolean {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

/** A bundled course as a doc, so a teacher can copy and adapt it. */
export function docFromBundled(c: Course): CourseDoc {
  const doc = newCourse(`${c.title} (my copy)`)
  doc.description = c.description
  doc.emoji = c.emoji
  doc.accent = c.accent
  doc.lessons = c.lessons.map((l) => {
    const { title, body, code, ...rest } = l
    const extra = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
    return { id: newId(), title, body, ...(code ? { code } : {}), ...(Object.keys(extra).length ? { extra } : {}) }
  })
  doc.current = Math.min(1, doc.lessons.length)
  return doc
}

/** A doc as a Course the lessons panel can show (the pupil copy, for preview or a pupil link). */
export function courseFromDoc(doc: CourseDoc, id: string): Course {
  return {
    id,
    title: doc.title,
    description: doc.description,
    emoji: doc.emoji,
    accent: doc.accent,
    track: 'robotics',
    board: coerceBoard(doc.board),
    ...(doc.ai === 'off' ? { ai: 'off' as const } : {}),
    lessons: doc.lessons.map((l) => {
      const x = (l.extra ?? {}) as Record<string, unknown>
      return {
        title: l.title,
        body: l.body,
        code: l.code,
        tip: typeof x.tip === 'string' ? x.tip : undefined,
        view: coerceView(x.view),
        level: coerceLevel(x.level),
        blocks: coerceBlocks(x.blocks),
        viewMode: coerceViewMode(x.viewMode),
        board: coerceBoard(x.board)
      }
    })
  }
}

export { courseFromFiles }

interface Undo {
  label: string
  restore: () => void
}

interface CourseBuilderApi {
  courses: CourseDoc[]
  /** The course open in the builder (null: the Learn gallery). */
  open: CourseDoc | null
  /** The lesson open in the lesson tab. */
  lesson: CourseLessonDoc | null
  lessonIndex: number
  /** The lesson tab is in the tab strip / is the one showing. */
  tabOpen: boolean
  tabFocused: boolean
  setTabFocused: (on: boolean) => void
  closeTab: () => void
  /** Storage refused the last save (full or off). */
  saveFailed: boolean
  openCourse: (id: string) => void
  closeBuilder: () => void
  /** Add a course (new, a copy, or from a zip) and open it. */
  addCourse: (doc: CourseDoc) => void
  deleteCourse: (id: string) => void
  update: (fn: (doc: CourseDoc) => CourseDoc, opts?: { quiet?: boolean; id?: string }) => void
  selectLesson: (id: string) => void
  addLesson: () => void
  updateLesson: (id: string, patch: Partial<CourseLessonDoc>) => void
  moveLesson: (from: number, to: number) => void
  duplicateLesson: (id: string) => void
  deleteLesson: (id: string) => void
  setCurrent: (n: number) => void
  undo: Undo | null
  runUndo: () => void
  dismissUndo: () => void
  /** Previewing the open course as a pupil. */
  previewing: boolean
  setPreviewing: (on: boolean) => void
  /**
   * The builder is a full-screen page (#1561). Folded, it goes back to the
   * Learn side panel with the lesson in an editor tab, beside the code (to copy
   * the open file in, or to try code on the board).
   */
  folded: boolean
  setFolded: (on: boolean) => void
}

const Ctx = createContext<CourseBuilderApi | null>(null)

export function CourseBuilderProvider({ children }: { children: ReactNode }): JSX.Element {
  const [courses, setCourses] = useState<CourseDoc[]>(readCourses)
  const [openId, setOpenId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(OPEN_KEY)
    } catch {
      return null
    }
  })
  const [lessonId, setLessonId] = useState<string | null>(null)
  const [tabOpen, setTabOpen] = useState(false)
  const [tabFocused, setTabFocused] = useState(false)
  const [undo, setUndo] = useState<Undo | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [folded, setFoldedState] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  const open = courses.find((c) => c.id === openId) ?? null
  const lessonIndex = open && lessonId ? open.lessons.findIndex((l) => l.id === lessonId) : -1
  const lesson = open && lessonIndex >= 0 ? open.lessons[lessonIndex] : null

  useEffect(() => {
    try {
      if (openId) window.localStorage.setItem(OPEN_KEY, openId)
      else window.localStorage.removeItem(OPEN_KEY)
    } catch {
      // not remembered
    }
  }, [openId])

  const commit = useCallback((fn: (list: CourseDoc[]) => CourseDoc[]) => {
    setCourses((list) => {
      const next = fn(list)
      setSaveFailed(!writeCourses(next))
      return next
    })
  }, [])

  const update = useCallback(
    (fn: (doc: CourseDoc) => CourseDoc, opts: { quiet?: boolean; id?: string } = {}) => {
      // `id`: change a course that isn't open (the Learn page moves a flag, #1560).
      const target = opts.id ?? openId
      if (!target) return
      commit((list) =>
        list.map((c) => {
          if (c.id !== target) return c
          const next = fn(c)
          return {
            ...next,
            current: clampCurrent(next.current, next.lessons.length),
            changes: opts.quiet ? next.changes : (c.changes ?? 0) + 1,
            updatedAt: Date.now()
          }
        })
      )
    },
    [openId, commit]
  )

  const openCourse = useCallback(
    (id: string) => {
      const c = courses.find((x) => x.id === id)
      setOpenId(id)
      const first = c?.lessons[Math.max(0, Math.min((c?.current ?? 1) - 1, c.lessons.length - 1))]
      setLessonId(first?.id ?? null)
      setTabOpen(!!first)
      setTabFocused(!!first)
    },
    [courses]
  )
  const closeBuilder = useCallback(() => {
    setOpenId(null)
    setTabOpen(false)
    setTabFocused(false)
    setPreviewing(false)
    setFoldedState(false)
  }, [])
  const setFolded = useCallback(
    (on: boolean) => {
      setFoldedState(on)
      // Folded, the lesson is written in its editor tab again.
      if (on && lessonId) {
        setTabOpen(true)
        setTabFocused(true)
      }
    },
    [lessonId]
  )
  const addCourse = useCallback(
    (doc: CourseDoc) => {
      commit((list) => [doc, ...list.filter((c) => c.id !== doc.id)])
      setOpenId(doc.id)
      setLessonId(doc.lessons[0]?.id ?? null)
      setTabOpen(true)
      setTabFocused(true)
    },
    [commit]
  )
  const deleteCourse = useCallback(
    (id: string) => {
      let removed: { doc: CourseDoc; at: number } | null = null
      commit((list) => {
        const at = list.findIndex((c) => c.id === id)
        if (at >= 0) removed = { doc: list[at], at }
        return list.filter((c) => c.id !== id)
      })
      if (openId === id) closeBuilder()
      setUndo({
        label: 'Course deleted.',
        restore: () => {
          const r = removed as { doc: CourseDoc; at: number } | null
          if (!r) return
          commit((list) => {
            const next = [...list]
            next.splice(Math.min(r.at, next.length), 0, r.doc)
            return next
          })
        }
      })
    },
    [commit, openId, closeBuilder]
  )
  const selectLesson = useCallback((id: string) => {
    setLessonId(id)
    setTabOpen(true)
    setTabFocused(true)
  }, [])
  const addLesson = useCallback(() => {
    const l = lessonTemplate(`Lesson ${(open?.lessons.length ?? 0) + 1}`)
    update((d) => ({ ...d, lessons: [...d.lessons, l] }))
    selectLesson(l.id)
  }, [open, update, selectLesson])
  const updateLesson = useCallback(
    (id: string, patch: Partial<CourseLessonDoc>) =>
      update((d) => ({ ...d, lessons: d.lessons.map((l) => (l.id === id ? { ...l, ...patch } : l)) })),
    [update]
  )
  const moveLesson = useCallback(
    (from: number, to: number) =>
      update((d) => {
        if (from === to || from < 0 || from >= d.lessons.length) return d
        const lessons = [...d.lessons]
        const [l] = lessons.splice(from, 1)
        lessons.splice(Math.max(0, Math.min(lessons.length, to)), 0, l)
        return { ...d, lessons }
      }),
    [update]
  )
  const duplicateLesson = useCallback(
    (id: string) =>
      update((d) => {
        const i = d.lessons.findIndex((l) => l.id === id)
        if (i < 0) return d
        const copy = { ...d.lessons[i], id: newId(), title: `${d.lessons[i].title} (copy)` }
        const lessons = [...d.lessons]
        lessons.splice(i + 1, 0, copy)
        return { ...d, lessons }
      }),
    [update]
  )
  const deleteLesson = useCallback(
    (id: string) => {
      if (!open) return
      const at = open.lessons.findIndex((l) => l.id === id)
      if (at < 0) return
      const removed = open.lessons[at]
      const before = open.current
      update((d) => ({
        ...d,
        lessons: d.lessons.filter((l) => l.id !== id),
        current: at < d.current ? d.current - 1 : d.current
      }))
      if (lessonId === id) {
        const nextL = open.lessons[at + 1] ?? open.lessons[at - 1]
        if (nextL) setLessonId(nextL.id)
        else {
          setLessonId(null)
          setTabOpen(false)
          setTabFocused(false)
        }
      }
      setUndo({
        label: `"${removed.title}" deleted.`,
        restore: () =>
          update((d) => {
            const lessons = [...d.lessons]
            lessons.splice(Math.min(at, lessons.length), 0, removed)
            return { ...d, lessons, current: before }
          })
      })
    },
    [open, update, lessonId]
  )
  const setCurrent = useCallback((n: number) => update((d) => ({ ...d, current: n })), [update])
  const runUndo = useCallback(() => {
    undo?.restore()
    setUndo(null)
  }, [undo])
  const dismissUndo = useCallback(() => setUndo(null), [])
  const closeTab = useCallback(() => {
    setTabOpen(false)
    setTabFocused(false)
  }, [])

  // The undo toast goes quietly after a while.
  useEffect(() => {
    if (!undo) return
    const t = window.setTimeout(() => setUndo(null), 12000)
    return () => window.clearTimeout(t)
  }, [undo])

  const api = useMemo<CourseBuilderApi>(
    () => ({
      courses,
      open,
      lesson,
      lessonIndex,
      tabOpen: tabOpen && !!lesson,
      tabFocused: tabFocused && tabOpen && !!lesson && !!open,
      setTabFocused,
      closeTab,
      saveFailed,
      openCourse,
      closeBuilder,
      addCourse,
      deleteCourse,
      update,
      selectLesson,
      addLesson,
      updateLesson,
      moveLesson,
      duplicateLesson,
      deleteLesson,
      setCurrent,
      undo,
      runUndo,
      dismissUndo,
      previewing,
      setPreviewing,
      folded,
      setFolded
    }),
    [courses, open, lesson, lessonIndex, tabOpen, tabFocused, closeTab, saveFailed, openCourse, closeBuilder, addCourse, deleteCourse, update, selectLesson, addLesson, updateLesson, moveLesson, duplicateLesson, deleteLesson, setCurrent, undo, runUndo, dismissUndo, previewing, folded, setFolded]
  )
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>
}

export function useCourseBuilder(): CourseBuilderApi {
  const v = useContext(Ctx)
  if (!v) throw new Error('useCourseBuilder must be used within a CourseBuilderProvider')
  return v
}
