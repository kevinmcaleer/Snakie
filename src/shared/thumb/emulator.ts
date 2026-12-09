import type { ThumbInstr, ThumbProgram } from './program'

/**
 * A small Arm Thumb emulator for `@micropython.asm_thumb` functions (epic
 * #1471, the assembler workbench; Kev's picks 2026-12-09).
 * =============================================================================
 *
 * It runs exactly the instructions MicroPython's inline assembler accepts, one
 * at a time, on the registers and on the memory of the buffers the function
 * was given, and counts cycles the way the chip would:
 *
 * - `m0plus`: the Pico's RP2040 (Cortex-M0+), Thumb-1 only, a single-cycle
 *   multiplier, word and half-word accesses must be aligned.
 * - `m33`: the Pico 2's RP2350 (Cortex-M33), Thumb-2 and the float unit, and
 *   unaligned `ldr`/`str` allowed.
 *
 * Cycle counts follow the Cortex-M0+ and Cortex-M33 technical reference
 * manuals for code and data in zero-wait-state SRAM (no flash cache misses),
 * which is what a short asm_thumb loop sees on a Pico.
 *
 * Anything that would crash or misbehave on a real board (an unaligned word
 * read on the M0+, a read past the end of a buffer, a stack that runs out, a
 * loop that never ends) stops with a {@link ThumbFault} in plain words instead
 * of a frozen board.
 *
 * Pure: no DOM, no Monaco, no MicroPython. Shared by the workbench, the
 * virtual board (web worker and desktop) and the tests.
 */

export type ThumbCore = 'm0plus' | 'm33'

/** A block of memory the function can reach: one per buffer argument, plus the stack. */
export interface ThumbRegion {
  /** The Python name of the buffer ("frame"), or "stack". */
  name: string
  base: number
  bytes: Uint8Array
  kind: 'arg' | 'stack'
  /** Bytes per item for an array('i', …) argument; 1 for bytes and bytearrays. */
  itemsize: number
  /** False for `bytes` and `str`: Python can't change them, so neither should asm. */
  writable: boolean
}

export interface ThumbFix {
  title: string
  line: number
  /** The op name to put in place of the one on that line. */
  op: string
}

export interface ThumbFault {
  line: number
  message: string
  fix?: ThumbFix
}

export interface ThumbState {
  /** r0-r15 as unsigned 32-bit numbers (r15 is unused: `pc` below is the instruction index). */
  r: number[]
  /** s0-s31 as raw 32-bit patterns. */
  s: number[]
  n: boolean
  z: boolean
  c: boolean
  v: boolean
  /** FPSCR flags, from vcmp. */
  fn: boolean
  fz: boolean
  fc: boolean
  fv: boolean
  /** Index of the next instruction to run. */
  pc: number
  cycle: number
  steps: number
  regions: ThumbRegion[]
  /** Conditions still to apply from an it…() block. */
  it: string[]
  done: boolean
  fault?: ThumbFault
}

/** One memory access a step made. */
export interface ThumbAccess {
  write: boolean
  addr: number
  size: number
  value: number
  region?: string
  offset?: number
}

export interface ThumbStepEvent {
  /** Index of the instruction that ran. */
  index: number
  cycles: number
  /** A conditional branch (or a skipped it-block instruction). */
  taken?: boolean
  skipped?: boolean
  access?: ThumbAccess
  returned?: boolean
}

export interface ThumbArgBuffer {
  name: string
  bytes: Uint8Array
  itemsize?: number
  writable?: boolean
}
export type ThumbArg = number | ThumbArgBuffer

/** Where buffers and the stack live (the Pico's SRAM starts at 0x20000000). */
export const ARG_BASE = 0x20001000
const ARG_STRIDE = 0x1000
/** The stack pointer the function starts with, below MicroPython's own frames. */
export const STACK_TOP = 0x20041f80
const STACK_SIZE = 1024
/** Code addresses for `bl` and `lr` (flash, where a .mpy's native code would sit). */
export const CODE_BASE = 0x10008000
/** What `lr` holds at the start: the way back into Python. */
export const RETURN_TO_PYTHON = 0xfffffff9

/** Stop a run after this many instructions: a loop that never ends. */
export const STEP_LIMIT = 5_000_000

