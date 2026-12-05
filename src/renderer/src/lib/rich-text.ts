/**
 * IN-PLACE FORMATTED TEXT for the course builder (#1561).
 * =============================================================================
 *
 * A text card is edited as formatted text (bold, italic, lists, links, inline
 * code), not as markdown, and saved back to markdown so the lesson file stays
 * plain text a teacher can keep in Git. Only what a lesson's text needs is kept;
 * anything else is reduced to its text.
 *
 * `htmlToMarkdown` walks DOM nodes, so it runs in the browser and in jsdom
 * (`test/richText.test.ts`).
 */
import { marked } from 'marked'
import DOMPurify from 'dompurify'

/** Markdown → the HTML a contentEditable card starts from (sanitised). */
export function markdownToHtml(md: string): string {
  const raw = marked.parse(md ?? '', { async: false, gfm: true, breaks: true }) as string
  return DOMPurify.sanitize(raw)
}

const BLOCK = new Set(['P', 'DIV', 'UL', 'OL', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TABLE'])

function inline(node: Node): string {
  if (node.nodeType === 3) {
    // Source newlines in HTML are just spaces; a line break is a <br>. After a
    // <br>, the newline marked writes would otherwise become a blank line.
    let t = (node.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\s*\n\s*/g, ' ')
    const prev = node.previousSibling
    const parent = node.parentNode as Element | null
    const lineStart = !prev && !!parent && (BLOCK.has(parent.tagName) || parent.tagName === 'LI')
    if (lineStart || (prev?.nodeType === 1 && (prev as Element).tagName === 'BR')) t = t.replace(/^ +/, '')
    return t
  }
  if (node.nodeType !== 1) return ''
  const el = node as Element
  const kids = (): string => Array.from(el.childNodes).map(inline).join('')
  switch (el.tagName) {
    case 'BR':
      return '\n'
    case 'B':
    case 'STRONG': {
      const t = kids()
      return t.trim() ? wrapKeepingSpace(t, '**') : t
    }
    case 'I':
    case 'EM': {
      const t = kids()
      return t.trim() ? wrapKeepingSpace(t, '_') : t
    }
    case 'CODE':
      return '`' + (el.textContent ?? '') + '`'
    case 'A': {
      const href = el.getAttribute('href') ?? ''
      const t = kids()
      return href ? `[${t || href}](${href})` : t
    }
    case 'IMG': {
      const src = el.getAttribute('src') ?? ''
      return src ? `![${el.getAttribute('alt') ?? ''}](${src})` : ''
    }
    default:
      if (BLOCK.has(el.tagName)) return block(el, stepsMode).trim()
      return kids()
  }
}

/** `**  bold **` would not be bold in markdown: keep the spaces outside. */
function wrapKeepingSpace(t: string, m: string): string {
  const lead = /^\s*/.exec(t)![0]
  const trail = /\s*$/.exec(t)![0]
  return `${lead}${m}${t.trim()}${m}${trail}`
}

function list(el: Element, ordered: boolean, depth: number): string {
  let n = 0
  return Array.from(el.children)
    .filter((li) => li.tagName === 'LI')
    .map((li) => {
      n++
      const bullet = ordered ? `${n}. ` : '- '
      const pad = '  '.repeat(depth)
      let text = ''
      let nested = ''
      for (const c of Array.from(li.childNodes)) {
        if (c.nodeType === 1 && ((c as Element).tagName === 'UL' || (c as Element).tagName === 'OL'))
          nested += '\n' + list(c as Element, (c as Element).tagName === 'OL', depth + 1)
        else if (c.nodeType === 1 && (c as Element).tagName === 'P') text += (text ? ' ' : '') + inline(c).trim()
        else text += inline(c)
      }
      return pad + bullet + text.trim().replace(/\n/g, ' ') + nested
    })
    .join('\n')
}

function block(el: Element, steps = false): string {
  const out: string[] = []
  let run = ''
  const flush = (): void => {
    if (run.trim()) out.push(run.trim())
    run = ''
  }
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType !== 1 || !BLOCK.has((c as Element).tagName)) {
      run += inline(c)
      continue
    }
    flush()
    const e = c as Element
    switch (e.tagName) {
      case 'UL':
      case 'OL':
        out.push(list(e, e.tagName === 'OL', 0))
        break
      case 'PRE':
        out.push('```\n' + (e.textContent ?? '').replace(/\n$/, '') + '\n```')
        break
      case 'H1':
      case 'H2':
      case 'H3':
      case 'H4':
      case 'H5':
      case 'H6': {
        // ## starts a step: in a card a level-2 heading becomes ###; in the lesson's
        // own text (`steps`) it stays ##, and a level-1 heading becomes a step too.
        const level = Number(e.tagName[1])
        const out2 = steps ? (level <= 2 ? 2 : level) : level === 2 ? 3 : level
        const title = block(e, steps).replace(/^#+\s*/, '').trim()
        // An emptied heading is a blank line, never an empty step.
        if (title) out.push('#'.repeat(out2) + ' ' + title)
        break
      }
      case 'BLOCKQUOTE':
        out.push(
          block(e, steps)
            .split('\n')
            .map((l) => '> ' + l)
            .join('\n')
        )
        break
      default: {
        const t = block(e, steps)
        if (t.trim()) out.push(t.trim())
      }
    }
  }
  flush()
  return out.join('\n\n')
}

// Set while converting the lesson's own text, for inline() → block() calls.
let stepsMode = false

/**
 * A contentEditable card's DOM → markdown. `steps`: the lesson's own text,
 * where a level-2 heading is a step (`## Title`); elsewhere it becomes `###`.
 */
export function htmlToMarkdown(root: Element, opts: { steps?: boolean } = {}): string {
  stepsMode = !!opts.steps
  try {
    return block(root, stepsMode)
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  } finally {
    stepsMode = false
  }
}

/**
 * Enter inside a heading: the heading keeps what is before the caret and the
 * rest goes on a new ordinary line, so Enter never makes another heading (in
 * the lesson's text that would be an empty step). At the very start of a
 * heading, a blank line goes above it. Returns false when not in a heading.
 */
export function enterInHeading(root: Element, sel: Selection | null): boolean {
  if (!sel || !sel.rangeCount) return false
  const range = sel.getRangeAt(0)
  let h: Node | null = range.startContainer
  while (h && h !== root && !(h instanceof Element && /^H[1-6]$/.test(h.tagName))) h = h.parentNode
  if (!h || h === root || !(h instanceof Element)) return false
  const doc = root.ownerDocument
  range.deleteContents()
  const tail = doc.createRange()
  tail.setStart(range.startContainer, range.startOffset)
  tail.setEnd(h, h.childNodes.length)
  const rest = tail.extractContents()
  const p = doc.createElement('p')
  const restText = rest.textContent ?? ''
  if (!h.textContent?.trim() && !restText.trim()) {
    // An empty heading: Enter turns it back into an ordinary line.
    p.appendChild(doc.createElement('br'))
    h.replaceWith(p)
    const at = doc.createRange()
    at.setStart(p, 0)
    at.collapse(true)
    sel.removeAllRanges()
    sel.addRange(at)
    return true
  }
  if (!h.textContent?.trim()) {
    // At the start: a blank line above, the heading stays as it was.
    h.textContent = ''
    h.appendChild(restText ? rest : doc.createElement('br'))
    p.appendChild(doc.createElement('br'))
    h.parentNode?.insertBefore(p, h)
    const at = doc.createRange()
    at.setStart(h, 0)
    at.collapse(true)
    sel.removeAllRanges()
    sel.addRange(at)
    return true
  }
  p.appendChild(restText ? rest : doc.createElement('br'))
  h.parentNode?.insertBefore(p, h.nextSibling)
  const at = doc.createRange()
  at.setStart(p, 0)
  at.collapse(true)
  sel.removeAllRanges()
  sel.addRange(at)
  return true
}
