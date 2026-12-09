/**
 * Monaco glue for the Thumb assembler help (#1478): squiggles with plain-word
 * messages and quick fixes, colours for instructions/registers/labels, and
 * hovers that explain each instruction and register. The rules themselves are
 * in `src/shared/asm-thumb.ts`.
 *
 * Its own marker owner, so it sits beside the plugin, format and pin checks.
 * The hover provider returns null outside asm_thumb functions, so ordinary
 * Python hovers are untouched.
 */
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api'
import { asmHoverAt, asmTokens, checkAsmThumb, findAsmThumbFunctions, thumbChipFor, type AsmDiagnostic, type ThumbChip } from '../../../shared/asm-thumb'
import { getCachedCapabilities } from '../lib/board-capabilities'
import { selectedBoardId } from './board-pin-source'
import './asm-thumb.css'

const MARKER_OWNER = 'snakie-asm-thumb'

const fixesByUri = new Map<string, AsmDiagnostic[]>()
const decorationsByUri = new Map<string, string[]>()

/** The chip the checks assume: the connected board's probe, else the selected board. */
export function currentThumbChip(): ThumbChip {
  return thumbChipFor(getCachedCapabilities()?.machine, selectedBoardId())
}

/** Check, colour and record fixes for one model. Cheap when the file has no asm_thumb. */
export function applyAsmThumbHelp(monaco: typeof Monaco, model: Monaco.editor.ITextModel): void {
  const source = model.getValue()
  const uri = model.uri.toString()
  if (!source.includes('asm_thumb') || findAsmThumbFunctions(source).length === 0) {
    clearAsmThumbHelp(monaco, model)
    return
  }
  const diags = checkAsmThumb(source, { chip: currentThumbChip() })
  monaco.editor.setModelMarkers(
    model,
    MARKER_OWNER,
    diags.map((d) => ({
      severity:
        d.severity === 'error'
          ? monaco.MarkerSeverity.Error
          : d.severity === 'warning'
            ? monaco.MarkerSeverity.Warning
            : monaco.MarkerSeverity.Info,
      message: d.message,
      startLineNumber: d.line,
      startColumn: d.startCol,
      endLineNumber: d.line,
      endColumn: d.endCol,
      source: 'assembler'
    }))
  )
  const withFixes = diags.filter((d) => d.fix)
  if (withFixes.length) fixesByUri.set(uri, withFixes)
  else fixesByUri.delete(uri)

  const next = asmTokens(source).map((t) => ({
    range: new monaco.Range(t.line, t.startCol, t.line, t.endCol),
    options: { inlineClassName: `asm-${t.kind}` }
  }))
  decorationsByUri.set(uri, model.deltaDecorations(decorationsByUri.get(uri) ?? [], next))
}

export function clearAsmThumbHelp(monaco: typeof Monaco, model: Monaco.editor.ITextModel): void {
  const uri = model.uri.toString()
  monaco.editor.setModelMarkers(model, MARKER_OWNER, [])
  fixesByUri.delete(uri)
  const old = decorationsByUri.get(uri)
  if (old?.length && !model.isDisposed()) model.deltaDecorations(old, [])
  decorationsByUri.delete(uri)
}

const REGISTERED_KEY = '__snakieAsmThumbHelpRegistered'
type GuardedGlobal = typeof globalThis & { [REGISTERED_KEY]?: boolean }

/** Hover + quick fixes for `python`. Idempotent across HMR. */
export function registerAsmThumbHelp(monaco: typeof Monaco): void {
  const g = globalThis as GuardedGlobal
  if (g[REGISTERED_KEY]) return
  g[REGISTERED_KEY] = true

  const hover = monaco.languages.registerHoverProvider('python', {
    provideHover(model, position) {
      const source = model.getValue()
      if (!source.includes('asm_thumb')) return null
      const hit = asmHoverAt(source, position.lineNumber, position.column, currentThumbChip())
      if (!hit) return null
      return {
        range: new monaco.Range(position.lineNumber, hit.startCol, position.lineNumber, hit.endCol),
        contents: [{ value: hit.markdown }]
      }
    }
  })

  const actions = monaco.languages.registerCodeActionProvider('python', {
    provideCodeActions(model, range) {
      const diags = fixesByUri.get(model.uri.toString()) ?? []
      const out: Monaco.languages.CodeAction[] = []
      for (const d of diags) {
        if (!d.fix || d.line < range.startLineNumber || d.line > range.endLineNumber) continue
        out.push({
          title: d.fix.title,
          kind: 'quickfix',
          isPreferred: true,
          diagnostics: [
            {
              severity: monaco.MarkerSeverity.Error,
              message: d.message,
              startLineNumber: d.line,
              startColumn: d.startCol,
              endLineNumber: d.line,
              endColumn: d.endCol
            }
          ],
          edit: {
            edits: [
              {
                resource: model.uri,
                textEdit: {
                  range: new monaco.Range(d.fix.line, d.fix.startCol, d.fix.line, d.fix.endCol),
                  text: d.fix.text
                },
                versionId: model.getVersionId()
              } as Monaco.languages.IWorkspaceTextEdit
            ]
          }
        })
      }
      return { actions: out, dispose: () => {} }
    }
  })

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      hover.dispose()
      actions.dispose()
      fixesByUri.clear()
      g[REGISTERED_KEY] = false
    })
  }
}
