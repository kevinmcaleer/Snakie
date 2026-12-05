/**
 * THE CODE EDITOR INSIDE A LESSON (course builder).
 * =============================================================================
 *
 * A lesson's code cards, starter code and answer code are edited with the same
 * Monaco editor as Code, so a teacher writing an example gets what a pupil gets
 * in the editor next door: MicroPython highlighting, autocomplete from the
 * board's stubs (`micropython-completions.ts`, registered by `monaco-setup`),
 * hovers and Go to Definition, and the same checks painted as squiggles with
 * their quick fixes:
 *
 *  - syntax errors, from the refactoring engine's parser (pure TypeScript, so
 *    it works on the web and with no Python installed);
 *  - the linter plugins (ruff / pyflakes) where the desktop has Python;
 *  - refactoring hints, the board-aware I2C/SPI/UART pin check and missing
 *    libraries, exactly as in Code.
 *
 * Compact: no minimap, no folding, and the box grows with the code (up to a
 * limit, then it scrolls), so a three-line example stays three lines tall.
 */
import { useEffect, useRef } from 'react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api'
import 'monaco-editor/esm/vs/editor/editor.all'
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution'
import './monaco-setup'
import { ensureMonacoThemes, monacoTheme, readDocTheme, readEditorTheme } from './monaco-theme'
import { parsePython } from '../../../shared/refactor/parser'
import { diagnosticToMarker } from './plugin-diagnostics'
import { registerPluginCodeActions, setModelDiagnostics, clearModelDiagnostics } from './plugin-code-actions'
import { validateBusPins, type BoardPinInfo } from './board-pin-check'
import { loadSelectedBoard, watchSelectedBoard } from './board-pin-source'
import { applyBoardPinDiagnostics, registerBoardPinCodeActions } from './board-pin-diagnostics'
import { clearRefactorCache, registerRefactorCodeActions } from './refactor-code-actions'
import { refactorHints, rulesCoveredByLinter } from './refactor-hints'
import { getCachedCapabilities } from '../lib/board-capabilities'
import { applyLibraryMarkers, registerLibraryCodeActions } from './libraries/library-diagnostics'
import { subscribeMissingLibraries } from './libraries/library-markers'
import { installEditorActions } from './editor-actions'
import { trackPaletteEditor } from '../lib/command-palette'
import { useHelpDialect } from '../hooks/useHelpDialect'
import type { Diagnostic } from '../../../preload/index.d'

// The quick-fix providers are global to `python`; the main editor registers
// them too. Each call is idempotent.
registerPluginCodeActions(monaco)
registerBoardPinCodeActions(monaco)
registerLibraryCodeActions(monaco)
registerRefactorCodeActions(monaco)

const SYNTAX_OWNER = 'snakie-syntax'
const PLUGIN_OWNER = 'snakie-plugins'
const REFACTOR_OWNER = 'snakie-refactor'
const CHECK_MS = 400
const LINE_HEIGHT = 20
const PAD = 8

/** Syntax errors as Monaco markers: the parser's own words, made friendlier. */
export function syntaxMarkers(model: monaco.editor.ITextModel): monaco.editor.IMarkerData[] {
  const src = model.getValue()
  const { errors } = parsePython(src)
  // One per line: the second is usually the parser losing its place.
  const seen = new Set<number>()
  const out: monaco.editor.IMarkerData[] = []
  for (const e of errors) {
    const a = model.getPositionAt(e.start)
    if (seen.has(a.lineNumber)) continue
    seen.add(a.lineNumber)
    const b = model.getPositionAt(Math.max(e.end, e.start + 1))
    out.push({
      severity: monaco.MarkerSeverity.Error,
      message: `Python can't read this: ${e.message}.`,
      source: 'Syntax',
      startLineNumber: a.lineNumber,
      startColumn: a.column,
      endLineNumber: b.lineNumber,
      endColumn: b.lineNumber === a.lineNumber && b.column <= a.column ? a.column + 1 : b.column
    })
  }
  return out
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = window.localStorage.getItem(key)
    return v == null ? fallback : JSON.parse(v) === true
  } catch {
    return fallback
  }
}

