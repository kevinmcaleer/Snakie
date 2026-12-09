import { CONDITION_WORDS } from '../asm-thumb'
import { conditionHolds, describeAddress, bitsToFloat, returnValue, type ThumbState, type ThumbStepEvent } from './emulator'
import type { ThumbProgram } from './program'

/**
 * One plain sentence for every step of the assembler workbench (Kev's pick:
 * explain every step, always on). It says what the instruction did with the
 * actual values, what it cost, and what happens next.
 */

const REG_WORDS: Record<number, string> = { 13: 'sp', 14: 'lr', 15: 'pc' }
export const regName = (n: number): string => REG_WORDS[n] ?? `r${n}`

export function printable(v: number): string | null {
  return v >= 32 && v < 127 ? String.fromCharCode(v) : null
}

/** A value the way a person reads it: 101, -3, 0x20001005 for addresses. */
export function showValue(v: number): string {
  const u = v >>> 0
  if (u >= 0x10000000) return `0x${u.toString(16)}`
  if (u >= 0x80000000) return String(u | 0)
  return String(u)
}

const INVERSE: Record<string, string> = { eq: 'ne', ne: 'eq', cs: 'cc', hs: 'cc', cc: 'cs', lo: 'cs', mi: 'pl', pl: 'mi', vs: 'vc', vc: 'vs', hi: 'ls', ls: 'hi', ge: 'lt', lt: 'ge', gt: 'le', le: 'gt' }

const cyc = (n: number): string => (n === 1 ? 'Takes 1 cycle.' : `Takes ${n} cycles.`)

function lineOfLabel(prog: ThumbProgram, label: string | undefined): number | null {
  const idx = label != null ? prog.labels[label] : undefined
  if (idx === undefined) return null
  return prog.instrs[idx]?.line ?? prog.bodyEnd
}

