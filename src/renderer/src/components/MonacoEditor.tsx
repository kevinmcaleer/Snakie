import { useEffect, useRef, useState } from 'react'
import { blocksFooterPayloadLines } from './blocks-footer-fold'
import { reporter } from '../lib/report-error'
// Import only the editor core API rather than the full `monaco-editor` barrel,
// then opt in to just the languages we render. This keeps the renderer bundle
// small instead of pulling in all ~80 bundled languages.
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api'
import 'monaco-editor/esm/vs/editor/editor.all'
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution'
import 'monaco-editor/esm/vs/basic-languages/markdown/markdown.contribution'
// YAML syntax colours (issue #93). The basic-language is tokenisation-only (no
// language service / worker), so it stays within the bundle budget and the CSP.
import 'monaco-editor/esm/vs/basic-languages/yaml/yaml.contribution'
import './monaco-setup'
import { useWorkspace } from '../store/workspace'
import { useDiagnostics } from '../store/diagnostics'
import { useEditorSettings } from '../store/settings'
// The theme + metrics helpers moved to `monaco-theme.ts` (#1010) when the
// blocks split gained a read-only Python mirror: "the same theme and font as the
// editor" is only guaranteed if there is one implementation of what those are.
import {
  editorMetricsFor,
  ensureMonacoThemes,
  monacoTheme,
  readDocTheme,
  readEditorTheme
} from './monaco-theme'
import { useLocalStorage } from '../hooks/useLocalStorage'
import type { Diagnostic, PluginContext } from '../../../preload/index.d'
import { diagnosticToMarker } from './plugin-diagnostics'
import {
  clearModelDiagnostics,
  registerPluginCodeActions,
  setModelDiagnostics
} from './plugin-code-actions'
import { registerInlineCompletions } from './inline-completions'
import { setActiveEditor, dispatchOpenFind } from './editorBridge'
import { setFocusedIdentifier, setHoveredIdentifier } from './code-focus'
import { CARET_MOVED_EVENT, type CaretMovedDetail } from '../lib/float-board'
import {
  applyLibraryMarkers,
  clearLibraryMarkers,
  registerLibraryCodeActions
} from './libraries/library-diagnostics'
import { subscribeMissingLibraries } from './libraries/library-markers'
import { installEditorActions } from './editor-actions'
import { trackPaletteEditor } from '../lib/command-palette'
import { setCompletionDialect } from './micropython-completions'
import { useHelpDialect } from '../hooks/useHelpDialect'
import { validateFormat, formatKindForName } from './format-validate'
import {
  clearFormatDiagnostics,
  registerFormatCodeActions,
  setFormatDiagnostics
} from './format-code-actions'
import { validateBusPins, type BoardPinInfo } from './board-pin-check'
import { loadSelectedBoard, watchSelectedBoard } from './board-pin-source'
import {
  applyBoardPinDiagnostics,
  clearBoardPinDiagnostics,
  registerBoardPinCodeActions
} from './board-pin-diagnostics'
import { clearRefactorCache, registerRefactorCodeActions } from './refactor-code-actions'
import { refactorHints, rulesCoveredByLinter } from './refactor-hints'
import { getCachedCapabilities } from '../lib/board-capabilities'
import { useRole } from '../lib/role'
import { tipsHidden, useTipsShown } from '../lib/learner-tips'
import {
  attachSpriteThumbnails,
  type SpriteThumbScope,
  type SpriteThumbnailController
} from './sprite-decorations'
import {
  attachSpriteCompletions,
  type SpriteCompletionsController
} from './sprite-completion-source'
import { openSpriteEditor } from './sprite-editor-bus'
import { applyAsmThumbHelp, clearAsmThumbHelp, registerAsmThumbHelp } from './asm-thumb-editor'
import { registerPioHelp } from './pio-help-editor'
import { dirname, isLocalSource } from './sprite-refs'

// Register the plugin quick-fix (lightbulb) provider exactly once at module
// load, mirroring the completion provider. The function is idempotent and
// guarded against HMR double-registration.
registerPluginCodeActions(monaco)

// Register the JSON/YAML format quick-fix provider (issue #93) once at module
// load. Idempotent + HMR-guarded; offers the "format / fix" autofix as a
// lightbulb on YAML diagnostics.
registerFormatCodeActions(monaco)

// Register the AI inline-completion (ghost text) provider exactly once at module
// load (issue #82). Idempotent + HMR-guarded; reads the enable/provider/model
// config live on each suggestion, so settings changes apply without a remount.
registerInlineCompletions(monaco)

