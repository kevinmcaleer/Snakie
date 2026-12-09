/**
 * Help for `@micropython.asm_thumb` functions (#1478, epic #1471).
 *
 * MicroPython's inline assembler stops at the first mistake with one terse
 * SyntaxError ("'ldr' integer 0x80 doesn't fit in mask 0x7c") and only once
 * the file reaches the board. This module finds the same mistakes while you
 * type, in plain words, and explains every instruction on hover.
 *
 * The rules mirror MicroPython's own assembler (py/emitinlinethumb.c and the
 * inline-asm part of py/compile.c), so a line this module accepts is a line the
 * board accepts:
 *
 * - Most instructions only reach the low registers r0-r7. `mov(rd, rs)`, `bx`,
 *   `push`/`pop` lists and the Thumb-2 instructions reach r0-r15.
 * - Immediates must fit the instruction's field: `mov`/`add`/`sub`/`cmp` 0-255,
 *   3-operand `add`/`sub` 0-7, shifts 0-31, `ldr` 0-124 in steps of 4, `ldrh`
 *   0-62 even, `ldrb` 0-31.
 * - `add(r0, r1)` with two registers is not an instruction: write
 *   `add(r0, r0, r1)`.
 * - Thumb-2 instructions (`movw`, `movt`, `movwt`, `sdiv`, `udiv`, `clz`,
 *   `rbit`, `mrs`, `it…`, `ldrex`/`strex`, `b…_w`, high registers in
 *   `push`/`pop`) and the floating-point `v…` ones only exist on Cortex-M3/M4/M33
 *   chips (Pico 2, pyboard). The Pico's RP2040 is a Cortex-M0+ and refuses them.
 * - Up to four arguments, named r0, r1, r2, r3 in that order.
 *
 * Pure text in, diagnostics out: no Monaco, no DOM, so it is unit-tested and
 * shared by every editor.
 */

/** Which Thumb the board's chip runs. */
export type ThumbChip = 'armv6m' | 'armv7m' | 'unknown'

export type AsmSeverity = 'error' | 'warning' | 'info'

/** A one-line replacement that fixes a diagnostic. Columns 1-based, end exclusive. */
export interface AsmFix {
  title: string
  line: number
  startCol: number
  endCol: number
  text: string
}

export interface AsmDiagnostic {
  severity: AsmSeverity
  message: string
  /** 1-based line. */
  line: number
  /** 1-based column, end exclusive (Monaco ranges). */
  startCol: number
  endCol: number
  fix?: AsmFix
}

/** What gets coloured: instruction names, registers and labels. */
export interface AsmToken {
  kind: 'op' | 'reg' | 'label'
  line: number
  startCol: number
  endCol: number
}

/** One `@micropython.asm_thumb` function found in the source. */
export interface AsmFunction {
  name: string
  /** 1-based line of the `def`. */
  defLine: number
  /** 1-based first and last line of the body. */
  bodyStart: number
  bodyEnd: number
  params: string[]
}

// ── Registers ────────────────────────────────────────────────────────────────

const REG_NAMES: Record<string, number> = { sl: 10, fp: 11, sp: 13, lr: 14, pc: 15 }
for (let i = 0; i <= 15; i++) REG_NAMES[`r${i}`] = i

/** The register number for a name (`r0`-`r15`, `sl`, `fp`, `sp`, `lr`, `pc`). */
export function registerNumber(name: string): number | undefined {
  return REG_NAMES[name]
}

export const CONDITIONS = ['eq', 'ne', 'cs', 'cc', 'mi', 'pl', 'vs', 'vc', 'hi', 'ls', 'ge', 'lt', 'gt', 'le']

export const CONDITION_WORDS: Record<string, string> = {
  eq: 'equal (Z set)',
  ne: 'not equal (Z clear)',
  cs: 'carry set, unsigned higher or same',
  cc: 'carry clear, unsigned lower',
  mi: 'negative',
  pl: 'positive or zero',
  vs: 'overflow',
  vc: 'no overflow',
  hi: 'unsigned higher',
  ls: 'unsigned lower or same',
  ge: 'signed greater or equal',
  lt: 'signed less than',
  gt: 'signed greater than',
  le: 'signed less or equal'
}

/** Pick the chip from the probe's `os.uname().machine`, or the selected board's id. */
export function thumbChipFor(machine?: string, boardId?: string): ThumbChip {
  const m = (machine ?? '').toLowerCase()
  if (/rp2350|cortex-m33|stm32[fhlg]4|stm32[fh]7|stm32h|pyboard|cortex-m4|cortex-m7/.test(m)) return 'armv7m'
  if (/rp2040|cortex-m0|samd21|nrf51/.test(m)) return 'armv6m'
  const b = (boardId ?? '').toLowerCase()
  if (/2350|pico-?2|pico2/.test(b)) return 'armv7m'
  if (/2040|pico|xiao-rp|tiny2040|qtpy-rp/.test(b)) return 'armv6m'
  return 'unknown'
}

// ── The instruction catalogue (hover text and the names checks know) ────────

interface OpDoc {
  /** How you write it, one form per line. */
  forms: string[]
  /** What it does, in a sentence. */
  doc: string
  /** Thumb-2 only (Cortex-M3/M4/M33), or the FPU. */
  needs?: 'v7' | 'fpu'
}

const ALU2 = (verb: string): OpDoc => ({ forms: [`${verb}(Rd, Rm)`], doc: '' })

