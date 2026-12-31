/**
 * PIO PROGRAM READER (epic #1480, #1483).
 * =============================================================================
 *
 * Finds the `@rp2.asm_pio` programs in a MicroPython file and assembles each
 * one to the same 16-bit words MicroPython's own assembler (`rp2.py`,
 * `PIOASMEmit`) produces, keeping the source line of every instruction so the
 * workbench can highlight it in the editor.
 *
 * A PIO program body is a tiny language of calls, so this is a small tokenizer
 * and expression reader, not a Python parser:
 *
 *     set(x, 7) .side(0) [7]     label("bitloop")     wrap_target()
 *
 * Constant expressions are folded (`8 * 115200`, `0b0101`, `ord("H")`,
 * `rel(1)`, `invert(x)`, module-level `NAME = 3`). Anything it cannot read for
 * certain (a loop that writes instructions, a variable it can't see) is
 * reported with its line, never guessed (acceptance criterion of #1483).
 *
 * It also reads the `StateMachine(...)` call that uses a program (frequency,
 * pin bases) and the constant values the file `put()`s, so the workbench can
 * offer them when a `pull()` is waiting.
 *
 * Pure: no DOM, no Monaco. Lines are 1-based.
 */

// ── Encoding constants, from MicroPython's rp2.py ───────────────────────────

/** MicroPython's `PIO.*` constants. */
export const PIO_CONSTANTS: Readonly<Record<string, number>> = {
  IN_LOW: 0,
  IN_HIGH: 1,
  OUT_LOW: 2,
  OUT_HIGH: 3,
  SHIFT_LEFT: 0,
  SHIFT_RIGHT: 1,
  JOIN_NONE: 0,
  JOIN_TX: 1,
  JOIN_RX: 2,
  IRQ_SM0: 0x100,
  IRQ_SM1: 0x200,
  IRQ_SM2: 0x400,
  IRQ_SM3: 0x800
}

/** The names the assembler puts in scope inside a program body (`_pio_funcs`). */
const BODY_NAMES: Readonly<Record<string, number>> = {
  gpio: 0,
  pins: 0,
  x: 1,
  y: 2,
  null: 3,
  pindirs: 4,
  pc: 5,
  status: 5,
  isr: 6,
  osr: 7,
  exec: 8,
  not_x: 1,
  x_dec: 2,
  not_y: 3,
  y_dec: 4,
  x_not_y: 5,
  pin: 6,
  not_osre: 7,
  noblock: 0x01,
  block: 0x21,
  iffull: 0x40,
  ifempty: 0x40,
  clear: 0x40
}

// ── Values ──────────────────────────────────────────────────────────────────

/** A folded value. `sym` is a name we keep as a name (`irq` as a wait source). */
export type Val =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'none' }
  | { k: 'tuple'; v: Val[] }
  | { k: 'sym'; v: string }
  | { k: 'pin'; v: number | string }

const num = (v: number): Val => ({ k: 'num', v })

/** Thrown for anything the reader won't guess. `line` is 1-based. */
export class PioReadError extends Error {
  constructor(
    message: string,
    public line: number
  ) {
    super(message)
  }
}

// ── Tokenizer ───────────────────────────────────────────────────────────────

interface Tok {
  t: 'name' | 'num' | 'str' | 'op'
  v: string
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '0': '\0' }

function tokenize(src: string, line: number): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '#') break
    if (c === ' ' || c === '\t' || c === '\\' || c === '\r' || c === '\n') {
      i++
      continue
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1
      while (j < src.length && /\w/.test(src[j])) j++
      out.push({ t: 'name', v: src.slice(i, j) })
      i = j
      continue
    }
    if (/\d/.test(c)) {
      const m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)/.exec(
        src.slice(i)
      )
      const text = m ? m[0] : c
      out.push({ t: 'num', v: text })
      i += text.length
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      let s = ''
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) {
          const n = src[j + 1]
          s += ESCAPES[n] ?? n
          j += 2
          continue
        }
        s += src[j++]
      }
      out.push({ t: 'str', v: s })
      i = j + 1
      continue
    }
    const two = src.slice(i, i + 2)
    if (two === '<<' || two === '>>' || two === '**' || two === '//' || two === '==') {
      out.push({ t: 'op', v: two })
      i += 2
      continue
    }
    if ('()[],.=*+-|&^~%/:'.includes(c)) {
      out.push({ t: 'op', v: c })
      i++
      continue
    }
    throw new PioReadError(`Can't read "${c}" here.`, line)
  }
  return out
}

