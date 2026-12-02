/**
 * The seam between the refactoring engine and the preview modal (#634 §2.4).
 *
 * A refactoring never touches the file until the user has seen a diff of what
 * it will do — that is one of the epic's acceptance criteria, and the reason is
 * trust: this feature rewrites people's working robot code. The Monaco code
 * action computes the rewrite, hands it to this bus, and the React modal
 * (`RefactorPreview`) renders the diff and calls back on Apply.
 *
 * The one exception is a rule the user has explicitly ticked "don't ask again"
 * for; those preferences live in localStorage, per rule id.
 */
import type { RuleGuide } from '../../../shared/refactor/guides'

/** DOM event carrying a proposed rewrite to the preview modal. */
export const REFACTOR_PREVIEW_EVENT = 'snakie:refactor-preview'

/** Everything the modal needs to show a rewrite and let the user accept it. */
export interface RefactorPreviewDetail {
  ruleId: string
  /** Menu-level label, e.g. 'Convert to guard clause'. */
  title: string
  /** One-line explanation of the smell. */
  message: string
  /** The "Why?" help article id (#221 help system). */
  helpArticle: string
  /** File contents before and after, for the diff. */
  before: string
  after: string
  /** False for rewrites that trade safety, RAM or portability for speed. */
  safe: boolean
  /** How many separate places in the file this changes. */
  editCount: number
  /** Commit the rewrite to the editor (single undo step). */
  onApply: () => void
}

/** DOM event asking the modal to show a rule's "Show me how" guide. */
export const REFACTOR_GUIDE_EVENT = 'snakie:refactor-guide'

/**
 * A hint Snakie cannot rewrite for the user, shown as a recipe and a small
 * before/after example instead of a diff — so the hint still leads somewhere.
 */
export interface RefactorGuideDetail {
  ruleId: string
  title: string
  /** The hint as reported on this line. */
  message: string
  helpArticle: string
  /** The recipe and example, when the rule has one. */
  guide?: RuleGuide
  /**
   * `judgement`: the rule never rewrites (the fix needs the author's call).
   * `declined`: the rule usually rewrites but could not prove it safe here.
   */
  reason: 'judgement' | 'declined'
}

/** Ask the modal to show how to follow a hint by hand. */
export function dispatchRefactorGuide(detail: RefactorGuideDetail): void {
  window.dispatchEvent(new CustomEvent<RefactorGuideDetail>(REFACTOR_GUIDE_EVENT, { detail }))
}

/**
 * DOM event from the Problems panel: "fix this hint". The editor side owns the
 * model, so it recomputes the rule at that position and previews the rewrite,
 * or shows the guide when there is no safe rewrite.
 */
export const REFACTOR_FIX_EVENT = 'snakie:refactor-fix'

export interface RefactorFixDetail {
  ruleId: string
  /** 1-based position of the hint, as the Problems panel row has it. */
  line: number
  column: number
}

/** Ask the editor to fix (or explain) the hint at a Problems-panel row. */
export function dispatchRefactorFix(detail: RefactorFixDetail): void {
  window.dispatchEvent(new CustomEvent<RefactorFixDetail>(REFACTOR_FIX_EVENT, { detail }))
}

/** Ask the preview modal to show a rewrite. */
export function dispatchRefactorPreview(detail: RefactorPreviewDetail): void {
  window.dispatchEvent(new CustomEvent<RefactorPreviewDetail>(REFACTOR_PREVIEW_EVENT, { detail }))
}

const SUPPRESS_KEY = 'snakie.refactor.skipPreview'

/** Rule ids the user has ticked "don't ask again" for. */
function suppressedIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(SUPPRESS_KEY)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set()
  } catch {
    // A private window or blocked storage just means we always preview, which
    // is the safe default anyway.
    return new Set()
  }
}

/** Has the user asked to skip the preview for this rule? */
export function isPreviewSuppressed(ruleId: string): boolean {
  return suppressedIds().has(ruleId)
}

/** Remember that this rule should apply without a preview from now on. */
export function suppressPreview(ruleId: string): void {
  try {
    const ids = suppressedIds()
    ids.add(ruleId)
    window.localStorage.setItem(SUPPRESS_KEY, JSON.stringify([...ids]))
  } catch {
    /* best effort — the preview simply keeps appearing */
  }
}

/** Has the user turned the preview off for at least one rule? */
export function hasSuppressedPreviews(): boolean {
  return suppressedIds().size > 0
}

/** Show previews for every rule again (offered in Settings). */
export function clearSuppressedPreviews(): void {
  try {
    window.localStorage.removeItem(SUPPRESS_KEY)
  } catch {
    /* best effort */
  }
}