export const THUMB_OPS: Record<string, OpDoc> = {
  mov: {
    forms: ['mov(Rd, imm)  imm 0-255, Rd r0-r7', 'mov(Rd, Rs)  any registers'],
    doc: 'Copy a small number or another register into Rd.'
  },
  movw: { forms: ['movw(Rd, imm16)'], doc: 'Put a 16-bit number (0-65535) in the bottom half of Rd, clearing the top half.', needs: 'v7' },
  movt: { forms: ['movt(Rd, imm16)'], doc: 'Put a 16-bit number in the top half of Rd, keeping the bottom half.', needs: 'v7' },
  movwt: { forms: ['movwt(Rd, imm32)'], doc: 'Put any 32-bit number in Rd (a movw then a movt).', needs: 'v7' },
  add: {
    forms: ['add(Rd, imm)  imm 0-255', 'add(Rd, Rn, imm)  imm 0-7', 'add(Rd, Rn, Rm)'],
    doc: 'Add. All registers r0-r7. Two registers on their own is not allowed: write add(r0, r0, r1).'
  },
  sub: {
    forms: ['sub(Rd, imm)  imm 0-255', 'sub(Rd, Rn, imm)  imm 0-7', 'sub(Rd, Rn, Rm)'],
    doc: 'Subtract. All registers r0-r7.'
  },
  cmp: {
    forms: ['cmp(Rn, imm)  imm 0-255', 'cmp(Rn, Rm)'],
    doc: 'Compare: work out Rn - x and set the flags for the next conditional branch, keeping no result.'
  },
  cmn: { ...ALU2('cmn'), doc: 'Compare negative: set the flags from Rd + Rm.' },
  and_: { forms: ['and_(Rd, Rm)'], doc: 'Bitwise AND into Rd. Written and_ because and is a Python word.' },
  orr: { ...ALU2('orr'), doc: 'Bitwise OR into Rd.' },
  eor: { ...ALU2('eor'), doc: 'Bitwise exclusive OR into Rd.' },
  bic: { ...ALU2('bic'), doc: 'Bit clear: Rd = Rd AND NOT Rm.' },
  mvn: { ...ALU2('mvn'), doc: 'Rd = NOT Rm (every bit flipped).' },
  tst: { ...ALU2('tst'), doc: 'Set the flags from Rd AND Rm, keeping no result.' },
  neg: { ...ALU2('neg'), doc: 'Rd = -Rm.' },
  mul: { ...ALU2('mul'), doc: 'Rd = Rd * Rm (the low 32 bits).' },
  adc: { ...ALU2('adc'), doc: 'Add with carry: Rd = Rd + Rm + C.' },
  sbc: { ...ALU2('sbc'), doc: 'Subtract with carry.' },
  ror: { ...ALU2('ror'), doc: 'Rotate Rd right by the amount in Rm.' },
  lsl: { forms: ['lsl(Rd, Rm, imm)  imm 0-31', 'lsl(Rd, Rs)'], doc: 'Shift left (multiply by a power of two).' },
  lsr: { forms: ['lsr(Rd, Rm, imm)  imm 0-31', 'lsr(Rd, Rs)'], doc: 'Logical shift right, filling with zeros.' },
  asr: { forms: ['asr(Rd, Rm, imm)  imm 0-31', 'asr(Rd, Rs)'], doc: 'Arithmetic shift right, keeping the sign.' },
  clz: { forms: ['clz(Rd, Rm)'], doc: 'Count the leading zero bits of Rm.', needs: 'v7' },
  rbit: { forms: ['rbit(Rd, Rm)'], doc: 'Reverse the bit order of Rm.', needs: 'v7' },
  sdiv: { forms: ['sdiv(Rd, Rn, Rm)'], doc: 'Signed divide: Rd = Rn / Rm.', needs: 'v7' },
  udiv: { forms: ['udiv(Rd, Rn, Rm)'], doc: 'Unsigned divide: Rd = Rn / Rm.', needs: 'v7' },
  ldr: { forms: ['ldr(Rt, [Rn, off])  off 0-124, steps of 4'], doc: 'Load a 32-bit word from memory at Rn + off.' },
  ldrh: { forms: ['ldrh(Rt, [Rn, off])  off 0-62, even'], doc: 'Load a 16-bit half-word from memory at Rn + off.' },
  ldrb: { forms: ['ldrb(Rt, [Rn, off])  off 0-31'], doc: 'Load one byte from memory at Rn + off.' },
  str: { forms: ['str(Rt, [Rn, off])  off 0-124, steps of 4'], doc: 'Store the 32-bit word in Rt to memory at Rn + off.' },
  strh: { forms: ['strh(Rt, [Rn, off])  off 0-62, even'], doc: 'Store the low 16 bits of Rt to memory at Rn + off.' },
  strb: { forms: ['strb(Rt, [Rn, off])  off 0-31'], doc: 'Store the low byte of Rt to memory at Rn + off.' },
  ldrex: { forms: ['ldrex(Rt, [Rn, off])'], doc: 'Load exclusive, for lock-free updates.', needs: 'v7' },
  strex: { forms: ['strex(Rd, Rt, [Rn, off])'], doc: 'Store exclusive; Rd gets 0 when it worked.', needs: 'v7' },
  push: { forms: ['push({r4, r5, lr})'], doc: 'Save registers on the stack (r4 to r7 are already saved for you). push lr before a bl.' },
  pop: { forms: ['pop({r4, r5, pc})'], doc: 'Restore registers from the stack, in the same set you pushed.' },
  b: { forms: ['b(LABEL)'], doc: 'Jump to a label.' },
  bl: { forms: ['bl(LABEL)'], doc: 'Jump to a label, keeping the way back in lr.' },
  bx: { forms: ['bx(Rm)'], doc: 'Jump to the address in a register. bx(lr) returns early.' },
  nop: { forms: ['nop()'], doc: 'Do nothing for one cycle.' },
  wfi: { forms: ['wfi()'], doc: 'Sleep until the next interrupt.' },
  cpsid: { forms: ['cpsid(i)'], doc: 'Turn interrupts off.' },
  cpsie: { forms: ['cpsie(i)'], doc: 'Turn interrupts back on.' },
  mrs: { forms: ['mrs(Rd, IPSR)', 'mrs(Rd, BASEPRI)'], doc: 'Read a special register.', needs: 'v7' },
  label: { forms: ['label(NAME)'], doc: 'Name this spot so a branch can jump to it.' },
  align: { forms: ['align(n)'], doc: 'Pad with zeros until the address is a multiple of n bytes.' },
  data: { forms: ['data(size, v1, v2, …)'], doc: 'Put raw numbers into the code, size bytes each (1, 2 or 4).' },
  vadd: { forms: ['vadd(Sd, Sn, Sm)'], doc: 'Float add.', needs: 'fpu' },
  vsub: { forms: ['vsub(Sd, Sn, Sm)'], doc: 'Float subtract.', needs: 'fpu' },
  vmul: { forms: ['vmul(Sd, Sn, Sm)'], doc: 'Float multiply.', needs: 'fpu' },
  vdiv: { forms: ['vdiv(Sd, Sn, Sm)'], doc: 'Float divide.', needs: 'fpu' },
  vneg: { forms: ['vneg(Sd, Sm)'], doc: 'Float negate.', needs: 'fpu' },
  vsqrt: { forms: ['vsqrt(Sd, Sm)'], doc: 'Float square root.', needs: 'fpu' },
  vcmp: { forms: ['vcmp(Sd, Sm)'], doc: 'Compare two floats; follow with vmrs(APSR_nzcv, FPSCR) to branch on it.', needs: 'fpu' },
  vcvt_f32_s32: { forms: ['vcvt_f32_s32(Sd, Sm)'], doc: 'Integer to float.', needs: 'fpu' },
  vcvt_s32_f32: { forms: ['vcvt_s32_f32(Sd, Sm)'], doc: 'Float to integer.', needs: 'fpu' },
  vmov: { forms: ['vmov(Sd, Rm)', 'vmov(Rd, Sm)'], doc: 'Move bits between an Arm register and a float register.', needs: 'fpu' },
  vmrs: { forms: ['vmrs(APSR_nzcv, FPSCR)', 'vmrs(Rd, FPSCR)'], doc: 'Copy the float flags so a normal branch can use them.', needs: 'fpu' },
  vldr: { forms: ['vldr(Sd, [Rn, off])  off 0-1020, steps of 4'], doc: 'Load a float from memory.', needs: 'fpu' },
  vstr: { forms: ['vstr(Sd, [Rn, off])  off 0-1020, steps of 4'], doc: 'Store a float to memory.', needs: 'fpu' }
}
for (const cc of CONDITIONS)
  THUMB_OPS[`b${cc}`] = { forms: [`b${cc}(LABEL)`], doc: `Jump to a label if the last compare was ${CONDITION_WORDS[cc]}.` }

