/**
 * LESSON STEPS (#1416, epic #1412): one idea per step.
 * =============================================================================
 *
 * A lesson is still one markdown file. The panel shows it a step at a time, and
 * the headings say where the steps are:
 *
 *   - two or more `##` headings: each `##` starts a step;
 *   - otherwise each `###` starts one, and anything before the first `###` is a
 *     step of its own, titled by the lesson's single `##` (how the bundled
 *     lessons were written before steps existed).
 *
 * Headings inside fenced code never count. Each step's body is then cut into
 * segments: ordinary markdown, a `quiz` fence (see quiz.ts), a `teacher`
 * fence, the notes only the teacher view shows, and a `pio-challenge` fence
 * (see pio/challenge.ts), a timing goal Snakie checks.
 */

export interface LessonStep {
  title: string
  body: string
}

export type LessonSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'quiz'; text: string }
  | { kind: 'teacher'; text: string }
  | { kind: 'pio-challenge'; text: string }

const FENCE = /^\s*(```+|~~~+)\s*([\w-]*)/

/** Line indexes that sit inside (or open/close) a fenced block. */
function fencedLines(lines: string[]): Set<number> {
  const inside = new Set<number>()
  let open: string | null = null
  lines.forEach((l, i) => {
    const m = FENCE.exec(l)
    if (open) {
      inside.add(i)
      if (m && m[1][0] === open[0] && m[1].length >= open.length && !m[2]) open = null
    } else if (m) {
      inside.add(i)
      open = m[1]
    }
  })
  return inside
}

const heading = (line: string): { level: number; text: string } | null => {
  const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
  return m ? { level: m[1].length, text: m[2] } : null
}

export function splitLessonSteps(markdown: string, fallbackTitle = ''): LessonStep[] {
  const lines = (markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  const fenced = fencedLines(lines)
  const heads = lines
    .map((l, i) => (fenced.has(i) ? null : { i, h: heading(l) }))
    .filter((x): x is { i: number; h: { level: number; text: string } } => !!x?.h)
  const h2 = heads.filter((x) => x.h.level === 2)
  const level = h2.length >= 2 ? 2 : 3
  const cuts = heads.filter((x) => x.h.level === level)

  const steps: LessonStep[] = []
  const firstCut = cuts.length ? cuts[0].i : lines.length
  // Everything before the first cut: titled by a higher heading in it, if any.
  const pre = lines.slice(0, firstCut)
  const preHead = heads.find((x) => x.i < firstCut && x.h.level < level)
  const preBody = pre.filter((_, i) => i !== preHead?.i).join('\n').trim()
  if (preBody) steps.push({ title: preHead?.h.text ?? fallbackTitle, body: preBody })

  cuts.forEach((c, n) => {
    const end = n + 1 < cuts.length ? cuts[n + 1].i : lines.length
    steps.push({ title: c.h.text, body: lines.slice(c.i + 1, end).join('\n').trim() })
  })
  if (!steps.length) steps.push({ title: preHead?.h.text ?? fallbackTitle, body: '' })
  return steps
}

/** Cut a step's markdown into ordinary text, quiz blocks and teacher notes. */
export function splitSegments(markdown: string): LessonSegment[] {
  const lines = (markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out: LessonSegment[] = []
  let buf: string[] = []
  const flush = (): void => {
    const text = buf.join('\n').trim()
    if (text) out.push({ kind: 'markdown', text })
    buf = []
  }
  for (let i = 0; i < lines.length; i++) {
    const m = FENCE.exec(lines[i])
    const kind = m?.[2]?.toLowerCase()
    if (m && (kind === 'quiz' || kind === 'teacher' || kind === 'pio-challenge')) {
      const body: string[] = []
      let j = i + 1
      for (; j < lines.length; j++) {
        const close = FENCE.exec(lines[j])
        if (close && close[1][0] === m[1][0] && close[1].length >= m[1].length && !close[2]) break
        body.push(lines[j])
      }
      flush()
      out.push({ kind: kind as 'quiz' | 'teacher' | 'pio-challenge', text: body.join('\n') })
      i = j
      continue
    }
    // Ordinary fences pass through whole, so a ``` line inside one isn't misread.
    if (m) {
      buf.push(lines[i])
      let j = i + 1
      for (; j < lines.length; j++) {
        buf.push(lines[j])
        const close = FENCE.exec(lines[j])
        if (close && close[1][0] === m[1][0] && close[1].length >= m[1].length && !close[2]) break
      }
      i = j
      continue
    }
    buf.push(lines[i])
  }
  flush()
  return out
}

/** True when a code block reads as a whole program rather than a line to add. */
export function isWholeProgram(code: string): boolean {
  return /^\s*(import|from)\s+\w/m.test(code)
}