function parseNumber(text: string): number {
  const t = text.replace(/_/g, '')
  if (/^0[xX]/.test(t)) return parseInt(t.slice(2), 16)
  if (/^0[bB]/.test(t)) return parseInt(t.slice(2), 2)
  if (/^0[oO]/.test(t)) return parseInt(t.slice(2), 8)
  return Number(t)
}

// ── Expression reader ───────────────────────────────────────────────────────

/** A call in a chain: `set(x, 7)`, `.side(0)`, `[7]`. */
export type ChainPart =
  | { kind: 'call'; name: string; args: Val[]; kwargs: Record<string, Val> }
  | { kind: 'index'; value: Val }

/** What names mean where an expression is read. */
interface Scope {
  /** Module-level constants (`DELAY = 3`). */
  consts: Map<string, Val>
  /** Inside a program body: `pins`, `x`, `rel()`… are in scope. */
  body: boolean
  line: number
}

class Reader {
  private i = 0
  constructor(
    private toks: Tok[],
    private scope: Scope
  ) {}

  private peek(o = 0): Tok | undefined {
    return this.toks[this.i + o]
  }
  private eat(v?: string): Tok {
    const t = this.toks[this.i]
    if (!t || (v !== undefined && t.v !== v)) {
      throw new PioReadError(v ? `Expected "${v}".` : 'Unexpected end of line.', this.scope.line)
    }
    this.i++
    return t
  }
  done(): boolean {
    return this.i >= this.toks.length
  }
  /** Skip a dotted name (`rp2.asm_pio`, `StateMachine`) up to its call's `(`. */
  skipToCall(): void {
    while (!this.done() && this.peek()?.v !== '(') this.i++
  }
  private fail(msg: string): never {
    throw new PioReadError(msg, this.scope.line)
  }

  /** An instruction statement: a call followed by `.side()`, `.delay()` and `[n]`. */
  chain(): ChainPart[] {
    const parts: ChainPart[] = []
    const first = this.eat()
    if (first.t !== 'name') this.fail('An instruction starts with its name, like set(...).')
    let name = first.v
    // `rp2.asm_pio`-style dotted names aren't instructions; keep the last part.
    while (this.peek()?.v === '.' && this.peek(1)?.t === 'name' && this.peek(2)?.v !== '(') {
      this.eat('.')
      name = this.eat().v
    }
    if (this.peek()?.v !== '(') this.fail(`"${name}" on its own does nothing: add () to make it an instruction.`)
    parts.push({ kind: 'call', name, ...this.args() })
    while (!this.done()) {
      const t = this.peek()!
      if (t.v === '.') {
        this.eat('.')
        const n = this.eat()
        if (n.t !== 'name') this.fail('Expected .side() or .delay().')
        parts.push({ kind: 'call', name: n.v, ...this.args() })
      } else if (t.v === '[') {
        this.eat('[')
        parts.push({ kind: 'index', value: this.expr() })
        this.eat(']')
      } else this.fail(`Unexpected "${t.v}".`)
    }
    return parts
  }

  args(): { args: Val[]; kwargs: Record<string, Val> } {
    this.eat('(')
    const args: Val[] = []
    const kwargs: Record<string, Val> = {}
    while (this.peek()?.v !== ')') {
      if (this.peek()?.t === 'name' && this.peek(1)?.v === '=' && this.peek(2)?.v !== '=') {
        const k = this.eat().v
        this.eat('=')
        kwargs[k] = this.expr()
      } else args.push(this.expr())
      if (this.peek()?.v === ',') this.eat(',')
      else break
    }
    this.eat(')')
    return { args, kwargs }
  }

  expr(): Val {
    return this.binary(0)
  }

  private static PREC: Record<string, number> = {
    '|': 1,
    '^': 2,
    '&': 3,
    '<<': 4,
    '>>': 4,
    '+': 5,
    '-': 5,
    '*': 6,
    '/': 6,
    '//': 6,
    '%': 6,
    '**': 8
  }

  private binary(min: number): Val {
    let left = this.unary()
    for (;;) {
      const t = this.peek()
      const p = t && t.t === 'op' ? Reader.PREC[t.v] : undefined
      if (p === undefined || p < min) return left
      this.eat()
      const right = this.binary(t!.v === '**' ? p : p + 1)
      left = this.applyOp(t!.v, left, right)
    }
  }

