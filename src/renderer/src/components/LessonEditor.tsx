/**
 * LESSON EDITOR (#1423, epic #1421) — the "lesson tab" in the editor area.
 * =============================================================================
 *
 * The lesson is one flowing page, the way a pupil will see it: text is typed
 * straight in (formatted, saved as markdown), steps are headings, and code,
 * quizzes, teacher notes and challenges show as cards. Blocks come from a `/`
 * typed at the start of an empty line, or the toolbar's Add button, which
 * opens the same menu (`lib/lesson-slash.ts`), so a teacher never meets the
 * fenced syntax. One formatting bar stays pinned at the top. "Show the
 * markdown" (in ⋯) shows the file underneath for anyone who wants to type it
 * by hand or keep it in Git.
 *
 * Starter code and the teacher-only answer code sit above the lesson. The
 * starter can be taken from the open editor tab as it is now.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useCourseBuilder } from '../store/course-builder'
import { useWorkspace } from '../store/workspace'
import { blocksToMarkdown, markdownToBlocks, quizDraftFrom, type LessonBlock } from '../../../shared/course-doc'
import { parseQuiz } from '../../../shared/quiz'
import { QuizFormDialog } from './QuizFormDialog'
import { fileBytes, openLearnPanel, pickFile } from '../lib/course-actions'
import { enterInHeading, htmlToMarkdown, markdownToHtml } from '../lib/rich-text'
import { CHALLENGE_MD, flowBlocks, flowMarkdown, insertAtSplit, lessonPieces, matchSlash, replaceFlow, slashQuery, splitAtMark, tidyFlow, type SlashItem, type SlashKind } from '../lib/lesson-slash'
import { highlightPython } from '../lib/py-highlight'
import { dispatchRunSource } from './lesson-editor'
import { MenuItem, PopMenu } from './CourseBuilderPanel'
import { usePrompt } from './PromptModal'
import { useViewportSize } from '../hooks/useViewportSize'
import { IBack, ICode, IFile, IHat, ILink, IList, ILock, IMore, IPencil, IPlus, IQuiz, IStar, IStep, IText, ITick, ITrash } from './course-icons'
import './CourseBuilder.css'
import './CourseBuilderPage.css'

type Wrap = 'bold' | 'italic' | 'list' | 'numbered' | 'heading' | 'link'

/** Stands in for the `/` line while a text block is cut in two. */
const MARK = '\u2063SNAKIE-SLASH\u2063'

/** The line (a direct child of the editable root) the caret is on. */
function caretLine(root: HTMLElement): Node | null {
  const s = window.getSelection()
  if (!s || !s.rangeCount || !s.anchorNode || !root.contains(s.anchorNode)) return null
  if (s.anchorNode === root) return root.childNodes[s.anchorOffset] ?? root.childNodes[s.anchorOffset - 1] ?? null
  let n: Node | null = s.anchorNode
  while (n && n.parentNode !== root) n = n.parentNode
  return n
}

function caretRect(line: Node | null, root: HTMLElement): DOMRect {
  const s = window.getSelection()
  if (s && s.rangeCount) {
    const r = s.getRangeAt(0).getClientRects()[0]
    if (r && (r.width || r.height)) return r
  }
  const el = line && line.nodeType === 1 ? (line as Element) : root
  return el.getBoundingClientRect()
}

const SLASH_ICON: Record<SlashKind, () => JSX.Element> = {
  code: () => <ICode />,
  quiz: () => <IQuiz />,
  teacher: () => <IHat />,
  challenge: () => <IStar />,
  step: () => <IStep />,
  heading: () => <b style={{ font: '800 13px var(--font-ui)' }}>H</b>,
  list: () => <IList />,
  numbered: () => <b style={{ font: '700 12px var(--font-ui)' }}>1.</b>
}

