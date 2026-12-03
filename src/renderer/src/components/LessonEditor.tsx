/**
 * LESSON EDITOR (#1423, epic #1421) — the "lesson tab" in the editor area.
 * =============================================================================
 *
 * The lesson reads the way a pupil will see it, cut into cards: step dividers,
 * text (rendered, click to edit), code, quizzes and teacher notes. Code,
 * quizzes, teacher notes and challenges come from the toolbar, so a teacher
 * never meets the fenced syntax; the Markdown switch shows the file underneath
 * for anyone who wants to type it by hand or keep it in Git.
 *
 * Starter code and the teacher-only answer code sit above the lesson. The
 * starter can be taken from the open editor tab as it is now.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useCourseBuilder } from '../store/course-builder'
import { useWorkspace } from '../store/workspace'
import { blocksToMarkdown, markdownToBlocks, quizDraftFrom, type LessonBlock } from '../../../shared/course-doc'
import { parseQuiz } from '../../../shared/quiz'
import { QuizFormDialog } from './QuizFormDialog'
import { fileBytes, openLearnPanel, pickFile } from '../lib/course-actions'
import { htmlToMarkdown, markdownToHtml } from '../lib/rich-text'
import { highlightPython } from '../lib/py-highlight'
import { dispatchRunSource } from './lesson-editor'
import { MenuItem, PopMenu } from './CourseBuilderPanel'
import { usePrompt } from './PromptModal'
import { useViewportSize } from '../hooks/useViewportSize'
import { IBack, ICode, IFile, IHat, ILink, IList, ILock, IPencil, IPlus, IQuiz, IStar, IStep, IText, ITick, ITrash } from './course-icons'
import './CourseBuilder.css'
import './CourseBuilderPage.css'

type Wrap = 'bold' | 'italic' | 'list' | 'link'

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
  onFocusEl
}: {
  value: string
  onChange: (v: string) => void
  label: string
  placeholder: string
  autoFocus?: boolean
  onFocusEl?: (el: HTMLDivElement) => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  // The markdown this element last showed or wrote: our own edits don't re-render
  // the HTML (that would throw the caret to the start).
  const shown = useRef<string | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || value === shown.current) return
    el.innerHTML = markdownToHtml(value)
    shown.current = value
  }, [value])
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div
      ref={ref}
      className="cb-rich"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      data-placeholder={placeholder}
      spellCheck
      onInput={() => {
        const el = ref.current
        if (!el) return
        // A card emptied by the user keeps no stray <br>, so the hint shows again.
        if (!el.textContent?.trim() && !el.querySelector('img')) el.innerHTML = ''
        const md = htmlToMarkdown(el)
        shown.current = md
        onChange(md)
      }}
      onFocus={() => ref.current && onFocusEl?.(ref.current)}
      onPaste={(e) => {
        // Paste as plain text: a web page's styles have no place in a lesson.
        e.preventDefault()
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
      }}
    />
  )
}

/** What the + between cards can add. */
type InsertKind = 'text' | 'code' | 'quiz' | 'challenge' | 'teacher' | 'step'

