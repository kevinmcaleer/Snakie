/**
 * Put an import line into the open file, as one undoable edit. Shared by About
 * this firmware's "+ Add import" and the Libraries card's "Add import".
 */
import type { editor } from 'monaco-editor'
import type { ImportCorrection, ImportEdit } from '../../../shared/add-import'

export function applyImportEdit(
  ed: editor.ICodeEditor,
  model: editor.ITextModel,
  edit: ImportEdit,
  source: string
): void {
  const lines = model.getLineCount()
  const atEnd = edit.line > lines
  const line = atEnd ? lines : edit.line
  const column = atEnd ? model.getLineMaxColumn(lines) : 1
  ed.executeEdits(source, [
    {
      range: { startLineNumber: line, startColumn: column, endLineNumber: line, endColumn: column },
      text: atEnd ? `\n${edit.text}` : `${edit.text}\n`
    }
  ])
}

/** Swap a wrong import line for the right one. */
export function replaceImportLine(
  ed: editor.ICodeEditor,
  model: editor.ITextModel,
  fix: ImportCorrection,
  source: string
): void {
  ed.executeEdits(source, [
    {
      range: {
        startLineNumber: fix.line,
        startColumn: model.getLineFirstNonWhitespaceColumn(fix.line) || 1,
        endLineNumber: fix.line,
        endColumn: model.getLineMaxColumn(fix.line)
      },
      text: fix.to
    }
  ])
}