  private applyOp(op: string, a: Val, b: Val): Val {
    if (op === '*' && a.k === 'tuple' && b.k === 'num') {
      const out: Val[] = []
      for (let n = 0; n < b.v; n++) out.push(...a.v)
      return { k: 'tuple', v: out }
    }
    if (op === '+' && a.k === 'str' && b.k === 'str') return { k: 'str', v: a.v + b.v }
    const x = this.toNum(a)
    const y = this.toNum(b)
    switch (op) {
      case '|':
        return num(x | y)
      case '^':
        return num(x ^ y)
      case '&':
        return num(x & y)
      case '<<':
        return num(x << y)
      case '>>':
        return num(x >> y)
      case '+':
        return num(x + y)
      case '-':
        return num(x - y)
      case '*':
        return num(x * y)
      case '/':
        return num(x / y)
      case '//':
        return num(Math.floor(x / y))
      case '%':
        return num(x % y)
      default:
        return num(x ** y)
    }
  }

  toNum(v: Val): number {
    if (v.k === 'num') return v.v
    if (v.k === 'bool') return v.v ? 1 : 0
    if (v.k === 'sym') this.fail(`Can't tell what "${v.v}" is before the program runs.`)
    this.fail('Expected a number here.')
  }

  private unary(): Val {
    const t = this.peek()
    if (t?.v === '-') {
      this.eat()
      return num(-this.toNum(this.unary()))
    }
    if (t?.v === '+') {
      this.eat()
      return this.unary()
    }
    if (t?.v === '~') {
      this.eat()
      return num(~this.toNum(this.unary()))
    }
    return this.postfix()
  }

  private postfix(): Val {
    const t = this.eat()
    if (t.t === 'num') return num(parseNumber(t.v))
    if (t.t === 'str') return { k: 'str', v: t.v }
    if (t.v === '(') {
      if (this.peek()?.v === ')') {
        this.eat(')')
        return { k: 'tuple', v: [] }
      }
      const first = this.expr()
      if (this.peek()?.v === ',') {
        const items = [first]
        while (this.peek()?.v === ',') {
          this.eat(',')
          if (this.peek()?.v === ')') break
          items.push(this.expr())
        }
        this.eat(')')
        return { k: 'tuple', v: items }
      }
      this.eat(')')
      return first
    }
    if (t.t !== 'name') this.fail(`Unexpected "${t.v}".`)
    // A dotted name: rp2.PIO.OUT_HIGH, PIO.SHIFT_RIGHT, machine.Pin
    const path = [t.v]
    while (this.peek()?.v === '.' && this.peek(1)?.t === 'name') {
      this.eat('.')
      path.push(this.eat().v)
    }
    if (this.peek()?.v === '(') {
      const { args } = this.args()
      return this.call(path, args)
    }
    return this.name(path)
  }

  private name(path: string[]): Val {
    const last = path[path.length - 1]
    if (path.length > 1 && path[path.length - 2] === 'PIO' && last in PIO_CONSTANTS) {
      return num(PIO_CONSTANTS[last])
    }
    if (path.length === 1) {
      if (last === 'True') return { k: 'bool', v: true }
      if (last === 'False') return { k: 'bool', v: false }
      if (last === 'None') return { k: 'none' }
      if (this.scope.body && last in BODY_NAMES) return num(BODY_NAMES[last])
      if (this.scope.body && last === 'irq') return { k: 'sym', v: 'irq' }
      const c = this.scope.consts.get(last)
      if (c) return c
    }
    // Outside a program body an unknown name only matters if it is used as a number.
    if (!this.scope.body) return { k: 'sym', v: path.join('.') }
    this.fail(`Can't tell what "${path.join('.')}" is here. Use a number, or a constant set at the top of the file.`)
  }