const FORMAT_4 = new Set(['and_', 'eor', 'lsl', 'lsr', 'asr', 'adc', 'sbc', 'ror', 'tst', 'neg', 'cmp', 'cmn', 'orr', 'mul', 'bic', 'mvn'])
const LOAD_STORE: Record<string, { mask: number; words: string }> = {
  ldr: { mask: 0x7c, words: '0 to 124 in steps of 4' },
  str: { mask: 0x7c, words: '0 to 124 in steps of 4' },
  ldrh: { mask: 0x3e, words: '0 to 62, even' },
  strh: { mask: 0x3e, words: '0 to 62, even' },
  ldrb: { mask: 0x1f, words: '0 to 31' },
  strb: { mask: 0x1f, words: '0 to 31' }
}

const CHIP_WORDS = 'the Pico (RP2040, a Cortex-M0+)'
const BIG_CHIP_WORDS = 'a Pico 2 or another Cortex-M3/M4/M33 board'

// ── Small integer expressions (what MicroPython folds at parse time) ────────

/** Evaluate an integer literal or a constant expression; null when it names anything. */
export function evalInt(text: string): number | null {
  const src = text.replace(/_/g, '')
  const toks = src.match(/0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|\d+|<<|>>|\/\/|[-+*%|&^~()]|\S/g)
  if (!toks) return null
  let i = 0
  const peek = (): string | undefined => toks[i]
  const num = (t: string): number | null => {
    if (/^0[xX]/.test(t)) return parseInt(t.slice(2), 16)
    if (/^0[bB]/.test(t)) return parseInt(t.slice(2), 2)
    if (/^0[oO]/.test(t)) return parseInt(t.slice(2), 8)
    if (/^\d+$/.test(t)) return parseInt(t, 10)
    return null
  }
  const levels: string[][] = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '//', '%']]
  const apply = (op: string, a: number, b: number): number => {
    switch (op) {
      case '|': return a | b
      case '^': return a ^ b
      case '&': return a & b
      case '<<': return a * 2 ** b
      case '>>': return Math.floor(a / 2 ** b)
      case '+': return a + b
      case '-': return a - b
      case '*': return a * b
      case '//': return b === 0 ? NaN : Math.floor(a / b)
      default: return b === 0 ? NaN : a - b * Math.floor(a / b)
    }
  }
  const unary = (): number | null => {
    const t = peek()
    if (t === '-' || t === '+' || t === '~') {
      i++
      const v = unary()
      if (v == null) return null
      return t === '-' ? -v : t === '~' ? -v - 1 : v
    }
    if (t === '(') {
      i++
      const v = level(0)
      if (peek() !== ')') return null
      i++
      return v
    }
    if (t == null) return null
    const v = num(t)
    if (v == null) return null
    i++
    return v
  }
  const level = (n: number): number | null => {
    if (n === levels.length) return unary()
    let a = level(n + 1)
    while (a != null && peek() != null && levels[n].includes(peek()!)) {
      const op = toks[i++]
      const b = level(n + 1)
      if (b == null) return null
      a = apply(op, a, b)
    }
    return a
  }
  const v = level(0)
  return v != null && i === toks.length && Number.isFinite(v) ? v : null
}

