/**
 * Lesson → editor edits (#1416). Every change a lesson makes to the code goes in
 * as an editor EDIT rather than a new buffer value, so Ctrl+Z puts the learner's
 * own code back.
 */
import { getActiveEditor } from './editorBridge'
import { isWholeProgram } from '../../../shared/lesson-steps'

/** Replace the whole active file. False when there is no code editor open. */
export function replaceEditorText(text: string): boolean {
  const ed = getActiveEditor()
  const model = ed?.getModel()
  if (!ed || !model) return false
  ed.pushUndoStop()
  ed.executeEdits('lesson', [{ range: model.getFullModelRange(), text, forceMoveMarkers: true }])
  ed.pushUndoStop()
  ed.focus()
  return true
}

/**
 * "Put in editor": a whole program replaces the file; a line or two goes in at
 * the cursor (over any selection), on its own line. Returns what it did, or
 * null when no code editor is open.
 */
export function putInEditor(code: string): 'replaced' | 'inserted' | null {
  const text = code.replace(/\n+$/, '')
  if (isWholeProgram(text)) return replaceEditorText(text + '\n') ? 'replaced' : null
  const ed = getActiveEditor()
  const model = ed?.getModel()
  const sel = ed?.getSelection()
  if (!ed || !model || !sel) return null
  const lineText = model.getLineContent(sel.startLineNumber)
  // Onto a blank line as is; otherwise below the current line.
  const onBlank = sel.isEmpty() && lineText.trim() === ''
  const range = onBlank
    ? { startLineNumber: sel.startLineNumber, startColumn: 1, endLineNumber: sel.startLineNumber, endColumn: lineText.length + 1 }
    : sel.isEmpty()
      ? { startLineNumber: sel.startLineNumber, startColumn: lineText.length + 1, endLineNumber: sel.startLineNumber, endColumn: lineText.length + 1 }
      : sel
  const insert = onBlank || !sel.isEmpty() ? text : '\n' + text
  ed.pushUndoStop()
  ed.executeEdits('lesson', [{ range, text: insert, forceMoveMarkers: true }])
  ed.pushUndoStop()
  ed.focus()
  return 'inserted'
}

/** Undo the last edit in the active editor (the panel's Undo after a reset). */
export function undoInEditor(): void {
  const ed = getActiveEditor()
  ed?.trigger('lesson', 'undo', null)
  ed?.focus()
}

/** Ask the toolbar to run this code on the board (same auto-connect as Run). */
export const RUN_SOURCE_EVENT = 'snakie:run-source'
export function dispatchRunSource(source: string): void {
  window.dispatchEvent(new CustomEvent<{ source: string }>(RUN_SOURCE_EVENT, { detail: { source } }))
}
