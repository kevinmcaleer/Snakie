import { describe, expect, it, vi, beforeEach } from 'vitest'
import { coerceBoard, lessonBoard, type Course, type Lesson } from '../src/renderer/src/lib/courses'
import { courseFromFiles, courseToFiles } from '../src/shared/course-doc'
import { courseFromDoc } from '../src/renderer/src/store/course-builder'
import { switchToVirtualBoard } from '../src/renderer/src/lib/virtual-board-action'
import { VIRTUAL_PORT_PATH } from '../src/shared/virtual-device'

/** The virtual board as a first-class choice (#1400). */
describe('a lesson can ask for the virtual board or any board', () => {
  it('reads the words a teacher might write', () => {
    for (const v of ['virtual', 'Virtual board', 'simulator', 'sim', 'virtual_board']) {
      expect(coerceBoard(v), v).toBe('virtual')
    }
    expect(coerceBoard('any')).toBe('any')
    expect(coerceBoard('any board')).toBe('any')
    expect(coerceBoard('pico')).toBeUndefined()
    expect(coerceBoard(undefined)).toBeUndefined()
  })

  it('a lesson inherits the course board and can override it', () => {
    const lesson = (board?: Lesson['board']): Lesson => ({ title: 't', body: '', board })
    const course = (board?: Course['board']): Course => ({
      id: 'c',
      title: 'c',
      description: '',
      emoji: '',
      accent: '',
      track: 'robotics',
      board,
      lessons: []
    })
    expect(lessonBoard(course(), lesson())).toBe('any')
    expect(lessonBoard(course('virtual'), lesson())).toBe('virtual')
    expect(lessonBoard(course('virtual'), lesson('any'))).toBe('any')
    expect(lessonBoard(course(), lesson('virtual'))).toBe('virtual')
  })

  it('a teacher course keeps its board through the builder and the pupil copy', () => {
    const files = {
      'course.yml': [
        'title: No-kit Monday',
        'board: virtual',
        'lessons:',
        '  - title: Blink',
        '    file: 01.md',
        '  - title: On your Pico',
        '    file: 02.md',
        '    board: any'
      ].join('\n'),
      '01.md': '# Blink',
      '02.md': '# Pico'
    }
    const doc = courseFromFiles(files)
    expect(doc.board).toBe('virtual')
    const again = courseFromFiles(courseToFiles(doc, { pupil: true }))
    expect(again.board).toBe('virtual')
    const course = courseFromDoc(again, 'x')
    expect(lessonBoard(course, course.lessons[0])).toBe('virtual')
    expect(lessonBoard(course, course.lessons[1])).toBe('any')
  })
})

describe('Use the virtual board, as an action', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k)
      }
    })
  })

  const fake = (state: string, path: string | null) => {
    const calls: string[] = []
    return {
      calls,
      api: {
        getStatus: async () => ({ state, path }),
        disconnect: async () => void calls.push('disconnect'),
        connect: async (p: string) => void calls.push(`connect ${p}`)
      }
    }
  }

  it('connects the virtual board when nothing is connected', async () => {
    const f = fake('disconnected', null)
    await switchToVirtualBoard(f.api)
    expect(f.calls).toEqual([`connect ${VIRTUAL_PORT_PATH}`])
  })

  it('leaves a real board for the virtual one, on purpose', async () => {
    const f = fake('connected', '/dev/ttyACM0')
    await switchToVirtualBoard(f.api)
    expect(f.calls).toEqual(['disconnect', `connect ${VIRTUAL_PORT_PATH}`])
  })

  it('does nothing when already on the virtual board', async () => {
    const f = fake('connected', VIRTUAL_PORT_PATH)
    await switchToVirtualBoard(f.api)
    expect(f.calls).toEqual([])
  })
})