/** MicroPython truncates to 32 bits, then every bit must sit inside the mask. */
function fitsMask(v: number, mask: number): boolean {
  const u = v >>> 0
  return (u & ~mask) >>> 0 === 0
}

// ── Finding asm_thumb functions ───────────────────────────────────────────────

const indentOf = (s: string): number => /^[ \t]*/.exec(s)![0].replace(/\t/g, '        ').length
const isBlank = (s: string): boolean => /^\s*(#.*)?$/.test(s)

/** Every `@micropython.asm_thumb` function in the file. */
export function findAsmThumbFunctions(source: string): AsmFunction[] {
  const lines = source.split(/\r?\n/)
  const out: AsmFunction[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*@micropython\.asm_thumb\s*(#.*)?$/.test(lines[i])) continue
    // Further decorators may sit between this one and the def.
    let d = i + 1
    while (d < lines.length && /^\s*@/.test(lines[d])) d++
    const m = /^(\s*)def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(lines[d] ?? '')
    if (!m) continue
    const defIndent = indentOf(lines[d])
    let end = d
    for (let j = d + 1; j < lines.length; j++) {
      if (isBlank(lines[j])) continue
      if (indentOf(lines[j]) <= defIndent) break
      end = j
    }
    const params = m[3]
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
    out.push({ name: m[2], defLine: d + 1, bodyStart: d + 2, bodyEnd: end + 1, params })
    i = end
  }
  return out
}

/** The asm_thumb function a 1-based line sits in (def line included). */
export function asmFunctionAt(source: string, line: number): AsmFunction | undefined {
  return findAsmThumbFunctions(source).find((f) => line >= f.defLine && line <= f.bodyEnd)
}

// ── Parsing one instruction ───────────────────────────────────────────────────

export type ArgKind = 'reg' | 'freg' | 'int' | 'name' | 'addr' | 'list' | 'other'

export interface Arg {
  text: string
  /** 0-based columns in the line, end exclusive. */
  start: number
  end: number
  kind: ArgKind
  reg?: number
  value?: number
  parts?: Arg[]
}

/** Split `text` at top-level commas, keeping each piece's offset. */
function splitTop(text: string, offset: number): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = []
  let depth = 0
  let from = 0
  const push = (to: number): void => {
    const raw = text.slice(from, to)
    const lead = raw.length - raw.trimStart().length
    const t = raw.trim()
    if (t) out.push({ text: t, start: offset + from + lead, end: offset + from + lead + t.length })
  }
  for (let k = 0; k < text.length; k++) {
    const c = text[k]
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ',' && depth === 0) {
      push(k)
      from = k + 1
    }
  }
  push(text.length)
  return out
}

function classify(p: { text: string; start: number; end: number }): Arg {
  const t = p.text
  const reg = registerNumber(t)
  if (reg != null) return { ...p, kind: 'reg', reg }
  if (/^s\d+$/.test(t)) return { ...p, kind: 'freg', reg: parseInt(t.slice(1), 10) }
  if (t.startsWith('[') && t.endsWith(']'))
    return { ...p, kind: 'addr', parts: splitTop(t.slice(1, -1), p.start + 1).map(classify) }
  if (t.startsWith('{') && t.endsWith('}'))
    return { ...p, kind: 'list', parts: splitTop(t.slice(1, -1), p.start + 1).map(classify) }
  const v = evalInt(t)
  if (v != null) return { ...p, kind: 'int', value: v }
  if (/^[A-Za-z_]\w*$/.test(t)) return { ...p, kind: 'name' }
  return { ...p, kind: 'other' }
}

export interface Statement {
  line: number
  /** 0-based columns of the whole statement. */
  start: number
  end: number
  text: string
  op?: { name: string; start: number; end: number }
  args: Arg[]
}

/** Strip a trailing comment (asm has no strings, but be safe about quotes). */
function codePart(line: string): string {
  let q: string | null = null
  for (let k = 0; k < line.length; k++) {
    const c = line[k]
    if (q) {
      if (c === q) q = null
    } else if (c === '"' || c === "'") q = c
    else if (c === '#') return line.slice(0, k)
  }
  return line
}