  private call(path: string[], args: Val[]): Val {
    const f = path[path.length - 1]
    const a0 = args[0]
    if (this.scope.body && f === 'rel' && a0) return num(this.toNum(a0) | 0x10)
    if (this.scope.body && f === 'invert' && a0) return num(this.toNum(a0) | 0x08)
    if (this.scope.body && f === 'reverse' && a0) return num(this.toNum(a0) | 0x10)
    if (f === 'ord' && a0?.k === 'str' && a0.v.length === 1) return num(a0.v.charCodeAt(0))
    if (f === 'int' && a0) return num(Math.trunc(this.toNum(a0)))
    if (f === 'Pin' && a0) return { k: 'pin', v: a0.k === 'str' ? a0.v : this.toNum(a0) }
    if (!this.scope.body) return { k: 'sym', v: path.join('.') + '()' }
    this.fail(`Can't work out ${path.join('.')}(...) before the program runs.`)
  }
}

// ── Source scanning ─────────────────────────────────────────────────────────

/** A logical line: physical lines joined while brackets are open. */
interface LogicalLine {
  /** First physical line, 1-based. */
  line: number
  indent: number
  text: string
}

function stripComment(s: string): string {
  let q: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) {
      if (c === '\\') i++
      else if (c === q) q = null
    } else if (c === '"' || c === "'") q = c
    else if (c === '#') return s.slice(0, i)
  }
  return s
}

function logicalLines(source: string): LogicalLine[] {
  const phys = source.split(/\r?\n/)
  const out: LogicalLine[] = []
  let cur: LogicalLine | null = null
  let depth = 0
  for (let i = 0; i < phys.length; i++) {
    const raw = phys[i]
    const code = stripComment(raw)
    if (!cur) {
      if (!code.trim()) continue
      cur = { line: i + 1, indent: raw.length - raw.trimStart().length, text: code.trim() }
    } else cur.text += ' ' + code.trim()
    for (const c of code.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '')) {
      if ('([{'.includes(c)) depth++
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1)
    }
    if (depth === 0 && !code.trimEnd().endsWith('\\')) {
      out.push(cur)
      cur = null
    }
  }
  if (cur) out.push(cur)
  return out
}

// ── Programs ────────────────────────────────────────────────────────────────

/** The decorator's options, as MicroPython reads them. */
export interface AsmPioOptions {
  outInit: number[] | null
  setInit: number[] | null
  sidesetInit: number[] | null
  sidePindir: boolean
  /** 1 = SHIFT_RIGHT. MicroPython's default is SHIFT_LEFT (0). */
  inShiftdir: number
  outShiftdir: number
  autopush: boolean
  autopull: boolean
  pushThresh: number
  pullThresh: number
  fifoJoin: number
}

export interface PioInstruction {
  word: number
  /** The source line it came from. */
  line: number
  /** The statement as written, tidied (for the listing). */
  text: string
}

export interface PioProgram {
  name: string
  /** The decorator line and the `def` line. */
  decoratorLine: number
  defLine: number
  /** Last line of the body. */
  endLine: number
  options: AsmPioOptions
  instructions: PioInstruction[]
  labels: Record<string, number>
  wrapTarget: number
  wrap: number
  /** Side-set bits including the enable bit when side-set is optional. */
  sidesetCount: number
  sidesetOpt: boolean
  /** Why it couldn't be assembled, if it couldn't. */
  error: { message: string; line: number } | null
}

/** A pin given to `StateMachine(...)`: a GPIO number, or a name like "LED". */
export type PinRef = number | string

/** The `StateMachine(...)` call that uses a program. */
export interface StateMachineCall {
  line: number
  /** The variable it was assigned to (`sm`), if any. */
  variable: string | null
  id: number | null
  freq: number | null
  inBase: PinRef | null
  outBase: PinRef | null
  setBase: PinRef | null
  sidesetBase: PinRef | null
  jmpPin: PinRef | null
}

export interface PioFile {
  programs: PioProgram[]
  /** Keyed by program name. */
  machines: Record<string, StateMachineCall>
  /** Constant values the file `put()`s into each state machine variable, in order. */
  puts: Record<string, { value: number; line: number }[]>
}

const DEFAULT_OPTIONS: AsmPioOptions = {
  outInit: null,
  setInit: null,
  sidesetInit: null,
  sidePindir: false,
  inShiftdir: 0,
  outShiftdir: 0,
  autopush: false,
  autopull: false,
  pushThresh: 32,
  pullThresh: 32,
  fifoJoin: 0
}

