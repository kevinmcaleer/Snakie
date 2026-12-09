/**
 * Right-click → Refactor… (epic #634 §2.4, phase R0 / #799).
 *
 * Registers ONE Monaco `CodeActionProvider` for `python` that turns the shared
 * engine's offers into `refactor.*` code actions, plus the command that runs
 * one. Mirrors `plugin-code-actions.ts` / `format-code-actions.ts`: a per-model
 * cache, a single registration guarded against HMR double-registration.
 *
 * Two things are deliberately different from those two providers:
 *
 * 1. **The action carries a `command`, not an `edit`.** Every refactoring shows
 *    its diff first (unless the user ticked "don't ask again" for that rule), so
 *    picking one opens the preview rather than silently rewriting the file.
 * 2. **The rewrite is applied in one `pushUndoStop` bracket**, so a single
 *    Cmd+Z reverts the whole refactoring rather than one edit at a time — the
 *    epic's third acceptance criterion.
 *
 * Parsing is cached on the model's version id, because `provideCodeActions`
 * runs on every cursor move and a full parse per keystroke would be wasteful.
 */
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api'
import {
  applyOffers,
  applyOffer,
  createContext,
  detectAll,
  offersFor
} from '../../../shared/refactor/engine'
import { ALL_RULES, safeRules } from '../../../shared/refactor/rules'
import type { RefactorContext, RefactorOffer } from '../../../shared/refactor/types'
import type { TextEdit } from '../../../shared/refactor/text'
import { guideFor } from '../../../shared/refactor/guides'
import { getCachedCapabilities } from '../lib/board-capabilities'
import {
  REFACTOR_FIX_EVENT,
  dispatchRefactorGuide,
  dispatchRefactorPreview,
  isPreviewSuppressed,
  type RefactorFixDetail
} from './refactor-bus'
import { REFACTOR_SOURCE } from './refactor-hints'
import { openMakeFaster } from './speed-actions'
import type { SpeedStep } from '../../../shared/make-faster'

/**
 * The speed hints open the Make faster card (#1476) rather than their own diff:
 * the card shows the whole ladder, what the board can run, and a timing.
 */
const SPEED_RULES: Record<string, SpeedStep> = {
  'try-native-emitter': 'native',
  'convert-to-viper': 'viper',
  'inline-assembler-hint': 'asm'
}

/** Command id the code actions invoke. */
const APPLY_COMMAND = 'snakie.refactor.apply'
/** Command id for a hint's "Show me how" guide. */
const GUIDE_COMMAND = 'snakie.refactor.guide'
/** Command id for the "Tidy this file" bulk action (R7). */
export const TIDY_COMMAND = 'snakie.refactor.tidy'

/** Marker key making double-registration idempotent across HMR. */
const REGISTERED_KEY = '__snakieRefactorCodeActionsRegistered'

type GuardedGlobal = typeof globalThis & { [REGISTERED_KEY]?: boolean }

type Model = Monaco.editor.ITextModel

/** Parsed contexts, keyed by model URI, invalidated on the model's version id. */
const contextCache = new Map<string, { version: number; ctx: RefactorContext | null }>()

/**
 * The refactoring context for a model, or null when the file does not parse.
 * Cached per model version so repeated lightbulb queries cost one parse.
 */
export function contextForModel(model: Model): RefactorContext | null {
  const uri = model.uri.toString()
  const version = model.getVersionId()
  const hit = contextCache.get(uri)
  if (hit && hit.version === version) return hit.ctx
  const ctx = createContext(model.getValue(), {
    capabilities: getCachedCapabilities(),
    fileName: model.uri.path.split('/').pop()
  })
  contextCache.set(uri, { version, ctx })
  return ctx
}

/** Forget a model's parse (e.g. when its file is closed). */
export function clearRefactorCache(uri: string): void {
  contextCache.delete(uri)
}

/** Convert engine offsets into a Monaco range on `model`. */
function toRange(model: Model, start: number, end: number): Monaco.IRange {
  const s = model.getPositionAt(start)
  const e = model.getPositionAt(end)
  return {
    startLineNumber: s.lineNumber,
    startColumn: s.column,
    endLineNumber: e.lineNumber,
    endColumn: e.column
  }
}

/**
 * Commit edits to the model as ONE undo step.
 *
 * `pushStackElement` either side of `executeEdits` is what makes Cmd+Z revert
 * the entire refactoring; without it Monaco would coalesce (or not) at its own
 * discretion and a two-edit rewrite could half-undo.
 */
function commitEdits(
  editor: Monaco.editor.IStandaloneCodeEditor,
  model: Model,
  edits: readonly TextEdit[]
): void {
  const operations = edits.map((e) => ({
    range: toRange(model, e.start, e.end),
    text: e.newText,
    forceMoveMarkers: true
  }))
  model.pushStackElement()
  editor.executeEdits('snakie.refactor', operations)
  model.pushStackElement()
}