export function statementsOn(lineText: string, line: number): Statement[] {
  const code = codePart(lineText)
  const out: Statement[] = []
  for (const piece of code.split(';')) {
    const lead = piece.length - piece.trimStart().length
    const text = piece.trim()
    const start = code.indexOf(piece) + lead
    if (!text) continue
    const m = /^([A-Za-z_]\w*)\s*\(([\s\S]*)\)$/.exec(text)
    if (!m) {
      out.push({ line, start, end: start + text.length, text, args: [] })
      continue
    }
    const argsOffset = start + text.indexOf('(') + 1
    out.push({
      line,
      start,
      end: start + text.length,
      text,
      op: { name: m[1], start, end: start + m[1].length },
      args: splitTop(m[2], argsOffset).map(classify)
    })
  }
  return out
}

// ── Checking ──────────────────────────────────────────────────────────────────

/** Levenshtein distance, for "did you mean". */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}

function nearestOp(name: string): string | undefined {
  let best: string | undefined
  let bestD = 3
  for (const op of Object.keys(THUMB_OPS)) {
    const dd = distance(name, op)
    if (dd < bestD) {
      bestD = dd
      best = op
    }
  }
  // Python's own spellings people reach for.
  if (name === 'and') return 'and_'
  if (name === 'ret' || name === 'return') return undefined
  return best
}

interface CheckOptions {
  chip?: ThumbChip
}

/**
 * Check every asm_thumb function in `source`.
 *
 * `chip` decides what Thumb-2 and float instructions get: an error on the
 * Pico's RP2040, nothing on a Pico 2, and a gentle note when the board is
 * unknown.
 */
