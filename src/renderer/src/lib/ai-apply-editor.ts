import type * as Monaco from 'monaco-editor'
import { getActiveEditor } from '../components/editorBridge'
import { planCodeChange, type CodeChange } from './ai-apply'
import { noteLinesChanged } from './error-card-store'

/**
 * Putting an Ask AI code block into the editor (#1407). The change is an
 * ordinary edit (Ctrl/Cmd+Z undoes it), the changed lines flash green, and a
 * small "Changed by Ask AI · Undo" chip sits on them for a few seconds.
 */

type Editor = Monaco.editor.IStandaloneCodeEditor

/** What a block would do to the file open now, or null with no editor. */
export function planForActiveEditor(code: string): CodeChange | null {
  const m = getActiveEditor()?.getModel()
  if (!m) return null
  return planCodeChange(m.getValue(), code)
}

export interface AppliedChange {
  /** Put it back, if the file hasn't moved on. */
  undo: () => boolean
}

let flash: { editor: Editor; ids: string[]; widget: Monaco.editor.IContentWidget | null; timer: number } | null = null

function clearFlash(): void {
  if (!flash) return
  window.clearTimeout(flash.timer)
  const m = flash.editor.getModel()
  if (m && !m.isDisposed()) flash.editor.removeDecorations(flash.ids)
  if (flash.widget) flash.editor.removeContentWidget(flash.widget)
  flash = null
}

/** Apply `change` to the active editor. */
export function applyCodeChange(change: CodeChange, onUndo?: () => void): AppliedChange | null {
  const editor = getActiveEditor()
  const m = editor?.getModel()
  if (!editor || !m) return null
  const lastLine = m.getLineCount()
  let range: Monaco.IRange
  let text: string
  let from: number
  switch (change.kind) {
    case 'same':
      editor.revealLineInCenterIfOutsideViewport(change.from)
      editor.setSelection({
        startLineNumber: change.from,
        startColumn: 1,
        endLineNumber: change.to,
        endColumn: m.getLineMaxColumn(change.to)
      })
      return { undo: () => false }
    case 'lines':
      if (change.to > lastLine) return null
      range = {
        startLineNumber: change.from,
        startColumn: 1,
        endLineNumber: change.to,
        endColumn: m.getLineMaxColumn(change.to)
      }
      text = change.text
      from = change.from
      break
    case 'file':
      range = m.getFullModelRange()
      text = change.text
      from = 1
      break
    case 'insert': {
      const pos = editor.getPosition() ?? { lineNumber: lastLine, column: m.getLineMaxColumn(lastLine) }
      const atLineStart = pos.column === 1
      range = { startLineNumber: pos.lineNumber, startColumn: pos.column, endLineNumber: pos.lineNumber, endColumn: pos.column }
      text = atLineStart ? `${change.text}\n` : `\n${change.text}`
      from = atLineStart ? pos.lineNumber : pos.lineNumber + 1
      break
    }
  }
  editor.pushUndoStop()
  editor.executeEdits('ask-ai', [{ range, text, forceMoveMarkers: true }])
  editor.pushUndoStop()
  const after = m.getAlternativeVersionId()
  const count = change.kind === 'file' ? m.getLineCount() : text.replace(/^\n|\n$/g, '').split('\n').length
  const to = Math.min(from + count - 1, m.getLineCount())

  // A change to the line that stopped counts as fixing it.
  if (change.kind === 'lines') noteLinesChanged(change.from, change.to)
  else if (change.kind === 'file') noteLinesChanged(1, Number.MAX_SAFE_INTEGER)

  // Flash the changed lines, and a chip with Undo on them.
  clearFlash()
  const ids = editor.deltaDecorations([], [
    {
      range: { startLineNumber: from, startColumn: 1, endLineNumber: to, endColumn: 1 },
      options: { isWholeLine: true, className: 'snk-ai-changed', linesDecorationsClassName: 'snk-ai-changed-gutter' }
    }
  ])
  const undo = (): boolean => {
    clearFlash()
    if (m.isDisposed() || m.getAlternativeVersionId() !== after) return false
    editor.trigger('ask-ai', 'undo', null)
    editor.focus()
    onUndo?.()
    return true
  }
  const node = document.createElement('div')
  node.className = 'snk-ai-chip'
  const label = document.createElement('span')
  label.textContent = editor.getLayoutInfo().width < 520 ? '✓ Changed' : '✓ Changed by Ask AI'
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = 'Undo'
  btn.addEventListener('mousedown', (e) => e.preventDefault())
  btn.addEventListener('click', () => void undo())
  node.append(label, btn)
  const widget: Monaco.editor.IContentWidget = {
    getId: () => 'snakie.askAi.changed',
    getDomNode: () => node,
    getPosition: () => ({
      position: { lineNumber: to, column: m.getLineMaxColumn(to) },
      // Monaco's enum values: EXACT = 0, ABOVE = 1, BELOW = 2.
      preference: [0, 2]
    })
  }
  editor.addContentWidget(widget)
  editor.revealLinesInCenterIfOutsideViewport(from, to)
  flash = { editor, ids, widget, timer: window.setTimeout(clearFlash, 6000) }
  return { undo }
}
