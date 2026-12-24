import { useSyncExternalStore } from 'react'
import type * as Monaco from 'monaco-editor'
import { isRealError, TracebackWatcher, type ParsedTraceback } from './blocks/traceback'
import { errorSnippet, explainError, type ErrorCard, type ErrorFix } from './explain-error'
import {
  getActiveEditor,
  PROGRAM_RUN_EVENT,
  type ProgramRunDetail
} from '../components/editorBridge'
import type { PaletteCommand } from './command-palette'

/**
 * THE LAST ERROR, AND THE CARD THAT EXPLAINS IT (#1409, #1367)
 * =============================================================================
 *
 * Reads the same serial stream the console prints (nothing is intercepted)
 * and, when a Run stops with a traceback, keeps one {@link ErrorCard} for the
 * console to show, marks the line in the editor, and remembers the program's
 * text so a fix or Ask AI works on what actually ran. A new Run clears it all.
 */

export interface LastError {
  parsed: ParsedTraceback
  card: ErrorCard
  /** The program as it was when it stopped. */
  code: string
  fileName: string | null
  /** Put away with its ✕ (Explain this error brings it back). */
  dismissed: boolean
  /** Its one-click fix has been applied. */
  fixed: boolean
}

type Model = Monaco.editor.ITextModel

let last: LastError | null = null
let model: Model | null = null
let decorations: string[] = []
const listeners = new Set<() => void>()

function emit(): void {
  for (const l of listeners) l()
}

export function getLastError(): LastError | null {
  return last
}