const u32 = (x: number): number => x >>> 0
const s32 = (x: number): number => x | 0

export function codeAddress(index: number): number {
  return u32(CODE_BASE + index * 2) | 1
}

/** Set up the registers and memory for a call with these arguments. */
export function initialState(args: readonly ThumbArg[]): ThumbState {
  const r = new Array(16).fill(0)
  const regions: ThumbRegion[] = []
  args.slice(0, 4).forEach((a, i) => {
    if (typeof a === 'number') {
      r[i] = u32(a)
      return
    }
    const base = ARG_BASE + regions.length * ARG_STRIDE
    regions.push({
      name: a.name,
      base,
      bytes: Uint8Array.from(a.bytes),
      kind: 'arg',
      itemsize: a.itemsize ?? 1,
      writable: a.writable ?? true
    })
    r[i] = base
  })
  regions.push({
    name: 'stack',
    base: STACK_TOP - STACK_SIZE,
    bytes: new Uint8Array(STACK_SIZE),
    kind: 'stack',
    itemsize: 4,
    writable: true
  })
  r[13] = STACK_TOP
  r[14] = RETURN_TO_PYTHON
  return {
    r,
    s: new Array(32).fill(0),
    n: false,
    z: false,
    c: false,
    v: false,
    fn: false,
    fz: false,
    fc: false,
    fv: false,
    pc: 0,
    cycle: 0,
    steps: 0,
    regions,
    it: [],
    done: false
  }
}

/** The region an address falls in, and the offset inside it. */
export function regionAt(state: ThumbState, addr: number, size = 1): { region: ThumbRegion; offset: number } | null {
  for (const region of state.regions) {
    const off = addr - region.base
    if (off >= 0 && off + size <= region.bytes.length) return { region, offset: off }
  }
  return null
}

/** "frame + 5", "the stack", or the address in hex. */
export function describeAddress(state: ThumbState, addr: number): string {
  const hit = regionAt(state, addr)
  if (!hit) return `0x${u32(addr).toString(16).padStart(8, '0')}`
  if (hit.region.kind === 'stack') return `the stack (sp${addr - state.r[13] >= 0 ? '+' : ''}${addr - state.r[13]})`
  return hit.offset ? `${hit.region.name} + ${hit.offset}` : hit.region.name
}

/** The nearest region to an address that isn't in one (for "just past the end of frame"). */
function nearRegion(state: ThumbState, addr: number): { region: ThumbRegion; offset: number } | null {
  let best: { region: ThumbRegion; offset: number } | null = null
  for (const region of state.regions) {
    const off = addr - region.base
    if (off >= -64 && off < region.bytes.length + 64 && (!best || Math.abs(off) < Math.abs(best.offset))) best = { region, offset: off }
  }
  return best
}

function cloneState(s: ThumbState): ThumbState {
  return { ...s, r: s.r.slice(), s: s.s.slice(), it: s.it.slice(), regions: s.regions.slice() }
}

// ── Float bits ────────────────────────────────────────────────────────────────

const f32 = new Float32Array(1)
const i32 = new Uint32Array(f32.buffer)
export function bitsToFloat(bits: number): number {
  i32[0] = bits
  return f32[0]
}
export function floatToBits(x: number): number {
  f32[0] = x
  return i32[0]
}

// ── Conditions ───────────────────────────────────────────────────────────────

export function conditionHolds(st: ThumbState, cc: string): boolean {
  switch (cc) {
    case 'eq': return st.z
    case 'ne': return !st.z
    case 'cs': case 'hs': return st.c
    case 'cc': case 'lo': return !st.c
    case 'mi': return st.n
    case 'pl': return !st.n
    case 'vs': return st.v
    case 'vc': return !st.v
    case 'hi': return st.c && !st.z
    case 'ls': return !st.c || st.z
    case 'ge': return st.n === st.v
    case 'lt': return st.n !== st.v
    case 'gt': return !st.z && st.n === st.v
    case 'le': return st.z || st.n !== st.v
    default: return true
  }
}

