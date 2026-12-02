/**
 * HELP SEARCH (#1512, epic #1508): full-text search over the Help pages, the
 * parts in this project and the bundled lessons.
 *
 * Pure and unit-tested. The panel builds the documents (so the dialect filter
 * and the project's parts apply) and calls {@link searchHelp} on each keystroke;
 * 156 pages plus a few dozen lessons is small enough to scan in memory.
 */

export type HelpDocKind = 'part' | 'article' | 'lesson'

export interface HelpDoc {
  /** Article id, or `lesson:<course>/<index>` for a lesson. */
  id: string
  kind: HelpDocKind
  title: string
  /** Where it lives, shown under the title ("Instruments", "Part on your board"). */
  where: string
  /** Markdown body; flattened to plain text for matching and snippets. */
  body: string
  /** Added to the score: the panel lowers the refactoring tips, which mention
   *  hardware in their code samples rather than explain it. */
  rank?: number
}

export interface HelpHit {
  doc: HelpDoc
  score: number
  /** Snippet split around the first match, so the view can mark it safely. */
  snippet: { before: string; match: string; after: string } | null
}

/** Markdown to searchable plain text: no fences, marks, links or tags. */
export function plainText(md: string): string {
  return (md ?? '')
    .replace(/^---\n[\s\S]*?\n---\n/, '') // part help front matter
    .replace(/```[^\n]*\n/g, '')
    .replace(/```/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const SNIPPET_BEFORE = 40
const SNIPPET_AFTER = 90

function snippetAt(text: string, at: number, len: number): HelpHit['snippet'] {
  let start = Math.max(0, at - SNIPPET_BEFORE)
  // Start on a word (or the sentence) rather than mid-word.
  if (start > 0) {
    const dot = text.lastIndexOf('. ', at)
    if (dot >= start - 20 && dot < at) start = dot + 2
    else {
      const sp = text.indexOf(' ', start)
      if (sp !== -1 && sp < at) start = sp + 1
    }
  }
  let end = Math.min(text.length, at + len + SNIPPET_AFTER)
  if (end < text.length) {
    const sp = text.lastIndexOf(' ', end)
    if (sp > at + len) end = sp
  }
  return {
    before: (start > 0 ? '…' : '') + text.slice(start, at),
    match: text.slice(at, at + len),
    after: text.slice(at + len, end) + (end < text.length ? '…' : '')
  }
}

/** Plain text per doc, cached by identity so typing doesn't re-flatten. */
const flat = new WeakMap<HelpDoc, string>()
function textOf(doc: HelpDoc): string {
  let t = flat.get(doc)
  if (t === undefined) {
    t = plainText(doc.body)
    flat.set(doc, t)
  }
  return t
}

function count(hay: string, needle: string): number {
  let n = 0
  let i = hay.indexOf(needle)
  while (i !== -1 && n < 20) {
    n++
    i = hay.indexOf(needle, i + needle.length)
  }
  return n
}

/**
 * Rank `docs` for `query`. Every word of the query must appear in the title or
 * the body; titles weigh far more than bodies, and a part in this project wins
 * a tie (it is what the reader is working with).
 */
export function searchHelp(query: string, docs: HelpDoc[], limit = 40): HelpHit[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const words = q.split(/\s+/).filter(Boolean)
  const hits: HelpHit[] = []
  for (const doc of docs) {
    const title = doc.title.toLowerCase()
    const text = textOf(doc)
    const lower = text.toLowerCase()
    if (!words.every((w) => title.includes(w) || lower.includes(w))) continue
    let score = 0
    if (title === q) score += 100
    else if (title.startsWith(q)) score += 60
    else if (title.includes(q)) score += 40
    for (const w of words) {
      if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(title)) score += 15
      score += Math.min(count(lower, w), 6) * 3
    }
    if (lower.includes(q) && words.length > 1) score += 10
    // A page that says it in its opening lines is about it.
    if (lower.slice(0, 240).includes(words[0])) score += 12
    score += doc.rank ?? 0
    if (doc.kind === 'part') score += 5
    const at = lower.indexOf(words[0])
    const snippet = at !== -1 ? snippetAt(text, at, words[0].length) : null
    hits.push({ doc, score, snippet })
  }
  hits.sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title))
  return hits.slice(0, limit)
}