export function explainStep(prog: ThumbProgram, ev: ThumbStepEvent, before: ThumbState, after: ThumbState): string {
  if (after.fault) return `Stopped: ${after.fault.message}`
  if (ev.index >= prog.instrs.length) return `Done: back to Python, which gets r0 = ${String(returnValue(prog, after))}.`
  const ins = prog.instrs[ev.index]
  const a = ins.args
  const op = ins.op
  const r = (i: number): string => regName(a[i]?.reg ?? 0)
  const val = (n: number, st = after): string => showValue(st.r[n])
  const rd = a[0]?.reg ?? 0
  const done = ev.returned ? ` That's the end: Python gets r0 = ${String(returnValue(prog, after))}.` : ''
  const tail = (s: string): string => `${s} ${cyc(ev.cycles)}${done}`

  if (ev.skipped) return tail(`Skipped: the it() block's condition doesn't hold, so this line does nothing.`)

  const flagWords = (): string => {
    if (after.z) return 'the result is zero, so Z is on'
    if (after.n) return 'the result is negative, so N is on'
    return 'not zero, so Z is off'
  }

  const br = /^b(eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/.exec(op)
  if (br) {
    const words = CONDITION_WORDS[br[1]] ?? br[1]
    const where = lineOfLabel(prog, a[0]?.name)
    if (ev.taken) return tail(`The last result was ${words}, so it jumps to ${a[0]?.name}${where ? ` (line ${where})` : ''}.`)
    const next = prog.instrs[ev.index + 1]
    const opposite = CONDITION_WORDS[INVERSE[br[1]] ?? ''] ?? `not ${words}`
    return tail(`The last result was ${opposite}, so it doesn't jump and carries on${next ? ` to line ${next.line}` : ' to the end'}.`)
  }

  switch (op) {
    case 'mov':
      if (a[1]?.kind === 'reg') return tail(`Copies ${r(1)} (${val(a[1].reg!, before)}) into ${r(0)}.`)
      return tail(`Puts ${a[1]?.value ?? 0} in ${r(0)}.`)
    case 'movw':
      return tail(`Puts ${a[1]?.value ?? 0} in the bottom half of ${r(0)}, clearing the top half.`)
    case 'movt':
      return tail(`Puts ${a[1]?.value ?? 0} in the top half of ${r(0)}: it's now ${val(rd)}.`)
    case 'movwt':
      return tail(`Puts ${val(rd)} in ${r(0)} (a movw and a movt).`)
    case 'add':
    case 'sub': {
      const verb = op === 'add' ? 'Adds' : 'Takes'
      const prep = op === 'add' ? 'to' : 'from'
      let what: string
      let into: string
      if (a.length === 2) {
        what = a[1].kind === 'reg' ? `${r(1)} (${val(a[1].reg!, before)})` : String(a[1].value ?? 0)
        into = r(0)
      } else {
        const y = a[2].kind === 'reg' ? `${r(2)} (${val(a[2].reg!, before)})` : String(a[2].value ?? 0)
        what = y
        into = `${r(1)} (${val(a[1].reg!, before)})`
      }
      const res = a.length === 2 || a[0].reg === a[1].reg ? `${r(0)} is now ${val(rd)}` : `${r(0)} = ${val(rd)}`
      const flags = op === 'sub' ? `, ${flagWords()}` : ''
      return tail(`${verb} ${what} ${prep} ${into}: ${res}${flags}.`)
    }
    case 'cmp':
    case 'cmn': {
      const y = a[1]?.kind === 'reg' ? `${r(1)} (${val(a[1].reg!, before)})` : String(a[1]?.value ?? 0)
      const s = before.r[a[0]?.reg ?? 0] | 0
      const t = a[1]?.kind === 'reg' ? before.r[a[1].reg!] | 0 : (a[1]?.value ?? 0)
      const rel = op === 'cmn' ? '' : s === t ? ': they are equal, so Z is on' : s < t ? `: ${r(0)} is smaller, so N is on` : `: ${r(0)} is bigger`
      return tail(`Compares ${r(0)} (${val(a[0]?.reg ?? 0, before)}) with ${y} and keeps only the flags${rel}.`)
    }
    case 'tst':
      return tail(`Checks which bits ${r(0)} and ${r(1)} share, keeping only the flags: ${after.z ? 'none, so Z is on' : 'some, so Z is off'}.`)
    case 'and_':
    case 'orr':
    case 'eor':
    case 'bic': {
      const verb = { and_: 'Keeps the bits of', orr: 'Sets the bits of', eor: 'Flips the bits of', bic: 'Clears the bits of' }[op]
      const where = { and_: `that are also in ${r(1)}`, orr: `that are in ${r(1)}`, eor: `that are in ${r(1)}`, bic: `that are in ${r(1)}` }[op]
      return tail(`${verb} ${r(0)} ${where}: ${r(0)} is now ${val(rd)} (0x${(after.r[rd] >>> 0).toString(16)}).`)
    }
    case 'mvn':
      return tail(`Flips every bit of ${r(1)} into ${r(0)}: ${val(rd)}.`)
    case 'neg':
      return tail(`${r(0)} = minus ${r(1)} = ${val(rd)}.`)
    case 'mul':
      return tail(`Multiplies ${r(0)} by ${r(1)} (${val(a[1].reg!, before)}): ${r(0)} is now ${val(rd)}.`)
    case 'adc':
    case 'sbc':
      return tail(`${op === 'adc' ? 'Adds' : 'Subtracts'} ${r(1)} with the carry: ${r(0)} is now ${val(rd)}.`)
    case 'lsl':
    case 'lsr':
    case 'asr':
    case 'ror': {
      const n = a.length === 3 ? (a[2].value ?? 0) : before.r[a[1].reg!] & 0xff
      const src = a.length === 3 ? r(1) : r(0)
      const words = { lsl: `Shifts ${src} left by ${n} (times ${2 ** Math.min(n, 31)})`, lsr: `Shifts ${src} right by ${n}, filling with zeros`, asr: `Shifts ${src} right by ${n}, keeping its sign`, ror: `Rotates ${src} right by ${n}` }[op]
      return tail(`${words}: ${r(0)} is now ${val(rd)}.`)
    }
    case 'clz':
      return tail(`${r(1)} starts with ${after.r[rd]} zero bits, so ${r(0)} = ${after.r[rd]}.`)
    case 'rbit':
      return tail(`Reverses the bits of ${r(1)} into ${r(0)}: 0x${(after.r[rd] >>> 0).toString(16)}.`)
    case 'sdiv':
    case 'udiv':
      return tail(`Divides ${r(1)} (${val(a[1].reg!, before)}) by ${r(2)} (${val(a[2].reg!, before)}): ${r(0)} = ${val(rd)}${before.r[a[2].reg!] === 0 ? ' (dividing by zero gives 0 on Arm, no error)' : ''}.`)
    case 'ldr':
    case 'ldrh':
    case 'ldrb':
    case 'ldrex':
    case 'vldr': {
      const acc = ev.access
      const what = op === 'ldrb' ? 'byte' : op === 'ldrh' ? 'half-word' : 'word'
      if (!acc) return tail(`Reads a ${what}.`)
      const where = describeAddress(before, acc.addr)
      const ch = op === 'ldrb' ? printable(acc.value) : null
      const idx = acc.region && acc.region !== 'stack' && acc.offset !== undefined ? `${what} ${acc.offset} of ${acc.region}` : `a ${what} from ${where}`
      const into = op === 'vldr' ? `s${a[0].reg} (${bitsToFloat(acc.value)})` : r(0)
      return tail(`Reads ${idx}${ch ? ` ('${ch}', ${acc.value})` : ` (${acc.value})`} from the address in ${regName(a[1]?.reg ?? 0)} into ${into}.`)
    }
    case 'str':
    case 'strh':
    case 'strb':
    case 'strex':
    case 'vstr': {
      const acc = ev.access
      const what = op === 'strb' ? 'byte' : op === 'strh' ? 'half-word' : 'word'
      if (!acc) return tail(`Writes a ${what}.`)
      const ch = op === 'strb' ? printable(acc.value) : null
      const idx = acc.region && acc.region !== 'stack' && acc.offset !== undefined ? `${what} ${acc.offset} of ${acc.region}` : describeAddress(before, acc.addr)
      return tail(`Writes ${acc.value}${ch ? ` ('${ch}')` : ''} to ${idx}.`)
    }
    case 'push':
      return tail(`Saves ${(a[0]?.regs ?? []).map(regName).join(', ')} on the stack; sp goes down to 0x${(after.r[13] >>> 0).toString(16)}.`)
    case 'pop':
      return tail(`Takes ${(a[0]?.regs ?? []).map(regName).join(', ')} back off the stack.`)
    case 'b': {
      const where = lineOfLabel(prog, a[0]?.name)
      return tail(`Jumps to ${a[0]?.name}${where ? ` (line ${where})` : ''}.`)
    }
    case 'bl': {
      const where = lineOfLabel(prog, a[0]?.name)
      return tail(`Jumps to ${a[0]?.name}${where ? ` (line ${where})` : ''}, keeping the way back in lr.`)
    }
    case 'bx':
      return ev.returned ? tail('Returns to Python.') : tail(`Jumps back to where lr points: line ${prog.instrs[after.pc]?.line ?? prog.bodyEnd}.`)
    case 'nop':
      return tail('Does nothing, on purpose.')
    case 'wfi':
      return tail('On a board this sleeps until an interrupt; here it carries straight on.')
    case 'cpsid':
      return tail('Turns interrupts off, so nothing can stop this code until cpsie.')
    case 'cpsie':
      return tail('Turns interrupts back on.')
    case 'mrs':
      return tail(`Reads a special register into ${r(0)}: 0 here, as in normal Python code.`)
    case 'vmov':
      return a[0]?.kind === 'reg'
        ? tail(`Copies the bits of s${a[1].reg} into ${r(0)}.`)
        : tail(`Copies the bits of ${r(1)} into s${a[0].reg} (as a float, ${bitsToFloat(after.s[a[0].reg!])}).`)
    case 'vcmp':
      return tail(`Compares two floats; vmrs(APSR_nzcv, FPSCR) passes the result to the next branch.`)
    case 'vmrs':
      return tail(`Copies the float compare's flags into the normal ones, for a branch.`)
  }
  if (/^it/.test(op)) return tail(`The next ${op.length - 1} instruction${op.length > 2 ? 's' : ''} only run if the condition holds.`)
  if (op.startsWith('v') && a[0]?.kind === 'freg')
    return tail(`s${a[0].reg} is now ${bitsToFloat(after.s[a[0].reg!])}.`)
  return tail(`Runs ${op}().`)
}

/**
 * Faint text at the end of the line about to run: the values it will use, so
 * you can see what it's about to do before you press Step.
 */
export function ghostFor(prog: ThumbProgram, st: ThumbState): string | null {
  if (st.done || st.fault) return null
  const ins = prog.instrs[st.pc]
  if (!ins) return null
  const bits: string[] = []
  const seen = new Set<number>()
  const show = (n: number, asAddr = false): void => {
    if (seen.has(n)) return
    seen.add(n)
    bits.push(`${regName(n)} = ${asAddr ? describeAddress(st, st.r[n]).replace(/ \+ /g, '+') : showValue(st.r[n])}`)
  }
  const br = /^b(eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/.exec(ins.op)
  if (br) {
    const holds = conditionHolds(st, br[1])
    return `← ${holds ? 'will jump' : "won't jump"} (Z ${st.z ? 'on' : 'off'}${st.n ? ', N on' : ''})`
  }
  const writesFirst = /^(mov|movw|movwt|mvn|neg|clz|rbit|ldr|ldrh|ldrb|ldrex|sdiv|udiv)$/.test(ins.op)
  ins.args.forEach((a, i) => {
    if (a.kind === 'reg' && !(i === 0 && writesFirst && ins.args.length > 1)) show(a.reg!)
    if (a.kind === 'addr') show(a.reg!, true)
    if (a.kind === 'list') a.regs!.forEach((n) => show(n))
  })
  return bits.length ? `← ${bits.slice(0, 3).join(' · ')}` : null
}