function initList(v: Val | undefined, line: number): number[] | null {
  if (!v || v.k === 'none') return null
  if (v.k === 'num') return [v.v]
  if (v.k === 'tuple') {
    return v.v.map((x) => {
      if (x.k !== 'num') throw new PioReadError('Pin settings are PIO.OUT_LOW, PIO.OUT_HIGH, PIO.IN_LOW or PIO.IN_HIGH.', line)
      return x.v
    })
  }
  throw new PioReadError('Pin settings are PIO.OUT_LOW, PIO.OUT_HIGH, PIO.IN_LOW or PIO.IN_HIGH.', line)
}

function readOptions(kwargs: Record<string, Val>, r: Reader, line: number): AsmPioOptions {
  const o: AsmPioOptions = { ...DEFAULT_OPTIONS }
  const n = (k: string, d: number): number => (kwargs[k] ? r.toNum(kwargs[k]) : d)
  o.outInit = initList(kwargs.out_init, line)
  o.setInit = initList(kwargs.set_init, line)
  o.sidesetInit = initList(kwargs.sideset_init, line)
  o.sidePindir = !!n('side_pindir', 0)
  o.inShiftdir = n('in_shiftdir', 0)
  o.outShiftdir = n('out_shiftdir', 0)
  o.autopush = !!n('autopush', 0)
  o.autopull = !!n('autopull', 0)
  o.pushThresh = n('push_thresh', 32)
  o.pullThresh = n('pull_thresh', 32)
  o.fifoJoin = n('fifo_join', 0)
  for (const k of Object.keys(kwargs)) {
    if (
      ![
        'out_init',
        'set_init',
        'sideset_init',
        'side_pindir',
        'in_shiftdir',
        'out_shiftdir',
        'autopush',
        'autopull',
        'push_thresh',
        'pull_thresh',
        'fifo_join',
        // Where the program sits in PIO memory (MicroPython 1.30). It changes
        // no instruction word, so there is nothing to read from it here.
        'origin'
      ].includes(k)
    ) {
      throw new PioReadError(`asm_pio has no option "${k}".`, line)
    }
  }
  return o
}

/** One instruction statement, before labels are resolved. */
interface RawInstr {
  base: number
  label: string | null
  side: number | null
  delay: number
  line: number
  text: string
}

/** The word for one instruction call, following rp2.py's methods exactly. */
function encode(
  name: string,
  args: Val[],
  r: Reader,
  line: number
): { base: number; label: string | null } {
  const n = (i: number): number => {
    const v = args[i]
    if (!v) throw new PioReadError(`${name}() needs more arguments.`, line)
    return r.toNum(v)
  }
  const labelArg = (v: Val | undefined): string | number | null => {
    if (!v) return null
    if (v.k === 'str') return v.v
    return r.toNum(v)
  }
  switch (name) {
    case 'nop':
      return { base: 0xa042, label: null }
    case 'jmp': {
      let cond = 0
      let target: string | number | null
      if (args.length < 2) target = labelArg(args[0])
      else {
        cond = n(0)
        target = labelArg(args[1])
      }
      if (target === null) throw new PioReadError('jmp() needs a label to jump to.', line)
      if (typeof target === 'number') return { base: (cond << 5) | (target & 0x1f), label: null }
      return { base: cond << 5, label: target }
    }
    case 'wait': {
      const pol = n(0)
      const srcV = args[1]
      let src: number
      if (srcV?.k === 'sym' && srcV.v === 'irq') src = 2
      else {
        const s = n(1)
        src = s === 6 ? 1 : s === 0 ? 0 : 2
      }
      return { base: 0x2000 | (pol << 7) | (src << 5) | (n(2) & 0x1f), label: null }
    }
    case 'in_': {
      const bits = n(1)
      if (!(bits > 0 && bits <= 32)) throw new PioReadError('in_() shifts 1 to 32 bits.', line)
      return { base: 0x4000 | (n(0) << 5) | (bits & 0x1f), label: null }
    }
    case 'out': {
      let dest = n(0)
      if (dest === 8) dest = 7 // exec
      const bits = n(1)
      if (!(bits > 0 && bits <= 32)) throw new PioReadError('out() shifts 1 to 32 bits.', line)
      return { base: 0x6000 | (dest << 5) | (bits & 0x1f), label: null }
    }
    case 'push':
    case 'pull': {
      let v = (args[0] ? n(0) : 0) | (args[1] ? n(1) : 0)
      if (!(v & 1)) v |= 0x20
      return { base: (name === 'push' ? 0x8000 : 0x8080) | (v & 0x60), label: null }
    }
    case 'mov': {
      let dest = n(0)
      if (dest === 8) dest = 4 // exec
      return { base: 0xa000 | (dest << 5) | n(1), label: null }
    }
    case 'irq': {
      let mod = 0
      let index: number
      if (args.length < 2) index = n(0)
      else {
        mod = n(0)
        index = n(1)
      }
      return { base: 0xc000 | (mod & 0x60) | index, label: null }
    }
    case 'set':
      return { base: 0xe000 | (n(0) << 5) | n(1), label: null }
    case 'word': {
      const w = n(0)
      return { base: w & 0xffff, label: null }
    }
    default:
      throw new PioReadError(`"${name}" isn't a PIO instruction.`, line)
  }
}