/** The offer matching a rule id and range, recomputed against current text. */
function findOffer(ctx: RefactorContext, ruleId: string, start: number, end: number): RefactorOffer | null {
  const rule = ALL_RULES.find((r) => r.id === ruleId)
  if (!rule) return null
  const offers = detectAll(ctx, [rule])
  return (
    offers.find((o) => o.match.start === start && o.match.end === end) ??
    offers.find((o) => o.match.start <= end && start <= o.match.end) ??
    null
  )
}

/** Payload the code action hands to the apply command. */
interface ApplyArgs {
  uri: string
  ruleId: string
  start: number
  end: number
}

/** The editor showing `model`, if any. */
function editorFor(monaco: typeof Monaco, model: Model): Monaco.editor.IStandaloneCodeEditor | undefined {
  return monaco.editor.getEditors().find((e) => e.getModel() === model) as
    | Monaco.editor.IStandaloneCodeEditor
    | undefined
}

/**
 * Show how to follow a hint by hand. Used for the hints that never rewrite, and
 * as the fallback when a rewrite declines on this particular code, so pressing
 * a hint's button always leads somewhere (never a silent no-op).
 */
function showGuide(offer: RefactorOffer, reason: 'judgement' | 'declined'): void {
  dispatchRefactorGuide({
    ruleId: offer.rule.id,
    title: offer.match.title ?? offer.rule.title,
    message: offer.match.message ?? offer.rule.message,
    helpArticle: offer.rule.helpArticle,
    guide: guideFor(offer.rule.id),
    reason
  })
}

/**
 * Run one refactoring: recompute it against the CURRENT buffer (the model may
 * have changed since the lightbulb appeared), then either preview it or, when
 * the user has opted out of previews for this rule, apply it straight away.
 * A hint with no rewrite, or a rewrite that declines here, shows its guide.
 */
function runRefactor(monaco: typeof Monaco, args: ApplyArgs): void {
  const model = monaco.editor.getModel(monaco.Uri.parse(args.uri))
  if (!model) return
  const editor = editorFor(monaco, model)
  if (!editor) return

  const ctx = contextForModel(model)
  if (!ctx) return
  const speed = SPEED_RULES[args.ruleId]
  if (speed && openMakeFaster(editor, { offset: args.start, prefer: speed })) return
  const offer = findOffer(ctx, args.ruleId, args.start, args.end)
  if (!offer) return
  if (offer.rule.hintOnly) {
    showGuide(offer, 'judgement')
    return
  }
  const applied = applyOffer(offer, ctx)
  if (!applied) {
    showGuide(offer, 'declined')
    return
  }

  const commit = (): void => commitEdits(editor, model, applied.edits)

  if (isPreviewSuppressed(offer.rule.id)) {
    commit()
    return
  }
  dispatchRefactorPreview({
    ruleId: offer.rule.id,
    title: offer.match.title ?? offer.rule.title,
    message: offer.match.message ?? offer.rule.message,
    helpArticle: offer.rule.helpArticle,
    before: ctx.src,
    after: applied.result,
    safe: offer.rule.safe,
    editCount: applied.edits.length,
    onApply: commit
  })
}

/**
 * The Problems panel's Fix / Show me how button: find the hint's rule at that
 * row in the active editor and run it exactly as the hover's quick fix does.
 */
function fixFromProblems(monaco: typeof Monaco, detail: RefactorFixDetail): void {
  const editor = monaco.editor.getEditors()[0] as Monaco.editor.IStandaloneCodeEditor | undefined
  const model = editor?.getModel()
  if (!model) return
  const at = model.getOffsetAt({ lineNumber: detail.line, column: detail.column })
  runRefactor(monaco, { uri: model.uri.toString(), ruleId: detail.ruleId, start: at, end: at })
}

/** The label a hint's quick fix carries in the hover and the lightbulb. */
export function quickFixTitle(offer: RefactorOffer): string {
  const title = offer.match.title ?? offer.rule.title
  return offer.rule.hintOnly ? `Show me how: ${title}` : title
}

/**
 * Which of the refactoring hints under the cursor each offer answers. Matching
 * on range AND message keeps two rules that flag the same span apart.
 */
function markerFor(
  model: Model,
  offer: RefactorOffer,
  markers: readonly Monaco.editor.IMarkerData[]
): Monaco.editor.IMarkerData | undefined {
  const message = offer.match.message ?? offer.rule.message
  return markers.find((m) => {
    if (m.source !== REFACTOR_SOURCE || m.message !== message) return false
    const start = model.getOffsetAt({ lineNumber: m.startLineNumber, column: m.startColumn })
    const end = model.getOffsetAt({ lineNumber: m.endLineNumber, column: m.endColumn })
    return offer.match.start <= end && start <= offer.match.end
  })
}

/**
 * "Tidy this file" (R7): apply every provably-safe rule that fires, as one
 * preview and one undo step. Deliberately restricted to `safe` rules — the
 * speed/RAM trade-offs in §3.7 are never applied in bulk.
 */
