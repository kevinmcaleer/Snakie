/**
 * PLAIN WORDS FOR EVERY STEP (epic #1480, #1484).
 * =============================================================================
 *
 * The workbench says what each clock cycle did in one sentence, for everyone
 * (Kev's pick: always on). Also a disassembler back to MicroPython's own
 * spelling, for instructions that come from `exec` and have no source line.
 */
import { delaySide, readPins, type PioConfig, type PioState, type StallReason, type StepEvent } from './emulator'

const JMP_COND = ['', 'not_x', 'x_dec', 'not_y', 'y_dec', 'x_not_y', 'pin', 'not_osre']
const IN_SRC = ['pins', 'x', 'y', 'null', '?', '?', 'isr', 'osr']
const OUT_DEST = ['pins', 'x', 'y', 'null', 'pindirs', 'pc', 'isr', 'exec']
const MOV_DEST = ['pins', 'x', 'y', '?', 'exec', 'pc', 'isr', 'osr']
const MOV_SRC = ['pins', 'x', 'y', 'null', '?', 'status', 'isr', 'osr']
const SET_DEST = ['pins', 'x', 'y', '?', 'pindirs', '?', '?', '?']

/** `word` back to MicroPython's `@rp2.asm_pio` spelling. */
export function disassemble(word: number, cfg?: PioConfig, labels?: Record<number, string>): string {
  const op = word >> 13
  const a = word & 0xff
  let t: string
  switch (op) {
    case 0: {
      const cond = (a >> 5) & 7
      const addr = a & 0x1f
      const target = labels?.[addr] ? `"${labels[addr]}"` : String(addr)
      t = cond ? `jmp(${JMP_COND[cond]}, ${target})` : `jmp(${target})`
      break
    }
    case 1: {
      const src = (a >> 5) & 3
      const idx = a & 0x1f
      const s = ['gpio', 'pin', 'irq', 'jmppin'][src]
      t = `wait(${(a >> 7) & 1}, ${s}, ${src === 2 && idx & 0x10 ? `rel(${idx & 7})` : idx})`
      break
    }
    case 2:
      t = `in_(${IN_SRC[(a >> 5) & 7]}, ${a & 0x1f || 32})`
      break
    case 3:
      t = `out(${OUT_DEST[(a >> 5) & 7]}, ${a & 0x1f || 32})`
      break
    case 4: {
      const pull = (a >> 7) & 1
      const ifF = (a >> 6) & 1
      const block = (a >> 5) & 1
      const parts: string[] = []
      if (ifF) parts.push(pull ? 'ifempty' : 'iffull')
      if (!block) parts.push('noblock')
      t = `${pull ? 'pull' : 'push'}(${parts.join(', ')})`
      break
    }
    case 5: {
      const dest = (a >> 5) & 7
      const opn = (a >> 3) & 3
      const src = a & 7
      if (dest === 2 && src === 2 && opn === 0) t = 'nop()'
      else {
        const s = MOV_SRC[src]
        t = `mov(${MOV_DEST[dest]}, ${opn === 1 ? `invert(${s})` : opn === 2 ? `reverse(${s})` : s})`
      }
      break
    }
    case 6: {
      const clr = (a >> 6) & 1
      const wait = (a >> 5) & 1
      const idx = a & 0x1f
      const i = idx & 0x10 ? `rel(${idx & 7})` : String(idx & 7)
      t = clr ? `irq(clear, ${i})` : wait ? `irq(block, ${i})` : `irq(${i})`
      break
    }
    default:
      t = `set(${SET_DEST[(a >> 5) & 7]}, ${a & 0x1f})`
  }
  if (cfg) {
    const { delay, side } = delaySide(cfg, word)
    if (side !== null) t += ` .side(${side})`
    if (delay) t += ` [${delay}]`
  } else if ((word >> 8) & 0x1f) t += ` [${(word >> 8) & 0x1f}]`
  return t
}

const hex = (v: number): string => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(2, '0')

/** A value as people read it: small ones in decimal, bigger ones in hex too. */
export function showValue(v: number): string {
  v >>>= 0
  return v < 10 ? String(v) : `${v} (${hex(v)})`
}

/** "GP0", or "GP2–GP5". */
export function pinRange(base: number, count: number): string {
  if (count <= 1) return `GP${base & 31}`
  return `GP${base & 31}–GP${(base + count - 1) & 31}`
}

function levels(v: number, count: number): string {
  if (count <= 1) return v & 1 ? 'high' : 'low'
  return '0b' + (v & ((1 << count) - 1)).toString(2).padStart(count, '0')
}