const INSTRUCTIONS = new Set(['nop', 'jmp', 'wait', 'in_', 'out', 'push', 'pull', 'mov', 'irq', 'set', 'word'])

function assembleBody(
  prog: PioProgram,
  body: LogicalLine[],
  moduleConsts: Map<string, Val>
): void {
  const consts = new Map(moduleConsts)
  const raws: RawInstr[] = []
  let wrapTarget = 0
  let wrap: number | null = null
  let sideCount = 0
  const labels: Record<string, number> = {}
  for (const l of body) {
    if (/^(for|while|if|elif|else|try|with|def|return)\b/.test(l.text)) {
      throw new PioReadError(
        'Python statements that write instructions (loops, if) are not supported yet: write each instruction out.',
        l.line
      )
    }
    if (l.text === 'pass') continue
    // A constant inside the body: `T1 = 2` (the WS2812 example does this).
    const local = /^([A-Za-z_]\w*)\s*=\s*(?!=)(.+)$/.exec(l.text)
    if (local) {
      const r = new Reader(tokenize(local[2], l.line), { consts, body: true, line: l.line })
      consts.set(local[1], r.expr())
      continue
    }
    const scope: Scope = { consts, body: true, line: l.line }
    const r = new Reader(tokenize(l.text, l.line), scope)
    const parts = r.chain()
    const head = parts[0] as Extract<ChainPart, { kind: 'call' }>
    if (head.name === 'label') {
      const v = head.args[0]
      if (!v || v.k !== 'str') throw new PioReadError('label() takes a name in quotes.', l.line)
      if (v.v in labels) throw new PioReadError(`The label "${v.v}" is used twice.`, l.line)
      labels[v.v] = raws.length
      continue
    }
    if (head.name === 'wrap_target') {
      wrapTarget = raws.length
      continue
    }
    if (head.name === 'wrap') {
      if (!raws.length) throw new PioReadError('wrap() needs an instruction before it.', l.line)
      wrap = raws.length - 1
      continue
    }
    if (!INSTRUCTIONS.has(head.name)) {
      throw new PioReadError(`"${head.name}" isn't a PIO instruction.`, l.line)
    }
    const { base, label } = encode(head.name, head.args, r, l.line)
    const raw: RawInstr = { base, label, side: null, delay: 0, line: l.line, text: l.text }
    for (const p of parts.slice(1)) {
      if (p.kind === 'index') raw.delay = r.toNum(p.value)
      else if (p.name === 'side') {
        raw.side = r.toNum(p.args[0] ?? num(0))
        sideCount++
      } else if (p.name === 'delay') raw.delay = r.toNum(p.args[0] ?? num(0))
      else throw new PioReadError(`.${p.name}() isn't something an instruction has: use .side() or [delay].`, l.line)
    }
    raws.push(raw)
  }
  // Pass 1 settings, as start_pass(1) works them out.
  const o = prog.options
  let sidesetCount = o.sidesetInit === null ? 0 : o.sidesetInit.length
  let sidesetOpt = false
  let delayMax = 31
  if (sidesetCount) {
    sidesetOpt = sideCount !== raws.length
    if (sidesetOpt) sidesetCount++
    delayMax >>= sidesetCount
  }
  if (sidesetCount > 5) throw new PioReadError('Side-set can use at most 5 bits (4 pins when it is optional).', prog.decoratorLine)
  const words: PioInstruction[] = raws.map((raw) => {
    let w = raw.base
    if (raw.label !== null) {
      if (!(raw.label in labels)) throw new PioReadError(`There is no label("${raw.label}").`, raw.line)
      w |= labels[raw.label]
    }
    if (raw.delay) {
      if (raw.delay < 0 || raw.delay > delayMax) {
        throw new PioReadError(
          sidesetCount
            ? `Delay can be at most ${delayMax} here, because side-set uses ${sidesetCount} of the 5 bits.`
            : 'Delay can be at most 31.',
          raw.line
        )
      }
      w |= raw.delay << 8
    }
    if (raw.side !== null) {
      if (!sidesetCount) throw new PioReadError('.side() needs sideset_init= in @rp2.asm_pio(...).', raw.line)
      if (raw.side >= 1 << (sidesetCount - (sidesetOpt ? 1 : 0)) || raw.side < 0) {
        throw new PioReadError('That side-set value is too large for the side-set pins.', raw.line)
      }
      w |= ((sidesetOpt ? 1 : 0) << 12) | (raw.side << (13 - sidesetCount))
    }
    return { word: w & 0xffff, line: raw.line, text: tidy(raw.text) }
  })
  if (words.length > 32) {
    throw new PioReadError(`This program has ${words.length} instructions; a PIO block holds 32.`, prog.defLine)
  }
  prog.instructions = words
  prog.labels = labels
  prog.wrapTarget = wrapTarget
  prog.wrap = wrap ?? Math.max(0, words.length - 1)
  prog.sidesetCount = sidesetCount
  prog.sidesetOpt = sidesetOpt
}

