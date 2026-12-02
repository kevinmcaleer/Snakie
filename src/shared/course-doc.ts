/**
 * COURSE DOCUMENTS (#1422, epic #1421): the course builder's model of a course.
 * =============================================================================
 *
 * A course is a folder: `course.yml` listing the lessons, one markdown file per
 * lesson, and (new with the builder) an `answers/` folder of teacher-only answer
 * code. The builder edits a {@link CourseDoc} and writes that folder every time,
 * so a course made here can also be edited by hand or kept in Git, and the
 * bundled courses can be read back in to copy and adapt.
 *
 * Pure and DOM-free: the same functions write the zip, build the pupil copy and
 * run in the unit tests.
 *
 * What pupils get is decided in ONE place, {@link pupilCopy}:
 *   - lessons up to the flag (`current`), unless the course shows them all;
 *   - never a lesson the teacher hid;
 *   - no ```teacher notes and no answer code.
 * Lessons the pupil copy leaves out are not in what pupils download at all, so
 * editing a link can't open them early.
 */
import { parse, stringify } from 'yaml'
import { parseQuiz, type QuizQuestion } from './quiz'

export type PupilsSee = 'flag' | 'all'

export interface CourseLessonDoc {
  /** Stable id inside the builder (not written to the folder). */
  id: string
  title: string
  /** The lesson's markdown. */
  body: string
  /** Starter code, seeded into the editor when the lesson opens. */
  code?: string
  /** Teacher-only answer code, written to `answers/`. */
  answer?: string
  /** Hidden from pupils whatever the flag says. */
  hidden?: boolean
  /** Fields the builder doesn't edit (tip, view, blocks, …), kept as they were. */
  extra?: Record<string, unknown>
}

export interface CourseDoc {
  id: string
  title: string
  description: string
  emoji: string
  accent: string
  /** Lessons 1..current are visible to pupils (when `pupilsSee` is `flag`). */
  current: number
  pupilsSee: PupilsSee
  lessons: CourseLessonDoc[]
  /**
   * The board the course is written for (#1400): `virtual` for a class with
   * no kit, so Run goes to the virtual board with no question. Kept as the
   * manifest wrote it; the lessons panel reads it through `coerceBoard`.
   */
  board?: string
  /**
   * AI help for pupils (#1410). `off`: pupils on this course see no AI
   * anywhere, including the command palette and AI autocomplete. New courses
   * start `off`; a course saved before this field existed (absent) leaves AI
   * to each pupil's own settings, as before.
   */
  ai?: 'off' | 'on'
  /** Where it was last published, if anywhere. */
  published?: { host: 'link'; url: string; at: number }
  /** Changes since the last publish (for "2 changes since"). */
  changes?: number
  updatedAt: number
}

/** A course folder as path → text. */
export type CourseFiles = Record<string, string>

export const newId = (): string => Math.random().toString(36).slice(2, 10)

