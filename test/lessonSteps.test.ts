import { describe, expect, it } from 'vitest'
import { parseQuiz } from '../src/shared/quiz'
import { isWholeProgram, splitLessonSteps, splitSegments } from '../src/shared/lesson-steps'

describe('parseQuiz (#1418)', () => {
  it('reads one question with a correct answer and an explanation', () => {
    const { questions, problems } = parseQuiz('? What is 2 + 2?\n- 3\n* 4\n- 5\n> Two and two make four.')
    expect(problems).toEqual([])
    expect(questions).toHaveLength(1)
    expect(questions[0].prompt).toBe('What is 2 + 2?')
    expect(questions[0].answers.map((a) => a.correct)).toEqual([false, true, false])
    expect(questions[0].explanation).toBe('Two and two make four.')
  })

  it('reads several questions in one block', () => {
    const { questions, problems } = parseQuiz('? One\n* a\n- b\n\n? Two\n- c\n* d')
    expect(problems).toEqual([])
    expect(questions.map((q) => q.prompt)).toEqual(['One', 'Two'])
  })

  it('keeps indented code under the question, dedented', () => {
    const src = '? What will this do?\n    for i in range(3):\n        led.toggle()\n- Blink forever\n* Flash three times'
    const { questions, problems } = parseQuiz(src)
    expect(problems).toEqual([])
    expect(questions[0].code).toBe('for i in range(3):\n    led.toggle()')
  })

  it('joins a plain line after the question onto it', () => {
    expect(parseQuiz('? Which pin\nis the LED on?\n* LED\n- 15').questions[0].prompt).toBe(
      'Which pin is the LED on?'
    )
  })

  it('reports a question with no correct answer', () => {
    expect(parseQuiz('? Q\n- a\n- b').problems[0].message).toMatch(/no correct answer/)
  })

  it('reports more than one correct answer', () => {
    expect(parseQuiz('? Q\n* a\n* b').problems[0].message).toMatch(/more than one correct/)
  })

  it('reports an answer before any question', () => {
    expect(parseQuiz('- a\n? Q\n* b').problems[0].message).toMatch(/before any question/)
  })

  it('reports a stray line after the answers', () => {
    const { problems } = parseQuiz('? Q\n* a\nhello')
    expect(problems[0]).toMatchObject({ line: 3 })
  })

  it('reports an empty block', () => {
    expect(parseQuiz('').problems).toHaveLength(1)
  })
})

describe('splitLessonSteps (#1416)', () => {
  it('splits on ## when there are several', () => {
    const steps = splitLessonSteps('## One\nA\n\n## Two\nB\n### Not a step\nC')
    expect(steps.map((s) => s.title)).toEqual(['One', 'Two'])
    expect(steps[1].body).toContain('### Not a step')
  })

  it('splits on ### under a single ## title (the older lessons)', () => {
    const steps = splitLessonSteps('## Blink an LED\nIntro\n\n### Try it\nRun\n\n### Now you\nChange')
    expect(steps.map((s) => s.title)).toEqual(['Blink an LED', 'Try it', 'Now you'])
    expect(steps[0].body).toBe('Intro')
  })

  it('ignores headings inside code fences', () => {
    const steps = splitLessonSteps('## A\nx\n```python\n## not a heading\n```\n## B\ny')
    expect(steps.map((s) => s.title)).toEqual(['A', 'B'])
  })

  it('uses the fallback title for a lesson with no headings', () => {
    expect(splitLessonSteps('Just text', 'Lesson')).toEqual([{ title: 'Lesson', body: 'Just text' }])
  })
})

describe('splitSegments', () => {
  it('pulls quiz and teacher fences out of the markdown', () => {
    const segs = splitSegments('Hello\n\n```quiz\n? Q\n* a\n```\n\n```teacher\nKit: Pico\n```\nBye')
    expect(segs.map((s) => s.kind)).toEqual(['markdown', 'quiz', 'teacher', 'markdown'])
    expect(segs[1].text).toBe('? Q\n* a')
  })

  it('leaves ordinary code fences in the markdown', () => {
    const segs = splitSegments('```python\nprint(1)\n```')
    expect(segs).toEqual([{ kind: 'markdown', text: '```python\nprint(1)\n```' }])
  })
})

describe('isWholeProgram', () => {
  it('treats code with an import as a whole program', () => {
    expect(isWholeProgram('from machine import Pin\nled = Pin("LED")')).toBe(true)
    expect(isWholeProgram('    time.sleep(0.1)')).toBe(false)
  })
})
