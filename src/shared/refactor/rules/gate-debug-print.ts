/**
 * Rule 38 — **Gate the print behind a DEBUG flag** (epic #634 §3.6, MicroPython).
 *
 * ```python
 * # before                          # after (yours to write)
 * while True:                       DEBUG = False
 *     angle = read_angle()          …
 *     print("angle", angle)         while True:
 *     drive(angle * 4)                  angle = read_angle()
 *     sleep_ms(20)                      if DEBUG:
 *                                           print("angle", angle)
 *                                       drive(angle * 4)
 *                                       sleep_ms(20)
 * ```
 *
 * Why it matters: on a microcontroller `print` is not free and it is not
 * asynchronous. It formats the arguments, then **blocks** until the bytes have
 * been pushed out of the UART or USB CDC — and if nothing is draining the other
 * end, it can block for a very long time. At 115200 baud a forty-character line
 * costs about 3.5 ms; drop that into a 20 ms control loop and a fifth of the
 * budget has gone to a debug message. This is the single most common reason a
 * beginner's balancing robot, line follower or PID loop "runs fine until I plug
 * it into the laptop" — and it is invisible in the code, because the same line
 * on a desktop costs nothing.
 *
 * **The fix wraps the print in `if DEBUG:`** and, when the file has no
 * module-level `DEBUG` yet, adds `DEBUG = False` after the imports, so the
 * learner gets the pattern in one click and flips one word to see the prints
 * again. It is `safe: false` (the prints go quiet, which is the point) so the
 * preview always shows the diff and "Tidy this file" never batches it. It
 * declines rather than guess when `DEBUG` already means something else here,
 * when the print shares its line with other code, or when it spans a
 * multi-line string that re-indenting would change.
 */
import type { AnyNode, ForStmt, Module, Stmt, WhileStmt } from '../ast'
import { ancestors, enclosingLoop, unwrap, walk } from '../ast'
import { callName, dottedName, literalNumber } from '../expr'
import { bindingScopeFor, nameUses } from '../scope'
import type { TextEdit } from '../text'
import { lineEnd, lineStart } from '../text'
import { defineRule } from '../types'
import type { RefactorContext, RefactorMatch } from '../types'

interface GatePrintMatch {
  stmt: Stmt
  /** True when the enclosing loop is `while True:` rather than merely tight. */
  forever: boolean
}

/** Calls that hand time back — a loop containing one is not a tight loop. */
const SLEEPS = new Set([
  'sleep',
  'sleep_ms',
  'sleep_us',
  'lightsleep',
  'deepsleep',
  'idle',
  'wfi'
])

/** Names that mark a condition as an existing debug gate. */
const DEBUG_NAME = /debug|verbose|trace/i

/** `while True:` — or `while 1:`, which beginners write just as often. */
function loopsForever(loop: ForStmt | WhileStmt): boolean {
  if (loop.type !== 'While') return false
  const test = unwrap(loop.test)
  if (test.type === 'Constant' && test.kind === 'bool') return test.raw === 'True'
  return literalNumber(test) === 1
}

/** Does this block hand time back anywhere inside it? */
function containsSleep(body: readonly Stmt[]): boolean {
  let found = false
  for (const stmt of body) {
    walk(stmt as AnyNode, (n) => {
      if (found) return false
      if (n.type === 'Call') {
        const name = callName(n.func)
        if (name && SLEEPS.has(name)) {
          found = true
          return false
        }
      }
      return undefined
    })
  }
  return found
}

/** Is the print already inside `if DEBUG:` (or VERBOSE, or TRACE)? */
function alreadyGated(stmt: Stmt, loop: ForStmt | WhileStmt): boolean {
  for (const a of ancestors(stmt as AnyNode)) {
    if (a === (loop as AnyNode)) break
    if (a.type !== 'If') continue
    let gated = false
    walk(a.test as AnyNode, (n) => {
      if (n.type === 'Name' && DEBUG_NAME.test(n.id)) gated = true
      if (n.type === 'Attribute' && DEBUG_NAME.test(n.attr)) gated = true
    })
    if (gated) return true
  }
  return false
}