/** Why it's stalled, and what to do about it. */
export function stallSentence(r: StallReason, cfg: PioConfig): string {
  switch (r.kind) {
    case 'tx-empty':
      return 'Waiting: the TX FIFO is empty, so pull() has nothing to take. Put a value in to carry on.'
    case 'autopull':
      return `Waiting: the OSR is used up and autopull found the TX FIFO empty. Put a value in to carry on.`
    case 'rx-full':
      return `Waiting: the RX FIFO is full (${cfg.fifoJoin === 2 ? 8 : 4} words), so push() can't add another. Take a value out to carry on.`
    case 'autopush':
      return 'Waiting: the ISR is full and autopush found the RX FIFO full. Take a value out to carry on.'
    case 'wait-gpio':
      return `Waiting for GP${r.gpio} to go ${r.level ? 'high' : 'low'}. Tap the pin to change it.`
    case 'wait-irq':
      return `Waiting for IRQ flag ${r.flag} to be ${r.level ? 'set' : 'clear'}. Set it from the panel (another state machine or your code would).`
    case 'irq-wait':
      return `Raised IRQ flag ${r.flag} and waiting for it to be cleared. Clear it from the panel (your code would, with sm.irq or PIO.irq).`
  }
}

/**
 * One sentence for what this cycle did. `before`/`after` are the states either
 * side of the step; `external` the outside pin levels.
 */