const BRANCH = /^b(eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/

// ── Cycles ────────────────────────────────────────────────────────────────────

function loadCycles(core: ThumbCore): number {
  return core === 'm0plus' ? 2 : 2
}
function storeCycles(core: ThumbCore): number {
  return core === 'm0plus' ? 2 : 1
}

// ── Stepping ─────────────────────────────────────────────────────────────────

class Fault extends Error {
  constructor(readonly fault: ThumbFault) {
    super(fault.message)
  }
}

interface Ctx {
  prog: ThumbProgram
  core: ThumbCore
  st: ThumbState
  ins: ThumbInstr
  ev: ThumbStepEvent
  /** Regions already copied in this step (copy-on-write keeps history cheap). */
  copied: Set<ThumbRegion>
}

function fault(ctx: Ctx, message: string, fix?: Omit<ThumbFix, 'line'>): never {
  throw new Fault({ line: ctx.ins.line, message, fix: fix ? { ...fix, line: ctx.ins.line } : undefined })
}

function access(ctx: Ctx, addr: number, size: number, write: boolean, value = 0): number {
  const { st, core } = ctx
  addr = u32(addr)
  const what = size === 4 ? 'a 4-byte word' : size === 2 ? 'a 2-byte half-word' : 'a byte'
  const exclusive = /^(ldrex|strex|vldr|vstr)$/.test(ctx.ins.op)
  if (size > 1 && addr % size !== 0 && (core === 'm0plus' || exclusive)) {
    const near = regionAt(st, addr)
    const looksBytes = near?.region.itemsize === 1 && /^(ldr|str|ldrh|strh)$/.test(ctx.ins.op)
    const byteOp = ctx.ins.op.startsWith('ldr') ? 'ldrb' : 'strb'
    fault(
      ctx,
      `${ctx.ins.op} ${write ? 'writes' : 'reads'} ${what}, so its address must be a multiple of ${size}, and it is ${describeAddress(st, addr)} (0x${addr.toString(16)}). ${core === 'm0plus' ? "The Pico's Cortex-M0+" : 'This instruction'} stops here with a HardFault and the board needs a reset.${looksBytes ? ' You probably meant one byte.' : ''}`,
      looksBytes ? { title: `Use ${byteOp} instead`, op: byteOp } : undefined
    )
  }
  const hit = regionAt(st, addr, size)
  if (!hit) {
    const near = nearRegion(st, addr)
    if (near && near.region.kind === 'stack') {
      fault(ctx, near.offset < 0 ? 'The stack ran out: more was pushed than the workbench gives a function (1 KB). Check that every push has its pop.' : `${write ? 'Writes' : 'Reads'} above the top of the stack: more was popped than was pushed.`)
    }
    if (near) {
      const where = near.offset < 0 ? `${-near.offset} byte${near.offset === -1 ? '' : 's'} before the start of ${near.region.name}` : near.offset >= near.region.bytes.length ? `just past the end of ${near.region.name} (byte ${near.offset} of ${near.region.bytes.length})` : `at the end of ${near.region.name}`
      fault(ctx, `${write ? 'Writes' : 'Reads'} ${what} ${where}. A real board ${write ? "would overwrite whatever Python keeps there, and may crash later" : 'reads whatever sits there, so the answer comes out wrong'}. Check the count or the loop's end.`)
    }
    fault(ctx, `${write ? 'Writes' : 'Reads'} address 0x${addr.toString(16).padStart(8, '0')}, which isn't in any buffer this function was given, or on its stack. On a real board that's a HardFault or a wrong answer.`)
  }
  const { region, offset } = hit
  ctx.ev.access = { write, addr, size, value: 0, region: region.name, offset }
  if (write) {
    if (!region.writable) fault(ctx, `${region.name} is a bytes object, which Python never changes. Pass a bytearray if the function should write to it.`)
    if (!ctx.copied.has(region)) {
      const copy = { ...region, bytes: region.bytes.slice() }
      st.regions = st.regions.map((x) => (x === region ? copy : x))
      ctx.copied.add(copy)
      return access(ctx, addr, size, write, value)
    }
    for (let i = 0; i < size; i++) region.bytes[offset + i] = (value >>> (8 * i)) & 0xff
    ctx.ev.access.value = size === 4 ? u32(value) : value & (size === 2 ? 0xffff : 0xff)
    return 0
  }
  let v = 0
  for (let i = 0; i < size; i++) v += region.bytes[offset + i] * 2 ** (8 * i)
  ctx.ev.access.value = v
  return v
}

function setNZ(st: ThumbState, x: number): void {
  st.n = (x & 0x80000000) !== 0
  st.z = u32(x) === 0
}

function addFlags(st: ThumbState, a: number, b: number, carryIn = 0): number {
  const ua = u32(a)
  const ub = u32(b)
  const sum = ua + ub + carryIn
  const res = u32(sum)
  setNZ(st, res)
  st.c = sum > 0xffffffff
  const sa = s32(ua)
  const sb = s32(ub)
  const ss = sa + sb + carryIn
  st.v = ss > 0x7fffffff || ss < -0x80000000
  return res
}
function subFlags(st: ThumbState, a: number, b: number): number {
  return addFlags(st, a, u32(~b), 1)
}

function reg(ctx: Ctx, i: number): number {
  const a = ctx.ins.args[i]
  if (!a || a.kind !== 'reg') fault(ctx, `The workbench expected a register as argument ${i + 1}.`)
  return ctx.st.r[a.reg!]
}
function regNo(ctx: Ctx, i: number): number {
  return ctx.ins.args[i].reg!
}

function jump(ctx: Ctx, label: string | undefined): void {
  const to = label != null ? ctx.prog.labels[label] : undefined
  if (to === undefined) fault(ctx, `There's no label(${label}) to jump to.`)
  ctx.st.pc = to
}

/** Branch to an address in a register: back into Python, or to code from a bl. */
function branchTo(ctx: Ctx, addr: number): void {
  const a = u32(addr)
  if (a === RETURN_TO_PYTHON) {
    ctx.st.done = true
    ctx.ev.returned = true
    return
  }
  const index = ((a & ~1) - CODE_BASE) / 2
  if (!(a & 1) || !Number.isInteger(index) || index < 0 || index > ctx.prog.instrs.length) {
    fault(ctx, `Jumps to 0x${a.toString(16)}, which isn't an instruction in ${ctx.prog.name}(). On a real board that's a HardFault. Was lr changed without a push and pop?`)
  }
  ctx.st.pc = index
  if (index === ctx.prog.instrs.length) {
    ctx.st.done = true
    ctx.ev.returned = true
  }
}

function needsV7(ctx: Ctx): void {
  if (ctx.core === 'm0plus') fault(ctx, `${ctx.ins.op}() is a Thumb-2 instruction, and the Pico's Cortex-M0+ doesn't have it. Pick Pico 2 as the chip to step through it.`)
}

/** Execute one instruction in place. Returns its cycle count. */
function exec(ctx: Ctx): number {
  const { st, core, ins } = ctx
  const a = ins.args
  const op = ins.op
  const r = st.r
  const L = loadCycles(core)
  const S = storeCycles(core)
  const imm = (i: number): number => a[i].value ?? 0
  const isReg = (i: number): boolean => a[i]?.kind === 'reg'
  const rd = (): number => regNo(ctx, 0)

  const b = BRANCH.exec(op)
  if (b) {
    const go = conditionHolds(st, b[1])
    ctx.ev.taken = go
    if (go) {
      jump(ctx, a[0]?.name)
      return 2
    }
    return 1
  }

  switch (op) {
    case 'mov':
      if (isReg(1)) {
        r[rd()] = r[regNo(ctx, 1)]
        if (rd() === 15) branchTo(ctx, r[15])
      } else {
        r[rd()] = u32(imm(1))
        setNZ(st, r[rd()])
      }
      return 1
    case 'movw':
      needsV7(ctx)
      r[rd()] = imm(1) & 0xffff
      return 1
    case 'movt':
      needsV7(ctx)
      r[rd()] = u32((r[rd()] & 0xffff) | ((imm(1) & 0xffff) << 16))
      return 1
    case 'movwt':
      needsV7(ctx)
      r[rd()] = u32(imm(1))
      return 2
    case 'add':
    case 'sub': {
      const sub = op === 'sub'
      let x: number, y: number
      if (a.length === 2) {
        x = r[rd()]
        y = isReg(1) ? reg(ctx, 1) : imm(1)
      } else {
        x = reg(ctx, 1)
        y = isReg(2) ? reg(ctx, 2) : imm(2)
      }
      r[rd()] = sub ? subFlags(st, x, y) : addFlags(st, x, y)
      return 1
    }
    case 'cmp':
      subFlags(st, reg(ctx, 0), isReg(1) ? reg(ctx, 1) : imm(1))
      return 1
    case 'cmn':
      addFlags(st, reg(ctx, 0), reg(ctx, 1))
      return 1
    case 'tst':
      setNZ(st, reg(ctx, 0) & reg(ctx, 1))
      return 1
    case 'and_':
    case 'orr':
    case 'eor':
    case 'bic': {
      const x = r[rd()]
      const y = reg(ctx, 1)
      const v = op === 'and_' ? x & y : op === 'orr' ? x | y : op === 'eor' ? x ^ y : x & ~y
      r[rd()] = u32(v)
      setNZ(st, v)
      return 1
    }
    case 'mvn':
      r[rd()] = u32(~reg(ctx, 1))
      setNZ(st, r[rd()])
      return 1
    case 'neg':
      r[rd()] = subFlags(st, 0, reg(ctx, 1))
      return 1
    case 'mul': {
      const v = u32(Math.imul(r[rd()], reg(ctx, 1)))
      r[rd()] = v
      setNZ(st, v)
      return 1
    }
    case 'adc':
      r[rd()] = addFlags(st, r[rd()], reg(ctx, 1), st.c ? 1 : 0)
      return 1
    case 'sbc':
      r[rd()] = addFlags(st, r[rd()], u32(~reg(ctx, 1)), st.c ? 1 : 0)
      return 1
    case 'lsl':
    case 'lsr':
    case 'asr':
    case 'ror': {
      let x: number, n: number
      if (a.length === 3) {
        x = reg(ctx, 1)
        n = imm(2) & 31
        // An immediate lsr/asr of 0 is encoded as a shift by 32.
        if (n === 0 && (op === 'lsr' || op === 'asr')) n = 32
      } else {
        x = r[rd()]
        n = reg(ctx, 1) & 0xff
      }
      let v = x
      if (n > 0) {
        if (op === 'lsl') {
          st.c = n <= 32 ? ((x >>> (32 - n)) & 1) === 1 : false
          v = n >= 32 ? 0 : x << n
        } else if (op === 'lsr') {
          st.c = n <= 32 ? ((x >>> (n - 1)) & 1) === 1 : false
          v = n >= 32 ? 0 : x >>> n
        } else if (op === 'asr') {
          const k = Math.min(n, 32)
          st.c = ((s32(x) >> Math.min(k - 1, 31)) & 1) === 1
          v = s32(x) >> Math.min(k, 31)
        } else {
          const k = n & 31
          v = k ? (x >>> k) | (x << (32 - k)) : x
          st.c = (v & 0x80000000) !== 0
        }
      }
      r[rd()] = u32(v)
      setNZ(st, v)
      return 1
    }
    case 'clz':
      needsV7(ctx)
      r[rd()] = Math.clz32(reg(ctx, 1))
      return 1
    case 'rbit': {
      needsV7(ctx)
      let x = reg(ctx, 1)
      let v = 0
      for (let i = 0; i < 32; i++) {
        v = (v << 1) | (x & 1)
        x >>>= 1
      }
      r[rd()] = u32(v)
      return 1
    }
    case 'sdiv':
    case 'udiv': {
      needsV7(ctx)
      const x = reg(ctx, 1)
      const y = reg(ctx, 2)
      let q = 0
      if (y !== 0) q = op === 'udiv' ? Math.floor(x / y) : Math.trunc(s32(x) / s32(y))
      r[rd()] = u32(q)
      // 2 to 11 cycles: it stops early once the quotient's bits are done.
      const bits = 32 - Math.clz32(Math.abs(q))
      return Math.min(11, 2 + Math.ceil(bits / 4))
    }
    case 'ldr':
    case 'ldrh':
    case 'ldrb':
    case 'ldrex': {
      if (op === 'ldrex') needsV7(ctx)
      const size = op === 'ldrh' ? 2 : op === 'ldrb' ? 1 : 4
      const ad = a[1]
      r[rd()] = access(ctx, r[ad.reg!] + (ad.value ?? 0), size, false)
      return L
    }
    case 'str':
    case 'strh':
    case 'strb': {
      const size = op === 'strh' ? 2 : op === 'strb' ? 1 : 4
      const ad = a[1]
      access(ctx, r[ad.reg!] + (ad.value ?? 0), size, true, r[rd()])
      return S
    }
    case 'strex': {
      needsV7(ctx)
      const ad = a[2]
      access(ctx, r[ad.reg!] + (ad.value ?? 0), 4, true, reg(ctx, 1))
      r[rd()] = 0
      return 2
    }
    case 'push': {
      const regs = a[0]?.regs ?? []
      if (regs.some((x) => x > 7 && x !== 14) && core === 'm0plus') {
        fault(ctx, "The Pico's Cortex-M0+ can only push r0 to r7 and lr. Copy a high register into a low one first.")
      }
      let sp = r[13] - 4 * regs.length
      r[13] = u32(sp)
      for (const x of regs) {
        access(ctx, sp, 4, true, r[x])
        sp += 4
      }
      return 1 + regs.length
    }
    case 'pop': {
      const regs = a[0]?.regs ?? []
      let sp = r[13]
      let toPc: number | null = null
      for (const x of regs) {
        const v = access(ctx, sp, 4, false)
        if (x === 15) toPc = v
        else r[x] = v
        sp += 4
      }
      r[13] = u32(sp)
      if (toPc !== null) {
        branchTo(ctx, toPc)
        return 3 + regs.length
      }
      return 1 + regs.length
    }
    case 'b':
      jump(ctx, a[0]?.name)
      return 2
    case 'bl':
      r[14] = codeAddress(st.pc)
      jump(ctx, a[0]?.name)
      return core === 'm0plus' ? 3 : 2
    case 'bx':
      branchTo(ctx, reg(ctx, 0))
      return 2
    case 'nop':
    case 'cpsid':
    case 'cpsie':
      return 1
    case 'wfi':
      return 2
    case 'mrs':
      needsV7(ctx)
      r[rd()] = 0
      return 1
    case 'it':
    case 'ite':
    case 'itt':
    case 'itee':
    case 'itet':
    case 'itte':
    case 'ittt':
    case 'iteee':
    case 'iteet':
    case 'itete':
    case 'itett':
    case 'ittee':
    case 'ittet':
    case 'ittte':
    case 'itttt': {
      needsV7(ctx)
      const cc = a[0]?.name ?? ''
      const inverse: Record<string, string> = { eq: 'ne', ne: 'eq', cs: 'cc', cc: 'cs', hs: 'lo', lo: 'hs', mi: 'pl', pl: 'mi', vs: 'vc', vc: 'vs', hi: 'ls', ls: 'hi', ge: 'lt', lt: 'ge', gt: 'le', le: 'gt' }
      st.it = op.slice(1).split('').map((t) => (t === 't' ? cc : inverse[cc] ?? cc))
      return 1
    }
    case 'data':
      fault(ctx, `Runs into data(): numbers kept in the code, not instructions. Put a return (bx(lr)) or a branch before it.`)
  }

  // Floats (Pico 2 only).
  if (op.startsWith('v')) {
    if (core === 'm0plus') fault(ctx, `Float instructions need a chip with a floating-point unit, and the Pico's Cortex-M0+ has none. Pick Pico 2 as the chip.`)
    const s = st.s
    const fr = (i: number): number => bitsToFloat(s[a[i].reg!])
    const set = (i: number, x: number): void => {
      s[a[i].reg!] = floatToBits(x)
    }
    switch (op) {
      case 'vadd': set(0, fr(1) + fr(2)); return 1
      case 'vsub': set(0, fr(1) - fr(2)); return 1
      case 'vmul': set(0, fr(1) * fr(2)); return 1
      case 'vdiv': set(0, fr(1) / fr(2)); return 14
      case 'vneg': set(0, -fr(1)); return 1
      case 'vsqrt': set(0, Math.sqrt(fr(1))); return 14
      case 'vcvt_f32_s32': set(0, s32(s[a[1].reg!])); return 1
      case 'vcvt_s32_f32': {
        const x = fr(1)
        s[a[0].reg!] = u32(Number.isNaN(x) ? 0 : Math.max(-0x80000000, Math.min(0x7fffffff, Math.trunc(x))))
        return 1
      }
      case 'vmov':
        if (a[0].kind === 'reg') r[a[0].reg!] = s[a[1].reg!]
        else s[a[0].reg!] = r[a[1].reg!]
        return 1
      case 'vcmp': {
        const x = fr(0)
        const y = fr(1)
        if (Number.isNaN(x) || Number.isNaN(y)) Object.assign(st, { fn: false, fz: false, fc: true, fv: true })
        else Object.assign(st, { fn: x < y, fz: x === y, fc: x >= y, fv: false })
        return 1
      }
      case 'vmrs':
        if (a[0]?.name === 'APSR_nzcv') Object.assign(st, { n: st.fn, z: st.fz, c: st.fc, v: st.fv })
        else if (a[0]?.kind === 'reg') r[a[0].reg!] = u32((st.fn ? 1 << 31 : 0) | (st.fz ? 1 << 30 : 0) | (st.fc ? 1 << 29 : 0) | (st.fv ? 1 << 28 : 0))
        return 1
      case 'vldr':
        s[a[0].reg!] = access(ctx, r[a[1].reg!] + (a[1].value ?? 0), 4, false)
        return 2
      case 'vstr':
        access(ctx, r[a[1].reg!] + (a[1].value ?? 0), 4, true, s[a[0].reg!])
        return 2
    }
  }
  fault(ctx, `The workbench doesn't know how to run ${op}() yet.`)
}

/**
 * Run one instruction. Returns the state after it and what happened; the state
 * passed in is left as it was (history stays cheap: memory is copied only
 * when written).
 */
export function step(prog: ThumbProgram, core: ThumbCore, before: ThumbState): { state: ThumbState; event: ThumbStepEvent | null } {
  if (before.done || before.fault) return { state: before, event: null }
  const st = cloneState(before)
  return { state: st, event: stepInPlace(prog, core, st, new Set()) }
}

function stepInPlace(prog: ThumbProgram, core: ThumbCore, st: ThumbState, copied: Set<ThumbRegion>): ThumbStepEvent | null {
  if (st.done || st.fault) return null
  if (st.pc >= prog.instrs.length) {
    // Falling off the end returns r0 to Python, as MicroPython's epilogue does.
    st.done = true
    return { index: prog.instrs.length, cycles: 0, returned: true }
  }
  const index = st.pc
  const ins = prog.instrs[index]
  const ev: ThumbStepEvent = { index, cycles: 0 }
  const ctx: Ctx = { prog, core, st, ins, ev, copied }
  st.pc = index + 1
  if (st.it.length) {
    const cc = st.it.shift()!
    if (!conditionHolds(st, cc)) {
      ev.skipped = true
      ev.cycles = 1
      st.cycle += 1
      st.steps++
      return ev
    }
  }
  try {
    ev.cycles = exec(ctx)
  } catch (e) {
    if (!(e instanceof Fault)) throw e
    st.pc = index
    st.fault = e.fault
    ev.cycles = 0
    return ev
  }
  st.cycle += ev.cycles
  st.steps++
  if (!st.done && st.pc >= prog.instrs.length) {
    st.done = true
    ev.returned = true
  }
  return ev
}

/** What r0 means to Python, by the function's return annotation. */
export function returnValue(prog: ThumbProgram, st: ThumbState): number | boolean {
  const r0 = st.r[0]
  if (prog.returns === 'uint' || prog.returns === 'object') return r0
  if (prog.returns === 'bool') return r0 !== 0
  return s32(r0)
}

export interface ThumbRunResult {
  state: ThumbState
  /** Set when it returned. */
  value?: number | boolean
}

/** Run to the end with no history (the virtual board's Run). */
export function runToEnd(prog: ThumbProgram, core: ThumbCore, args: readonly ThumbArg[], limit = STEP_LIMIT): ThumbRunResult {
  const st = initialState(args)
  // Mutate in place: nothing keeps the old states.
  const copied = new Set<ThumbRegion>(st.regions)
  while (!st.done && !st.fault) {
    stepInPlace(prog, core, st, copied)
    if (st.steps >= limit && !st.done && !st.fault) {
      const ins = prog.instrs[st.pc]
      st.fault = {
        line: ins?.line ?? prog.defLine,
        message: `Still running after ${limit.toLocaleString('en-GB')} instructions, so it looks like a loop that never ends. On a real board it would freeze until a reset. Check the loop's counter and its branch.`
      }
    }
  }
  return { state: st, value: st.done ? returnValue(prog, st) : undefined }
}
