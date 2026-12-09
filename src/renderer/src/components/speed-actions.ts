import * as monaco from 'monaco-editor/esm/vs/editor/editor.api'
import type { SpeedStep } from '../../../shared/make-faster'
import { speedableFunctionAt } from '../../../shared/make-faster'
import type { TextEdit } from '../../../shared/refactor/text'
import { contextForModel } from './refactor-code-actions'
import { hidePioTab } from '../lib/pio-tab'
import { hideAsmTab } from '../lib/asm-tab'
import {
  formatUs,
  headline,
  labelWords,
  onTimingChange,
  runsFor,
  showTimingTab,
  speedWords
} from '../lib/function-timing'

/**
 * MAKE FASTER + TIME THIS FUNCTION, ON THE EDITOR SIDE (#1476, #1477)
 * =============================================================================
 *
 * The editor owns the model, so it is the editor that knows which function the
 * caret is in and how to commit a rewrite as one undo step. This module:
 *   - adds "Make faster…" and "Time this function" to the right-click menu
 *     (and so to the command palette), shown only inside a function;
 *   - turns a request into an event the React hosts (MakeFaster, TimeDialog)
 *     render, carrying the source, the caret and a commit callback;
 *   - draws the one-line timing summary above a timed function (a code lens).
 *
 * The speed lightbulbs (rules 43, 44, 46) open the same card: see
 * refactor-code-actions.ts.
 */

export const MAKE_FASTER_EVENT = 'snakie:make-faster'
export const TIME_FUNCTION_EVENT = 'snakie:time-function'

/** What the Make faster card needs from the editor. */
export interface MakeFasterRequest {
  source: string
  offset: number
  /** The model's URI, which keys timing results. */
  file: string
  fileName?: string
  /** Where to put the card: just under the def line, in viewport pixels. */
  anchor?: { x: number; y: number }
  /** The rung to select first (a lightbulb for viper opens on viper). */
  prefer?: SpeedStep
  /** Commit edits as one undo step. False when the file changed meanwhile. */
  commit: (edits: readonly TextEdit[]) => boolean
}

/** What the Time dialog needs. */
export interface TimeRequest {
  source: string
  offset: number
  file: string
  anchor?: { x: number; y: number }
  /** Arguments to reuse (Time again), skipping the question. */
  args?: string
}

type Editor = monaco.editor.IStandaloneCodeEditor
type Model = monaco.editor.ITextModel

/** The speedable function at the caret, as an offset, or null. */
function caretFunction(editor: Editor): { model: Model; offset: number; defLine: number } | null {
  const model = editor.getModel()
  const pos = editor.getPosition()
  if (!model || !pos || model.getLanguageId() !== 'python') return null
  const ctx = contextForModel(model)
  if (!ctx) return null
  const offset = model.getOffsetAt(pos)
  const fn = speedableFunctionAt(ctx, offset)
  if (!fn) return null
  return { model, offset, defLine: model.getPositionAt(fn.defStart).lineNumber }
}

/** Viewport pixels just below `line`, left-aligned with the code. */
function anchorBelow(editor: Editor, line: number): { x: number; y: number } | undefined {
  const dom = editor.getDomNode()
  const at = editor.getScrolledVisiblePosition({ lineNumber: line, column: 1 })
  if (!dom || !at) return undefined
  const r = dom.getBoundingClientRect()
  const layout = editor.getLayoutInfo()
  return { x: r.left + layout.contentLeft + 24, y: r.top + at.top + at.height + 4 }
}

/** Apply edits to `model` in one undo step, if it is still at `version`. */
function committer(editor: Editor, model: Model, version: number) {
  return (edits: readonly TextEdit[]): boolean => {
    if (model.isDisposed() || model.getVersionId() !== version) return false
    const ops = edits.map((e) => {
      const s = model.getPositionAt(e.start)
      const en = model.getPositionAt(e.end)
      return {
        range: new monaco.Range(s.lineNumber, s.column, en.lineNumber, en.column),
        text: e.newText,
        forceMoveMarkers: true
      }
    })
    model.pushStackElement()
    editor.executeEdits('snakie.makeFaster', ops)
    model.pushStackElement()
    editor.focus()
    return true
  }
}

/** Open the Make faster card for the function at `offset` (or the caret). */
export function openMakeFaster(editor: Editor, opts: { offset?: number; prefer?: SpeedStep } = {}): boolean {
  const model = editor.getModel()
  if (!model) return false
  const ctx = contextForModel(model)
  if (!ctx) return false
  const offset = opts.offset ?? (editor.getPosition() ? model.getOffsetAt(editor.getPosition()!) : -1)
  const fn = speedableFunctionAt(ctx, offset)
  if (!fn) return false
  const detail: MakeFasterRequest = {
    source: model.getValue(),
    offset,
    file: model.uri.toString(),
    fileName: model.uri.path.split('/').pop(),
    anchor: anchorBelow(editor, model.getPositionAt(fn.defStart).lineNumber),
    prefer: opts.prefer,
    commit: committer(editor, model, model.getVersionId())
  }
  window.dispatchEvent(new CustomEvent<MakeFasterRequest>(MAKE_FASTER_EVENT, { detail }))
  return true
}