/** One space between the parts of a statement, none inside brackets. */
function tidy(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim()
}

function isAsmPioDecorator(text: string): boolean {
  return /^@\s*(?:rp2\s*\.\s*)?asm_pio\b/.test(text)
}

function pinRef(v: Val | undefined): PinRef | null {
  if (!v) return null
  if (v.k === 'pin') return v.v
  if (v.k === 'num') return v.v
  return null
}

/** Read every PIO program, its StateMachine and its puts from a file. */
export function readPioFile(source: string): PioFile {
  const lines = logicalLines(source)
  const consts = new Map<string, Val>()
  const programs: PioProgram[] = []
  const machines: Record<string, StateMachineCall> = {}
  const puts: Record<string, { value: number; line: number }[]> = {}
  const smVars = new Map<string, string>() // variable -> program
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    // Top-level constants: NAME = 3
    const cm = /^([A-Za-z_]\w*)\s*=\s*(?!=)(.+)$/.exec(l.text)
    if (l.indent === 0 && cm && !/StateMachine\s*\(/.test(cm[2])) {
      try {
        const r = new Reader(tokenize(cm[2], l.line), { consts, body: false, line: l.line })
        const v = r.expr()
        if (r.done() && (v.k === 'num' || v.k === 'str' || v.k === 'tuple')) consts.set(cm[1], v)
      } catch {
        // not a constant; fine
      }
    }
    if (isAsmPioDecorator(l.text)) {
      // Find the def it decorates (other decorators may sit between).
      let j = i + 1
      while (j < lines.length && lines[j].text.startsWith('@')) j++
      const def = lines[j]
      const dm = def ? /^def\s+([A-Za-z_]\w*)\s*\(/.exec(def.text) : null
      if (!def || !dm) continue
      const body: LogicalLine[] = []
      let k = j + 1
      while (k < lines.length && lines[k].indent > def.indent) body.push(lines[k++])
      // A one-line def: `def p(): nop()`
      const inline = def.text.replace(/^def\s+\w+\s*\([^)]*\)\s*:/, '').trim()
      if (inline) body.unshift({ line: def.line, indent: def.indent + 4, text: inline })
      const prog: PioProgram = {
        name: dm[1],
        decoratorLine: l.line,
        defLine: def.line,
        endLine: body.length ? body[body.length - 1].line : def.line,
        options: { ...DEFAULT_OPTIONS },
        instructions: [],
        labels: {},
        wrapTarget: 0,
        wrap: 0,
        sidesetCount: 0,
        sidesetOpt: false,
        error: null
      }
      try {
        const deco = l.text.replace(/^@\s*/, '')
        const dr = new Reader(tokenize(deco, l.line), { consts, body: false, line: l.line })
        if (/\(/.test(deco)) {
          dr.skipToCall()
          const { kwargs, args } = dr.args()
          if (args.length) throw new PioReadError('Give asm_pio its options by name, like set_init=...', l.line)
          prog.options = readOptions(kwargs, dr, l.line)
        }
        assembleBody(prog, body, consts)
      } catch (e) {
        if (e instanceof PioReadError) prog.error = { message: e.message, line: e.line }
        else throw e
      }
      programs.push(prog)
      i = Math.max(i, k - 1)
      continue
    }
  }
  // StateMachine calls and puts (after programs are known).
  const names = new Set(programs.map((p) => p.name))
  // `for c in "Hello": sm.put(ord(c))` puts each character: remember the loop.
  let loop: { name: string; text: string; indent: number } | null = null
  for (const l of lines) {
    if (loop && l.indent <= loop.indent) loop = null
    const fm = /^for\s+([A-Za-z_]\w*)\s+in\s+(["'])(.*)\2\s*:$/.exec(l.text)
    if (fm) {
      try {
        const r = new Reader(tokenize(fm[2] + fm[3] + fm[2], l.line), { consts, body: false, line: l.line })
        const v = r.expr()
        if (v.k === 'str') loop = { name: fm[1], text: v.v, indent: l.indent }
      } catch {
        loop = null
      }
    }
    const sm = /^(?:([A-Za-z_][\w.]*)\s*=\s*)?(?:[\w.]*\.)?StateMachine\s*\(/.exec(l.text)
    if (sm) {
      try {
        const callText = l.text.slice(l.text.indexOf('StateMachine'))
        const toks = tokenize(callText, l.line).slice(1)
        // The program argument is a name: let it read as nothing.
        const progName = /StateMachine\s*\(\s*[^,]+,\s*([A-Za-z_]\w*)/.exec(callText)?.[1]
        if (!progName || !names.has(progName)) continue
        const withProgAsConst = new Map(consts)
        withProgAsConst.set(progName, { k: 'none' })
        const r = new Reader(toks, { consts: withProgAsConst, body: false, line: l.line })
        const { args, kwargs } = r.args()
        const freqV = kwargs.freq ?? args[2]
        machines[progName] = {
          line: l.line,
          variable: sm[1] ?? null,
          id: args[0]?.k === 'num' ? args[0].v : null,
          freq: freqV?.k === 'num' ? freqV.v : null,
          inBase: pinRef(kwargs.in_base),
          outBase: pinRef(kwargs.out_base),
          setBase: pinRef(kwargs.set_base),
          sidesetBase: pinRef(kwargs.sideset_base),
          jmpPin: pinRef(kwargs.jmp_pin)
        }
        if (sm[1]) smVars.set(sm[1], progName)
      } catch {
        // A StateMachine we can't read: the panel asks for the settings.
        const progName = /StateMachine\s*\(\s*[^,]+,\s*([A-Za-z_]\w*)/.exec(l.text)?.[1]
        if (progName && names.has(progName) && !machines[progName]) {
          machines[progName] = {
            line: l.line,
            variable: sm[1] ?? null,
            id: null,
            freq: null,
            inBase: null,
            outBase: null,
            setBase: null,
            sidesetBase: null,
            jmpPin: null
          }
          if (sm[1]) smVars.set(sm[1], progName)
        }
      }
    }
    const pm = /([A-Za-z_][\w.]*)\.put\s*\(/.exec(l.text)
    const om = loop && pm ? /\.put\s*\(\s*ord\s*\(\s*([A-Za-z_]\w*)\s*\)\s*\)/.exec(l.text) : null
    if (pm && om && loop && om[1] === loop.name && smVars.has(pm[1])) {
      const list = (puts[smVars.get(pm[1])!] ??= [])
      for (const ch of loop.text) list.push({ value: ch.charCodeAt(0), line: l.line })
      continue
    }
    if (pm && smVars.has(pm[1])) {
      try {
        const callText = l.text.slice(pm.index + pm[0].length - 1)
        const r = new Reader(tokenize(callText, l.line), { consts, body: false, line: l.line })
        const { args } = r.args()
        const v = args[0]
        const prog = smVars.get(pm[1])!
        const list = (puts[prog] ??= [])
        const shift = args[1] ? r.toNum(args[1]) : 0
        if (v?.k === 'num') list.push({ value: (v.v << shift) >>> 0, line: l.line })
      } catch {
        // put of something computed at run time: nothing to offer
      }
    }
  }
  return { programs, machines, puts }
}

/** The program whose lines include `line`, if any. */
export function programAtLine(file: PioFile, line: number): PioProgram | null {
  return file.programs.find((p) => line >= p.decoratorLine && line <= p.endLine) ?? null
}
