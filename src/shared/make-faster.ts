/**
 * MAKE FASTER (#1476, epic #1471)
 * =============================================================================
 *
 * One right-click entry for the emitter ladder. The rules that add
 * `@micropython.native` and convert a function to viper already exist (rules 43
 * and 44); they were scattered lightbulbs that only showed on functions they
 * judged hot, and only with a board plugged in. "Make faster…" is the same
 * engine asked on purpose: the person points at a function and Snakie lays out
 * the three rungs — native, viper, assembler — with what each costs, a preview,
 * and an honest word about whether the connected board can run it.
 *
 * Kev's picks (2026-12-09):
 *   - preview first, never a silent rewrite (viper changes how numbers behave);
 *   - never hide or grey out a rung the board can't run: say so, offer the
 *     better step as the green button, and still allow "apply anyway" for
 *     someone writing for a different board;
 *   - with no board connected, the next step is "Connect board", and applying
 *     without checking still works.
 *
 * Everything here is pure (a source string in, a plan out), so it unit-tests
 * with no Monaco and no board.
 */
import type { AnyNode, FunctionDef } from './refactor/ast'
import { walk } from './refactor/ast'
import { dottedName } from './refactor/expr'
import { applyEdits, indentAt, lineEnd, lineStart } from './refactor/text'
import type { TextEdit } from './refactor/text'
import { parsePython } from './refactor/parser'
import type { BoardCapabilities, RefactorContext } from './refactor/types'
import { convertToViperRule, emitterDecoratorOf } from './refactor/rules/convert-to-viper'

/** The three rungs of the ladder. */
export type SpeedStep = 'native' | 'viper' | 'asm'

/** Which board the card is talking about. */
export type SpeedTarget =
  /** A real board answered the capability probe (or the static fallback). */
  | { kind: 'board'; caps: BoardCapabilities; name: string }
  /** The in-browser virtual board: its MicroPython has no native emitter. */
  | { kind: 'virtual' }
  /** Nothing connected. */
  | { kind: 'none' }

/** Can the target run this rung? `unknown` = no board to ask. */
export type SpeedSupport = 'yes' | 'no' | 'unknown'

/** One rung, as the card shows it. */
export interface SpeedOption {
  step: SpeedStep
  title: string
  /** Rough gain, shown on the right of the row. */
  gain: string
  /** The two-line trade-off. */
  summary: string
  support: SpeedSupport
  /** Plain words for a `no` (or virtual board) — shown as the amber note. */
  warning?: string
  /**
   * The rewrite. Null when Snakie cannot do this rung for this function by
   * itself (viper on a function that isn't integer work end to end); `why`
   * then says what is in the way, and the card offers "Show me how".
   */
  edits: TextEdit[] | null
  /** The whole file after the rewrite (for the preview), or null. */
  after: string | null
  why?: string
  /** Help article with the long explanation. */
  helpArticle: string
}

/** What "Make faster…" offers for one function. */
export interface SpeedPlan {
  fnName: string
  /** The emitter the function already carries, if any ('native', 'viper', …). */
  current: SpeedStep | null
  options: SpeedOption[]
  /** The rung the card selects first. */
  recommended: SpeedStep
  /** One line under the title about the board. */
  boardLine: string
}

/** Decorators that belong to the PIO workbench (#1480), not to this ladder. */
const PIO_DECORATORS = new Set(['rp2.asm_pio', 'asm_pio'])

/** Is this a PIO program? Those get "Open in PIO workbench", never Make faster. */
export function isPioProgram(fn: FunctionDef): boolean {
  return fn.decorators.some((d) => {
    const name = dottedName(d.type === 'Call' ? d.func : d)
    return name != null && PIO_DECORATORS.has(name)
  })
}

/**
 * The innermost function whose `def` line or body contains `offset`, or null.
 * PIO programs are left out (they are the PIO workbench's), as are generators
 * and async functions, which no emitter helps.
 */
