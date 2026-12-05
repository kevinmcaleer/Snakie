/**
 * Monaco glue for missing-library squiggles (#1457).
 *
 * `applyLibraryMarkers` marks each import the Libraries provider says is
 * missing (its own marker owner, beside the plugin, format and pin checks).
 * `registerLibraryCodeActions` adds the quick fixes: "Install x on the board"
 * and "See x in Libraries". They raise window events the provider handles, so
 * the editor chunk never imports the provider.
 */
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api'
import {
  getMissingLibraryLookup,
  importSpans,
  missingMessage,
  requestLibraryCatalog,
  requestLibraryInstall,
  type MissingLibrary
} from './library-markers'

const OWNER = 'snakie-libraries'
const INSTALL_CMD = 'snakie.installLibrary'
const SHOW_CMD = 'snakie.showLibrary'

interface Mark {
  line: number
  startCol: number
  endCol: number
  info: MissingLibrary
}

const marksByUri = new Map<string, Mark[]>()

export function applyLibraryMarkers(monaco: typeof Monaco, model: Monaco.editor.ITextModel): void {
  const lookup = getMissingLibraryLookup()
  const uri = model.uri.toString()
  if (!lookup) {
    monaco.editor.setModelMarkers(model, OWNER, [])
    marksByUri.delete(uri)
    return
  }
  const marks: Mark[] = []
  const seen = new Set<string>()
  for (const s of importSpans(model.getValue())) {
    const info = lookup(s.name)
    if (!info) continue
    marks.push({ line: s.line, startCol: s.startCol, endCol: s.endCol, info })
    seen.add(s.name)
  }
  monaco.editor.setModelMarkers(
    model,
    OWNER,
    marks.map((m) => ({
      severity: monaco.MarkerSeverity.Error,
      message: missingMessage(m.info),
      startLineNumber: m.line,
      startColumn: m.startCol,
      endLineNumber: m.line,
      endColumn: m.endCol,
      source: 'Libraries'
    }))
  )
  if (marks.length > 0) marksByUri.set(uri, marks)
  else marksByUri.delete(uri)
}

export function clearLibraryMarkers(monaco: typeof Monaco, model: Monaco.editor.ITextModel): void {
  monaco.editor.setModelMarkers(model, OWNER, [])
  marksByUri.delete(model.uri.toString())
}

const REGISTERED_KEY = '__snakieLibraryCodeActionsRegistered'
type GuardedGlobal = typeof globalThis & { [REGISTERED_KEY]?: boolean }

export function registerLibraryCodeActions(monaco: typeof Monaco): void {
  const g = globalThis as GuardedGlobal
  if (g[REGISTERED_KEY]) return
  g[REGISTERED_KEY] = true

  monaco.editor.registerCommand(INSTALL_CMD, (_accessor, name: string) =>
    requestLibraryInstall(name)
  )
  monaco.editor.registerCommand(SHOW_CMD, (_accessor, name: string) =>
    requestLibraryCatalog({ focus: name })
  )

  monaco.languages.registerCodeActionProvider('python', {
    provideCodeActions(model, range) {
      const marks = marksByUri.get(model.uri.toString()) ?? []
      const actions: Monaco.languages.CodeAction[] = []
      for (const m of marks) {
        if (m.line < range.startLineNumber || m.line > range.endLineNumber) continue
        const diagnostics = [
          {
            severity: monaco.MarkerSeverity.Error,
            message: missingMessage(m.info),
            startLineNumber: m.line,
            startColumn: m.startCol,
            endLineNumber: m.line,
            endColumn: m.endCol
          }
        ]
        actions.push({
          title: `Install ${m.info.library} on the board`,
          kind: 'quickfix',
          isPreferred: true,
          diagnostics,
          command: { id: INSTALL_CMD, title: 'Install', arguments: [m.info.importName] }
        })
        actions.push({
          title: `See ${m.info.library} in Libraries`,
          kind: 'quickfix',
          diagnostics,
          command: { id: SHOW_CMD, title: 'Show', arguments: [m.info.importName] }
        })
      }
      return { actions, dispose: () => {} }
    }
  })
}