export const gateDebugPrintRule = defineRule<GatePrintMatch>({
  id: 'gate-debug-print',
  title: 'Gate the print behind a DEBUG flag',
  message: 'A print inside a tight loop blocks on the serial port every pass',
  catalogue: 38,
  category: 'micropython',
  kind: 'refactor',
  severity: 'hint',
  helpArticle: 'refactor-gate-debug-print',
  safe: false,

  detect(ctx: RefactorContext): RefactorMatch<GatePrintMatch>[] {
    const out: RefactorMatch<GatePrintMatch>[] = []

    walk(ctx.module as AnyNode, (node) => {
      // A bare `print(…)` used as a statement — `x = print(…)` is somebody
      // being clever, and not our business.
      if (node.type !== 'ExprStmt') return
      const call = unwrap(node.value)
      if (call.type !== 'Call' || dottedName(call.func) !== 'print') return

      // The loop it beats inside. `enclosingLoop` stops at a `def`, so a print
      // in a function that merely happens to be called from a loop is not it.
      const loop = enclosingLoop(node)
      if (!loop) return

      const forever = loopsForever(loop)
      // Tight = nothing in the body hands time back. A `while True:` counts
      // whatever it does: that is the control loop, and it is the one place
      // where every millisecond is somebody's wobble.
      if (!forever && containsSleep(loop.body)) return
      // Already behind a DEBUG flag — this rule's own advice, taken.
      if (alreadyGated(node, loop)) return

      out.push({
        ruleId: 'gate-debug-print',
        start: node.start,
        end: node.end,
        message: forever
          ? 'This `print` runs every pass of the control loop and blocks until the serial port drains — gate it behind a `DEBUG` flag'
          : 'This `print` runs every iteration of a tight loop and blocks until the serial port drains — gate it behind a `DEBUG` flag',
        data: { stmt: node, forever }
      })
    })

    return out
  },

  apply(match: RefactorMatch<GatePrintMatch>, ctx: RefactorContext): TextEdit[] | null {
    const { stmt } = match.data
    const { src, eol, indentUnit } = ctx

    // The print must own its line: `x = 1; print(x)` or `if x: print(x)`
    // would need the line split first, and that is not this rule's call.
    const start = lineStart(src, stmt.start)
    const indent = src.slice(start, stmt.start)
    if (!/^[ \t]*$/.test(indent)) return null
    const rest = src.slice(stmt.end, lineEnd(src, stmt.end)).replace(/\r?\n$/, '')
    if (!/^[ \t]*(#.*)?$/.test(rest)) return null

    // Re-indenting a print that spans lines is only safe inside brackets; a
    // triple-quoted string would gain the extra indent in its text.
    const text = src.slice(stmt.start, stmt.end)
    if (text.includes('\n') && /"""|'''/.test(text)) return null

    // `DEBUG` must be ours to use: a module-level flag (reuse it), or a name
    // nothing in the file mentions yet (add it).
    if (bindingScopeFor(stmt as AnyNode, FLAG).type !== 'Module') return null
    const hasFlag = definesFlag(ctx.module)
    if (!hasFlag && nameUses(ctx.module.body as AnyNode[]).some((u) => u.name === FLAG)) return null

    const body = text.replace(/\r?\n/g, (nl) => nl + indentUnit)
    const edits: TextEdit[] = [
      {
        start: stmt.start,
        end: stmt.end,
        newText: `if ${FLAG}:${eol}${indent}${indentUnit}${body}`
      }
    ]
    if (!hasFlag) {
      const insert = flagInsertion(ctx)
      if (!insert) return null
      edits.push(insert)
    }
    return edits
  }
})

/** The flag the fix introduces (and reuses, when the file already has it). */
const FLAG = 'DEBUG'

/** The line the fix adds when the file has no flag yet. */
const FLAG_LINE = `${FLAG} = False  # True shows the debug prints again`

/** Does the module already assign `DEBUG` at the top level? */
function definesFlag(module: Module): boolean {
  return module.body.some(
    (s) =>
      (s.type === 'Assign' && s.targets.some((t) => t.type === 'Name' && t.id === FLAG)) ||
      (s.type === 'AnnAssign' && s.target.type === 'Name' && s.target.id === FLAG)
  )
}

/**
 * Where `DEBUG = False` goes: after the file's opening run of imports (and
 * docstring), so it is defined before anything below can run; or above the
 * first statement when there are no imports. Always the same edit for the same
 * file, so several prints fixed in one batch add the flag once.
 */
function flagInsertion(ctx: RefactorContext): TextEdit | null {
  const body = ctx.module.body
  if (body.length === 0) return null
  let lastImport: Stmt | null = null
  for (const [i, s] of body.entries()) {
    if (s.type === 'Import' || s.type === 'ImportFrom') {
      lastImport = s
      continue
    }
    const isDocstring =
      i === 0 && s.type === 'ExprStmt' && unwrap(s.value).type === 'Constant'
    if (!isDocstring) break
  }
  if (lastImport) {
    const end = lineEnd(ctx.src, lastImport.end)
    // A file whose last line is the import, with no newline after it.
    if (end === ctx.src.length && !/\n$/.test(ctx.src)) {
      return { start: end, end, newText: `${ctx.eol}${ctx.eol}${FLAG_LINE}${ctx.eol}` }
    }
    return { start: end, end, newText: `${ctx.eol}${FLAG_LINE}${ctx.eol}` }
  }
  const first = body[0]
  const at = lineStart(ctx.src, first.start)
  return { start: at, end: at, newText: `${FLAG_LINE}${ctx.eol}${ctx.eol}` }
}
