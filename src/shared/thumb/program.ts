import {
  checkAsmThumb,
  evalInt,
  findAsmThumbFunctions,
  statementsOn,
  type Arg,
  type AsmFunction,
  type ThumbChip
} from '../asm-thumb'

/**
 * One `@micropython.asm_thumb` function, read into a list of instructions the
 * Arm emulator can step (epic #1471, the assembler workbench).
 *
 * The parsing is the assembler help's (`asm-thumb.ts`), so the workbench and
 * the editor agree about every line: a function with an error the help shows
 * in red is a function the workbench won't start, and it says which line.
 */

export interface ThumbOperand {
  kind: 'reg' | 'freg' | 'int' | 'label' | 'addr' | 'list' | 'special'
  /** Register number (reg, freg; the base of an addr). */
  reg?: number
  /** The number (int; an addr's offset). */
  value?: number
  /** Label or special register name. */
  name?: string
  /** Registers in a `{…}` list. */
  regs?: number[]
}

export interface ThumbInstr {
  /** Op name as written, without a `_n`/`_w` width suffix. */
  op: string
  args: ThumbOperand[]
  /** 1-based source line. */
  line: number
  /** The statement as written. */
  text: string
}

export type ThumbReturn = 'int' | 'uint' | 'bool' | 'object'

export interface ThumbProgram {
  name: string
  defLine: number
  bodyStart: number
  bodyEnd: number
  /** How many arguments it takes (0-4). */
  params: number
  returns: ThumbReturn
  instrs: ThumbInstr[]
  /** Label name → index of the instruction after it (instrs.length = the end). */
  labels: Record<string, number>
  /** The first thing that stops it running, if any. */
  error?: { line: number; message: string }
}

/** `NAME = const(5)` at the top of the file: names the assembler folds in. */
export function readConsts(source: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const m of source.matchAll(/^([A-Za-z_]\w*)\s*=\s*const\s*\((.+)\)\s*(#.*)?$/gm)) {
    let expr = m[2]
    for (const [k, v] of Object.entries(out)) expr = expr.replace(new RegExp(`\\b${k}\\b`, 'g'), String(v))
    const v = evalInt(expr)
    if (v != null) out[m[1]] = v
  }
  return out
}

function operand(a: Arg, consts: Record<string, number>): ThumbOperand | string {
  switch (a.kind) {
    case 'reg':
      return { kind: 'reg', reg: a.reg }
    case 'freg':
      return { kind: 'freg', reg: a.reg }
    case 'int':
      return { kind: 'int', value: a.value }
    case 'name':
      if (a.text in consts) return { kind: 'int', value: consts[a.text] }
      if (/^(APSR_nzcv|FPSCR|IPSR|BASEPRI|i|f)$/.test(a.text)) return { kind: 'special', name: a.text }
      return { kind: 'label', name: a.text }
    case 'addr': {
      const [base, off] = a.parts ?? []
      if (!base || base.kind !== 'reg') return `${a.text} needs a register first, like [r0, 0].`
      let value = 0
      if (off) {
        if (off.kind === 'int') value = off.value!
        else if (off.kind === 'name' && off.text in consts) value = consts[off.text]
        else return `The workbench can't work out the offset ${off.text}.`
      }
      return { kind: 'addr', reg: base.reg, value }
    }
    case 'list': {
      const regs: number[] = []
      for (const p of a.parts ?? []) {
        if (p.kind !== 'reg') return `${p.text} isn't a register.`
        regs.push(p.reg!)
      }
      return { kind: 'list', regs: regs.sort((x, y) => x - y) }
    }
    default:
      return `The workbench can't read ${a.text}.`
  }
}

function returnsOf(defText: string): ThumbReturn {
  const m = /\)\s*->\s*([A-Za-z_]\w*)/.exec(defText)
  const t = m?.[1]
  return t === 'uint' || t === 'bool' || t === 'object' ? t : 'int'
}

/** Read one function (by name, or the first) into a program. */
export function readThumbProgram(source: string, fn: AsmFunction, chip: ThumbChip): ThumbProgram {
  const lines = source.split(/\r?\n/)
  const consts = readConsts(source)
  const prog: ThumbProgram = {
    name: fn.name,
    defLine: fn.defLine,
    bodyStart: fn.bodyStart,
    bodyEnd: fn.bodyEnd,
    params: Math.min(4, fn.params.length),
    returns: returnsOf(lines[fn.defLine - 1] ?? ''),
    instrs: [],
    labels: {}
  }
  // The help's errors first: the board would refuse the file at that line.
  const err = checkAsmThumb(source, { chip })
    .filter((d) => d.severity === 'error' && d.line >= fn.defLine && d.line <= fn.bodyEnd)
    .sort((a, b) => a.line - b.line)[0]
  if (err) {
    prog.error = { line: err.line, message: err.message }
    return prog
  }
  for (let ln = fn.bodyStart; ln <= fn.bodyEnd; ln++) {
    for (const st of statementsOn(lines[ln - 1] ?? '', ln)) {
      if (!st.op) continue
      let op = st.op.name.replace(/_[nw]$/, '')
      if (op === 'and') op = 'and_'
      if (op === 'label') {
        prog.labels[st.args[0]?.text ?? ''] = prog.instrs.length
        continue
      }
      if (op === 'align') continue
      const args: ThumbOperand[] = []
      for (const a of st.args) {
        const o = operand(a, consts)
        if (typeof o === 'string') {
          prog.error = { line: ln, message: o }
          return prog
        }
        args.push(o)
      }
      prog.instrs.push({ op, args, line: ln, text: st.text })
    }
  }
  return prog
}

/** Every asm_thumb function in a file, read. */
export function readThumbFile(source: string, chip: ThumbChip): ThumbProgram[] {
  return findAsmThumbFunctions(source).map((fn) => readThumbProgram(source, fn, chip))
}