export function LessonCodeEditor({
  value,
  onChange,
  label,
  autoFocus,
  placeholder,
  minLines = 3,
  maxLines = 22
}: {
  value: string
  onChange: (v: string) => void
  label: string
  autoFocus?: boolean
  placeholder?: string
  minLines?: number
  maxLines?: number
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const pushing = useRef(false)
  const { dialect } = useHelpDialect()
  const dialectRef = useRef(dialect)
  dialectRef.current = dialect

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    ensureMonacoThemes()
    const model = monaco.editor.createModel(value, 'python')
    const editor = monaco.editor.create(host, {
      model,
      theme: monacoTheme(readDocTheme(), readEditorTheme()),
      ariaLabel: label,
      placeholder,
      automaticLayout: true,
      fontSize: 13,
      lineHeight: LINE_HEIGHT,
      lineNumbers: 'on',
      lineNumbersMinChars: 2,
      lineDecorationsWidth: 6,
      glyphMargin: false,
      folding: false,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      renderLineHighlight: 'none',
      scrollBeyondLastLine: false,
      // The page scrolls past a short card, not the card.
      scrollbar: { vertical: 'auto', horizontal: 'auto', alwaysConsumeMouseWheel: false, verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
      padding: { top: PAD, bottom: PAD },
      wordWrap: 'off',
      tabSize: 4,
      insertSpaces: true,
      // Suggestions and hovers float over the lesson instead of being clipped by the card.
      fixedOverflowWidgets: true,
      quickSuggestions: { other: true, comments: false, strings: true },
      suggestOnTriggerCharacters: true
    })
    editorRef.current = editor
    const actions = [...installEditorActions(editor, () => dialectRef.current), ...trackPaletteEditor(editor)]

    // Grow with the code, up to `maxLines`.
    const size = (): void => {
      const lines = Math.min(Math.max(model.getLineCount(), minLines), maxLines)
      host.style.height = `${lines * LINE_HEIGHT + PAD * 2}px`
    }
    size()

    // ---- checks, as in Code ----
    let boardPins: BoardPinInfo[] = []
    let lint: Diagnostic[] = []
    let timer: number | undefined
    let alive = true
    const check = (): void => {
      if (model.isDisposed()) return
      const linting = readFlag('snakie.lintingEnabled', true)
      const syntax = linting ? syntaxMarkers(model) : []
      monaco.editor.setModelMarkers(model, SYNTAX_OWNER, syntax)
      const src = model.getValue()
      try {
        applyBoardPinDiagnostics(monaco, model, linting ? validateBusPins(src, boardPins) : [])
      } catch {
        // A check must never get in the way of typing.
      }
      applyLibraryMarkers(monaco, model)
      const hints = linting
        ? refactorHints(src, {
            includeStyleHints: readFlag('snakie.refactor.styleHints', false),
            capabilities: getCachedCapabilities(),
            fileName: 'lesson.py',
            alreadyReported: rulesCoveredByLinter(lint)
          })
        : []
      monaco.editor.setModelMarkers(model, REFACTOR_OWNER, hints.map((h) => diagnosticToMarker(model, h)))
      // The desktop's linter plugins (ruff / pyflakes), when Python is there.
      const plugins = window.api?.plugins
      if (!linting || !plugins?.lint) return
      void (async () => {
        try {
          const status = await plugins.status()
          if (!alive || !status.pythonFound) return
          const { diagnostics } = await plugins.lint({ file: { path: 'lesson.py', name: 'lesson.py', source: 'local', content: src } } as never)
          if (!alive || model.isDisposed() || model.getValue() !== src) return
          // The syntax check above already says it: don't say it twice.
          const shown = diagnostics.filter((d) => !(syntax.length && /syntax|invalid|E999/i.test(`${d.message} ${d.ruleId ?? ''}`)))
          lint = shown
          monaco.editor.setModelMarkers(model, PLUGIN_OWNER, shown.map((d) => diagnosticToMarker(model, d)))
          setModelDiagnostics(model.uri.toString(), shown)
        } catch {
          // Linting must never disrupt typing.
        }
      })()
    }
    const later = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(check, CHECK_MS)
    }
    check()
    void loadSelectedBoard().then((b) => {
      if (!alive) return
      boardPins = b.pins
      later()
    })
    const stopBoard = watchSelectedBoard(() =>
      void loadSelectedBoard().then((b) => {
        if (!alive) return
        boardPins = b.pins
        later()
      })
    )
    const stopLibs = subscribeMissingLibraries(later)

    const typed = model.onDidChangeContent(() => {
      size()
      later()
      if (!pushing.current) onChangeRef.current(model.getValue())
    })

    // Follow the app's skin and editor colour theme.
    const observer = new MutationObserver(() => monaco.editor.setTheme(monacoTheme(readDocTheme(), readEditorTheme())))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-editor-theme'] })

    if (autoFocus) editor.focus()
    return () => {
      alive = false
      window.clearTimeout(timer)
      observer.disconnect()
      stopBoard()
      stopLibs()
      typed.dispose()
      actions.forEach((a) => a.dispose())
      clearModelDiagnostics(model.uri.toString())
      clearRefactorCache(model.uri.toString())
      editor.dispose()
      model.dispose()
      editorRef.current = null
    }
    // Created once; `value` changes are pushed in below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Asked to focus later (Try it on an empty card): put the caret in.
  useEffect(() => {
    if (autoFocus) editorRef.current?.focus()
  }, [autoFocus])

  // A change from outside (Show the markdown, undo): put it in without echoing it back.
  useEffect(() => {
    const ed = editorRef.current
    if (!ed || ed.getValue() === value) return
    pushing.current = true
    try {
      ed.setValue(value)
    } finally {
      pushing.current = false
    }
  }, [value])

  return <div ref={hostRef} className="cb-monaco" />
}