export function speedableFunctionAt(ctx: RefactorContext, offset: number): FunctionDef | null {
  let best: FunctionDef | null = null
  walk(ctx.module as AnyNode, (node) => {
    if (node.type !== 'FunctionDef') return undefined
    const from = node.decorators.length > 0 ? Math.min(node.start, node.decorators[0].start) : node.start
    if (offset < lineStart(ctx.src, from) || offset > node.end) return undefined
    if (!best || node.start >= best.start) best = node
    return undefined
  })
  const fn = best as FunctionDef | null
  if (!fn || fn.isAsync || isPioProgram(fn)) return null
  let generator = false
  walk(fn as AnyNode, (node) => {
    if (node !== fn && (node.type === 'FunctionDef' || node.type === 'Lambda' || node.type === 'ClassDef')) return false
    if (node.type === 'Yield') generator = true
    return undefined
  })
  return generator ? null : fn
}

/** The ladder rung a decorator name belongs to. */
function stepOf(name: string): SpeedStep | null {
  if (name.endsWith('native')) return 'native'
  if (name.endsWith('viper')) return 'viper'
  if (name.includes('asm_')) return 'asm'
  return null
}

const HAS_IMPORT = /^\s*(?:import micropython\b|from micropython import)/m

/** The `import micropython` edit, when the file doesn't have one yet. */
function importEdit(ctx: RefactorContext): TextEdit[] {
  return HAS_IMPORT.test(ctx.src) ? [] : [{ start: 0, end: 0, newText: `import micropython${ctx.eol}` }]
}

/** Remove the function's existing emitter decorator line (switching rungs). */
function dropCurrentDecorator(ctx: RefactorContext, fn: FunctionDef): TextEdit[] {
  const dec = emitterDecoratorOf(fn)
  if (!dec) return []
  // The decorator node starts after the `@`; take its whole line, newline included.
  const start = lineStart(ctx.src, dec.node.start)
  const end = lineEnd(ctx.src, Math.max(start, dec.node.end - 1))
  return [{ start, end, newText: '' }]
}

/** `@micropython.native` above the def (below any other decorators). */
function nativeEdits(ctx: RefactorContext, fn: FunctionDef): TextEdit[] {
  const anchor = lineStart(ctx.src, fn.defStart)
  const indent = indentAt(ctx.src, fn.defStart)
  return [
    ...importEdit(ctx),
    ...dropCurrentDecorator(ctx, fn),
    { start: anchor, end: anchor, newText: `${indent}@micropython.native${ctx.eol}` }
  ]
}

/** Rule 44's rewrite for this function, or null when it doesn't qualify. */
function viperEdits(ctx: RefactorContext, fn: FunctionDef): TextEdit[] | null {
  // Rule 44 refuses any function that already carries an emitter; judge the
  // function as if it had none, then splice the removal in.
  const current = emitterDecoratorOf(fn)
  let match
  try {
    match = convertToViperRule.detect(ctx).find((m) => (m.data as { fn: FunctionDef }).fn.defStart === fn.defStart)
  } catch {
    match = undefined
  }
  if (!match) {
    if (!current || stepOf(current.name) !== 'native') return null
    // A native function that is integer work: re-run the judgement without its decorator.
    const drop = dropCurrentDecorator(ctx, fn)
    const bare = applyEdits(ctx.src, drop)
    if (bare == null) return null
    const parsed = parsePython(bare)
    if (parsed.errors.length > 0) return null
    const bareCtx: RefactorContext = { ...ctx, src: bare, module: parsed.module, comments: parsed.comments }
    const shift = drop[0].end - drop[0].start
    const m = convertToViperRule.detect(bareCtx).find((x) => (x.data as { fn: FunctionDef }).fn.defStart === fn.defStart - shift)
    const inner = m ? convertToViperRule.apply(m, bareCtx) : null
    const out = inner ? applyEdits(bare, inner) : null
    // One whole-file replacement: simplest to keep exact, and still one undo step.
    return out == null ? null : [{ start: 0, end: ctx.src.length, newText: out }]
  }
  return convertToViperRule.apply(match, ctx)
}