export function explainStep(
  ev: StepEvent,
  before: PioState,
  after: PioState,
  cfg: PioConfig,
  labels: Record<number, string> = {},
  external = 0
): string {
  if (ev.kind === 'stall') return after.stall ? stallSentence(after.stall, cfg) : 'Waiting.'
  if (ev.kind === 'delay') {
    const total = delaySide(cfg, ev.word).delay
    const done = total - after.delayLeft
    return after.delayLeft
      ? `Holding still: delay cycle ${done} of ${total}, ${after.delayLeft} to go.`
      : `Holding still: the last of ${total} delay cycle${total === 1 ? '' : 's'}.`
  }
  const w = ev.word
  const op = w >> 13
  const a = w & 0xff
  let t = ''
  switch (op) {
    case 0: {
      const cond = (a >> 5) & 7
      const addr = a & 0x1f
      const where = labels[addr] ? `"${labels[addr]}"` : `instruction ${addr}`
      const yes = ev.jumped
      switch (cond) {
        case 0:
          t = `Jumped to ${where}.`
          break
        case 1:
          t = yes ? `X is 0, so it jumped to ${where}.` : `X is ${showValue(before.x)}, not 0, so it carried on.`
          break
        case 2:
          t = yes
            ? `X was ${showValue(before.x)}, not 0, so it jumped to ${where}. X is now ${showValue(after.x)}.`
            : `X was 0, so it carried on (X wraps round to ${showValue(after.x)}).`
          break
        case 3:
          t = yes ? `Y is 0, so it jumped to ${where}.` : `Y is ${showValue(before.y)}, not 0, so it carried on.`
          break
        case 4:
          t = yes
            ? `Y was ${showValue(before.y)}, not 0, so it jumped to ${where}. Y is now ${showValue(after.y)}.`
            : `Y was 0, so it carried on (Y wraps round to ${showValue(after.y)}).`
          break
        case 5:
          t = yes ? `X and Y differ, so it jumped to ${where}.` : 'X equals Y, so it carried on.'
          break
        case 6:
          t = `GP${cfg.jmpPin} is ${yes ? 'high, so it jumped to ' + where : 'low, so it carried on'}.`
          break
        case 7:
          t = yes
            ? `The OSR still has bits to send, so it jumped to ${where}.`
            : 'The OSR is used up, so it carried on.'
          break
      }
      break
    }
    case 1: {
      const src = (a >> 5) & 3
      if (src === 2) {
        t = (a >> 7) & 1
          ? 'The IRQ flag it waited for is set, so it clears it and carries on.'
          : 'The IRQ flag is clear, as it waited for, so it carries on.'
      }
      else {
        const gpio = src === 0 ? a & 0x1f : (cfg.inBase + (a & 0x1f)) & 31
        t = `GP${gpio} is ${(readPins(after, external) >>> gpio) & 1 ? 'high' : 'low'}, as it waited for, so it carries on.`
      }
      break
    }
    case 2: {
      const n = a & 0x1f || 32
      const src = IN_SRC[(a >> 5) & 7]
      const from = src === 'pins' ? pinRange(cfg.inBase, n) : src === 'null' ? 'zeros' : src.toUpperCase()
      t = `Shifted ${n} bit${n === 1 ? '' : 's'} from ${from} (${showValue(ev.value ?? 0)}) into the ISR.`
      t += ev.autoPushed
        ? ' That filled it, so autopush moved it to the RX FIFO.'
        : ` ${after.isrCount} of ${cfg.pushThresh || 32} bits filled.`
      break
    }
    case 3: {
      const n = a & 0x1f || 32
      const dest = OUT_DEST[(a >> 5) & 7]
      const v = ev.value ?? 0
      const pre = ev.autoPulled ? 'Autopull refilled the OSR from the TX FIFO, then sent ' : 'Sent '
      const what = n === 1 ? `1 bit (a ${v & 1})` : `${n} bits (${showValue(v)})`
      if (dest === 'pins') t = `${pre}${what} from the OSR to ${pinRange(cfg.outBase, Math.min(n, cfg.outCount || n))}.`
      else if (dest === 'pindirs') t = `${pre}${what} from the OSR to the pin directions.`
      else if (dest === 'pc') t = `${pre}${what} from the OSR to the program counter: jumping to ${v & 31}.`
      else if (dest === 'exec') t = `${pre}${what} from the OSR to run as the next instruction.`
      else if (dest === 'null') t = `${pre}${what} from the OSR into nowhere (thrown away).`
      else t = `${pre}${what} from the OSR into ${dest.toUpperCase()}.`
      t += ` ${after.osrCount} of ${cfg.pullThresh || 32} bits used.`
      break
    }
    case 4: {
      const pull = (a >> 7) & 1
      if (ev.skipped) t = pull ? 'The OSR still has bits, so pull(ifempty) did nothing.' : "The ISR isn't full yet, so push(iffull) did nothing."
      else if (pull) {
        t = ev.copiedX
          ? `The TX FIFO is empty, so this non-blocking pull copied X (${showValue(after.osr)}) into the OSR.`
          : `Took ${showValue(after.osr)} from the TX FIFO into the OSR.`
      } else {
        t = before.rx.length === after.rx.length
          ? `The RX FIFO is full, so ${showValue(ev.value ?? 0)} was dropped. The ISR is cleared.`
          : `Pushed ${showValue(ev.value ?? 0)} from the ISR into the RX FIFO.`
      }
      break
    }
    case 5: {
      const dest = (a >> 5) & 7
      const opn = (a >> 3) & 3
      const src = a & 7
      if (dest === 2 && src === 2 && opn === 0) {
        t = 'Did nothing for a cycle (nop).'
        break
      }
      const s = MOV_SRC[src] === 'pins' ? 'the pins' : MOV_SRC[src].toUpperCase()
      const how = opn === 1 ? `the opposite of ${s}` : opn === 2 ? `${s} back to front` : s
      const d = MOV_DEST[dest]
      if (d === 'pins') t = `Copied ${how} to ${pinRange(cfg.outBase, cfg.outCount)}.`
      else if (d === 'exec') t = `Copied ${how} in, to run as the next instruction.`
      else if (d === 'pc') t = `Copied ${how} to the program counter: jumping to ${(ev.value ?? 0) & 31}.`
      else t = `Copied ${how} into ${d.toUpperCase()}: now ${showValue(ev.value ?? 0)}.`
      break
    }
    case 6: {
      const clr = (a >> 6) & 1
      const flags = after.irq
      t = clr ? 'Cleared an IRQ flag.' : `Raised an IRQ flag (flags now ${flags.toString(2).padStart(8, '0')}).`
      break
    }
    default: {
      const dest = SET_DEST[(a >> 5) & 7]
      const v = a & 0x1f
      if (dest === 'pins') t = `Set ${pinRange(cfg.setBase, cfg.setCount)} ${levels(v, cfg.setCount)}.`
      else if (dest === 'pindirs') t = `Made ${pinRange(cfg.setBase, cfg.setCount)} ${cfg.setCount <= 1 ? (v & 1 ? 'an output' : 'an input') : 'outputs/inputs: ' + levels(v, cfg.setCount)}.`
      else t = `${dest.toUpperCase()} is now ${v}.`
    }
  }
  if (ev.sideApplied) {
    const { side } = delaySide(cfg, w)
    const n = cfg.sidesetCount - (cfg.sidesetOpt ? 1 : 0)
    t += ` Side-set: ${pinRange(cfg.sidesetBase, n)} ${cfg.sidePindir ? 'direction ' : ''}${levels(side ?? 0, n)}.`
  }
  const { delay } = delaySide(cfg, w)
  if (delay) t += ` Then ${delay} delay cycle${delay === 1 ? '' : 's'}.`
  return t
}