/** `Blink an LED` → `blink-an-led`. */
export function slugify(s: string): string {
  return (
    String(s ?? '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'lesson'
  )
}

const pad = (n: number): string => String(n).padStart(2, '0')
export const lessonFile = (i: number, title: string): string => `${pad(i + 1)}-${slugify(title)}.md`
export const answerFile = (i: number, title: string): string => `answers/${pad(i + 1)}-${slugify(title)}.py`

/** The lesson template (#1423): objectives, starter, main, challenges, plenary. */
export function lessonTemplate(title = 'New lesson'): CourseLessonDoc {
  return {
    id: newId(),
    title,
    body: [
      "## What you'll do",
      '',
      'By the end, I can:',
      '',
      '- ',
      '',
      '**Starter:** ',
      '',
      '```teacher',
      '- **Time:** 50 minutes.',
      '- **Kit:** ',
      '- **Watch for:** ',
      '```',
      '',
      '## Try it',
      '',
      'Press **Run** in the toolbar.',
      '',
      '## Challenges',
      '',
      '- **Easier:** ',
      '- **Extension:** ',
      '',
      '## What did you learn?',
      '',
      'Look back at the start. Can you now do everything on the list?'
    ].join('\n'),
    code: 'from machine import Pin\nimport time\n'
  }
}

export function newCourse(title = 'My course'): CourseDoc {
  return {
    id: newId(),
    title,
    description: '',
    emoji: '🐍',
    accent: '#34ad4f',
    current: 1,
    pupilsSee: 'flag',
    ai: 'off',
    lessons: [lessonTemplate('Lesson 1')],
    changes: 0,
    updatedAt: Date.now()
  }
}

// --- writing the folder --------------------------------------------------------

/** The course folder, as the builder writes it. Always a valid manifest. */
export function courseToFiles(doc: CourseDoc, opts: { pupil?: boolean } = {}): CourseFiles {
  const files: CourseFiles = {}
  const lessons = doc.lessons.map((l, i) => {
    const file = lessonFile(i, l.title)
    files[file] = l.body.replace(/\s+$/, '') + '\n'
    const entry: Record<string, unknown> = { title: l.title || `Lesson ${i + 1}`, file }
    if (l.code && l.code.trim()) entry.code = l.code.replace(/\s+$/, '') + '\n'
    if (!opts.pupil && l.answer && l.answer.trim()) {
      const af = answerFile(i, l.title)
      files[af] = l.answer.replace(/\s+$/, '') + '\n'
      entry.answer = af
    }
    if (!opts.pupil && l.hidden) entry.hidden = true
    for (const [k, v] of Object.entries(l.extra ?? {})) if (!(k in entry)) entry[k] = v
    return entry
  })
  const manifest: Record<string, unknown> = {
    title: doc.title || 'Untitled course',
    description: doc.description ?? '',
    emoji: doc.emoji || '🐍',
    accent: doc.accent || '#34ad4f',
    track: 'robotics'
  }
  if (doc.board) manifest.board = doc.board
  // In the pupil copy too: it is the pupil's Snakie that switches AI off.
  if (doc.ai) manifest.ai = doc.ai
  if (!opts.pupil) {
    manifest.pupils_see = doc.pupilsSee === 'all' ? 'all' : 'up-to-current'
    manifest.current = doc.current
  }
  manifest.lessons = lessons
  files['course.yml'] = stringify(manifest, { lineWidth: 0, blockQuote: 'literal' })
  return files
}

/** Remove ```teacher fences from a lesson's markdown. */
export function stripTeacherNotes(md: string): string {
  const lines = (md ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let skip: string | null = null
  let other: string | null = null
  for (const line of lines) {
    const m = /^\s*(```+|~~~+)\s*([\w-]*)/.exec(line)
    if (skip) {
      if (m && m[1][0] === skip[0] && m[1].length >= skip.length && !m[2]) skip = null
      continue
    }
    if (other) {
      out.push(line)
      if (m && m[1][0] === other[0] && m[1].length >= other.length && !m[2]) other = null
      continue
    }
    if (m && m[2].toLowerCase() === 'teacher') {
      skip = m[1]
      continue
    }
    if (m) other = m[1]
    out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Lessons a pupil sees, by their index in the teacher's list. */
export function visibleLessonIndexes(doc: CourseDoc): number[] {
  const upTo = doc.pupilsSee === 'all' ? doc.lessons.length : clampCurrent(doc.current, doc.lessons.length)
  return doc.lessons.map((_, i) => i).filter((i) => i < upTo && !doc.lessons[i].hidden)
}

export const clampCurrent = (current: number, n: number): number => Math.max(0, Math.min(n, Math.round(current || 0)))

/** True when lessons exist past what pupils can see (for "More lessons coming soon"). */
export function hasMoreComing(doc: CourseDoc): boolean {
  const vis = visibleLessonIndexes(doc)
  const last = vis.length ? vis[vis.length - 1] : -1
  return doc.lessons.some((l, i) => i > last && !l.hidden)
}

/** The course exactly as pupils get it. */
export function pupilCopy(doc: CourseDoc): CourseDoc {
  const lessons = visibleLessonIndexes(doc).map((i) => {
    const l = doc.lessons[i]
    return { id: l.id, title: l.title, body: stripTeacherNotes(l.body), code: l.code, extra: l.extra }
  })
  return { ...doc, lessons, current: lessons.length, pupilsSee: 'all', published: undefined, changes: 0 }
}

// --- reading a folder ----------------------------------------------------------

interface RawLesson {
  title?: string
  file?: string
  code?: string
  answer?: string
  hidden?: boolean
  [k: string]: unknown
}

/** Where `course.yml` sits in a set of files (a zip may wrap it in a folder). */
export function findManifest(files: CourseFiles): string | null {
  const names = Object.keys(files).filter((p) => /(^|\/)course\.ya?ml$/i.test(p))
  if (!names.length) return null
  return names.sort((a, b) => a.split('/').length - b.split('/').length)[0]
}

export class NotACourseError extends Error {}

/** Read a course folder back into a doc. Throws {@link NotACourseError} with a plain reason. */
export function courseFromFiles(files: CourseFiles, id = newId()): CourseDoc {
  const manifestPath = findManifest(files)
  if (!manifestPath) throw new NotACourseError("This isn't a Snakie course: there's no course.yml inside.")
  const dir = manifestPath.includes('/') ? manifestPath.slice(0, manifestPath.lastIndexOf('/') + 1) : ''
  let raw: Record<string, unknown>
  try {
    raw = (parse(files[manifestPath]) ?? {}) as Record<string, unknown>
  } catch {
    throw new NotACourseError("The course's course.yml couldn't be read. Is it valid YAML?")
  }
  const list = Array.isArray(raw.lessons) ? (raw.lessons as RawLesson[]) : []
  const lessons: CourseLessonDoc[] = list.map((l, i) => {
    const { title, file, code, answer, hidden, ...extra } = l ?? {}
    const body = file ? files[dir + file] ?? '' : ''
    const answerText = typeof answer === 'string' ? files[dir + answer] : undefined
    return {
      id: newId(),
      title: String(title ?? `Lesson ${i + 1}`),
      body,
      ...(typeof code === 'string' ? { code } : {}),
      ...(answerText != null ? { answer: answerText } : {}),
      ...(hidden ? { hidden: true } : {}),
      ...(Object.keys(extra).length ? { extra } : {})
    }
  })
  if (!lessons.length) throw new NotACourseError('This course has no lessons in its course.yml.')
  const pupilsSee: PupilsSee = raw.pupils_see === 'up-to-current' ? 'flag' : 'all'
  return {
    id,
    title: String(raw.title ?? 'Untitled course'),
    description: String(raw.description ?? ''),
    emoji: String(raw.emoji ?? '🐍'),
    accent: String(raw.accent ?? '#34ad4f'),
    current: clampCurrent(Number(raw.current ?? lessons.length), lessons.length),
    pupilsSee,
    lessons,
    ...(typeof raw.board === 'string' && raw.board.trim() ? { board: raw.board.trim() } : {}),
    ...(raw.ai !== undefined && raw.ai !== null ? { ai: manifestAi(raw.ai) } : {}),
    changes: 0,
    updatedAt: Date.now()
  }
}

/**
 * A manifest's `ai:` as authored → `off` or `on` (#1410). YAML turns a bare
 * `ai: off` or `ai: no` into `false`, so booleans count too; anything that
 * isn't clearly off leaves AI on. (pure)
 */
export function manifestAi(raw: unknown): 'off' | 'on' {
  if (raw === false) return 'off'
  return ['off', 'no', 'false', '0'].includes(String(raw ?? '').trim().toLowerCase()) ? 'off' : 'on'
}

// --- quiz blocks ---------------------------------------------------------------

export interface QuizDraft {
  prompt: string
  code: string
  answers: { text: string; correct: boolean }[]
  explanation: string
}

export const emptyQuiz = (): QuizDraft => ({
  prompt: '',
  code: '',
  answers: [
    { text: '', correct: true },
    { text: '', correct: false },
    { text: '', correct: false }
  ],
  explanation: ''
})

/** One question as the fenced quiz format (the inverse of parseQuiz). */
export function quizToMarkdown(q: QuizDraft | QuizQuestion): string {
  const out = [`? ${q.prompt.trim()}`]
  const code = ('code' in q && q.code ? q.code : '').replace(/\s+$/, '')
  if (code) for (const line of code.split('\n')) out.push(line.trim() ? `    ${line}` : '')
  for (const a of q.answers) if (a.text.trim()) out.push(`${a.correct ? '*' : '-'} ${a.text.trim()}`)
  const ex = ('explanation' in q && q.explanation ? q.explanation : '').trim()
  if (ex) out.push(`> ${ex.replace(/\s*\n\s*/g, ' ')}`)
  return out.join('\n')
}

/** The form's problems, in plain words, or [] when it can be inserted. */
export function quizDraftProblems(q: QuizDraft): string[] {
  const p: string[] = []
  if (!q.prompt.trim()) p.push('Write the question.')
  const filled = q.answers.filter((a) => a.text.trim())
  if (filled.length < 2) p.push('Give at least two answers.')
  if (!filled.some((a) => a.correct)) p.push('Pick the right answer.')
  return p
}

/** A quiz block's first question as a form draft (or null if it doesn't parse). */
export function quizDraftFrom(block: string): QuizDraft | null {
  const { questions } = parseQuiz(block)
  const q = questions[0]
  if (!q) return null
  return {
    prompt: q.prompt,
    code: q.code ?? '',
    answers: q.answers.map((a) => ({ ...a })),
    explanation: q.explanation ?? ''
  }
}

// --- lesson blocks (the builder's card editor) ---------------------------------

export type LessonBlock =
  | { kind: 'step'; title: string }
  | { kind: 'text'; text: string }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'quiz'; text: string }
  | { kind: 'teacher'; text: string }

const FENCE = /^\s*(```+|~~~+)\s*([\w-]*)\s*$/
const OPEN_FENCE = /^\s*(```+|~~~+)\s*([\w-]*)/

/** Cut a lesson's markdown into the cards the builder edits. */
export function markdownToBlocks(md: string): LessonBlock[] {
  const lines = (md ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out: LessonBlock[] = []
  let buf: string[] = []
  const flush = (): void => {
    const text = buf.join('\n').replace(/^\n+|\s+$/g, '')
    if (text) out.push({ kind: 'text', text })
    buf = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const h = /^##\s+(.*?)\s*#*\s*$/.exec(line)
    if (h) {
      flush()
      out.push({ kind: 'step', title: h[1] })
      continue
    }
    const m = OPEN_FENCE.exec(line)
    if (m) {
      const body: string[] = []
      let j = i + 1
      for (; j < lines.length; j++) {
        const c = FENCE.exec(lines[j])
        if (c && c[1][0] === m[1][0] && c[1].length >= m[1].length && !c[2]) break
        body.push(lines[j])
      }
      flush()
      const lang = (m[2] || '').toLowerCase()
      const text = body.join('\n')
      if (lang === 'quiz') out.push({ kind: 'quiz', text })
      else if (lang === 'teacher') out.push({ kind: 'teacher', text })
      else out.push({ kind: 'code', lang: lang || 'python', text })
      i = j
      continue
    }
    buf.push(line)
  }
  flush()
  return out
}

const fenceFor = (text: string): string => {
  let f = '```'
  while (text.includes(f)) f += '`'
  return f
}

/** The cards back to markdown. */
export function blocksToMarkdown(blocks: LessonBlock[]): string {
  return (
    blocks
      .map((b) => {
        switch (b.kind) {
          case 'step':
            return `## ${b.title.trim() || 'New step'}`
          case 'text':
            return b.text.replace(/\s+$/, '')
          default: {
            const lang = b.kind === 'code' ? b.lang || 'python' : b.kind
            const text = b.text.replace(/\s+$/, '')
            const f = fenceFor(text)
            return `${f}${lang}\n${text}\n${f}`
          }
        }
      })
      .filter((s) => s.trim() !== '')
      .join('\n\n') + '\n'
  )
}

/** The step titles of a lesson, for the outline's "7 steps". */
export function stepCount(md: string): number {
  return Math.max(1, markdownToBlocks(md).filter((b) => b.kind === 'step').length)
}
export const hasQuiz = (md: string): boolean => markdownToBlocks(md).some((b) => b.kind === 'quiz')