/** The starter assembler function for the board's architecture. */
export function asmTemplate(fnName: string, arch: 'thumb' | 'xtensa' | 'rv32', indent: string, eol: string): string {
  const name = `${fnName}_asm`
  const lines =
    arch === 'thumb'
      ? [
          `@micropython.asm_thumb`,
          `def ${name}(r0, r1):`,
          `    # Your assembler version of ${fnName}(). Arm Thumb.`,
          `    # Up to four arguments arrive in r0 to r3, each one machine word.`,
          `    # The result goes back in r0. No Python objects in here.`,
          `    mov(r2, 0)`,
          `    mov(r0, r2)`
        ]
      : arch === 'xtensa'
        ? [
            `@micropython.asm_xtensa`,
            `def ${name}(a2, a3):`,
            `    # Your assembler version of ${fnName}(). Xtensa.`,
            `    # Arguments arrive in a2 to a5; the result goes back in a2.`,
            `    movi(a2, 0)`
          ]
        : [
            `@micropython.asm_rv32`,
            `def ${name}(a0, a1):`,
            `    # Your assembler version of ${fnName}(). RISC-V.`,
            `    # Arguments arrive in a0 to a3; the result goes back in a0.`,
            `    li(a0, 0)`
          ]
  return lines.map((l) => indent + l).join(eol)
}

/** Insert the starter assembler function after `fn`. */
function asmEdits(ctx: RefactorContext, fn: FunctionDef, arch: 'thumb' | 'xtensa' | 'rv32'): TextEdit[] {
  const end = lineEnd(ctx.src, Math.max(0, fn.end - 1))
  const indent = indentAt(ctx.src, fn.defStart)
  const atLineStart = end > 0 && ctx.src[end - 1] === '\n'
  const text = `${atLineStart ? ctx.eol : ctx.eol + ctx.eol}${asmTemplate(fn.name, arch, indent, ctx.eol)}${atLineStart ? ctx.eol : ''}`
  return [...importEdit(ctx), { start: end, end, newText: text }]
}

/** Apply and verify: the result must still parse. */
function result(ctx: RefactorContext, edits: TextEdit[] | null): string | null {
  if (!edits) return null
  const after = applyEdits(ctx.src, edits)
  if (after == null || after === ctx.src) return null
  return parsePython(after).errors.length > 0 ? null : after
}

const ASM_NAME: Record<'thumb' | 'xtensa' | 'rv32', string> = {
  thumb: 'Thumb assembler',
  xtensa: 'Xtensa assembler',
  rv32: 'RISC-V assembler'
}

/**
 * The plan for "Make faster…" on `fn`.
 *
 * Every rung is always listed (never hidden, never greyed out). What changes
 * with the board is the `support` answer and the warning beside it.
 */