/** Open "Time this function" for the function at `offset` (or the caret). */
export function openTiming(editor: Editor, opts: { offset?: number; args?: string } = {}): boolean {
  const model = editor.getModel()
  if (!model) return false
  const ctx = contextForModel(model)
  if (!ctx) return false
  const offset = opts.offset ?? (editor.getPosition() ? model.getOffsetAt(editor.getPosition()!) : -1)
  const fn = speedableFunctionAt(ctx, offset)
  if (!fn) return false
  const detail: TimeRequest = {
    source: model.getValue(),
    offset,
    file: model.uri.toString(),
    anchor: anchorBelow(editor, model.getPositionAt(fn.defStart).lineNumber),
    args: opts.args
  }
  window.dispatchEvent(new CustomEvent<TimeRequest>(TIME_FUNCTION_EVENT, { detail }))
  return true
}

/** The editor showing `file`, if any. */
function editorForFile(file: string): Editor | undefined {
  return monaco.editor.getEditors().find((e) => e.getModel()?.uri.toString() === file) as Editor | undefined
}

/** The offset of `def fnName` in the editor's model, or -1. */
function defOffset(editor: Editor, fnName: string): number {
  const model = editor.getModel()
  if (!model) return -1
  const m = new RegExp(`^[ \\t]*(?:async[ \\t]+)?def[ \\t]+${fnName}\\b`, 'm').exec(model.getValue())
  return m ? m.index + m[0].length - 1 : -1
}

/** "Time again" / "Try viper" from the Timing tab: find the function by name. */
export function timeAgain(file: string, fnName: string, args: string): boolean {
  const editor = editorForFile(file)
  if (!editor) return false
  const at = defOffset(editor, fnName)
  return at >= 0 && openTiming(editor, { offset: at, args })
}

export function makeFasterByName(file: string, fnName: string, prefer?: SpeedStep): boolean {
  const editor = editorForFile(file)
  if (!editor) return false
  const at = defOffset(editor, fnName)
  return at >= 0 && openMakeFaster(editor, { offset: at, prefer })
}

/**
 * Add the two actions to `editor`. They show in the right-click menu only when
 * the caret is inside a function (the right-click moves the caret first), and
 * in the command palette, which lists this editor's actions.
 */
export function installSpeedActions(editor: Editor): monaco.IDisposable[] {
  const inFunction = editor.createContextKey<boolean>('snakieInSpeedableFunction', false)
  const update = (): void => inFunction.set(caretFunction(editor) != null)
  update()
  return [
    editor.onDidChangeCursorPosition(update),
    editor.onDidChangeModel(update),
    editor.onDidChangeModelContent(update),
    editor.addAction({
      id: 'snakie.makeFaster',
      label: 'Make faster…',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1.01,
      precondition: 'snakieInSpeedableFunction',
      run: (ed) => {
        openMakeFaster(ed as Editor)
      }
    }),
    editor.addAction({
      id: 'snakie.timeFunction',
      label: 'Time this function',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1.02,
      precondition: 'snakieInSpeedableFunction',
      run: (ed) => {
        openTiming(ed as Editor)
      }
    })
  ]
}

// ── The summary above a timed function ──────────────────────────────────────

const LENS_KEY = '__snakieTimingLens'
type LensGlobal = typeof globalThis & { [LENS_KEY]?: boolean }

/**
 * One line above each function timed this session: "⏱ Pico 2 W 412 µs →
 * 96 µs · 4.3× faster · Time again · Details". Registered once for `python`.
 */
export function registerTimingLens(): void {
  const g = globalThis as LensGlobal
  if (g[LENS_KEY]) return
  g[LENS_KEY] = true
  const changed = new monaco.Emitter<monaco.languages.CodeLensProvider>()
  const again = monaco.editor.registerCommand('snakie.timing.again', (_a, file: string, fnName: string, args: string) => {
    timeAgain(file, fnName, args)
  })
  const details = monaco.editor.registerCommand('snakie.timing.details', () => {
    hidePioTab()
    hideAsmTab()
    showTimingTab()
  })
  const provider: monaco.languages.CodeLensProvider = {
    onDidChange: changed.event,
    provideCodeLenses(model) {
      const file = model.uri.toString()
      const lenses: monaco.languages.CodeLens[] = []
      const src = model.getValue()
      const re = /^[ \t]*(?:async[ \t]+)?def[ \t]+([A-Za-z_]\w*)/gm
      let m: RegExpExecArray | null
      while ((m = re.exec(src)) != null) {
        const runs = runsFor(file, m[1])
        if (runs.length === 0) continue
        const h = headline(runs)
        const last = runs[runs.length - 1]
        const line = model.getPositionAt(m.index).lineNumber
        const range = new monaco.Range(line, 1, line, 1)
        const where = last.virtual ? 'Virtual board' : last.board
        const title = h
          ? h.before
            ? `⏱ ${where}  ${labelWords(h.before.label)} ${formatUs(h.before.medianUs!)} → ${labelWords(h.after.label)} ${formatUs(h.after.medianUs!)} · ${speedWords(h.before.medianUs!, h.after.medianUs!)}`
            : `⏱ ${where}  ${formatUs(h.after.medianUs!)} per call (${labelWords(h.after.label)})`
          : `⏱ Timing didn't finish`
        lenses.push({ range, command: { id: 'snakie.timing.details', title } })
        lenses.push({ range, command: { id: 'snakie.timing.again', title: 'Time again', arguments: [file, m[1], last.args] } })
      }
      return { lenses, dispose: () => {} }
    },
    resolveCodeLens: (_m, lens) => lens
  }
  const reg = monaco.languages.registerCodeLensProvider('python', provider)
  const off = onTimingChange(() => changed.fire(provider))
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      reg.dispose()
      again.dispose()
      details.dispose()
      off()
      g[LENS_KEY] = false
    })
  }
}
