import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  blocksToMarkdown,
  courseFromFiles,
  courseToFiles,
  hasMoreComing,
  lessonTemplate,
  markdownToBlocks,
  newCourse,
  NotACourseError,
  pupilCopy,
  quizDraftFrom,
  quizDraftProblems,
  quizToMarkdown,
  stripTeacherNotes,
  visibleLessonIndexes,
  type CourseDoc
} from '../src/shared/course-doc'
import { courseFromZip, unzipToFiles, zipCourse } from '../src/shared/course-zip'
import { parseQuiz } from '../src/shared/quiz'
import { splitLessonSteps } from '../src/shared/lesson-steps'

const sample = (): CourseDoc => {
  const c = newCourse('Pico robots · Year 9')
  c.lessons = ['Meet your Pico', 'Make it print', 'Blink an LED', 'Read a button', 'Drive a motor'].map((t) => ({
    ...lessonTemplate(t),
    answer: `# answer for ${t}\nprint("${t}")\n`
  }))
  c.current = 3
  return c
}

describe('course folder (#1422)', () => {
  it('writes a manifest the lesson panel can read, and reads it back with no loss', () => {
    const doc = sample()
    doc.lessons[1].hidden = true
    const files = courseToFiles(doc)
    expect(Object.keys(files)).toContain('course.yml')
    expect(Object.keys(files)).toContain('03-blink-an-led.md')
    expect(Object.keys(files)).toContain('answers/03-blink-an-led.py')
    const back = courseFromFiles(files)
    expect(back.title).toBe(doc.title)
    expect(back.current).toBe(3)
    expect(back.pupilsSee).toBe('flag')
    expect(back.lessons.map((l) => [l.title, l.body.trim(), l.code?.trim(), l.answer?.trim(), !!l.hidden])).toEqual(
      doc.lessons.map((l) => [l.title, l.body.trim(), l.code?.trim(), l.answer?.trim(), !!l.hidden])
    )
  })

  it('reads every bundled course (so any can be copied and adapted)', () => {
    const root = join(__dirname, '../src/renderer/src/courses')
    for (const dir of readdirSync(root)) {
      const files: Record<string, string> = {}
      for (const f of readdirSync(join(root, dir))) files[f] = readFileSync(join(root, dir, f), 'utf8')
      const doc = courseFromFiles(files)
      expect(doc.lessons.length).toBeGreaterThan(0)
      expect(doc.lessons.every((l) => l.body.length > 0)).toBe(true)
      // Unknown lesson fields (tip, view, blocks) survive a save.
      const again = courseFromFiles(courseToFiles(doc))
      expect(again.lessons.map((l) => l.extra)).toEqual(doc.lessons.map((l) => l.extra))
    }
  })

  it('says plainly when files are not a course', () => {
    expect(() => courseFromFiles({ 'readme.md': '# hi' })).toThrow(NotACourseError)
    expect(() => courseFromFiles({ 'course.yml': 'title: x\nlessons: []' })).toThrow(/no lessons/)
  })
})

describe('what pupils get (#1425)', () => {
  it('shows lessons up to the flag, never a hidden one, and says more are coming', () => {
    const doc = sample()
    doc.lessons[1].hidden = true
    expect(visibleLessonIndexes(doc)).toEqual([0, 2])
    const p = pupilCopy(doc)
    expect(p.lessons.map((l) => l.title)).toEqual(['Meet your Pico', 'Blink an LED'])
    expect(hasMoreComing(doc)).toBe(true)
    doc.pupilsSee = 'all'
    expect(visibleLessonIndexes(doc)).toEqual([0, 2, 3, 4])
    expect(hasMoreComing(doc)).toBe(false)
  })

  it('leaves teacher notes, answers and later lessons out of the pupil folder', () => {
    const doc = sample()
    const files = courseToFiles(pupilCopy(doc), { pupil: true })
    const all = Object.values(files).join('\n')
    expect(all).not.toContain('```teacher')
    expect(all).not.toContain('Watch for')
    expect(all).not.toContain('answer for')
    expect(all).not.toContain('Read a button')
    expect(all).not.toMatch(/pupils_see|current:|hidden:/)
    expect(Object.keys(files).some((f) => f.startsWith('answers/'))).toBe(false)
  })

  it('strips only teacher fences, not code that mentions them', () => {
    const md = 'Hi\n\n```teacher\nsecret\n```\n\n```python\nprint("```teacher")\n```\n\nBye'
    const out = stripTeacherNotes(md)
    expect(out).not.toContain('secret')
    expect(out).toContain('print("```teacher")')
    expect(out).toContain('Bye')
  })
})