export function makeFasterPlan(ctx: RefactorContext, fn: FunctionDef, target: SpeedTarget): SpeedPlan {
  const current = (() => {
    const d = emitterDecoratorOf(fn)
    return d ? stepOf(d.name) : null
  })()
  const caps = target.kind === 'board' ? target.caps : undefined
  const support = (ok: boolean | undefined): SpeedSupport =>
    target.kind === 'none' ? 'unknown' : target.kind === 'virtual' ? 'no' : ok ? 'yes' : 'no'
  const boardName = target.kind === 'board' ? target.name : ''
  const virtualWarning =
    'The virtual board runs MicroPython in your browser, which has no machine-code compiler. Connect a real board to run and time this.'
  const hedge = caps?.inferred ? 'probably ' : ''

  // Native.
  const nEdits = current === 'native' ? null : nativeEdits(ctx, fn)
  const native: SpeedOption = {
    step: 'native',
    title: 'Native',
    gain: '~2×',
    summary: 'Same Python, compiled to machine code. Often about twice as fast. Uses more memory.',
    support: support(caps?.native),
    edits: nEdits,
    after: result(ctx, nEdits),
    why: current === 'native' ? `${fn.name}() is already native.` : undefined,
    helpArticle: 'refactor-try-native-emitter'
  }
  if (native.support === 'no')
    native.warning =
      target.kind === 'virtual'
        ? virtualWarning
        : `This board's firmware ${hedge}has no native compiler. The file would stop with a SyntaxError on it.`

  // Viper.
  const vEdits = current === 'viper' ? null : viperEdits(ctx, fn)
  const viper: SpeedOption = {
    step: 'viper',
    title: 'Viper',
    gain: '~5–20×',
    summary: 'Much faster on number loops. Numbers become 32-bit and can wrap, and Snakie adds the type hints.',
    support: support(caps?.viper),
    edits: vEdits,
    after: result(ctx, vEdits),
    why:
      current === 'viper'
        ? `${fn.name}() is already viper.`
        : vEdits == null
          ? `Snakie can only convert a function that is whole-number work from start to finish. ${fn.name}() uses something viper treats differently (a buffer, a float, a method call or a global), so it needs a hand.`
          : undefined,
    helpArticle: 'refactor-convert-to-viper'
  }
  if (viper.support === 'no')
    viper.warning =
      target.kind === 'virtual'
        ? virtualWarning
        : `This board's firmware ${hedge}has no viper. The file would stop with a SyntaxError on it.`

  // Assembler: whichever one the board reported; Thumb (Pico) when we can't ask.
  const arch: 'thumb' | 'xtensa' | 'rv32' = caps?.asm ?? 'thumb'
  const aEdits = current === 'asm' ? null : asmEdits(ctx, fn, arch)
  const asm: SpeedOption = {
    step: 'asm',
    title: 'Assembler',
    gain: 'most',
    summary:
      target.kind === 'none'
        ? "The last step: the loop in the chip's own instructions. Snakie starts an Arm (Pico) version; connect your board to match its chip."
        : `The last step: write the loop in the chip's own instructions (${ASM_NAME[arch]}). Snakie starts it, you finish it.`,
    support: target.kind === 'board' ? (caps?.asm ? 'yes' : 'no') : support(false),
    edits: aEdits,
    after: result(ctx, aEdits),
    why: current === 'asm' ? `${fn.name}() is already assembler.` : undefined,
    helpArticle: 'refactor-inline-assembler-hint'
  }
  if (asm.support === 'no')
    asm.warning =
      target.kind === 'virtual'
        ? virtualWarning
        : "This board's firmware has no inline assembler. The template would stop with a SyntaxError on it."
  if (target.kind === 'none') asm.support = 'unknown'

  const options = [native, viper, asm]
  // Recommend the next rung up that Snakie can do and the board can run.
  const order: SpeedStep[] = ['native', 'viper', 'asm']
  const from = current ? order.indexOf(current) + 1 : 0
  const usable = options.slice(from).find((o) => o.after != null && o.support !== 'no')
  const anyDoable = options.slice(from).find((o) => o.after != null)
  const recommended = (usable ?? anyDoable ?? options[Math.min(from, 2)]).step

  const can = (o: SpeedOption): boolean => o.support === 'yes'
  const boardLine =
    target.kind === 'none'
      ? 'No board connected. Connect one and Snakie checks what its firmware can run.'
      : target.kind === 'virtual'
        ? 'The virtual board can time plain Python, but it has no native, viper or assembler.'
        : (() => {
            const yes = options.filter(can).map((o) => (o.step === 'asm' ? ASM_NAME[arch] : o.title.toLowerCase()))
            const list =
              yes.length === 0
                ? 'none of these'
                : yes.length === 1
                  ? yes[0]
                  : `${yes.slice(0, -1).join(', ')} and ${yes[yes.length - 1]}`
            return `Your ${boardName || 'board'} can ${hedge}run ${list}.`
          })()

  return { fnName: fn.name, current, options, recommended, boardLine }
}