// Register the board-aware I2C/SPI/UART pin quick-fix provider once at module
// load. Idempotent + HMR-guarded; offers "change the bus id" on a mismatch.
registerBoardPinCodeActions(monaco)
registerLibraryCodeActions(monaco)
// Thumb assembler help (#1478): hovers + quick fixes inside asm_thumb functions.
registerAsmThumbHelp(monaco)
// PIO assembler help (#1480): hovers, completion and parameter hints inside
// @rp2.asm_pio functions, whose instructions the MicroPython stubs don't know.
registerPioHelp(monaco)

// Register the refactoring provider (#634) once at module load. Idempotent +
// HMR-guarded; turns the shared engine's offers into `refactor.*` code actions
// whose command opens the diff preview rather than rewriting the file outright.
registerRefactorCodeActions(monaco)

/** Monaco marker owner used for plugin-sourced diagnostics. */
const PLUGIN_MARKER_OWNER = 'snakie-plugins'

/** Monaco marker owner used for JSON/YAML format diagnostics (issue #93). A
 * distinct owner lets format squiggles coexist with the plugin lint squiggles
 * without either clobbering the other's markers. */
const FORMAT_MARKER_OWNER = 'snakie-format'

/**
 * Monaco marker owner for the refactoring engine's whole-file hints (#634).
 * Its own owner so the hints coexist with ruff's squiggles and the format
 * validator's without either clobbering the other.
 */
const REFACTOR_MARKER_OWNER = 'snakie-refactor'

/** Debounce window (ms) before re-linting after the active file changes. */
const LINT_DEBOUNCE_MS = 400

/**
 * Paint plugin diagnostics onto a model: set Monaco markers (squiggles) and
 * record the diagnostics-with-fixes so the code-action provider can offer
 * lightbulb quick-fixes. Clears both when there are no diagnostics.
 */
function applyDiagnostics(model: monaco.editor.ITextModel, diagnostics: Diagnostic[]): void {
  const markers = diagnostics.map((d) => diagnosticToMarker(model, d))
  monaco.editor.setModelMarkers(model, PLUGIN_MARKER_OWNER, markers)
  setModelDiagnostics(model.uri.toString(), diagnostics)
}

/**
 * Paint JSON/YAML format diagnostics onto a model under the dedicated format
 * marker owner, and record the diagnostics-with-fixes for the format code-action
 * provider. Clears both when there are no diagnostics.
 */
function applyFormatDiagnostics(model: monaco.editor.ITextModel, diagnostics: Diagnostic[]): void {
  const markers = diagnostics.map((d) => diagnosticToMarker(model, d))
  monaco.editor.setModelMarkers(model, FORMAT_MARKER_OWNER, markers)
  setFormatDiagnostics(model.uri.toString(), diagnostics)
}

/**
 * Map a file name to a Monaco language id. MicroPython sources are plain Python,
 * so `.py` (and unknown extensions) default to `python`.
 */
function languageForName(name: string): string {
  // The JSON language service is intentionally not bundled (see monaco-setup),
  // so `.json` opens as plaintext rather than registering an unbacked language.
  // `.yml`/`.yaml` use the basic-language for syntax colours (issue #93).
  if (/\.(md|markdown)$/i.test(name)) return 'markdown'
  if (/\.ya?ml$/i.test(name)) return 'yaml'
  if (/\.(json|txt)$/i.test(name)) return 'plaintext'
  return 'python'
}

/**
 * Monaco-backed code editor bound to the workspace's ACTIVE file.
 *
 *  - one Monaco model per open-file id (preserves undo history / view state
 *    when switching between files; tabs themselves are issue #4)
 *  - edits flow back through `updateContent` (which marks the buffer dirty)
 *  - Ctrl/Cmd-S triggers `saveFile` and suppresses the browser default
 *  - the editor auto-lays-out, so it tracks panel resizes
 */
/** The block-layout footer's decoration per editor (the "hidden" label). */
const footerDecorations = new WeakMap<
  monaco.editor.ICodeEditor,
  monaco.editor.IEditorDecorationsCollection
>()

/**
 * Hide the payload lines of a blocks footer (see `blocks-footer-fold.ts`) and
 * label the marker line, so a file saved from Blocks reads as plain code here.
 * Keyed to its own hidden-area source, so code folding is unaffected.
 */