/** The `/` menu (and the Add button's menu): lesson blocks, then text. */
function SlashMenu({
  rect,
  items,
  pick,
  phone,
  shortcuts,
  onPick,
  onHover,
  onClose
}: {
  rect: DOMRect
  items: SlashItem[]
  pick: number
  phone: boolean
  shortcuts: boolean
  onPick: (it: SlashItem) => void
  onHover: (i: number) => void
  onClose: () => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ top: number; maxHeight?: number }>({ top: rect.bottom + 6 })
  useLayoutEffect(() => {
    // Below the line, shrunk to fit; above it only when there's little room below.
    const h = ref.current?.scrollHeight ?? 0
    const below = window.innerHeight - rect.bottom - 14
    const above = rect.top - 14
    if (h <= below || below >= Math.min(h, 240) || below >= above) setPlace({ top: rect.bottom + 6, maxHeight: Math.max(120, below) })
    else setPlace({ top: Math.max(8, rect.top - 6 - Math.min(h, above)), maxHeight: above })
  }, [rect, items.length])
  useEffect(() => {
    const down = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [onClose])
  useEffect(() => {
    ref.current?.querySelector('.is-on')?.scrollIntoView({ block: 'nearest' })
  }, [pick])
  const width = 330
  const style = phone
    ? { ...place, left: 8, right: 8 }
    : { ...place, left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.left - 12)), width }
  let group = ''
  return (
    <div ref={ref} className={`cb-slash${phone ? ' cb-slash--phone' : ''}`} role="listbox" aria-label="Add a block" style={style}>
      {!items.length && <p className="cb-slash__none">Nothing called that. Keep typing, or press Esc and the text stays as it is.</p>}
      {items.map((it, i) => {
        const head = it.group !== group ? (group = it.group) : null
        return (
          <div key={it.kind}>
            {head && <div className="cb-slash__group">{head}</div>}
            <button
              type="button"
              role="option"
              aria-selected={i === pick}
              className={`cb-slash__row${i === pick ? ' is-on' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => onHover(i)}
              onClick={() => onPick(it)}
            >
              <span className="cb-slash__ic">{SLASH_ICON[it.kind]()}</span>
              <span className="cb-slash__t">
                {it.title}
                <small>{it.hint}</small>
              </span>
              {!phone && <span className="cb-slash__k">/{it.keys[0]}</span>}
            </button>
          </div>
        )
      })}
      {shortcuts && !phone && (
        <div className="cb-slash__foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> choose
          </span>
          <span>
            <kbd>Enter</kbd> add
          </span>
          <span>
            <kbd>Esc</kbd> keep typing
          </span>
        </div>
      )}
    </div>
  )
}

/** A textarea that grows with its text. */
function AutoArea({
  value,
  onChange,
  className = 'cb-area',
  autoFocus,
  onFocus,
  onBlur,
  label,
  areaRef,
  code
}: {
  value: string
  onChange: (v: string) => void
  className?: string
  autoFocus?: boolean
  onFocus?: (el: HTMLTextAreaElement) => void
  onBlur?: () => void
  label: string
  areaRef?: (el: HTMLTextAreaElement | null) => void
  code?: boolean
}): JSX.Element {
  const ref = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [value])
  return (
    <textarea
      ref={(el) => {
        ref.current = el
        areaRef?.(el)
      }}
      className={className}
      value={value}
      aria-label={label}
      autoFocus={autoFocus}
      spellCheck={!code}
      rows={code ? 3 : 2}
      onChange={(e) => onChange(e.target.value)}
      onFocus={(e) => onFocus?.(e.currentTarget)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (code && e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault()
          const t = e.currentTarget
          const s = t.selectionStart
          onChange(value.slice(0, s) + '    ' + value.slice(t.selectionEnd))
          requestAnimationFrame(() => t.setSelectionRange(s + 4, s + 4))
        }
      }}
    />
  )
}

/**
 * Formatted text, edited in place (#1561): bold looks bold, a list is a list.
 * Saved back to markdown on every keystroke (`lib/rich-text.ts`), so the lesson
 * file stays plain text.
 */
function RichText({
  value,
  onChange,
  label,
  placeholder,
  autoFocus,
  onFocusEl,
  onCaret,
  onKey,
  className = '',
  steps = false
}: {
  value: string
  onChange: (v: string) => void
  label: string
  placeholder: string
  autoFocus?: boolean
  onFocusEl?: (el: HTMLDivElement) => void
  /** After typing or moving the caret: the `/` menu and the empty-line hint follow it. */
  onCaret?: (el: HTMLDivElement) => void
  /** First look at a key (the `/` menu's arrows, Enter and Esc). True = handled. */
  onKey?: (e: React.KeyboardEvent<HTMLDivElement>) => boolean
  className?: string
  /** The lesson's own text: a level-2 heading is a step (`## Title`). */
  steps?: boolean
}): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  // The markdown this element last showed or wrote: our own edits don't re-render
  // the HTML (that would throw the caret to the start).
  const shown = useRef<string | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || value === shown.current) return
    // Our own edit, read back and tidied (a run re-cut into steps): leave the caret be.
    if (steps && shown.current != null && tidyFlow(value) === tidyFlow(shown.current)) {
      shown.current = value
      return
    }
    el.innerHTML = markdownToHtml(value)
    shown.current = value
  }, [value, steps])
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const changed = (): void => {
    const el = ref.current
    if (!el) return
    // A card emptied by the user keeps no stray <br>, so the hint shows again.
    if (!el.textContent?.trim() && !el.querySelector('img')) el.innerHTML = ''
    const md = htmlToMarkdown(el, { steps })
    shown.current = md
    onChange(md)
    onCaret?.(el)
  }
  return (
    <div
      ref={ref}
      className={`cb-rich ${className}`}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      data-placeholder={placeholder}
      spellCheck
      onInput={changed}
      onKeyDown={(e) => {
        if (onKey?.(e)) {
          e.preventDefault()
          e.stopPropagation()
          return
        }
        // Enter in a heading starts an ordinary line: only a heading makes a step.
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && ref.current && enterInHeading(ref.current, window.getSelection())) {
          e.preventDefault()
          changed()
        }
      }}
      onKeyUp={(e) => {
        if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key) && ref.current) onCaret?.(ref.current)
      }}
      onMouseUp={() => ref.current && onCaret?.(ref.current)}
      onBlur={() => ref.current?.querySelectorAll('[data-hint]').forEach((n) => n.removeAttribute('data-hint'))}
      onFocus={() => {
        if (!ref.current) return
        onFocusEl?.(ref.current)
        onCaret?.(ref.current)
      }}
      onPaste={(e) => {
        // Paste as plain text: a web page's styles have no place in a lesson.
        e.preventDefault()
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
      }}
    />
  )
}

