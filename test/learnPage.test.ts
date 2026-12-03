import { describe, expect, it } from 'vitest'
import {
  LEARN_GOALS,
  filterCourses,
  flagLabel,
  goalLessons,
  learnSections,
  lessonsDone,
  matchesSearch,
  resumeCourses,
  started
} from '../src/renderer/src/lib/learn-page'

const course = (id: string, title: string, lessons: string[], description = ''): {
  id: string
  title: string
  description: string
  lessons: { title: string }[]
} => ({ id, title, description, lessons: lessons.map((t) => ({ title: t })) })

const beginner = course('beginner', 'First Steps with MicroPython', ['Hello, Snakie', 'Variables', 'Doing maths'])
const robotics = course('robotics', 'Build a Robot on the Breadboard', ['Blink an LED', 'Drive a servo', 'Plot a sensor'])
const goal = (id: string): (typeof LEARN_GOALS)[number] => LEARN_GOALS.find((g) => g.id === id)!

describe('learn page sections (#1560)', () => {
  it('puts teaching first for teachers and projects for makers', () => {
    expect(learnSections('teacher')).toEqual(['teach', 'courses'])
    expect(learnSections('maker')).toEqual(['resume', 'projects', 'courses'])
    expect(learnSections('student')).toEqual(['resume', 'courses'])
    expect(learnSections(null)).toEqual(['resume', 'courses'])
  })
})

describe('goals and search', () => {
  it('counts the lessons on a goal, or all of them when the title matches', () => {
    expect(goalLessons(robotics, goal('light'))).toBe(1)
    expect(goalLessons(robotics, goal('robot'))).toBe(3)
    expect(goalLessons(beginner, goal('move'))).toBe(0)
  })
  it('needs every search word somewhere in the course', () => {
    expect(matchesSearch(robotics, 'servo')).toBe(true)
    expect(matchesSearch(robotics, 'servo maths')).toBe(false)
    expect(matchesSearch(robotics, '  ')).toBe(true)
  })
  it('filters by goal and search together', () => {
    expect(filterCourses([beginner, robotics], 'first', '').map((c) => c.id)).toEqual(['beginner'])
    expect(filterCourses([beginner, robotics], null, 'led').map((c) => c.id)).toEqual(['robotics'])
    expect(filterCourses([beginner, robotics], null, '')).toHaveLength(2)
  })
})

describe('keep going', () => {
  it('counts a course as started once the learner moves on', () => {
    expect(started(null)).toBe(false)
    expect(started({ lesson: 0, step: 0, done: [] })).toBe(false)
    expect(started({ lesson: 0, step: 1, done: [] })).toBe(true)
    expect(lessonsDone({ lesson: 0, step: 0, done: [0, 0, 1, 9] }, 3)).toBe(2)
  })
  it('lists started, unfinished courses, most done first', () => {
    const progress: Record<string, { lesson: number; step: number; done: number[] }> = {
      beginner: { lesson: 1, step: 0, done: [0] },
      robotics: { lesson: 2, step: 0, done: [0, 1] }
    }
    const r = resumeCourses([beginner, robotics], (id) => progress[id] ?? null)
    expect(r.map((x) => [x.course.id, x.next, x.done])).toEqual([
      ['robotics', 2, 2],
      ['beginner', 1, 1]
    ])
    progress.robotics.done = [0, 1, 2]
    expect(resumeCourses([beginner, robotics], (id) => progress[id] ?? null).map((x) => x.course.id)).toEqual(['beginner'])
  })
})

describe('flag label', () => {
  it('says what pupils can see', () => {
    const lessons = [1, 2, 3]
    expect(flagLabel({ pupilsSee: 'all', current: 1, lessons })).toBe('All lessons visible')
    expect(flagLabel({ pupilsSee: 'flag', current: 1, lessons })).toBe('Pupils see lesson 1')
    expect(flagLabel({ pupilsSee: 'flag', current: 3, lessons })).toBe('Pupils see lessons 1 to 3')
    expect(flagLabel({ pupilsSee: 'flag', current: 0, lessons })).toBe('Pupils see no lessons yet')
  })
})