export function subscribeLastError(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function useLastError(): LastError | null {
  return useSyncExternalStore(subscribeLastError, getLastError, getLastError)
}

function fileNameOf(m: Model | null): string | null {
  const path = m?.uri.path ?? ''
  const name = path.split('/').pop() ?? ''
  return name || null
}

/** Put the red marker on the line, until the next run. */
function mark(line: number | null, name?: string): void {
  const editor = getActiveEditor()
  const m = editor?.getModel() ?? null
  if (!editor || !m || !line || line > m.getLineCount()) return
  const text = m.getLineContent(line)
  const at = name ? wordIndex(text, name) : -1
  const next: Monaco.editor.IModelDeltaDecoration[] = [
    {
      range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
      options: {
        isWholeLine: true,
        className: 'snk-err-line',
        linesDecorationsClassName: 'snk-err-gutter',
        hoverMessage: last ? { value: `**${last.card.title.replace(/`/g, '')}**` } : undefined
      }
    }
  ]
  if (at >= 0) {
    next.push({
      range: {
        startLineNumber: line,
        startColumn: at + 1,
        endLineNumber: line,
        endColumn: at + 1 + name!.length
      },
      options: { inlineClassName: 'snk-err-squiggle' }
    })
  }
  decorations = m.deltaDecorations(decorations, next)
}

function unmark(): void {
  if (model && !model.isDisposed()) decorations = model.deltaDecorations(decorations, [])
  decorations = []
}

/** Where `word` starts in `text` as a whole word, or -1. */
export function wordIndex(text: string, word: string): number {
  const re = new RegExp(
    `(^|[^A-Za-z0-9_])(${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![A-Za-z0-9_])`
  )
  const m = re.exec(text)
  return m ? m.index + m[1].length : -1
}

/** A traceback has arrived. */
export function reportTraceback(parsed: ParsedTraceback): void {
  if (!isRealError(parsed)) return
  unmark()
  const editor = getActiveEditor()
  model = editor?.getModel() ?? null
  const code = model?.getValue() ?? ''
  const card = explainError(parsed, code)
  last = { parsed, card, code, fileName: fileNameOf(model), dismissed: false, fixed: false }
  mark(card.line, card.fix && !card.fix.insert ? card.fix.from : undefined)
  emit()
}

/** A new run: forget the last error and take its marker off. */
export function clearLastError(): void {
  if (!last && !decorations.length) return
  unmark()
  last = null
  model = null
  emit()
}

export function dismissLastError(): void {
  if (!last) return
  last = { ...last, dismissed: true }
  emit()
}

/** Show the card again (Explain this error). Returns whether there is one. */
export function showLastError(): boolean {
  if (!last) return false
  last = { ...last, dismissed: false }
  emit()
  return true
}

/** Put the cursor on the error's line. */
export function goToErrorLine(): void {
  const editor = getActiveEditor()
  const line = last?.card.line
  if (!editor || !line) return
  editor.revealLineInCenter(line)
  editor.setPosition({
    lineNumber: line,
    column: Math.max(1, editor.getModel()?.getLineFirstNonWhitespaceColumn(line) ?? 1)
  })
  editor.focus()
}

/**
 * Apply the card's fix to the program, as an edit Ctrl+Z undoes. Only when the
 * program is still the one that ran and the line still says what the fix
 * expects; otherwise it goes to the line instead. The card may bring its own
 * `fix`, when only it knows enough to offer one (a corrected import).
 */
export function applyErrorFix(fix: ErrorFix | undefined = last?.card.fix): boolean {
  const editor = getActiveEditor()
  const m = editor?.getModel() ?? null
  if (!last || !fix || !editor || !m || m !== model || m.isDisposed()) {
    goToErrorLine()
    return false
  }
  if (fix.insert) {
    editor.executeEdits('explain-error', [
      {
        range: { startLineNumber: fix.line, startColumn: 1, endLineNumber: fix.line, endColumn: 1 },
        text: `${fix.to}\n`
      }
    ])
  } else {
    if (fix.line > m.getLineCount()) return false
    const text = m.getLineContent(fix.line)
    const at = wordIndex(text, fix.from ?? '')
    if (at < 0) {
      goToErrorLine()
      return false
    }
    editor.executeEdits('explain-error', [
      {
        range: {
          startLineNumber: fix.line,
          startColumn: at + 1,
          endLineNumber: fix.line,
          endColumn: at + 1 + (fix.from ?? '').length
        },
        text: fix.to
      }
    ])
  }
  unmark()
  last = { ...last, fixed: true }
  emit()
  editor.focus()
  return true
}

/**
 * Ask AI changed lines `from`..`to` (#1407). If that covers the line that
 * stopped, the error counts as fixed: its marker comes off and the card says
 * "Fixed. Run it again to check.", as after the card's own fix.
 */
export function noteLinesChanged(from: number, to: number): void {
  const line = last?.card.line
  if (!last || last.fixed || !line || line < from || line > to) return
  unmark()
  last = { ...last, fixed: true }
  emit()
}

/** What Ask AI is sent about the error: the error, and a few lines above it. */
export interface ErrorAskContext {
  error: string
  line: number | null
  fileName: string | null
  from: number
  to: number
  snippet: string
  /** The traceback as the board printed it. */
  traceback: string
}

export function errorAskContext(): ErrorAskContext | null {
  if (!last) return null
  const snip = errorSnippet(last.code, last.card.line)
  return {
    error: `${last.parsed.error}: ${last.parsed.message}`,
    line: last.card.line,
    fileName: last.fileName,
    from: snip?.from ?? 0,
    to: snip?.to ?? 0,
    snippet: snip?.text ?? '',
    traceback: last.parsed.raw
  }
}

// ── Watching the board ──────────────────────────────────────────────────────

let started = false

/** Start watching the console stream (once, for the app's lifetime). */
export function watchErrors(): void {
  if (started || typeof window === 'undefined' || !window.api?.device?.onData) return
  started = true
  const watcher = new TracebackWatcher()
  const decoder = new TextDecoder()
  window.api.device.onData((chunk) => {
    const parsed = watcher.feed(decoder.decode(chunk, { stream: true }))
    if (parsed) reportTraceback(parsed)
  })
  window.addEventListener(PROGRAM_RUN_EVENT, (e: Event) => {
    if ((e as CustomEvent<ProgramRunDetail>).detail?.running) {
      watcher.reset()
      clearLastError()
    }
  })
}

// ── The command palette ─────────────────────────────────────────────────────

/** Explain the last error (always listed: it needs no AI) and, where AI is
 *  allowed and there is an error, Ask AI about it. */
export function errorPaletteCommands(o: {
  aiOn: boolean
  showConsole: () => void
  askAiAboutError: () => void
}): PaletteCommand[] {
  const rows: PaletteCommand[] = [
    {
      id: 'help.explainError',
      title: 'Explain the last error',
      category: 'Help',
      hint: last
        ? `${last.parsed.error}${last.card.line ? ` on line ${last.card.line}` : ''}, in plain words`
        : 'Plain words, no AI, works offline',
      keywords: ['error', 'traceback', 'why', 'broken', 'help', 'explain'],
      guidance: last
        ? null
        : {
            reason:
              'There’s no error to explain yet. When a Run stops with an error, Snakie explains it under the console.',
            next: ['device.run']
          },
      run: () => {
        if (showLastError()) o.showConsole()
      }
    }
  ]
  if (o.aiOn && last) {
    rows.push({
      id: 'ai.askError',
      title: 'Ask AI about the last error',
      category: 'AI',
      hint: `${last.parsed.error}${last.card.line ? ` on line ${last.card.line}` : ''}: sends the error and the lines above it`,
      keywords: ['ai', 'error', 'traceback', 'chat'],
      run: o.askAiAboutError
    })
  }
  return rows
}