/** The open `/` menu: on a `/` line in text block `i`, or from the Add button. */
interface SlashState {
  via: 'slash' | 'add'
  /** The run of text it came from (first block, count), or i = -1 (Add with nothing focused). */
  i: number
  n: number
  el: HTMLDivElement | null
  line: Node | null
  query: string
  rect: DOMRect
  pick: number
}

export function LessonEditor(): JSX.Element | null {
  const b = useCourseBuilder()
  const { openFiles, activeId } = useWorkspace()
  const phone = useViewportSize() !== 'wide'
  const lesson = b.lesson
  const [blocks, setBlocks] = useState<LessonBlock[]>(() => flowBlocks(markdownToBlocks(lesson?.body ?? '')))
  const written = useRef<string>(lesson?.body ?? '')
  const [editing, setEditing] = useState<number | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [quizForm, setQuizForm] = useState<{ at: number; replace: boolean; split?: { i: number; n: number; before: string; after: string } } | null>(null)
  const [markdownMode, setMarkdownMode] = useState(false)
  const [codeOpen, setCodeOpen] = useState<'code' | 'answer' | null>(null)
  const [codeNote, setCodeNote] = useState<string | null>(null)
  const activeArea = useRef<{ el: HTMLTextAreaElement; index: number } | null>(null)
  const activeRich = useRef<HTMLDivElement | null>(null)
  /** The text block being typed in (null when it's a teacher note). */
  const activeText = useRef<{ start: number; n: number } | null>(null)
  const [slash, setSlash] = useState<SlashState | null>(null)
  // A `/` line the teacher pressed Esc on: left as text until it changes.
  const dismissed = useRef<{ line: Node; text: string } | null>(null)
  const [moreMenu, setMoreMenu] = useState<DOMRect | null>(null)
  const prompt = usePrompt()

  // A different lesson, or a change from outside (undo, Markdown mode): re-read.
  useEffect(() => {
    if (!lesson) return
    if (lesson.body !== written.current) {
      written.current = lesson.body
      setBlocks(flowBlocks(markdownToBlocks(lesson.body)))
      setEditing(null)
      setSel(null)
      setSlash(null)
    }
  }, [lesson])
  useEffect(() => {
    setCodeOpen(null)
    setCodeNote(null)
    setMarkdownMode(false)
    setSlash(null)
  }, [lesson?.id])
  const closeSlash = useCallback(() => setSlash(null), [])

  const active = openFiles.find((f) => f.id === activeId) ?? null
  const steps = useMemo(() => blocks.filter((x) => x.kind === 'step').length, [blocks])
  if (!lesson || !b.open) return null

  const commit = (raw: LessonBlock[]): void => {
    const next = flowBlocks(raw)
    setBlocks(next)
    const body = blocksToMarkdown(next)
    written.current = body
    b.updateLesson(lesson.id, { body })
  }
  const setBlock = (i: number, patch: Partial<LessonBlock>): void =>
    commit(blocks.map((x, j) => (j === i ? ({ ...x, ...patch } as LessonBlock) : x)))
  const remove = (i: number): void => {
    commit(blocks.filter((_, j) => j !== i))
    setEditing(null)
    setSel(null)
  }
  /** Insert after block `at - 1` (the Add button with no text focused). */
  const insertAtIndex = (at: number, block: LessonBlock, edit = true): void => {
    const next = [...blocks]
    next.splice(at, 0, block)
    commit(next)
    setSel(at)
    if (edit && block.kind !== 'quiz' && block.kind !== 'step') setEditing(at)
  }
  const insertAt = (): number => (sel != null ? sel + 1 : editing != null ? editing + 1 : blocks.length)
  const insert = (block: LessonBlock, edit = true): void => insertAtIndex(insertAt(), block, edit)

  /** The block a menu choice makes (a quiz goes through its form first). */
  const blockFor = (kind: SlashKind): LessonBlock | null =>
    kind === 'code'
      ? { kind: 'code', lang: 'python', text: '' }
      : kind === 'teacher'
        ? { kind: 'teacher', text: '- **Watch for:** ' }
        : kind === 'step'
          ? { kind: 'step', title: 'New step' }
          : null

  /** After typing or moving the caret in the run at `i` (`n` blocks): open, narrow or close the `/` menu; mark an empty line. */
  const onCaret = (i: number, n: number, el: HTMLDivElement): void => {
    const line = caretLine(el)
    el.querySelectorAll('[data-hint]').forEach((x) => x.removeAttribute('data-hint'))
    if (line && line.nodeType === 1 && /^(P|DIV)$/.test((line as Element).tagName) && !(line.textContent ?? '').trim() && el.textContent?.trim())
      (line as Element).setAttribute('data-hint', '')
    const text = line ? (line.textContent ?? '') : (el.textContent ?? '')
    const q = slashQuery(text)
    const d = dismissed.current
    if (d && (d.line !== line || d.text !== text)) dismissed.current = null
    if (q == null || dismissed.current) {
      if (slash?.via === 'slash') setSlash(null)
      return
    }
    setSlash((cur) => ({
      via: 'slash',
      i,
      n,
      el,
      line,
      query: q,
      rect: caretRect(line, el),
      pick: cur && cur.via === 'slash' && cur.query === q ? cur.pick : 0
    }))
  }
  const slashItems = slash ? (slash.via === 'slash' ? matchSlash(slash.query) : matchSlash('')) : []
  /** The `/` menu's keys, while it is open. */
  const onSlashKey = (e: React.KeyboardEvent<HTMLDivElement>): boolean => {
    if (!slash || slash.via !== 'slash') return false
    const n = slashItems.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!n) return true
      const d = e.key === 'ArrowDown' ? 1 : -1
      setSlash({ ...slash, pick: (slash.pick + d + n) % n })
      return true
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && n) {
      choose(slashItems[Math.min(slash.pick, n - 1)])
      return true
    }
    if (e.key === 'Escape') {
      if (slash.line) dismissed.current = { line: slash.line, text: slash.line.textContent ?? '' }
      setSlash(null)
      return true
    }
    return false
  }

  /** A choice from the `/` menu or the Add menu. */
  const choose = (it: SlashItem): void => {
    const s = slash
    setSlash(null)
    const kind = it.kind
    const el = s && s.i >= 0 && s.el && document.contains(s.el) ? s.el : null
    if (!s || !el) {
      // Add, with no text focused: after the selected card, or at the end.
      if (kind === 'quiz') return setQuizForm({ at: insertAt(), replace: false })
      if (kind === 'challenge') return insert({ kind: 'text', text: CHALLENGE_MD })
      if (kind === 'heading') return insert({ kind: 'text', text: '### Heading' })
      if (kind === 'list') return insert({ kind: 'text', text: '- ' })
      if (kind === 'numbered') return insert({ kind: 'text', text: '1. ' })
      const blk = blockFor(kind)
      if (blk) insert(blk)
      return
    }
    const line = s.line && el.contains(s.line) ? s.line : null
    if (kind === 'heading' || kind === 'list' || kind === 'numbered' || kind === 'step') {
      // Formatting the line itself: clear the `/…` and format it in place.
      el.focus()
      if (s.via === 'slash' && line) {
        const p = document.createElement('p')
        p.appendChild(document.createElement('br'))
        el.replaceChild(p, line)
        const r = document.createRange()
        r.setStart(p, 0)
        r.collapse(true)
        const sel0 = window.getSelection()
        sel0?.removeAllRanges()
        sel0?.addRange(r)
      }
      if (kind === 'step') {
        // A step is just a ## heading in the text: start one with its title picked.
        if (s.via !== 'slash' || !line) {
          const p = document.createElement('p')
          p.appendChild(document.createElement('br'))
          el.insertBefore(p, line ? line.nextSibling : null)
          const r = document.createRange()
          r.setStart(p, 0)
          r.collapse(true)
          window.getSelection()?.removeAllRanges()
          window.getSelection()?.addRange(r)
        }
        document.execCommand('formatBlock', false, 'h2')
        document.execCommand('insertText', false, 'New step')
        const h = caretLine(el)
        if (h) {
          const r = document.createRange()
          r.selectNodeContents(h)
          window.getSelection()?.removeAllRanges()
          window.getSelection()?.addRange(r)
        }
      } else if (kind === 'heading') document.execCommand('formatBlock', false, 'h3')
      else document.execCommand(kind === 'list' ? 'insertUnorderedList' : 'insertOrderedList')
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
    // A card: cut the text where the `/` line is (or after the caret's line, from Add).
    const mark = document.createElement('p')
    mark.textContent = MARK
    if (s.via === 'slash' && line) el.replaceChild(mark, line)
    else if (line) el.insertBefore(mark, line.nextSibling)
    else el.appendChild(mark)
    const md = htmlToMarkdown(el, { steps: true })
    mark.remove()
    const [before, after] = splitAtMark(md, MARK)
    if (kind === 'challenge') {
      commit(replaceFlow(blocks, s.i, s.n, [before, CHALLENGE_MD, after].filter(Boolean).join('\n\n')))
      return
    }
    if (kind === 'quiz') {
      setQuizForm({ at: s.i, replace: false, split: { i: s.i, n: s.n, before, after } })
      return
    }
    const blk = blockFor(kind)
    if (!blk) return
    const res = insertAtSplit(blocks, s.i, s.n, before, after, blk)
    commit(res.blocks)
    setSel(res.at)
    setEditing(res.at)
  }

  const openAdd = (btn: HTMLElement): void => {
    if (slash?.via === 'add') return setSlash(null)
    const rect = btn.getBoundingClientRect()
    // Focus is still in the text (the button keeps it): add where the caret is.
    const r = activeRich.current
    const k = activeText.current
    const i = r && document.activeElement === r && k ? k.start : -1
    setSlash({ via: 'add', i, n: k?.n ?? 0, el: i >= 0 ? r : null, line: i >= 0 && r ? caretLine(r) : null, query: '', rect, pick: 0 })
  }

  const wrap = (kind: Wrap): void => {
    const r = activeRich.current
    if (r && document.activeElement === r) {
      if (kind === 'bold') document.execCommand('bold')
      else if (kind === 'italic') document.execCommand('italic')
      else if (kind === 'list') document.execCommand('insertUnorderedList')
      else if (kind === 'numbered') document.execCommand('insertOrderedList')
      else if (kind === 'heading') {
        const line = caretLine(r)
        const isHead = !!line && line.nodeType === 1 && /^H\d$/.test((line as Element).tagName)
        document.execCommand('formatBlock', false, isHead ? 'p' : 'h3')
      } else {
        const s0 = window.getSelection()
        const range = s0 && s0.rangeCount ? s0.getRangeAt(0).cloneRange() : null
        void prompt('Link address', 'https://').then((url) => {
          if (!url) return
          r.focus()
          const s1 = window.getSelection()
          if (range && s1) {
            s1.removeAllRanges()
            s1.addRange(range)
          }
          if (range && !range.collapsed) document.execCommand('createLink', false, url)
          else document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/</g, '&lt;')}</a>`)
        })
      }
      return
    }
    const a = activeArea.current
    if (!a || !document.contains(a.el)) {
      const seed =
        kind === 'bold'
          ? '**bold text**'
          : kind === 'italic'
            ? '_text_'
            : kind === 'list'
              ? '- '
              : kind === 'numbered'
                ? '1. '
                : kind === 'heading'
                  ? '### Heading'
                  : '[link text](https://)'
      insert({ kind: 'text', text: seed })
      return
    }
    const { el, index } = a
    const v = el.value
    const s = el.selectionStart
    const e = el.selectionEnd
    const picked = v.slice(s, e)
    let text: string
    let caret: [number, number]
    if (kind === 'list' || kind === 'numbered' || kind === 'heading') {
      const lineStart = v.lastIndexOf('\n', s - 1) + 1
      const pre = kind === 'list' ? '- ' : kind === 'numbered' ? '1. ' : '### '
      text = v.slice(0, lineStart) + pre + v.slice(lineStart)
      caret = [s + pre.length, e + pre.length]
    } else if (kind === 'link') {
      const inner = picked || 'link text'
      text = `${v.slice(0, s)}[${inner}](https://)${v.slice(e)}`
      caret = [s + inner.length + 3, s + inner.length + 11]
    } else {
      const m = kind === 'bold' ? '**' : '_'
      const inner = picked || (kind === 'bold' ? 'bold text' : 'text')
      text = `${v.slice(0, s)}${m}${inner}${m}${v.slice(e)}`
      caret = [s + m.length, s + m.length + inner.length]
    }
    const blk = blocks[index]
    if (blk && 'text' in blk) setBlock(index, { text })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(caret[0], caret[1])
    })
  }
  const keepFocus = (e: React.MouseEvent): void => e.preventDefault()

  const takeActiveFile = (which: 'code' | 'answer'): void => {
    if (!active || active.content == null) {
      setCodeNote('Open a .py file in the editor first, then press this again. Or choose a file, or type the code here.')
      setCodeOpen(which)
      return
    }
    b.updateLesson(lesson.id, { [which]: active.content })
    setCodeNote(`Copied ${active.name} into the lesson.`)
    setCodeOpen(which)
  }
  const chooseFile = async (which: 'code' | 'answer'): Promise<void> => {
    const f = await pickFile('.py,.txt,text/x-python,text/plain')
    if (!f) return
    const text = new TextDecoder().decode(await fileBytes(f))
    b.updateLesson(lesson.id, { [which]: text })
    setCodeNote(`Copied ${f.name} into the lesson.`)
    setCodeOpen(which)
  }

  const codeStrip = (which: 'code' | 'answer'): JSX.Element => {
    const value = (which === 'code' ? lesson.code : lesson.answer) ?? ''
    const open = codeOpen === which
    const lines = value.trim() ? value.trim().split('\n').length : 0
    return (
      <>
        <div className={`cb-code${open ? ' is-open' : ''}`}>
          {which === 'code' ? <IFile /> : <ILock />}
          <span className="cb-code__file">{which === 'code' ? 'Starter code' : 'Answer code'}</span>
          <span className="cb-code__lab">
            {which === 'code'
              ? lines
                ? `${lines} lines · goes in the pupil’s editor when the lesson opens`
                : 'none yet · pupils start with an empty editor'
              : lines
                ? `${lines} lines · teachers only, never sent to pupils`
                : 'optional · teachers only, never sent to pupils'}
          </span>
          <span className="cb-block__push" style={{ marginLeft: 'auto' }}>
            {!phone && (
              <button type="button" className="cb-btn" onClick={() => takeActiveFile(which)} title="Copy the open editor tab into the lesson">
                <ICode />
                Use {active?.name ?? 'the open file'}
              </button>
            )}
            <button type="button" className="cb-btn" onClick={() => void chooseFile(which)}>
              <IFile />
              Choose a file…
            </button>
            <button type="button" className="cb-btn" onClick={() => setCodeOpen(open ? null : which)} aria-expanded={open}>
              <IPencil />
              {open ? 'Done' : 'Edit'}
            </button>
          </span>
        </div>
        {open && (
          <div className="cb-code__area">
            {codeNote && <p className="cb-hint" style={{ margin: 0, padding: '6px 12px' }}>{codeNote}</p>}
            <AutoArea
              code
              className="cb-area cb-area--code"
              label={which === 'code' ? 'Starter code' : 'Answer code'}
              value={value}
              onChange={(v) => b.updateLesson(lesson.id, { [which]: v })}
            />
          </div>
        )}
      </>
    )
  }

  const blockHead = (icon: JSX.Element, title: string, hint: string, i: number, extra?: JSX.Element): JSX.Element => (
    <div className="cb-block__head">
      {icon}
      {title}
      <small>· {hint}</small>
      <span className="cb-block__push">
        {extra}
        <button type="button" className="cb-icon cb-block__x" title="Remove" aria-label={`Remove this ${title.toLowerCase()}`} onClick={() => remove(i)}>
          <ITrash />
        </button>
      </span>
    </div>
  )

  const card = (blk: LessonBlock, i: number): JSX.Element | null => {
    const isSel = sel === i ? ' is-sel' : ''
    switch (blk.kind) {
      case 'code':
        return (
          <div className={`cb-block${isSel}`} key={i} onFocus={() => setSel(i)}>
            {blockHead(
              <ICode />,
              'Code',
              'pupils get Put in editor and Run this',
              i,
              <button
                type="button"
                className="cb-btn"
                title="Runs on your board, or the virtual board when none is plugged in. The builder folds to the side so you can watch."
                onClick={() => {
                  if (!blk.text.trim()) return setEditing(i)
                  b.setFolded(true)
                  dispatchRunSource(blk.text)
                }}
              >
                ▶ Try it
              </button>
            )}
            {editing === i || !blk.text.trim() ? (
              <AutoArea
                code
                autoFocus={editing === i}
                className="cb-area cb-area--code"
                label="Code block"
                value={blk.text}
                onChange={(v) => setBlock(i, { text: v })}
                onBlur={() => window.setTimeout(() => setEditing((e) => (e === i ? null : e)), 120)}
              />
            ) : (
              <pre
                className="cb-codeview"
                role="button"
                tabIndex={0}
                aria-label="Edit this code"
                onClick={() => setEditing(i)}
                onKeyDown={(e) => e.key === 'Enter' && setEditing(i)}
                dangerouslySetInnerHTML={{ __html: highlightPython(blk.text) }}
              />
            )}
          </div>
        )
      case 'quiz': {
        const parsed = parseQuiz(blk.text)
        const q = parsed.questions[0]
        return (
          <div className={`cb-block${isSel}`} key={i} onClick={() => setSel(i)}>
            {blockHead(
              <IQuiz />,
              'Quiz',
              'pupils get instant feedback',
              i,
              <button type="button" className="cb-btn" onClick={() => setQuizForm({ at: i, replace: true })}>
                <IPencil />
                Edit
              </button>
            )}
            <div className="cb-block__body">
              {parsed.problems.map((p) => (
                <p className="cb-qerr" key={p.line + p.message}>
                  {p.message}
                </p>
              ))}
              {parsed.questions.length > 1 && <p className="cb-hint" style={{ marginTop: 0 }}>{parsed.questions.length} questions. Edit changes the first; Show the markdown (in ⋯) shows them all.</p>}
              {q && (
                <>
                  <p className="cb-q">{q.prompt}</p>
                  {q.code && (
                    <div className="cb-block" style={{ margin: '0 0 10px' }}>
                      <pre>{q.code}</pre>
                    </div>
                  )}
                  {q.answers.map((a, k) => (
                    <div className={`cb-qa${a.correct ? ' is-right' : ''}`} key={k}>
                      <span className="cb-qa__k">{String.fromCharCode(65 + k)}</span>
                      {a.text}
                      {a.correct && (
                        <span className="cb-qa__ok">
                          <ITick />
                          Correct
                        </span>
                      )}
                    </div>
                  ))}
                  {q.explanation && (
                    <p className="cb-qx">
                      <b>Explanation:</b> {q.explanation}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )
      }
      case 'teacher':
        return (
          <div className={`cb-block cb-block--teach${isSel}`} key={i}>
            {blockHead(<IHat />, 'Teacher notes', 'pupils never see this', i)}
            <div className="cb-block__body">
              <RichText
                label="Teacher notes"
                placeholder="Kit, timings, common mistakes, answers…"
                value={blk.text}
                autoFocus={editing === i}
                onChange={(v) => setBlock(i, { text: v })}
                onFocusEl={(el) => {
                  activeRich.current = el
                  activeText.current = null
                  setSel(i)
                }}
              />
            </div>
          </div>
        )
    }
    return null
  }

  const pieces = lessonPieces(blocks)
  const body = pieces.map((pc) => {
    if (pc.kind === 'card') return <div key={`c${pc.i}`}>{card(blocks[pc.i], pc.i)}</div>
    const { start, n: count } = pc
    const md = flowMarkdown(blocks, start, count)
    const last = start + count === blocks.length
    const onlyOne = pieces.length === 1 && !md
    return (
      <div className={`cb-textcard cb-flow${last ? ' is-last' : ''}`} key={`f${start}`}>
        <RichText
          steps
          label="Lesson text"
          placeholder={onlyOne ? 'Start typing, or type / for code, a quiz, a teacher note, a challenge or a new step' : 'Type / for blocks'}
          value={md}
          autoFocus={editing === start}
          onCaret={(el) => onCaret(start, count, el)}
          onKey={onSlashKey}
          onChange={(v) => {
            // Re-cut into steps and text; empty text stays while typing, and is dropped on save.
            const next = replaceFlow(blocks, start, count, v)
            activeText.current = { start, n: count + next.length - blocks.length }
            setBlocks(next)
            const out = blocksToMarkdown(next)
            written.current = out
            b.updateLesson(lesson.id, { body: out })
          }}
          onFocusEl={(el) => {
            activeRich.current = el
            activeText.current = { start, n: count }
            setSel(start + count - 1)
          }}
        />
      </div>
    )
  })

  const n = b.open.lessons.length
  return (
    <div className="cb-ed">
      <div className="cb-tool" role="toolbar" aria-label="Lesson tools">
        {phone && (
          <button type="button" className="cb-icon" title="Back to the lesson list" aria-label="Back to the lesson list" onClick={openLearnPanel}>
            <IBack />
          </button>
        )}
        <button type="button" className="cb-icon" title="Bold" aria-label="Bold" onMouseDown={keepFocus} onClick={() => wrap('bold')}>
          <b style={{ font: '800 14px var(--font-ui)' }}>B</b>
        </button>
        <button type="button" className="cb-icon" title="Italic" aria-label="Italic" onMouseDown={keepFocus} onClick={() => wrap('italic')}>
          <i style={{ font: '600 14px Georgia, serif' }}>I</i>
        </button>
        <button type="button" className="cb-icon" title="Heading" aria-label="Heading" onMouseDown={keepFocus} onClick={() => wrap('heading')}>
          <b style={{ font: '800 14px var(--font-ui)' }}>H</b>
        </button>
        <button type="button" className="cb-icon" title="List" aria-label="List" onMouseDown={keepFocus} onClick={() => wrap('list')}>
          <IList />
        </button>
        {!phone && (
          <button type="button" className="cb-icon" title="Numbered list" aria-label="Numbered list" onMouseDown={keepFocus} onClick={() => wrap('numbered')}>
            <b style={{ font: '700 12px var(--font-ui)' }}>1.</b>
          </button>
        )}
        <button type="button" className="cb-icon" title="Link" aria-label="Link" onMouseDown={keepFocus} onClick={() => wrap('link')}>
          <ILink />
        </button>
        <span className="cb-tool__sep" />
        <button
          type="button"
          className={`cb-btn cb-btn--ghost cb-tool__add${slash?.via === 'add' ? ' is-open' : ''}`}
          title="Add code, a quiz, a teacher note, a challenge or a new step where the cursor is. Or type / on a new line."
          aria-label="Add a block"
          aria-expanded={slash?.via === 'add'}
          onMouseDown={keepFocus}
          onClick={(e) => openAdd(e.currentTarget)}
        >
          <IPlus />
          {!phone && 'Add'}
        </button>
        <span className="cb-tool__spacer" />
        {!phone && !markdownMode && (
          <span className="cb-tool__hint">
            Type <kbd>/</kbd> for blocks
          </span>
        )}
        {markdownMode && (
          <button
            type="button"
            className="cb-btn cb-btn--ghost"
            onClick={() => {
              setBlocks(flowBlocks(markdownToBlocks(lesson.body)))
              setMarkdownMode(false)
            }}
          >
            Back to the page
          </button>
        )}
        <button type="button" className="cb-icon" title="More" aria-label="More lesson options" onClick={(e) => setMoreMenu(e.currentTarget.getBoundingClientRect())}>
          <IMore />
        </button>
      </div>
      <div className="cb-doc">
        <div className="cb-page">
          <p className="cb-page__meta">
            Lesson {b.lessonIndex + 1} of {n} · {steps === 1 ? '1 step' : `${steps || 1} steps`}
            {lesson.hidden ? ' · hidden from pupils' : ''}
          </p>
          <h1>
            <input aria-label="Lesson title" value={lesson.title} onChange={(e) => b.updateLesson(lesson.id, { title: e.target.value })} />
          </h1>
          {codeStrip('code')}
          {codeStrip('answer')}
          {markdownMode ? (
            <AutoArea
              code
              className="cb-area cb-area--md"
              label="Lesson markdown"
              value={lesson.body}
              onChange={(v) => {
                written.current = v
                b.updateLesson(lesson.id, { body: v })
              }}
            />
          ) : (
            body
          )}
        </div>
      </div>
      {slash && (
        <SlashMenu
          rect={slash.rect}
          items={slashItems}
          pick={slash.pick}
          phone={phone}
          shortcuts={slash.via === 'slash'}
          onPick={choose}
          onHover={(k) => setSlash((cur) => (cur ? { ...cur, pick: k } : cur))}
          onClose={closeSlash}
        />
      )}
      {moreMenu && (
        <PopMenu anchor={moreMenu} onClose={() => setMoreMenu(null)} width={270}>
          <MenuItem
            icon={<IText />}
            title={markdownMode ? 'Back to the page' : 'Show the markdown'}
            hint={markdownMode ? 'Formatted text and cards' : 'The lesson file, to type by hand or keep in Git'}
            onClick={() => {
              setMoreMenu(null)
              if (markdownMode) setBlocks(flowBlocks(markdownToBlocks(lesson.body)))
              setMarkdownMode(!markdownMode)
              setEditing(null)
              setSlash(null)
            }}
          />
        </PopMenu>
      )}
      {quizForm && (
        <QuizFormDialog
          initial={quizForm.replace ? quizDraftFrom((blocks[quizForm.at] as { text: string }).text) : null}
          onClose={() => {
            // Cancelled from `/quiz`: the `/quiz` line goes, the text around it stays.
            const sp = quizForm.split
            if (sp) commit(replaceFlow(blocks, sp.i, sp.n, [sp.before, sp.after].filter(Boolean).join('\n\n')))
            setQuizForm(null)
          }}
          onSave={(md) => {
            if (quizForm.split) {
              const sp = quizForm.split
              const res = insertAtSplit(blocks, sp.i, sp.n, sp.before, sp.after, { kind: 'quiz', text: md })
              commit(res.blocks)
              setSel(res.at)
            } else if (quizForm.replace) {
              // Keep any further questions in the same block.
              const old = (blocks[quizForm.at] as { text: string }).text
              const rest = parseQuiz(old).questions.slice(1)
              const restText = rest.length ? old.split('\n').slice(rest[0].line - 1).join('\n') : ''
              setBlock(quizForm.at, { text: restText ? `${md}\n\n${restText}` : md })
            } else {
              const next = [...blocks]
              next.splice(quizForm.at, 0, { kind: 'quiz', text: md })
              commit(next)
              setSel(quizForm.at)
            }
            setQuizForm(null)
          }}
        />
      )}
    </div>
  )
}