export function checkAsmThumb(source: string, opts: CheckOptions = {}): AsmDiagnostic[] {
  const chip = opts.chip ?? 'unknown'
  const lines = source.split(/\r?\n/)
  const diags: AsmDiagnostic[] = []

  for (const fn of findAsmThumbFunctions(source)) {
    checkParams(fn, lines[fn.defLine - 1], diags)
    const labels = new Map<string, number>()
    const branches: { name: string; arg: Arg; line: number }[] = []
    let inDocstring: string | null = null

    for (let ln = fn.bodyStart; ln <= fn.bodyEnd; ln++) {
      const text = lines[ln - 1] ?? ''
      if (inDocstring) {
        if (text.includes(inDocstring)) inDocstring = null
        continue
      }
      const doc = /^\s*[rbuRBU]?("""|''')/.exec(text)
      if (doc) {
        const col = text.indexOf(doc[1])
        diags.push({
          severity: 'error',
          message: 'The assembler only takes instructions, so a docstring stops it. Use # comments instead.',
          line: ln,
          startCol: col + 1,
          endCol: text.trimEnd().length + 1
        })
        const rest = text.slice(col + 3)
        if (!rest.includes(doc[1])) inDocstring = doc[1]
        continue
      }
      for (const st of statementsOn(text, ln)) {
        if (st.text === 'pass') continue
        if (!st.op) {
          diags.push({
            severity: 'error',
            message: `Only assembler instructions go in here, like mov(r0, 1). "${shorten(st.text)}" is Python, and asm_thumb can't run Python.`,
            line: ln,
            startCol: st.start + 1,
            endCol: st.end + 1
          })
          continue
        }
        checkStatement(st, chip, diags, labels, branches)
      }
    }

    for (const b of branches) {
      if (labels.has(b.name)) continue
      diags.push({
        severity: 'error',
        message: `There's no label(${b.name}) in ${fn.name}() for this branch to jump to.`,
        line: b.line,
        startCol: b.arg.start + 1,
        endCol: b.arg.end + 1
      })
    }
  }
  return diags
}

function shorten(s: string): string {
  return s.length > 40 ? `${s.slice(0, 37)}…` : s
}

function checkParams(fn: AsmFunction, defText: string, diags: AsmDiagnostic[]): void {
  const open = defText.indexOf('(')
  const close = defText.indexOf(')', open)
  const startCol = open + 2
  const endCol = close + 1
  if (fn.params.length > 4) {
    diags.push({
      severity: 'error',
      message: `asm_thumb takes at most four arguments (r0 to r3); ${fn.name}() has ${fn.params.length}. Pass a bytearray and read the rest from memory.`,
      line: fn.defLine,
      startCol,
      endCol
    })
    return
  }
  const want = fn.params.map((_, i) => `r${i}`)
  const bare = fn.params.map((p) => p.replace(/\s*:.*$/, '').trim())
  if (bare.some((p, i) => p !== want[i])) {
    diags.push({
      severity: 'error',
      message: `The arguments of an asm_thumb function must be named r0, r1, r2, r3 in that order: they are the registers the values arrive in.`,
      line: fn.defLine,
      startCol,
      endCol,
      fix: { title: `Rename to ${want.join(', ')}`, line: fn.defLine, startCol, endCol, text: want.join(', ') }
    })
  }
}

const BRANCH_RE = new RegExp(`^b(${CONDITIONS.join('|')})(_n|_w)?$`)

function checkStatement(
  st: Statement,
  chip: ThumbChip,
  diags: AsmDiagnostic[],
  labels: Map<string, number>,
  branches: { name: string; arg: Arg; line: number }[]
): void {
  const op = st.op!
  const name = op.name
  const args = st.args
  const n = args.length
  const at = (a: { start: number; end: number }, severity: AsmSeverity, message: string, fix?: AsmFix): void => {
    diags.push({ severity, message, line: st.line, startCol: a.start + 1, endCol: a.end + 1, fix })
  }
  const opSpan = { start: op.start, end: op.end }
  const whole = { start: st.start, end: st.end }

  /** Thumb-2 or FPU instruction on a chip that may not have it. Returns false to stop checking. */
  const needs = (what: 'v7' | 'fpu'): boolean => {
    if (chip === 'armv7m') return true
    const thing = what === 'fpu' ? 'Float instructions need a chip with a floating-point unit' : `${name}() is a Thumb-2 instruction`
    if (chip === 'armv6m') {
      at(opSpan, 'error', `${thing}: ${BIG_CHIP_WORDS}. ${cap(CHIP_WORDS)} doesn't have it, so the board will refuse this line.`)
      return false
    }
    at(opSpan, 'info', `${thing}, so it only works on ${BIG_CHIP_WORDS}, not on ${CHIP_WORDS}.`)
    return true
  }
  const reg = (a: Arg | undefined, max: number, role = 'register'): boolean => {
    if (!a) return false
    if (a.kind === 'name' && registerNumber(a.text) == null && /^R\d+$/.test(a.text)) {
      at(a, 'error', `Registers are written in lower case: ${a.text.toLowerCase()}.`, {
        title: `Change to ${a.text.toLowerCase()}`,
        line: st.line,
        startCol: a.start + 1,
        endCol: a.end + 1,
        text: a.text.toLowerCase()
      })
      return false
    }
    if (a.kind !== 'reg') {
      at(a, 'error', `${name}() wants a ${role} here (r0 to r${max}), not ${a.text}.`)
      return false
    }
    if (a.reg! > max) {
      at(
        a,
        'error',
        max === 7
          ? `${name}() can only use the low registers r0 to r7. ${a.text} is a high register: copy it with mov(r0, ${a.text}) first.`
          : `${name}() can use r0 to r${max}, not ${a.text}.`
      )
      return false
    }
    return true
  }
  const imm = (a: Arg | undefined, mask: number, range: string): boolean => {
    if (!a) return false
    if (a.kind === 'name') return true // a const() the parser folds in; can't check
    if (a.kind !== 'int') {
      at(a, 'error', `${name}() wants a number here (${range}), not ${a.text}.`)
      return false
    }
    if (!fitsMask(a.value!, mask)) {
      at(a, 'error', `${a.text} doesn't fit: ${name}() takes ${range} here.`)
      return false
    }
    return true
  }
  const label = (a: Arg | undefined): void => {
    if (!a) return
    if (a.kind !== 'name') {
      at(a, 'error', `${name}() jumps to a label name, like ${name}(loop), not ${a.text}.`)
      return
    }
    branches.push({ name: a.text, arg: a, line: st.line })
  }
  const arity = (forms: string): void => {
    at(whole, 'error', `${name}() doesn't take ${n} argument${n === 1 ? '' : 's'}. Write it as ${forms}.`)
  }
  const doc = THUMB_OPS[name]
  const formList = doc ? doc.forms.map((f) => f.split('  ')[0]).join(' or ') : ''

  // Directives (py/compile.c).
  if (name === 'label') {
    if (n !== 1 || args[0].kind !== 'name') return arity('label(NAME)')
    if (labels.has(args[0].text)) at(args[0], 'error', `label(${args[0].text}) is already used on line ${labels.get(args[0].text)}. Each label needs its own name.`)
    else labels.set(args[0].text, st.line)
    return
  }
  if (name === 'align') {
    if (n !== 1) return arity('align(n)')
    return
  }
  if (name === 'data') {
    if (n < 2) return arity('data(size, v1, v2, …)')
    for (const a of args) if (a.kind !== 'int' && a.kind !== 'name') at(a, 'error', `data() only takes whole numbers, not ${a.text}.`)
    return
  }

  // Floats.
  if (name.startsWith('v') && doc?.needs === 'fpu') {
    if (!needs('fpu')) return
    const freg = (a: Arg | undefined): void => {
      if (!a) return
      if (a.kind !== 'freg') at(a, 'error', `${name}() wants a float register here (s0 to s31), not ${a.text}.`)
      else if (a.reg! > 31) at(a, 'error', `There are only 32 float registers, s0 to s31.`)
    }
    if (['vadd', 'vsub', 'vmul', 'vdiv'].includes(name)) {
      if (n !== 3) return arity(formList)
      args.forEach(freg)
    } else if (['vneg', 'vsqrt', 'vcmp', 'vcvt_f32_s32', 'vcvt_s32_f32'].includes(name)) {
      if (n !== 2) return arity(formList)
      args.forEach(freg)
    } else if (name === 'vmov') {
      if (n !== 2) return arity(formList)
      if (args[0].kind === 'reg') freg(args[1])
      else freg(args[0])
    } else if (name === 'vldr' || name === 'vstr') {
      if (n !== 2) return arity(formList)
      freg(args[0])
      address(args[1], 0x3fc, '0 to 1020 in steps of 4')
    }
    return
  }

  function address(a: Arg | undefined, mask: number, range: string, maxBase = 7): void {
    if (!a) return
    if (a.kind !== 'addr' || a.parts!.length !== 2) {
      at(a, 'error', `${name}() wants an address like [r1, 0]: a register and an offset in square brackets.`)
      return
    }
    reg(a.parts![0], maxBase, 'base register')
    imm(a.parts![1], mask, `an offset of ${range}`)
  }

  switch (true) {
    case name === 'nop' || name === 'wfi':
      if (n !== 0) arity(`${name}()`)
      return
    case name === 'b' || name === 'bl':
      if (n !== 1) return arity(`${name}(LABEL)`)
      return label(args[0])
    case name === 'bx':
      if (n !== 1) return arity('bx(Rm)')
      reg(args[0], 15)
      return
    case BRANCH_RE.test(name): {
      if (n !== 1) return arity(`${name}(LABEL)`)
      if (name.endsWith('_w') && !needs('v7')) return
      return label(args[0])
    }
    case /^it[te]{0,3}$/.test(name): {
      if (!needs('v7')) return
      if (n !== 1 || !CONDITIONS.includes(args[0].text)) at(whole, 'error', `${name}() takes one condition, like ${name}(eq).`)
      return
    }
    case name === 'cpsid' || name === 'cpsie':
      if (n !== 1) arity(`${name}(i)`)
      return
    case name === 'push' || name === 'pop': {
      if (n !== 1 || args[0].kind !== 'list') return at(whole, 'error', `${name}() takes a set of registers in curly brackets, like ${name}({r4, r5}).`)
      const regs = args[0].parts!
      let wide = false
      for (const r of regs) {
        if (!reg(r, 15)) continue
        const extra = name === 'push' ? 14 : 15
        if (r.reg! > 7 && r.reg !== extra) wide = true
      }
      if (wide) needs('v7')
      return
    }
    case name === 'mov' && n === 2: {
      if (args[1].kind === 'reg') {
        reg(args[0], 15)
        return
      }
      if (!reg(args[0], 7)) return
      if (args[1].kind === 'int' && !fitsMask(args[1].value!, 0xff)) {
        const fix: AsmFix | undefined =
          chip === 'armv7m'
            ? { title: `Use movwt(${args[0].text}, ${args[1].text})`, line: st.line, startCol: op.start + 1, endCol: op.end + 1, text: 'movwt' }
            : undefined
        at(
          args[1],
          'error',
          chip === 'armv7m'
            ? `mov() only takes 0 to 255. Use movwt() for a bigger number.`
            : `mov() only takes 0 to 255. Build a bigger number in steps, e.g. mov then lsl, or keep it in memory and ldr it.`,
          fix
        )
        return
      }
      imm(args[1], 0xff, '0 to 255')
      return
    }
    case (name === 'add' || name === 'sub' || name === 'cmp') && n === 2: {
      if (args[1].kind === 'reg') {
        if (name === 'cmp') {
          reg(args[0], 7)
          reg(args[1], 7)
          return
        }
        const fixText = `${name}(${args[0].text}, ${args[0].text}, ${args[1].text})`
        at(whole, 'error', `${name}() with two registers isn't an instruction. Name the result too: ${fixText}.`, {
          title: `Change to ${fixText}`,
          line: st.line,
          startCol: st.start + 1,
          endCol: st.end + 1,
          text: fixText
        })
        return
      }
      reg(args[0], 7)
      imm(args[1], 0xff, '0 to 255')
      return
    }
    case (name === 'add' || name === 'sub') && n === 3: {
      reg(args[0], 7)
      reg(args[1], 7)
      if (args[2].kind === 'reg') reg(args[2], 7)
      else imm(args[2], 0x7, '0 to 7 with three arguments (use the two-argument form for up to 255)')
      return
    }
    case (name === 'lsl' || name === 'lsr' || name === 'asr') && n === 3: {
      reg(args[0], 7)
      reg(args[1], 7)
      imm(args[2], 0x1f, '0 to 31')
      return
    }
    case FORMAT_4.has(name) && n === 2: {
      reg(args[0], 7)
      reg(args[1], 7)
      return
    }
    case (name === 'clz' || name === 'rbit') && n === 2: {
      if (!needs('v7')) return
      reg(args[0], 15)
      reg(args[1], 15)
      return
    }
    case name === 'mrs' && n === 2: {
      if (!needs('v7')) return
      reg(args[0], 12)
      if (!['IPSR', 'BASEPRI'].includes(args[1].text)) at(args[1], 'error', `mrs() reads IPSR or BASEPRI.`)
      return
    }
    case (name === 'movw' || name === 'movt') && n === 2: {
      if (!needs('v7')) return
      reg(args[0], 15)
      imm(args[1], 0xffff, '0 to 65535')
      return
    }
    case name === 'movwt' && n === 2: {
      if (!needs('v7')) return
      reg(args[0], 15)
      imm(args[1], 0xffffffff, 'any 32-bit number')
      return
    }
    case (name === 'sdiv' || name === 'udiv') && n === 3: {
      if (!needs('v7')) return
      args.forEach((a) => reg(a, 15))
      return
    }
    case name === 'ldrex' && n === 2: {
      if (!needs('v7')) return
      reg(args[0], 15)
      address(args[1], 0xff, '0 to 255', 15)
      return
    }
    case name === 'strex' && n === 3: {
      if (!needs('v7')) return
      reg(args[0], 15)
      reg(args[1], 15)
      address(args[2], 0xff, '0 to 255', 15)
      return
    }
    case name in LOAD_STORE && n === 2: {
      reg(args[0], 7)
      const ls = LOAD_STORE[name]
      address(args[1], ls.mask, ls.words)
      return
    }
  }

  if (doc) {
    if (doc.needs === 'v7' && !needs('v7')) return
    arity(formList)
    return
  }
  const near = nearestOp(name)
  at(
    opSpan,
    'error',
    near ? `${name}() isn't a Thumb instruction MicroPython knows. Did you mean ${near}()?` : `${name}() isn't a Thumb instruction MicroPython knows.`,
    near ? { title: `Change to ${near}`, line: st.line, startCol: op.start + 1, endCol: op.end + 1, text: near } : undefined
  )
}

function cap(s: string): string {
  return s[0].toUpperCase() + s.slice(1)
}

// ── Colours ───────────────────────────────────────────────────────────────────

/** Instruction names, registers and labels in every asm_thumb body. */
export function asmTokens(source: string): AsmToken[] {
  const lines = source.split(/\r?\n/)
  const out: AsmToken[] = []
  for (const fn of findAsmThumbFunctions(source)) {
    for (let ln = fn.bodyStart; ln <= fn.bodyEnd; ln++) {
      for (const st of statementsOn(lines[ln - 1] ?? '', ln)) {
        if (!st.op) continue
        out.push({ kind: 'op', line: ln, startCol: st.op.start + 1, endCol: st.op.end + 1 })
        const isBranch = st.op.name === 'label' || st.op.name === 'b' || st.op.name === 'bl' || BRANCH_RE.test(st.op.name)
        const visit = (a: Arg): void => {
          if (a.kind === 'reg' || a.kind === 'freg') out.push({ kind: 'reg', line: ln, startCol: a.start + 1, endCol: a.end + 1 })
          else if (a.kind === 'name' && isBranch) out.push({ kind: 'label', line: ln, startCol: a.start + 1, endCol: a.end + 1 })
          a.parts?.forEach(visit)
        }
        st.args.forEach(visit)
      }
    }
  }
  return out
}

// ── Hover ─────────────────────────────────────────────────────────────────────

const REGISTER_DOC: Record<number, string> = {
  13: 'the stack pointer (sp). Leave it alone unless you push and pop.',
  14: 'the link register (lr): where to go back to. push it before a bl.',
  15: 'the program counter (pc): the address of the running instruction.'
}

function registerMarkdown(name: string, fn: AsmFunction): string {
  const n = registerNumber(name)
  if (n == null) {
    const s = /^s(\d+)$/.exec(name)
    return s ? `**${name}**: float register ${s[1]} of 32 (needs a chip with an FPU, like the Pico 2).` : ''
  }
  let what: string
  if (n <= 3) {
    const arg = fn.params[n]
    what = arg
      ? `argument ${n + 1} of ${fn.name}() arrives here.${n === 0 ? ' Whatever is in r0 at the end is the result.' : ''}`
      : n === 0
        ? 'whatever is in r0 at the end is the result.'
        : 'a free scratch register.'
  } else if (n <= 7) what = 'a low register: every instruction can use it, and MicroPython saves and restores r4 to r7 for you.'
  else if (n <= 12) what = 'a high register: only mov, bx, push and pop (and Thumb-2 instructions) can reach it. MicroPython does not save it, so put back anything you change.'
  else what = REGISTER_DOC[n]
  return `**${name}**${name === `r${n}` ? '' : ` (r${n})`}: ${what}`
}

function opMarkdown(name: string, chip: ThumbChip): string {
  const doc = THUMB_OPS[name]
  if (!doc) return ''
  const forms = doc.forms.map((f) => `    ${f}`).join('\n')
  const need =
    doc.needs === 'v7'
      ? chip === 'armv6m'
        ? `\n\n**Not on this board.** Thumb-2 only: ${BIG_CHIP_WORDS}.`
        : `\n\nThumb-2 only: ${BIG_CHIP_WORDS}, not ${CHIP_WORDS}.`
      : doc.needs === 'fpu'
        ? `\n\nNeeds a floating-point unit: ${BIG_CHIP_WORDS}.`
        : ''
  return `**${name}** (Thumb assembler)\n\n${forms}\n\n${doc.doc}${need}`
}

/**
 * Hover text for the word at a 1-based line and column, when it sits in an
 * asm_thumb function. Null anywhere else, so Python hovers stay as they were.
 */
export function asmHoverAt(
  source: string,
  line: number,
  col: number,
  chip: ThumbChip = 'unknown'
): { markdown: string; startCol: number; endCol: number } | null {
  const fn = asmFunctionAt(source, line)
  if (!fn || line === fn.defLine) return null
  const text = source.split(/\r?\n/)[line - 1] ?? ''
  for (const st of statementsOn(text, line)) {
    if (!st.op) continue
    const c = col - 1
    if (c >= st.op.start && c <= st.op.end) {
      const md = opMarkdown(st.op.name, chip)
      return md ? { markdown: md, startCol: st.op.start + 1, endCol: st.op.end + 1 } : null
    }
    const find = (a: Arg): Arg | undefined =>
      c >= a.start && c <= a.end ? (a.parts ? (a.parts.map(find).find(Boolean) ?? a) : a) : undefined
    for (const a of st.args) {
      const hit = find(a)
      if (!hit) continue
      if (hit.kind === 'reg' || hit.kind === 'freg') {
        const md = registerMarkdown(hit.text, fn)
        if (md) return { markdown: md, startCol: hit.start + 1, endCol: hit.end + 1 }
      }
      if (hit.kind === 'name' && CONDITIONS.includes(hit.text))
        return { markdown: `**${hit.text}**: ${CONDITION_WORDS[hit.text]}`, startCol: hit.start + 1, endCol: hit.end + 1 }
    }
  }
  return null
}
