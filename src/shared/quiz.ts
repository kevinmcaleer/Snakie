/**
 * QUIZ BLOCKS (#1418, epic #1412): the fenced `quiz` format, shared with
 * kevsrobots.com.
 * =============================================================================
 *
 * A quiz is a fenced code block in a lesson's markdown:
 *
 *     ```quiz
 *     ? What will this code do?
 *         for i in range(3):
 *             led.toggle()
 *     - Blink forever
 *     * Flash on, off, on, then stop
 *     - Nothing
 *     > `range(3)` runs the loop three times.
 *     ```
 *
 * `?` starts a question, `-` is a wrong answer, `*` the correct one, `>` the
 * explanation shown once it is answered. Lines indented four spaces (or a tab)
 * straight after the question are code, for "what will this code do?". A plain
 * line after the question continues it. Several questions can share one block.
 *
 * Pure and DOM-free so the same file can be loaded by the Jekyll site. A block
 * nothing understands still reads sensibly as a code block, which is why the
 * format is a fence rather than custom markdown syntax.
 */

export interface QuizAnswer {
  text: string
  correct: boolean
}

export interface QuizQuestion {
  prompt: string
  /** Code shown under the prompt, already dedented. */
  code?: string
  answers: QuizAnswer[]
  explanation?: string
  /** 1-based line of the `?` within the block. */
  line: number
}

export interface QuizProblem {
  /** 1-based line within the block. */
  line: number
  message: string
}

export interface ParsedQuiz {
  questions: QuizQuestion[]
  problems: QuizProblem[]
}

const CODE_INDENT = /^( {4}|\t)/

export function parseQuiz(source: string): ParsedQuiz {
  const questions: QuizQuestion[] = []
  const problems: QuizProblem[] = []
  let q: (QuizQuestion & { codeLines: string[] }) | null = null
  const lines = (source ?? '').replace(/\r\n?/g, '\n').split('\n')

  const finish = (): void => {
    if (!q) return
    const code = q.codeLines.join('\n').replace(/\n+$/, '')
    const { codeLines: _drop, ...rest } = q
    void _drop
    const done: QuizQuestion = { ...rest, ...(code ? { code } : {}) }
    if (!done.answers.length) {
      problems.push({ line: done.line, message: `"${done.prompt}" has no answers. Add them with - and *.` })
    } else {
      const right = done.answers.filter((a) => a.correct).length
      if (right === 0)
        problems.push({ line: done.line, message: `"${done.prompt}" has no correct answer. Mark it with *.` })
      else if (right > 1)
        problems.push({ line: done.line, message: `"${done.prompt}" has more than one correct answer. Keep one *.` })
    }
    questions.push(done)
    q = null
  }

  lines.forEach((raw, i) => {
    const line = i + 1
    const trimmed = raw.trim()
    // Code under the prompt: indented, before any answer.
    if (q && !q.answers.length && (CODE_INDENT.test(raw) || (trimmed === '' && q.codeLines.length))) {
      q.codeLines.push(raw.replace(CODE_INDENT, ''))
      return
    }
    if (!trimmed) return
    const mark = trimmed[0]
    const text = trimmed.slice(1).trim()
    if (mark === '?' ) {
      finish()
      if (!text) problems.push({ line, message: 'A question line (?) has no text.' })
      q = { prompt: text, answers: [], line, codeLines: [] }
      return
    }
    if (mark === '-' || mark === '*') {
      if (!q) {
        problems.push({ line, message: 'An answer comes before any question. Start a question with ?.' })
        return
      }
      q.answers.push({ text, correct: mark === '*' })
      return
    }
    if (mark === '>') {
      if (!q) {
        problems.push({ line, message: 'An explanation (>) comes before any question.' })
        return
      }
      q.explanation = q.explanation ? `${q.explanation} ${text}` : text
      return
    }
    if (q && !q.answers.length && !q.codeLines.length) {
      q.prompt = q.prompt ? `${q.prompt} ${trimmed}` : trimmed
      return
    }
    problems.push({
      line,
      message: `Line ${line} isn't part of a question. Start it with ?, -, * or >.`
    })
  })
  finish()
  if (!questions.length && !problems.length) problems.push({ line: 1, message: 'This quiz has no questions. Start one with ?.' })
  return { questions, problems }
}