function hideBlocksFooter(editor: monaco.editor.ICodeEditor): void {
  const model = editor.getModel()
  if (!model) return
  const found = blocksFooterPayloadLines(model.getLinesContent())
  const withHidden = editor as monaco.editor.ICodeEditor & {
    setHiddenAreas?: (ranges: monaco.IRange[], source?: unknown) => void
  }
  withHidden.setHiddenAreas?.(
    found ? [new monaco.Range(found.startLine, 1, found.endLine, 1)] : [],
    BLOCKS_FOOTER_SOURCE
  )
  let deco = footerDecorations.get(editor)
  if (!deco) {
    deco = editor.createDecorationsCollection()
    footerDecorations.set(editor, deco)
  }
  deco.set(
    found
      ? [
          {
            range: new monaco.Range(
              found.markerLine,
              model.getLineMaxColumn(found.markerLine),
              found.markerLine,
              model.getLineMaxColumn(found.markerLine)
            ),
            options: {
              showIfCollapsed: true,
              after: {
                content: '  · block layout for the Blocks view, hidden here',
                inlineClassName: 'blocks-footer-note'
              }
            }
          }
        ]
      : []
  )
}
const BLOCKS_FOOTER_SOURCE = { id: 'snakie-blocks-footer' }

export function MonacoEditor(): JSX.Element {
  const { openFiles, activeId, revealRequest, updateContent, saveFile, currentFolder } =
    useWorkspace()
  const {
    setDiagnostics,
    setRefactorHints,
    setLinterTool,
    clear: clearDiagnostics
  } = useDiagnostics()
  // Notebook line spacing (issues #80/#81) — drives Monaco's line height to match
  // the ruled-paper CSS period.
  const { lineSpacing, editorTheme, minimap } = useEditorSettings()
  // Linting on/off (issue #65), persisted. When off the lint effect no-ops and
  // clears markers + the shared diagnostics store.
  const [lintingEnabled] = useLocalStorage<boolean>('snakie.lintingEnabled', true)
  // Refactoring hints (#634 §9): the MicroPython rules are bugs waiting to
  // happen so they are always on, but the style rules are opinions — a file full
  // of blue hints would demoralise a learner, so those are opt-in.
  const [styleHints] = useLocalStorage<boolean>('snakie.refactor.styleHints', false)
  // Which Python the suggestions should describe (#763). Follows the connected
  // board (or the Help panel's override), and the completion provider reads it
  // through a module-level setter so it switches LIVE — the provider is
  // registered once for the page but the right answer changes on connect.
  const { dialect: helpDialect } = useHelpDialect()

  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const models = useRef(new Map<string, monaco.editor.ITextModel>())
  // The currently-selected board's pins (with i2c/spi/uart signals + bus numbers)
  // for the board-aware bus check. Held in a ref (read inside the debounced
  // validate effect) with a version counter to re-run the check when it changes.
  const boardPinsRef = useRef<BoardPinInfo[]>([])
  const [boardPinsVersion, setBoardPinsVersion] = useState(0)
  // Latest spacing, read inside the create + theme-change effects without
  // re-creating the editor.
  const lineSpacingRef = useRef(lineSpacing)
  lineSpacingRef.current = lineSpacing
  // Latest mini-map preference, read inside the create effect without re-creating.
  const minimapRef = useRef(minimap)
  minimapRef.current = minimap

  // Latest store callbacks, read inside Monaco event handlers without
  // re-creating the editor on every render.
  const updateContentRef = useRef(updateContent)
  const saveFileRef = useRef(saveFile)
  const activeIdRef = useRef(activeId)
  const setDiagnosticsRef = useRef(setDiagnostics)
  const setRefactorHintsRef = useRef(setRefactorHints)
  const setLinterToolRef = useRef(setLinterTool)
  const styleHintsRef = useRef(styleHints)
  // Students don't get refactoring tips until they ask for them (#1558).
  const role = useRole().role
  const tipsOn = useTipsShown()
  const hideTips = tipsHidden(role, tipsOn)
  // The latest ruff diagnostics, read by the refactoring hint pass so it can
  // stay quiet about anything ruff has already flagged (#634 §5). A ref, not
  // a dependency: the two passes finish on different schedules and neither
  // should re-trigger the other.
  const lintDiagnosticsRef = useRef<Diagnostic[]>([])
  updateContentRef.current = updateContent
  saveFileRef.current = saveFile
  activeIdRef.current = activeId
  setDiagnosticsRef.current = setDiagnostics
  setRefactorHintsRef.current = setRefactorHints
  setLinterToolRef.current = setLinterTool
  styleHintsRef.current = styleHints
  // Read inside the context-help action, which is registered once with the editor.
  const helpDialectRef = useRef(helpDialect)
  helpDialectRef.current = helpDialect

  // Inline sprite thumbnails (#790). The controller is created with the editor
  // and reads its resolution scope through a ref, so a file/folder change costs a
  // `refresh()` rather than a re-attach.
  const spriteThumbsRef = useRef<SpriteThumbnailController | null>(null)
  const spriteScopeRef = useRef<SpriteThumbScope>({ fileDir: null, projectRoot: null })
  // Sprite name completions (#791) read the SAME scope — one folder rule for the
  // thumbnail beside a name and for the list a name is picked from.
  const spriteCompletionsRef = useRef<SpriteCompletionsController | null>(null)

  // Point the completion provider at the runtime in use. Cheap, idempotent, and
  // the next keystroke completes against the new catalogue.
  useEffect(() => {
    setCompletionDialect(helpDialect)
  }, [helpDialect])

  // Create the editor once.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return undefined

    ensureMonacoThemes()
    const metrics = editorMetricsFor(readDocTheme(), lineSpacingRef.current)
    const editor = monaco.editor.create(container, {
      value: '',
      language: 'python',
      theme: monacoTheme(readDocTheme(), readEditorTheme()),
      automaticLayout: true,
      lineNumbers: 'on',
      minimap: { enabled: minimapRef.current },
      wordWrap: 'off',
      tabSize: 4,
      insertSpaces: true,
      detectIndentation: false,
      fontFamily: "'JetBrains Mono', 'DejaVu Sans Mono', ui-monospace, monospace",
      fontSize: metrics.fontSize,
      lineHeight: metrics.lineHeight,
      letterSpacing: 0,
      scrollBeyondLastLine: false,
      // Disable sticky scroll: the pinned scope/function header overlaps and
      // clashes with the code beneath it on the ruled-paper editor (user report).
      stickyScroll: { enabled: false },
      // AI ghost text (issue #82). The registered provider gates itself on the
      // enable toggle + a stored key, so leaving this on costs nothing when the
      // feature is off.
      inlineSuggest: { enabled: true },
      // Suggestions, parameter hints and hovers are drawn as fixed-position
      // overlays so they sit on top of the surrounding panes instead of being
      // clipped at the editor's edges (user report: the I2C signature help was
      // cut off by the top of the editor).
      fixedOverflowWidgets: true
    })
    editorRef.current = editor
    // Publish this instance to the editor-access seam (issue #92) so the Find &
    // Replace panel can drive Monaco's search/edit APIs imperatively.
    setActiveEditor(editor)

    // Edits -> store (marks dirty). Guarded against programmatic model swaps via
    // the active id captured per change.
    const changeDisposable = editor.onDidChangeModelContent(() => {
      hideBlocksFooter(editor)
      const id = activeIdRef.current
      if (!id) return
      updateContentRef.current(id, editor.getValue())
    })

    // Ctrl/Cmd-S -> save. Monaco swallows the keybinding so the browser default
    // never fires.
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const id = activeIdRef.current
      // Surface failures like the Toolbar save button does — a silent unhandled
      // rejection left the user thinking the file saved (#514).
      if (id)
        saveFileRef.current(id).catch(reporter('save file', { notify: "Couldn't save the file." }))
    })

    // Ctrl/Cmd-F + Ctrl/Cmd-H -> the custom Find & Replace panel (issue #92).
    // Rebinding the keys at the editor level overrides Monaco's built-in find
    // widget, so OUR panel (in EditorArea, listening for FIND_EVENT) is what
    // opens. F = find-only, H = find + replace.
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => dispatchOpenFind(false))
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyH, () => dispatchOpenFind(true))

    // Snakie's context-menu actions. The list lives in `editor-actions.ts` so
    // the blocks split's Python pane gets exactly the same menu — see the note
    // there for why it did not.
    const actions = [
      ...installEditorActions(editor, () => helpDialectRef.current),
      // The command palette (#1460) lists this editor's actions while it is
      // the one last typed in, so Monaco's F1 palette isn't a second palette.
      ...trackPaletteEditor(editor)
    ]

    // Inline sprite thumbnails (#790): a `.spr` named in a string literal draws
    // itself beside the code, and clicking it opens that file in the Sprite
    // editor. Attached here (rather than in its own effect) so it is disposed
    // BEFORE the editor is, and torn down with it.
    spriteThumbsRef.current = attachSpriteThumbnails(monaco, editor, {
      getScope: () => spriteScopeRef.current,
      onOpen: (path) => openSpriteEditor(path)
    })

    // Sprite name completions (#791): typing a quote offers the project's `.spr`
    // files. This installs the SOURCE the one registered `python` completion
    // provider reads — it does not register a provider of its own.
    spriteCompletionsRef.current = attachSpriteCompletions(() => spriteScopeRef.current)

    // The name under the caret and the name under the mouse → the board views,
    // which light up the pin a Pin variable is on (and its label) so the code
    // and the board read as linked.
    const publishFocus = (): void => {
      const model = editor.getModel()
      const pos = editor.getPosition()
      if (!model || !pos || model.getLanguageId() !== 'python') return setFocusedIdentifier(null)
      setFocusedIdentifier(model.getWordAtPosition(pos)?.word ?? null)
    }
    // Where the caret is on screen, for the floating board (#1403): it moves to
    // the other corner rather than cover the line being typed. Only while the
    // editor has focus, so a programmatic jump never shoves the card about.
    const publishCaret = (): void => {
      const pos = editor.getPosition()
      const dom = editor.getDomNode()
      if (!pos || !dom || !editor.hasTextFocus()) return
      const at = editor.getScrolledVisiblePosition(pos)
      if (!at) return
      const box = dom.getBoundingClientRect()
      const detail: CaretMovedDetail = {
        left: box.left + at.left,
        right: box.left + at.left + 2,
        top: box.top + at.top,
        bottom: box.top + at.top + at.height
      }
      window.dispatchEvent(new CustomEvent<CaretMovedDetail>(CARET_MOVED_EVENT, { detail }))
    }
    const cursorDisposable = editor.onDidChangeCursorPosition(() => {
      publishFocus()
      publishCaret()
    })
    const modelFocusDisposable = editor.onDidChangeModel(() => {
      setHoveredIdentifier(null)
      publishFocus()
    })
    const hoverMoveDisposable = editor.onMouseMove((e) => {
      const model = editor.getModel()
      const pos = e.target.position
      // Only a hit on the text itself counts — the gutter, whitespace past the
      // end of a line and Monaco's own widgets (the hover popup) don't.
      const onText = e.target.type === monaco.editor.MouseTargetType.CONTENT_TEXT
      const python = model?.getLanguageId() === 'python'
      setHoveredIdentifier(
        model && pos && onText && python ? (model.getWordAtPosition(pos)?.word ?? null) : null
      )
    })
    const hoverLeaveDisposable = editor.onMouseLeave(() => setHoveredIdentifier(null))

    const modelStore = models.current
    return () => {
      changeDisposable.dispose()
      cursorDisposable.dispose()
      modelFocusDisposable.dispose()
      hoverMoveDisposable.dispose()
      hoverLeaveDisposable.dispose()
      setFocusedIdentifier(null)
      setHoveredIdentifier(null)
      for (const action of actions) action.dispose()
      setActiveEditor(null)
      spriteThumbsRef.current?.dispose()
      spriteThumbsRef.current = null
      spriteCompletionsRef.current?.dispose()
      spriteCompletionsRef.current = null
      editor.dispose()
      editorRef.current = null
      modelStore.forEach((m) => {
        clearModelDiagnostics(m.uri.toString())
        clearFormatDiagnostics(m.uri.toString())
        clearRefactorCache(m.uri.toString())
        m.dispose()
      })
      modelStore.clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Follow theme changes by observing the document root's data-theme +
  // data-editor-theme attributes (the app's single source of truth), so the
  // editor never desyncs from the UI or the selected editor colour theme.
  useEffect(() => {
    const apply = (): void => {
      const docTheme = readDocTheme()
      monaco.editor.setTheme(monacoTheme(docTheme, readEditorTheme()))
      // Re-apply the per-skin metrics so the notebook line height (and the
      // ruled-paper alignment) tracks theme switches, not just first paint.
      editorRef.current?.updateOptions(editorMetricsFor(docTheme, lineSpacingRef.current))
    }
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-editor-theme']
    })
    return () => observer.disconnect()
  }, [])

  // Re-apply the Monaco theme when the user picks a different editor colour
  // theme (issue #84). The observer above also catches the data-attribute flip,
  // but reacting to the store value too keeps the editor instant + deterministic.
  useEffect(() => {
    editorRef.current && monaco.editor.setTheme(monacoTheme(readDocTheme(), editorTheme))
  }, [editorTheme])

  // Follow ruled-line spacing changes (Settings dialog, issues #80/#81) so the
  // editor's line height stays equal to the CSS ruled-paper period.
  useEffect(() => {
    editorRef.current?.updateOptions(editorMetricsFor(readDocTheme(), lineSpacing))
  }, [lineSpacing])

  // Toggle the mini-map live from Settings (#210).
  useEffect(() => {
    editorRef.current?.updateOptions({ minimap: { enabled: minimap } })
  }, [minimap])

  // Bind the active file to a per-id model and attach it to the editor.
  const activeFile = openFiles.find((f) => f.id === activeId) ?? null

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !activeFile) return

    let model = models.current.get(activeFile.id)
    if (!model || model.isDisposed()) {
      model = monaco.editor.createModel(activeFile.content, languageForName(activeFile.name))
      models.current.set(activeFile.id, model)
    } else if (model.getValue() !== activeFile.content) {
      // External update (e.g. reload/save round-trip) — sync without clobbering
      // the user's cursor mid-typing. Only applies when content actually drifts.
      model.setValue(activeFile.content)
    }

    if (editor.getModel() !== model) {
      editor.setModel(model)
    }
    hideBlocksFooter(editor)
  }, [activeFile, activeFile?.id, activeFile?.content, activeFile?.name])

  // Keep the sprite-thumbnail resolver pointed at the right folders (#790): a
  // `.spr` named in code is looked for beside the file first, then in the open
  // project folder. A DEVICE buffer's own folder is on the board (the local fs
  // can't read it), and an untitled buffer has none — both fall back to the
  // project folder, and a reference with nowhere to resolve draws nothing.
  useEffect(() => {
    // Both halves come from `sprite-refs.ts` (#797): `isLocalSource` is the same
    // judgement the "used in" scan makes about a board buffer, and `dirname` the
    // same folder rule the scan resolves its own sources against — including a
    // file sitting AT a root, which the copy that used to live here dropped.
    const local = isLocalSource(activeFile?.source)
    const path = local ? (activeFile?.path ?? '') : ''
    spriteScopeRef.current = {
      fileDir: dirname(path),
      projectRoot: currentFolder,
      local
    }
    spriteThumbsRef.current?.refresh()
    // Same folders, same moment: re-index the project's `.spr` files (#791) so
    // the completion list is warm before the first quote is typed, rather than
    // being built on the keystroke that needs it.
    spriteCompletionsRef.current?.refresh()
  }, [activeFile, activeFile?.id, activeFile?.path, activeFile?.source, currentFolder])

  // Reactive linting: when the active file's content changes (or the active
  // file switches), debounce then run all plugin linters and paint the results
  // as Monaco markers (squiggles). Stale requests are dropped via a per-run
  // token. No-ops when the plugin bridge is absent or Python wasn't found.
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !activeFile) return undefined

    const model = models.current.get(activeFile.id)
    if (!model || model.isDisposed()) return undefined

    // Linting turned off: clear any existing markers + shared diagnostics and
    // skip the host round-trip entirely.
    if (!lintingEnabled) {
      applyDiagnostics(model, [])
      clearDiagnostics()
      return undefined
    }

    // JSON/YAML files are validated by the format effect below, which owns the
    // shared diagnostics store for them. Skip the Python plugin lint path so it
    // can't clobber the format diagnostics in the single-active-file store.
    if (formatKindForName(activeFile.name)) {
      applyDiagnostics(model, [])
      return undefined
    }

    const plugins = window.api?.plugins
    if (!plugins?.lint) return undefined

    let cancelled = false
    const file = activeFile
    const context: PluginContext = {
      file: {
        path: file.path,
        name: file.name,
        source: file.source,
        content: file.content
      }
    }

    const timer = setTimeout(() => {
      void (async () => {
        try {
          const status = await plugins.status()
          if (cancelled || !status.pythonFound) return
          const { diagnostics } = await plugins.lint(context)
          if (cancelled) return
          const m = models.current.get(file.id)
          if (!m || m.isDisposed()) return
          applyDiagnostics(m, diagnostics)
          // Publish to the shared store so the Problems panel mirrors the
          // squiggles painted above.
          lintDiagnosticsRef.current = diagnostics
          setDiagnosticsRef.current(diagnostics)
          // Probe which linter tool the host found (drives the "install ruff"
          // hint). Only meaningful for Python files; ignore failures.
          if (/\.py$/i.test(file.name)) {
            try {
              const { actions } = await plugins.runCommand('python_linter.status', context)
              if (cancelled) return
              const msg = actions.find((a) => a.type === 'message')
              if (msg && 'text' in msg) setLinterToolRef.current(msg.text)
            } catch {
              // Status is best-effort; leave the previous value.
            }
          }
        } catch {
          // Linting must never disrupt typing; swallow + leave prior markers.
        }
      })()
    }, LINT_DEBOUNCE_MS)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [activeFile, activeFile?.id, activeFile?.content, lintingEnabled, clearDiagnostics])

  // Load the currently-selected board's pins (with per-pin i2c/spi/uart signals +
  // bus numbers) for the board-aware bus check, and refresh when the user picks a
  // different board or the parts libraries change.
  useEffect(() => {
    // Cleared by the cleanup below so a load in flight when the editor unmounts
    // doesn't write into a ref nobody reads any more.
    let alive = true
    const load = (): void => {
      // `board-pin-source.ts` owns "which board, and what are its pins?" — the
      // block canvas asks the same question for its pin dropdowns (#1012), and
      // two copies would drift the first time board selection changed.
      void loadSelectedBoard().then((board) => {
        if (!alive) return
        boardPinsRef.current = board.pins
        setBoardPinsVersion((v) => v + 1)
      })
    }
    load()
    const stop = watchSelectedBoard(load)
    return () => {
      alive = false
      stop()
    }
  }, [])

  // Board-aware bus check: validate the file's I2C/SPI/UART wiring against the
  // selected board's pins (squiggles + a "correct the bus id" quick-fix), under
  // its own marker owner so it coexists with the plugin/format diagnostics.
  // Re-runs debounced on edits and whenever the selected board changes.
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !activeFile) return undefined
    const model = models.current.get(activeFile.id)
    if (!model || model.isDisposed()) return undefined

    const isPython = languageForName(activeFile.name) === 'python'
    if (!lintingEnabled || !isPython) {
      clearBoardPinDiagnostics(monaco, model)
      clearAsmThumbHelp(monaco, model)
      return undefined
    }

    const file = activeFile
    const timer = setTimeout(() => {
      const m = models.current.get(file.id)
      if (!m || m.isDisposed()) return
      try {
        applyBoardPinDiagnostics(monaco, m, validateBusPins(file.content, boardPinsRef.current))
      } catch {
        // The check must never disrupt typing; leave prior markers on error.
      }
      try {
        // Thumb assembler checks + colours (#1478). The board decides which
        // instructions exist, so this re-runs when the board changes too.
        applyAsmThumbHelp(monaco, m)
      } catch {
        // Same rule: never disrupt typing.
      }
    }, LINT_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [
    activeFile,
    activeFile?.id,
    activeFile?.content,
    activeFile?.name,
    lintingEnabled,
    boardPinsVersion
  ])

  // Missing libraries (#1457): mark imports the board hasn't got, with an
  // "Install x on the board" quick fix. Re-runs on edits and whenever the
  // Libraries provider learns something new about the board.
  const [libraryMarkersVersion, setLibraryMarkersVersion] = useState(0)
  useEffect(() => subscribeMissingLibraries(() => setLibraryMarkersVersion((n) => n + 1)), [])
  useEffect(() => {
    if (!activeFile) return undefined
    const model = models.current.get(activeFile.id)
    if (!model || model.isDisposed()) return undefined
    if (languageForName(activeFile.name) !== 'python') {
      clearLibraryMarkers(monaco, model)
      return undefined
    }
    const id = activeFile.id
    const timer = setTimeout(() => {
      const m = models.current.get(id)
      if (m && !m.isDisposed()) applyLibraryMarkers(monaco, m)
    }, LINT_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [activeFile, activeFile?.id, activeFile?.content, activeFile?.name, libraryMarkersVersion])

  // Reactive JSON/YAML validation (issue #93): when the active file is a
  // `.json`/`.yml`/`.yaml` file, debounce then run the pure `validateFormat`,
  // paint the result under the dedicated format marker owner (squiggles +
  // lightbulb), and publish to the shared store so the Problems panel lists
  // them. Clears them when the content is valid, or when switching to a
  // non-format file. Runs entirely in the renderer (no host round-trip).
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !activeFile) return undefined

    const model = models.current.get(activeFile.id)
    if (!model || model.isDisposed()) return undefined

    // Not a format file: clear any prior format markers/diagnostics and let the
    // plugin lint effect own the Problems panel.
    if (!formatKindForName(activeFile.name)) {
      applyFormatDiagnostics(model, [])
      return undefined
    }

    const file = activeFile
    const timer = setTimeout(() => {
      const m = models.current.get(file.id)
      if (!m || m.isDisposed()) return
      const diagnostics = validateFormat(file.name, file.content)
      applyFormatDiagnostics(m, diagnostics)
      // Publish to the shared store so the Problems panel mirrors the squiggles.
      setDiagnosticsRef.current(diagnostics)
      // Format files have no linter-tool concept; clear the "install ruff" hint.
      setLinterToolRef.current(null)
    }, LINT_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [activeFile, activeFile?.id, activeFile?.content, activeFile?.name])

  // Refactoring hints (#634 R7): run the whole catalogue over the active Python
  // file and publish the results as `hint`-severity diagnostics.
  //
  // Deliberately independent of the plugin lint effect above: the engine is pure
  // TypeScript, so this works with NO Python installed and in the web build,
  // which is exactly the audience the epic wanted refactorings to reach. It is
  // also why the hints live in their own store slot and their own marker owner —
  // the two passes finish on different schedules and must not wipe each other.
  useEffect(() => {
    if (!activeFile) return undefined
    const model = models.current.get(activeFile.id)
    if (!model || model.isDisposed()) return undefined

    if (!lintingEnabled || hideTips || !/\.py$/i.test(activeFile.name)) {
      monaco.editor.setModelMarkers(model, REFACTOR_MARKER_OWNER, [])
      setRefactorHintsRef.current([])
      return undefined
    }

    const file = activeFile
    const timer = setTimeout(() => {
      const m = models.current.get(file.id)
      if (!m || m.isDisposed()) return
      // A file that doesn't parse yields no hints at all, so half-typed lines
      // never light the panel up.
      const hints = refactorHints(file.content, {
        includeStyleHints: styleHintsRef.current,
        capabilities: getCachedCapabilities(),
        fileName: file.name,
        // Don't say what ruff has already said (#634 §5). Ruff's row keeps its
        // autofix; our explanation stays a click away on the right-click menu.
        alreadyReported: rulesCoveredByLinter(lintDiagnosticsRef.current)
      })
      monaco.editor.setModelMarkers(
        m,
        REFACTOR_MARKER_OWNER,
        hints.map((h) => diagnosticToMarker(m, h))
      )
      setRefactorHintsRef.current(hints)
    }, LINT_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [
    activeFile,
    activeFile?.id,
    activeFile?.content,
    activeFile?.name,
    lintingEnabled,
    styleHints,
    hideTips
  ])

  // With no active file open there is nothing to lint, so the Problems panel
  // should be empty (e.g. after closing the last tab).
  useEffect(() => {
    if (!activeFile) clearDiagnostics()
  }, [activeFile, clearDiagnostics])

  // Reveal/scroll to a line on request (e.g. clicking an Outline symbol).
  // Keyed on `seq` so repeated clicks on the same symbol re-reveal it.
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !revealRequest) return
    const line = Math.max(1, Math.floor(revealRequest.line))
    editor.revealLineInCenter(line)
    editor.setPosition({ lineNumber: line, column: 1 })
    editor.focus()
  }, [revealRequest])

  // Dispose models whose files have been closed.
  useEffect(() => {
    const openIds = new Set(openFiles.map((f) => f.id))
    models.current.forEach((model, id) => {
      if (!openIds.has(id)) {
        clearModelDiagnostics(model.uri.toString())
        clearFormatDiagnostics(model.uri.toString())
        model.dispose()
        models.current.delete(id)
      }
    })
  }, [openFiles])

  return (
    <div className="editor-host">
      {/* Monaco mount point. This component is lazily loaded by EditorArea only
          once at least one file is open (the "Open a file to start editing"
          empty state is rendered there, ahead of the lazy boundary), so the
          host is always visible when this renders. */}
      <div className="monaco-host" ref={containerRef} hidden={!activeFile} />
      {!activeFile && (
        <div className="editor-empty">
          <span className="editor-empty__text">Open a file to start editing</span>
        </div>
      )}
    </div>
  )
}

// Default export so EditorArea can `React.lazy(() => import('./MonacoEditor'))`,
// pushing the multi-MB Monaco chunk out of the initial renderer bundle.
export default MonacoEditor
