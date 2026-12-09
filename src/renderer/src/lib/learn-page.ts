/**
 * THE FULL-SCREEN LEARN PAGE (#1560, epic #1563) — pure helpers.
 * =============================================================================
 *
 * Learn answers three questions, in an order that depends on who is asking:
 *   - what do you want to learn?        (goal chips + search over the courses)
 *   - what is there to learn?           (the course cards)
 *   - how do I make a course?           (teachers first; makers get one line)
 *
 * These helpers decide the section order, filter the courses by goal and search
 * text, and pick the courses to "keep going" with. DOM-free so they unit-test
 * in node (`test/learnPage.test.ts`).
 */
import type { Role } from './role'

/** The page's sections, top to bottom. */
export type LearnSection = 'teach' | 'resume' | 'projects' | 'courses'

/** Section order for a role (null: no role chosen). */
export function learnSections(role: Role | null): LearnSection[] {
  switch (role) {
    case 'teacher':
      return ['teach', 'courses']
    case 'maker':
      return ['resume', 'projects', 'courses']
    case 'student':
    default:
      return ['resume', 'courses']
  }
}

/** A goal chip: a plain-words goal and the lesson words that match it. */
export interface LearnGoal {
  id: string
  label: string
  /** Matched against course and lesson titles (case-insensitive). */
  match: RegExp
}

export const LEARN_GOALS: readonly LearnGoal[] = [
  { id: 'first', label: 'Write my first program', match: /\bhello\b|variables|maths|first steps/i },
  { id: 'light', label: 'Lights and sound', match: /\blight\b|\bled\b|blink|tune|noise|fad(e|ing)|neopixel/i },
  { id: 'sensor', label: 'Read a sensor', match: /sensor|button|plot|multimeter/i },
  { id: 'move', label: 'Move motors and servos', match: /servo|motor|joint|pose/i },
  { id: 'robot', label: 'Build a robot', match: /robot/i },
  { id: 'blocks', label: 'Use blocks', match: /block/i },
  { id: 'pio', label: 'Exact timing with PIO', match: /\bpio\b/i }
]

/** The minimum of a course these helpers read. */
export interface LearnCourse {
  id: string
  title: string
  description: string
  lessons: readonly { title: string }[]
}

/** How many lessons of a course match a goal (the course title counts as all). */
export function goalLessons(course: LearnCourse, goal: LearnGoal): number {
  if (goal.match.test(course.title)) return course.lessons.length
  return course.lessons.filter((l) => goal.match.test(l.title)).length
}

/** Whether a course matches the search text: every word somewhere in it. */
export function matchesSearch(course: LearnCourse, text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = [course.title, course.description, ...course.lessons.map((l) => l.title)].join(' ').toLowerCase()
  return words.every((w) => hay.includes(w))
}

/** The courses to show for a goal chip (null: all) and search text. */
export function filterCourses<C extends LearnCourse>(courses: readonly C[], goalId: string | null, text: string): C[] {
  const goal = goalId ? LEARN_GOALS.find((g) => g.id === goalId) : undefined
  return courses.filter((c) => (!goal || goalLessons(c, goal) > 0) && matchesSearch(c, text))
}

/** Remembered progress, as the tutorials store keeps it. */
export interface LearnProgress {
  lesson: number
  step: number
  done: readonly number[]
}

/** True once a learner has started a course (moved on, or finished a lesson). */
export function started(p: LearnProgress | null | undefined): boolean {
  return !!p && (p.lesson > 0 || p.step > 0 || p.done.length > 0)
}

/** Lessons finished, capped at the course's length. */
export function lessonsDone(p: LearnProgress | null | undefined, total: number): number {
  if (!p) return 0
  return new Set(p.done.filter((i) => i >= 0 && i < total)).size
}

/**
 * Courses to "keep going" with: started and not finished, most done first,
 * at most `max`.
 */
export function resumeCourses<C extends LearnCourse>(
  courses: readonly C[],
  progressOf: (id: string) => LearnProgress | null,
  max = 2
): { course: C; next: number; done: number }[] {
  return courses
    .map((course) => {
      const p = progressOf(course.id)
      const total = course.lessons.length
      return { course, p, done: lessonsDone(p, total), next: Math.min(p?.lesson ?? 0, Math.max(0, total - 1)) }
    })
    .filter((r) => started(r.p) && r.done < r.course.lessons.length)
    .sort((a, b) => b.done - a.done)
    .slice(0, max)
    .map(({ course, next, done }) => ({ course, next, done }))
}

/** "Pupils see lessons 1 to 3" / "All lessons visible" for a teacher's course. */
export function flagLabel(c: { pupilsSee: 'flag' | 'all'; current: number; lessons: readonly unknown[] }): string {
  if (c.pupilsSee === 'all') return 'All lessons visible'
  if (c.current <= 0) return 'Pupils see no lessons yet'
  if (c.current === 1) return 'Pupils see lesson 1'
  return `Pupils see lessons 1 to ${c.current}`
}