export function LessonEditor(): JSX.Element | null {
  const b = useCourseBuilder()
  const { openFiles, activeId } = useWorkspace()
  const phone = useViewportSize() !== 'wide'
  const lesson = b.lesson
  const [blocks, setBlocks] = useState<LessonBlock[]>(() => markdownToBlocks(lesson?.body ?? ''))
  const written = useRef<string>(lesson?.body ?? '')
  const [editing, setEditing] = useState<number | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [quizForm, setQuizForm] = useState<{ at: number; replace: boolean } | null>(null)
  const [markdownMode, setMarkdownMode] = useState(false)
  const [codeOpen, setCodeOpen] = useState<'code' | 'answer' | null>(null)
  const [codeNote, setCodeNote] = useState<string | null>(null)
  const activeArea = useRef<{ el: HTMLTextAreaElement; index: number } | null>(null)
  const activeRich = useRef<HTMLDivElement | null>(null)
  const [plusMenu, setPlusMenu] = useState<{ at: number; rect: DOMRect } | null>(null)
  const prompt = usePrompt()
  const focusStep = useRef<number | null>(null)
  const stepRefs = useRef<Record<number, HTMLInputElement | null>>({})

  // A different lesson, or a change from outside (undo, Markdown mode): re-read.
  useEffect(() => {
    if (!lesson) return
    if (lesson.body !== written.current) {
      written.current = lesson.body
      setBlocks(markdownToBlocks(lesson.body))
      setEditing(null)
      setSel(null)
    }
  }, [lesson])
  useEffect(() => {
    setCodeOpen(null)
    setCodeNote(null)
    setMarkdownMode(false)
  }, [lesson?.id])
  useEffect(() => {
    if (focusStep.current != null) {
      stepRefs.current[focusStep.current]?.select()
      focusStep.current = null
    }
  })

  const active = openFiles.find((f) => f.id === activeId) ?? null
  const steps = useMemo(() => blocks.filter((x) => x.kind === 'step').length, [blocks])
  if (!lesson || !b.open) return null

  const commit = (next: LessonBlock[]): void => {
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
  /** Insert at a given place (the + between cards). */
  const insertAtIndex = (at: number, block: LessonBlock, edit = true): void => {
    const next = [...blocks]
    next.splice(at, 0, block)
    commit(next)
    setSel(at)
    if (block.kind === 'step') focusStep.current = at
    else if (edit && block.kind !== 'quiz') setEditing(at)
  }
  const insertKind = (at: number, kind: InsertKind): void => {
    setPlusMenu(null)
    if (kind === 'quiz') return setQuizForm({ at, replace: false })
    if (kind === 'step') return insertAtIndex(at, { kind: 'step', title: 'New step' })
    if (kind === 'code') return insertAtIndex(at, { kind: 'code', lang: 'python', text: '' })
    if (kind === 'teacher') return insertAtIndex(at, { kind: 'teacher', text: '' })
    if (kind === 'challenge')
      return insertAtIndex(at, { kind: 'text', text: 'Pick one. You can come back for the other.\n\n- **Easier:** \n- **Extension:** ' })
    insertAtIndex(at, { kind: 'text', text: '' })
  }
  const insertAt = (): number => (sel != null ? sel + 1 : editing != null ? editing + 1 : blocks.length)
  const insert = (block: LessonBlock, edit = true): void => {
    const at = insertAt()
    const next = [...blocks]
    next.splice(at, 0, block)
    commit(next)
    setSel(at)
    if (block.kind === 'step') focusStep.current = at
    else if (edit && block.kind !== 'quiz') setEditing(at)
  }
  const wrap = (kind: Wrap): void => {
    const r = activeRich.current
    if (r && document.activeElement === r) {
      if (kind === 'bold') document.execCommand('bold')
      else if (kind === 'italic') document.execCommand('italic')
      else if (kind === 'list') document.execCommand('insertUnorderedList')
      else {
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
      const seed = kind === 'bold' ? '**bold text**' : kind === 'italic' ? '_text_' : kind === 'list' ? '- ' : '[link text](https://)'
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
    if (kind === 'list') {
      const lineStart = v.lastIndexOf('\n', s - 1) + 1
      text = v.slice(0, lineStart) + '- ' + v.slice(lineStart)
      caret = [s + 2, e + 2]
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

  let stepNo = 0
  const cards = blocks.map((blk, i) => {
    const isSel = sel === i ? ' is-sel' : ''
    switch (blk.kind) {
      case 'step':
        stepNo++
        return (
          <div className="cb-step" key={i} onClick={() => setSel(i)}>
            <span className="cb-step__n" style={{ padding: 0, border: 0, background: 'none' }}>
              Step {stepNo} ·
            </span>
            <input
              ref={(el) => {
                stepRefs.current[i] = el
              }}
              className="cb-step__input"
              aria-label={`Step ${stepNo} title`}
              value={blk.title}
              size={Math.max(10, blk.title.length + 2)}
              onFocus={() => setSel(i)}
              onChange={(e) => setBlock(i, { title: e.target.value })}
            />
            <button type="button" className="cb-icon cb-block__x" title="Remove this step divider (its text stays)" aria-label={`Remove the step ${blk.title} divider`} onClick={() => remove(i)}>
              <ITrash />
            </button>
          </div>
        )
      case 'text':
        return (
          <div className={`cb-textcard${isSel}`} key={i}>
            <RichText
              label="Lesson text"
              placeholder={i === 0 ? 'Say what pupils will make in this lesson…' : 'Write what pupils should do next…'}
              value={blk.text}
              autoFocus={editing === i}
              onChange={(v) => {
                // Keep empty text while typing; blocksToMarkdown drops it on save.
                const next = blocks.map((x, j) => (j === i ? { ...x, text: v } : x)) as LessonBlock[]
                setBlocks(next)
                const body = blocksToMarkdown(next)
                written.current = body
                b.updateLesson(lesson.id, { body })
              }}
              onFocusEl={(el) => {
                activeRich.current = el
                setSel(i)
              }}
            />
          </div>
        )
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
              {parsed.questions.length > 1 && <p className="cb-hint" style={{ marginTop: 0 }}>{parsed.questions.length} questions. Edit changes the first; the Markdown switch shows them all.</p>}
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
                  setSel(i)
                }}
              />
            </div>
          </div>
        )
    }
    return null
  })

  const plusRow = (at: number, last = false): JSX.Element => (
    <div className={`cb-plus${last ? ' cb-plus--last' : ''}`}>
      <button
        type="button"
        className="cb-plus__btn"
        aria-label={last ? 'Add to the end of the lesson' : 'Add here'}
        title="Add text, code, a quiz, a challenge, a teacher note or a new step here"
        onClick={(e) => setPlusMenu({ at, rect: e.currentTarget.getBoundingClientRect() })}
      >
        <IPlus size={12} />
        {last && <span>Add</span>}
      </button>
    </div>
  )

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
        <button type="button" className="cb-icon" title="List" aria-label="List" onMouseDown={keepFocus} onClick={() => wrap('list')}>
          <IList />
        </button>
        <button type="button" className="cb-icon" title="Link" aria-label="Link" onMouseDown={keepFocus} onClick={() => wrap('link')}>
          <ILink />
        </button>
        <span className="cb-tool__sep" />
        <button type="button" className="cb-btn cb-btn--ghost" onClick={() => insert({ kind: 'step', title: 'New step' })}>
          <IStep />
          New step
        </button>
        <button type="button" className="cb-btn cb-btn--ghost" onClick={() => insert({ kind: 'text', text: '' })}>
          <IText />
          Text
        </button>
        <button type="button" className="cb-btn cb-btn--ghost" onClick={() => insert({ kind: 'code', lang: 'python', text: '' }, false)}>
          <ICode />
          Code
        </button>
        <button type="button" className="cb-btn cb-btn--ghost" onClick={() => setQuizForm({ at: insertAt(), replace: false })}>
          <IQuiz />
          Insert quiz
        </button>
        <button type="button" className="cb-btn cb-btn--ghost" onClick={() => insert({ kind: 'teacher', text: '- **Watch for:** ' })}>
          <IHat />
          Teacher note
        </button>
        <button type="button" className="cb-btn cb-btn--ghost" onClick={() => insert({ kind: 'text', text: 'Pick one. You can come back for the other.\n\n- **Easier:** \n- **Extension:** ' })}>
          <IStar />
          Challenge
        </button>
        <span className="cb-tool__spacer" />
        <button
          type="button"
          className="cb-tool__md cb-btn cb-btn--ghost"
          role="switch"
          aria-checked={markdownMode}
          title="Show the markdown underneath"
          onClick={() => {
            if (markdownMode) setBlocks(markdownToBlocks(lesson.body))
            setMarkdownMode(!markdownMode)
            setEditing(null)
          }}
        >
          Markdown
          <span className={`cb-switch${markdownMode ? ' is-on' : ''}`} />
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
            <>
              {!blocks.length && <p className="cb-doc__empty">This lesson is empty. Press Add, or use the toolbar.</p>}
              {cards.map((c, i) => (
                <Fragment key={i}>
                  {i > 0 && plusRow(i)}
                  {c}
                </Fragment>
              ))}
              {plusRow(blocks.length, true)}
            </>
          )}
        </div>
      </div>
      {plusMenu && (
        <PopMenu anchor={plusMenu.rect} onClose={() => setPlusMenu(null)} width={260}>
          <MenuItem icon={<IText />} title="Text" hint="Words, lists and links" onClick={() => insertKind(plusMenu.at, 'text')} />
          <MenuItem icon={<ICode />} title="Code" hint="Pupils get Put in editor and Run this" onClick={() => insertKind(plusMenu.at, 'code')} />
          <MenuItem icon={<IQuiz />} title="Quiz" hint="A question with instant feedback" onClick={() => insertKind(plusMenu.at, 'quiz')} />
          <MenuItem icon={<IStar />} title="Challenge" hint="An easier and a harder thing to try" onClick={() => insertKind(plusMenu.at, 'challenge')} />
          <MenuItem icon={<IHat />} title="Teacher note" hint="Pupils never see this" onClick={() => insertKind(plusMenu.at, 'teacher')} />
          <MenuItem icon={<IStep />} title="New step" hint="Pupils press Next to get here" onClick={() => insertKind(plusMenu.at, 'step')} />
        </PopMenu>
      )}
      {quizForm && (
        <QuizFormDialog
          initial={quizForm.replace ? quizDraftFrom((blocks[quizForm.at] as { text: string }).text) : null}
          onClose={() => setQuizForm(null)}
          onSave={(md) => {
            if (quizForm.replace) {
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
