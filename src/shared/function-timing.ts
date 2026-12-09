/**
 * TIME THIS FUNCTION (#1477, epic #1471)
 * =============================================================================
 *
 * Speed advice is only convincing with a number. "Time this function" runs one
 * function many times on the board with `time.ticks_us()` and reports the
 * median, so a second run after "Make faster" shows before and after.
 *
 * What it deliberately does NOT do is run the user's whole file. A MicroPython
 * main.py usually ends in `while True:` and spins motors, so timing would never
 * return, or would do something physical. Instead the board gets a harness:
 * the file's imports, constants, functions and classes, and nothing that runs
 * on its own (loops, ifs, bare calls). Arguments come from a call the person
 * already wrote (`checksum(frame)` on line 15 → `frame`), or one they type.
 *
 * Nothing is added to the file. Everything here is pure, so it unit-tests
 * against canned REPL output.
 */
import type { AnyNode, FunctionDef, Stmt } from './refactor/ast'
import { walk } from './refactor/ast'
import { dottedName, textOf } from './refactor/expr'
import { emitterDecoratorOf } from './refactor/rules/convert-to-viper'
import type { RefactorContext } from './refactor/types'

/** Calls to time, per run. Enough for a stable median, quick on a slow board. */
export const TIMING_CALLS = 200

/** An argument list Snakie found in the file, ready to offer. */
export interface ArgSuggestion {
  /** The source between the brackets, e.g. `frame` or `frame, 3`. */
  args: string
  /** 1-based line of the call it came from. */
  line: number
  /** The call as written, for the label: `checksum(frame)`. */
  call: string
}

/** How many arguments the function needs (parameters without defaults). */
export function requiredArgCount(fn: FunctionDef): number {
  // *args / **kwargs and the `/` `*` markers are never required.
  return fn.params.filter((p) => p.kind === 'normal' && p.default == null).length
}

/**
 * Calls to `fn` elsewhere in the file whose arguments can be reused, nearest
 * first. Calls inside the function itself (recursion) are skipped.
 */
export function argSuggestions(ctx: RefactorContext, fn: FunctionDef): ArgSuggestion[] {
  const need = requiredArgCount(fn)
  const out: ArgSuggestion[] = []
  const seen = new Set<string>()
  walk(ctx.module as AnyNode, (node) => {
    if (node === fn) return false
    if (node.type !== 'Call' || dottedName(node.func) !== fn.name) return undefined
    if (node.args.length < need || (node.keywords?.length ?? 0) > 0) return undefined
    if (node.args.some((a) => a.type === 'Starred')) return undefined
    const args = node.args.map((a) => textOf(ctx, a)).join(', ')
    if (seen.has(args)) return undefined
    seen.add(args)
    out.push({ args, line: ctx.lines.positionAt(node.start).line, call: textOf(ctx, node) })
    return undefined
  })
  return out
}

/** Statement kinds that define things without doing anything on their own. */
const DEFINES = new Set(['Import', 'ImportFrom', 'FunctionDef', 'ClassDef', 'Assign', 'AnnAssign'])

/**
 * The file reduced to what timing needs: imports, assignments, functions and
 * classes. Loops, ifs, bare calls and `try` blocks at the top level are left
 * out, so the harness always finishes and never drives the hardware loop.
 */
export function timingHarness(ctx: RefactorContext): string {
  const parts: string[] = []
  for (const stmt of ctx.module.body as Stmt[]) {
    if (!DEFINES.has(stmt.type)) continue
    const node = stmt as Stmt & { decorators?: { start: number }[] }
    // Include decorators, which start before the def.
    const from = node.decorators && node.decorators.length > 0 ? node.decorators[0].start : stmt.start
    const lineFrom = ctx.src.lastIndexOf('\n', from - 1) + 1
    parts.push(ctx.src.slice(lineFrom, stmt.end))
  }
  return parts.join('\n') + '\n'
}

/** The emitter a function runs under, as the timing label says it. */
export type TimingLabel = 'bytecode' | 'native' | 'viper' | 'assembler'

