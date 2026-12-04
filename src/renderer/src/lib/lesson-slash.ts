/**
 * THE LESSON EDITOR'S `/` MENU — the pure parts.
 * =============================================================================
 *
 * A lesson is edited as one flowing page: text is typed straight in, and code,
 * quizzes, teacher notes, challenges and new steps come from a `/` typed at
 * the start of an empty line (or the toolbar's Add button, which opens the
 * same menu). The blocks still show as cards; the file underneath is the same
 * markdown as before (`shared/course-doc.ts`).
 *
 * DOM-free so it can be unit tested (`test/lessonSlash.test.ts`).
 */
import { blocksToMarkdown, markdownToBlocks, type LessonBlock } from '../../../shared/course-doc'

export type SlashKind = 'code' | 'quiz' | 'teacher' | 'challenge' | 'step' | 'heading' | 'list' | 'numbered'

export interface SlashItem {
  kind: SlashKind
  title: string
  hint: string
  /** What follows the `/`, plus other words that find it. */
  keys: string[]
  group: 'Lesson blocks' | 'Text'
}

export const SLASH_ITEMS: SlashItem[] = [
  { kind: 'code', title: 'Code', hint: 'Pupils get Put in editor and Run this', keys: ['code', 'python', 'program'], group: 'Lesson blocks' },
  { kind: 'quiz', title: 'Quiz', hint: 'A question with instant feedback', keys: ['quiz', 'question'], group: 'Lesson blocks' },
  { kind: 'teacher', title: 'Teacher note', hint: 'Pupils never see this', keys: ['note', 'teacher'], group: 'Lesson blocks' },
  { kind: 'challenge', title: 'Challenge', hint: 'An easier and a harder thing to try', keys: ['challenge', 'extension'], group: 'Lesson blocks' },
  { kind: 'step', title: 'New step', hint: 'Pupils press Next to get here', keys: ['step', 'new step', 'page'], group: 'Lesson blocks' },
  { kind: 'heading', title: 'Heading', hint: 'A title inside a step', keys: ['heading', 'title', 'h3'], group: 'Text' },
  { kind: 'list', title: 'List', hint: 'Bullet points', keys: ['list', 'bullet'], group: 'Text' },
  { kind: 'numbered', title: 'Numbered list', hint: '1, 2, 3', keys: ['numbered', 'ol', '123'], group: 'Text' }
]

/** The text a challenge starts with. */
export const CHALLENGE_MD = 'Pick one. You can come back for the other.\n\n- **Easier:** \n- **Extension:** '

/** What `/query` finds, best first: a key that starts with it, then one that contains it. */
export function matchSlash(query: string): SlashItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return SLASH_ITEMS
  const starts = SLASH_ITEMS.filter((it) => it.keys.some((k) => k.startsWith(q)) || it.title.toLowerCase().startsWith(q))
  const has = SLASH_ITEMS.filter((it) => !starts.includes(it) && (it.keys.some((k) => k.includes(q)) || it.title.toLowerCase().includes(q)))
  return [...starts, ...has]
}

/** The `/` command on a line, or null when the line isn't one (`/qu` → `qu`). */
export function slashQuery(line: string): string | null {
  const m = /^\/([a-z0-9 ]{0,20})$/i.exec(line.replace(/\u00a0/g, ' ').replace(/\u200b/g, ''))
  return m ? m[1] : null
}

/**
 * A place to type around every card: a text block (empty when there's nothing
 * yet) between any two non-text blocks and at the end. Empty text is dropped
 * when the lesson is saved, so the file doesn't change.
 */
export function flowBlocks(blocks: LessonBlock[]): LessonBlock[] {
  // An empty text block beside another text block is a leftover: drop it.
  const kept = blocks.filter(
    (blk, i) => !(blk.kind === 'text' && !blk.text.trim() && (blocks[i - 1]?.kind === 'text' || blocks[i + 1]?.kind === 'text'))
  )
  const out: LessonBlock[] = []
  kept.forEach((blk, i) => {
    out.push(blk)
    const next = kept[i + 1]
    if (blk.kind !== 'text' && (!next || next.kind !== 'text')) out.push({ kind: 'text', text: '' })
  })
  if (!out.length) out.push({ kind: 'text', text: '' })
  return out
}

/** A text block's markdown cut where the `/` line was (marked by `mark`): [before, after]. */
export function splitAtMark(md: string, mark: string): [string, string] {
  const at = md.indexOf(mark)
  if (at < 0) return [md, '']
  return [md.slice(0, at).replace(/\s+$/, ''), md.slice(at + mark.length).replace(/^\s+/, '')]
}

/**
 * What the editor draws: runs of steps and text become one piece of formatted
 * text (a step is just its `## heading`), and code, quizzes and teacher notes
 * stay cards between them.
 */
export type Piece = { kind: 'flow'; start: number; n: number } | { kind: 'card'; i: number }

const isFlow = (b: LessonBlock): boolean => b.kind === 'text' || b.kind === 'step'

export function lessonPieces(blocks: LessonBlock[]): Piece[] {
  const out: Piece[] = []
  for (let i = 0; i < blocks.length; i++) {
    if (!isFlow(blocks[i])) {
      out.push({ kind: 'card', i })
      continue
    }
    let j = i
    while (j < blocks.length && isFlow(blocks[j])) j++
    out.push({ kind: 'flow', start: i, n: j - i })
    i = j - 1
  }
  return out
}

/** A run's markdown, headings and all. */
export const flowMarkdown = (blocks: LessonBlock[], start: number, n: number): string => blocksToMarkdown(blocks.slice(start, start + n)).trim()

/** The same markdown, tidied the way the file will be (so a re-read doesn't move the caret). */
export const tidyFlow = (md: string): string => blocksToMarkdown(markdownToBlocks(md)).trim()

const parseFlow = (md: string): LessonBlock[] => markdownToBlocks(md)

/** Replace run [start, start+n) with what `md` now says. Not re-flowed: keeps an emptied run while typing. */
export function replaceFlow(blocks: LessonBlock[], start: number, n: number, md: string): LessonBlock[] {
  const parts = parseFlow(md)
  return [...blocks.slice(0, start), ...(parts.length ? parts : [{ kind: 'text', text: '' } as LessonBlock]), ...blocks.slice(start + n)]
}

/** Put `block` where the `/` line was in run [start, start+n), the text cut around it. */
export function insertAtSplit(
  blocks: LessonBlock[],
  start: number,
  n: number,
  before: string,
  after: string,
  block: LessonBlock
): { blocks: LessonBlock[]; at: number } {
  const next = [...blocks.slice(0, start), ...parseFlow(before), block, ...parseFlow(after), ...blocks.slice(start + n)]
  const out = flowBlocks(next)
  return { blocks: out, at: out.indexOf(block) }
}
