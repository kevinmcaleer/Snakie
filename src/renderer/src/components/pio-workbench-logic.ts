/**
 * The PIO workbench's DOM-free helpers (epic #1480): what the editor shows on
 * the current line, what the green action is while the machine waits, times in
 * human units, and the VCD export of the timing diagram.
 */
import type { PioProgram } from '../../../shared/pio/assemble'
import type { PioState } from '../../../shared/pio/emulator'
import type { MachineSetup } from '../../../shared/pio/setup'
import { readPins } from '../../../shared/pio/emulator'

/** Address -> label name, for "jumped to "bitloop"". */
export function labelsByAddr(prog: PioProgram): Record<number, string> {
  const out: Record<number, string> = {}
  for (const [name, addr] of Object.entries(prog.labels)) if (!(addr in out)) out[addr] = name
  return out
}

/** The instruction the machine is on: the one holding its delay, else the one about to run. */
export function currentIndex(s: PioState): number | null {
  if (s.execNext !== null) return null
  if (s.delayLeft > 0) return s.lastPc
  return s.pc
}

export function currentLine(s: PioState, prog: PioProgram): number | null {
  const i = currentIndex(s)
  return i === null ? null : (prog.instructions[i]?.line ?? null)
}

/** "40.1 µs", "2.5 ms", "1.20 s". */
export function formatTime(cycles: number, freq: number): string {
  const t = cycles / freq
  if (t === 0) return '0 µs'
  if (t < 1e-6) return `${(t * 1e9).toFixed(t < 1e-8 ? 1 : 0)} ns`
  if (t < 1e-3) return `${(t * 1e6).toFixed(t < 1e-5 ? 2 : 1)} µs`
  if (t < 1) return `${(t * 1e3).toFixed(t < 1e-2 ? 2 : 1)} ms`
  return `${t.toFixed(2)} s`
}

/** "921.6 kHz", "8 MHz". */
export function formatFreq(hz: number): string {
  const f = (v: number): string => String(Number(v.toFixed(v < 10 ? 2 : 1)))
  if (hz >= 1e6) return `${f(hz / 1e6)} MHz`
  if (hz >= 1e3) return `${f(hz / 1e3)} kHz`
  return `${f(hz)} Hz`
}

/** The faint text at the end of the current line in the editor. */
export function ghostText(s: PioState, setup: MachineSetup, external: number): string {
  const levels = readPins(s, external)
  const parts: string[] = []
  for (const p of setup.pins.slice(0, 3)) parts.push(`GP${p.gpio} = ${(levels >>> p.gpio) & 1}`)
  parts.push(`X = ${s.x >>> 0}`)
  if (s.delayLeft > 0) parts.push(`${s.delayLeft} delay cycle${s.delayLeft === 1 ? '' : 's'} left`)
  if (s.stall) parts.push('waiting')
  return '← ' + parts.join(' · ')
}

export type StallAction =
  | { kind: 'put'; value: number; label: string }
  | { kind: 'get'; label: string }
  | { kind: 'pin'; gpio: number; level: number; label: string }
  | { kind: 'irq'; flag: number; on: boolean; label: string }

/** A character for a byte, if it is a printable one. */
export function charOf(v: number): string | null {
  if (v === 0x0a) return '\\n'
  if (v === 0x0d) return '\\r'
  if (v >= 0x20 && v < 0x7f) return String.fromCharCode(v)
  return null
}

export function hex(v: number): string {
  return '0x' + (v >>> 0).toString(16).toUpperCase().padStart(2, '0')
}

/**
 * The one green action while the machine is waiting: the next value the file
 * puts, take from the RX FIFO, change the pin, set or clear the flag.
 */
export function stallAction(
  s: PioState,
  puts: readonly { value: number }[],
  putsUsed: number
): StallAction | null {
  const r = s.stall
  if (!r) return null
  switch (r.kind) {
    case 'tx-empty':
    case 'autopull': {
      const next = puts.length ? puts[putsUsed % puts.length].value : null
      if (next === null) return { kind: 'put', value: 0xff, label: 'Put 0xFF' }
      const ch = charOf(next)
      return { kind: 'put', value: next, label: ch ? `Put "${ch}" (${hex(next)})` : `Put ${hex(next)}` }
    }
    case 'rx-full':
    case 'autopush':
      return { kind: 'get', label: 'Take a value' }
    case 'wait-gpio':
      return { kind: 'pin', gpio: r.gpio, level: r.level, label: `Set GP${r.gpio} ${r.level ? 'high' : 'low'}` }
    case 'wait-irq':
      return { kind: 'irq', flag: r.flag, on: r.level === 1, label: `${r.level ? 'Set' : 'Clear'} IRQ ${r.flag}` }
    case 'irq-wait':
      return { kind: 'irq', flag: r.flag, on: false, label: `Clear IRQ ${r.flag}` }
  }
}

/** Parse what someone typed in the Put field: 72, 0x48, 0b1001000, "H" or H. */
export function parsePutValue(text: string): number | null {
  const t = text.trim()
  if (!t) return null
  const q = /^["']?(.)["']?$/.exec(t)
  if (q && !/\d/.test(q[1])) return q[1].charCodeAt(0)
  const n = /^0x[0-9a-f]+$/i.test(t)
    ? parseInt(t.slice(2), 16)
    : /^0b[01]+$/i.test(t)
      ? parseInt(t.slice(2), 2)
      : /^\d+$/.test(t)
        ? Number(t)
        : NaN
  if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) return null
  return n >>> 0
}

/**
 * The timing diagram as a Value Change Dump, for PulseView or GTKWave. One
 * wire per pin the machine uses, plus X and the program counter.
 */
export function toVcd(
  history: readonly PioState[],
  setup: MachineSetup,
  external: readonly number[],
  name: string
): string {
  const ns = Math.max(1, Math.round(1e9 / setup.freq))
  const ids = setup.pins.map((_, i) => String.fromCharCode(33 + i))
  const xId = String.fromCharCode(33 + ids.length)
  const pcId = String.fromCharCode(34 + ids.length)
  const lines = [
    '$date Snakie PIO workbench $end',
    `$timescale ${ns} ns $end`,
    `$scope module ${name.replace(/\W/g, '_')} $end`,
    ...setup.pins.map((p, i) => `$var wire 1 ${ids[i]} GP${p.gpio} $end`),
    `$var reg 32 ${xId} x $end`,
    `$var reg 5 ${pcId} pc $end`,
    '$upscope $end',
    '$enddefinitions $end'
  ]
  let prev: string[] = []
  history.forEach((s, t) => {
    const lv = readPins(s, external[t] ?? 0)
    const now = [
      ...setup.pins.map((p, i) => `${(lv >>> p.gpio) & 1}${ids[i]}`),
      `b${(s.x >>> 0).toString(2)} ${xId}`,
      `b${s.pc.toString(2)} ${pcId}`
    ]
    const changed = now.filter((v, i) => v !== prev[i])
    if (changed.length) lines.push(`#${t}`, ...changed)
    prev = now
  })
  return lines.join('\n') + '\n'
}