export function tidyFile(monaco: typeof Monaco): void {
  const editor = monaco.editor.getEditors()[0] as Monaco.editor.IStandaloneCodeEditor | undefined
  const model = editor?.getModel()
  if (!editor || !model) return
  const ctx = contextForModel(model)
  if (!ctx) return
  const offers = detectAll(ctx, safeRules())
  if (offers.length === 0) return
  const applied = applyOffers(offers, ctx)
  if (!applied) return
  dispatchRefactorPreview({
    ruleId: 'tidy-file',
    title: 'Tidy this file',
    message: `${offers.length} safe ${offers.length === 1 ? 'refactoring' : 'refactorings'} in this file`,
    helpArticle: 'refactor-tidy-file',
    before: ctx.src,
    after: applied.result,
    safe: true,
    editCount: applied.edits.length,
    onApply: () => commitEdits(editor, model, applied.edits)
  })
}

/**
 * Register the refactoring code-action provider and its commands for `python`.
 * Idempotent: the first call wins, later calls (e.g. an HMR re-eval) are no-ops.
 */
export function registerRefactorCodeActions(monaco: typeof Monaco): Monaco.IDisposable | undefined {
  const g = globalThis as GuardedGlobal
  if (g[REGISTERED_KEY]) return undefined
  g[REGISTERED_KEY] = true

  const applyCommand = monaco.editor.registerCommand(APPLY_COMMAND, (_accessor, args: ApplyArgs) => {
    runRefactor(monaco, args)
  })
  const guideCommand = monaco.editor.registerCommand(GUIDE_COMMAND, (_accessor, args: ApplyArgs) => {
    runRefactor(monaco, args)
  })
  const tidyCommand = monaco.editor.registerCommand(TIDY_COMMAND, () => tidyFile(monaco))
  const onFix = (event: Event): void =>
    fixFromProblems(monaco, (event as CustomEvent<RefactorFixDetail>).detail)
  window.addEventListener(REFACTOR_FIX_EVENT, onFix)

  const provider = monaco.languages.registerCodeActionProvider(
    'python',
    {
      provideCodeActions(model, range, context) {
        const ctx = contextForModel(model)
        // A file that does not parse gets no refactorings at all (§2.6.1) —
        // the acceptance criterion "offers nothing when the file doesn't parse".
        if (!ctx) return { actions: [], dispose: () => {} }

        const start = model.getOffsetAt({
          lineNumber: range.startLineNumber,
          column: range.startColumn
        })
        const end = model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn })
        const offers = offersFor(ctx, ALL_RULES, { start, end })
        // The Refactor… picker asks for `refactor` kinds only; everywhere else
        // (the hover, the lightbulb, Cmd+.) a hint's own fix is a quick fix.
        const refactorMenu = context.only?.startsWith('refactor') ?? false
        const actions: Monaco.languages.CodeAction[] = []

        for (const offer of offers) {
          const args = {
            uri: model.uri.toString(),
            ruleId: offer.rule.id,
            start: offer.match.start,
            end: offer.match.end
          } satisfies ApplyArgs
          const marker = refactorMenu ? undefined : markerFor(model, offer, context.markers)

          if (marker) {
            // The hint under the cursor: answer "No quick fixes available"
            // with a button. A rewrite opens its diff preview; a hint Snakie
            // won't rewrite opens its "Show me how" guide.
            actions.push({
              title: quickFixTitle(offer),
              kind: 'quickfix',
              diagnostics: [marker],
              isPreferred: !offer.rule.hintOnly,
              command: {
                id: offer.rule.hintOnly ? GUIDE_COMMAND : APPLY_COMMAND,
                title: quickFixTitle(offer),
                arguments: [args]
              }
            })
            continue
          }
          // Not a reported hint here: a hint with no rewrite has nothing to
          // offer the refactor menu.
          if (offer.rule.hintOnly) continue
          actions.push({
            title: offer.match.title ?? offer.rule.title,
            kind: offer.rule.kind === 'quickfix' ? 'quickfix' : `refactor.${offer.rule.category}`,
            command: {
              id: APPLY_COMMAND,
              title: offer.match.title ?? offer.rule.title,
              arguments: [args]
            }
          })
        }

        return { actions, dispose: () => {} }
      }
    },
    // Monaco filters the refactor picker by these; `quickfix` keeps the
    // lightbulb offering the same rules at the cursor.
    { providedCodeActionKinds: ['refactor', 'quickfix'] }
  )

  const disposable: Monaco.IDisposable = {
    dispose: () => {
      provider.dispose()
      applyCommand?.dispose()
      guideCommand?.dispose()
      tidyCommand?.dispose()
      window.removeEventListener(REFACTOR_FIX_EVENT, onFix)
    }
  }

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      disposable.dispose()
      contextCache.clear()
      g[REGISTERED_KEY] = false
    })
  }

  return disposable
}