describe('lesson cards (#1423)', () => {
  const blink = readFileSync(join(__dirname, '../src/renderer/src/courses/robotics/03-blink.md'), 'utf8')

  it('round-trips a real lesson through cards without changing its steps', () => {
    const blocks = markdownToBlocks(blink)
    expect(blocks.filter((b) => b.kind === 'step').length).toBe(7)
    expect(blocks.some((b) => b.kind === 'quiz')).toBe(true)
    expect(blocks.filter((b) => b.kind === 'teacher').length).toBe(3)
    const md = blocksToMarkdown(blocks)
    expect(splitLessonSteps(md)).toEqual(splitLessonSteps(blink))
    expect(markdownToBlocks(md)).toEqual(blocks)
  })

  it('the template opens with steps and a teacher note', () => {
    const blocks = markdownToBlocks(lessonTemplate().body)
    expect(blocks[0]).toEqual({ kind: 'step', title: "What you'll do" })
    expect(blocks.some((b) => b.kind === 'teacher')).toBe(true)
  })
})

describe('Insert quiz form (#1423)', () => {
  it('writes a block the shared parser reads back', () => {
    const md = quizToMarkdown({
      prompt: 'What will this code do?',
      code: 'for i in range(3):\n    led.toggle()',
      answers: [
        { text: 'Blink forever', correct: false },
        { text: 'Flash three times', correct: true },
        { text: '', correct: false }
      ],
      explanation: '`range(3)` runs\nthree times.'
    })
    const { questions, problems } = parseQuiz(md)
    expect(problems).toEqual([])
    expect(questions[0].code).toBe('for i in range(3):\n    led.toggle()')
    expect(questions[0].answers).toEqual([
      { text: 'Blink forever', correct: false },
      { text: 'Flash three times', correct: true }
    ])
    expect(questions[0].explanation).toBe('`range(3)` runs three times.')
    expect(quizDraftFrom(md)?.prompt).toBe('What will this code do?')
  })

  it('names what is missing instead of refusing silently', () => {
    expect(quizDraftProblems({ prompt: '', code: '', answers: [{ text: 'a', correct: false }], explanation: '' })).toEqual([
      'Write the question.',
      'Give at least two answers.',
      'Pick the right answer.'
    ])
  })
})

describe('course zip (#1428)', () => {
  it('round-trips with no loss', () => {
    const doc = sample()
    doc.lessons[4].hidden = true
    const back = courseFromZip(zipCourse(doc))
    expect(courseToFiles(back)).toEqual(courseToFiles(doc))
  })

  it('the pupil zip holds only what pupils see', () => {
    const files = unzipToFiles(zipCourse(pupilCopy(sample()), { pupil: true }))
    expect(Object.keys(files).filter((f) => f.endsWith('.md'))).toHaveLength(3)
  })

  it('gives a clear message for something that is not a course', () => {
    expect(() => courseFromZip(new Uint8Array([1, 2, 3]))).toThrow(NotACourseError)
  })
})

describe('class links (#1427)', async () => {
  const { courseZipSource, courseLinkForZip, rawGithubUrl } = await import('../src/renderer/src/lib/course-actions')
  const { withLesson } = await import('../src/renderer/src/components/PublishCourseDialog')
  it('reads GitHub zip links, and refuses other hosts', () => {
    expect(courseZipSource('kr:7KX2Q')).toBeNull()
    expect(courseZipSource('https://projects.kevsrobots.com/api/courses/7KX2Q/course.zip')).toBeNull()
    expect(courseZipSource('https://github.com/me/class/blob/main/pico.zip')?.url).toBe('https://raw.githubusercontent.com/me/class/main/pico.zip')
    expect(courseZipSource('https://example.com/pico.zip')).toBeNull()
    expect(courseZipSource('')).toBeNull()
  })
  it('builds a readable link that round-trips through the query string', () => {
    const zip = rawGithubUrl('https://github.com/me/class/blob/main/my course.zip')
    const link = withLesson(courseLinkForZip(zip), 3)
    const q = new URL(link).searchParams
    expect(q.get('course')).toBe(zip)
    expect(q.get('lesson')).toBe('3')
    expect(link).toContain('course=https://raw.githubusercontent.com/')
  })
})