export function timingLabelOf(fn: FunctionDef): TimingLabel {
  const d = emitterDecoratorOf(fn)
  if (!d) return 'bytecode'
  if (d.name.endsWith('native')) return 'native'
  if (d.name.endsWith('viper')) return 'viper'
  return 'assembler'
}

/**
 * Python that runs the harness in a private namespace, calls the function once
 * to warm up, then times it in batches and prints the median and fastest time
 * per call as JSON. `ticks_diff` because the tick counter wraps.
 */
export function buildTimingProbe(harness: string, fnName: string, args: string, calls = TIMING_CALLS): string {
  const n = Math.max(5, Math.min(Math.floor(calls), 5000))
  const tuple = `(${args}${args.trim() && !args.trim().endsWith(',') ? ',' : ''})`
  // Batches, not single calls: a coarse clock (the virtual board's ticks in
  // whole milliseconds) reads 0 for one fast call. Each batch grows until it
  // takes at least 20 ms, then 5 batches are timed and the median batch is
  // divided down to one call, in hundredths of a microsecond.
  return [
    'import time, gc, json',
    '_snk = {}',
    'try:',
    `    exec(${JSON.stringify(harness)}, _snk)`,
    `    _f = _snk[${JSON.stringify(fnName)}]`,
    `    _a = eval(${JSON.stringify(tuple)}, _snk)`,
    '    _f(*_a)',
    `    _k = max(1, ${n} // 5)`,
    '    while True:',
    '        _t0 = time.ticks_us()',
    '        for _ in range(_k):',
    '            _f(*_a)',
    '        _d = time.ticks_diff(time.ticks_us(), _t0)',
    '        if _d >= 20000 or _k >= 200000:',
    '            break',
    '        _k *= 2',
    '    _t = []',
    '    for _ in range(5):',
    '        gc.collect()',
    '        _t0 = time.ticks_us()',
    '        for _ in range(_k):',
    '            _f(*_a)',
    '        _t.append(time.ticks_diff(time.ticks_us(), _t0) * 100 // _k)',
    '    _t.sort()',
    "    print(json.dumps({'median': _t[2] / 100, 'min': _t[0] / 100, 'n': _k * 5}))",
    'except Exception as _e:',
    "    print(json.dumps({'error': '%s: %s' % (type(_e).__name__, _e)}))",
    'del _snk'
  ].join('\n')
}

/** One timing run's answer. */
export type TimingOutcome =
  | { ok: true; medianUs: number; minUs: number; calls: number }
  | { ok: false; error: string }

/** Parse the probe's stdout, tolerating REPL noise around the JSON. */
export function parseTimingResult(stdout: string): TimingOutcome {
  const m = /\{[^{}]*\}/.exec(stdout)
  if (!m) return { ok: false, error: stdout.trim() || 'The board did not answer.' }
  try {
    const raw = JSON.parse(m[0]) as { median?: unknown; min?: unknown; n?: unknown; error?: unknown }
    if (typeof raw.error === 'string') return { ok: false, error: raw.error }
    const median = Number(raw.median)
    const min = Number(raw.min)
    const n = Number(raw.n)
    if (!Number.isFinite(median) || median < 0 || !Number.isFinite(n) || n <= 0) {
      return { ok: false, error: 'The board returned a timing Snakie could not read.' }
    }
    return { ok: true, medianUs: median, minUs: Number.isFinite(min) ? min : median, calls: n }
  } catch {
    return { ok: false, error: 'The board returned a timing Snakie could not read.' }
  }
}

/** A plain-English error for the person, from the board's exception. */
export function explainTimingError(error: string, fnName: string): string {
  if (/SyntaxError/.test(error) && /decorator|emitter|native|viper|asm/.test(error))
    return "This board's firmware can't compile that decorator, so the function never ran."
  if (/SyntaxError/.test(error))
    return "The board couldn't compile this file. Run it once to see the error in the console."
  if (/NameError/.test(error))
    return `${error}. The argument has to be something the file defines at the top level, or a value like bytearray(64).`
  if (/TypeError/.test(error)) return `${error}. Check the value given for ${fnName}()'s arguments.`
  return error
}
