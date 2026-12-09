/**
 * From a program the reader found to a state machine the emulator can run
 * (epic #1480): pin bases and counts, shift settings, the initial pin
 * directions and levels MicroPython's `StateMachine(...)` sets from
 * `out_init` / `set_init` / `sideset_init`, and the clock.
 */
import type { PioProgram, PinRef, StateMachineCall } from './assemble'
import { initialState, type PioConfig, type PioState } from './emulator'

/** The Pico's onboard LED. "LED" on a Pico W is on the radio chip, not a GPIO;
 *  the workbench shows it on GP25 like the original Pico. */
export const LED_GPIO = 25

/** RP2040 at its default clock: the fastest a state machine runs. */
export const DEFAULT_FREQ = 125_000_000

export interface MachineSetup {
  config: PioConfig
  initial: PioState
  /** State machine clock in Hz. */
  freq: number
  /** Things the workbench had to assume, in plain words (shown with a way to set them). */
  assumed: string[]
  /** Every GPIO this machine touches, low to high, with what it is for. */
  pins: { gpio: number; roles: string[] }[]
}

export function gpioOf(ref: PinRef | null | undefined): number | null {
  if (ref === null || ref === undefined) return null
  if (typeof ref === 'number') return ref & 31
  const m = /^(?:GP|GPIO)?(\d+)$/i.exec(ref)
  if (m) return Number(m[1]) & 31
  if (/^LED$/i.test(ref)) return LED_GPIO
  return null
}

export interface SetupOverrides {
  freq?: number
  /** Used for every base the file doesn't give. */
  basePin?: number
}

export function setupMachine(
  prog: PioProgram,
  sm: StateMachineCall | undefined,
  over: SetupOverrides = {}
): MachineSetup {
  const o = prog.options
  const assumed: string[] = []
  const fallback = over.basePin ?? 0
  const base = (ref: PinRef | null | undefined, used: boolean, what: string): number => {
    const g = gpioOf(ref)
    if (g !== null) return g
    if (used) assumed.push(`${what} starts at GP${fallback}`)
    return fallback
  }
  const outCount = o.outInit ? o.outInit.length : 0
  const setCount = o.setInit ? o.setInit.length : 0
  const sideCount = prog.sidesetCount - (prog.sidesetOpt ? 1 : 0)
  const words = prog.instructions.map((i) => i.word)
  const usesIn = words.some((w) => w >> 13 === 2 && ((w >> 5) & 7) === 0) ||
    words.some((w) => w >> 13 === 1 && ((w >> 5) & 3) === 1) ||
    words.some((w) => w >> 13 === 5 && (w & 7) === 0)
  const usesOut = outCount > 0 || words.some((w) => w >> 13 === 3 && ((w >> 5) & 7) === 0)
  const usesJmpPin = words.some((w) => w >> 13 === 0 && ((w >> 5) & 7) === 6)
  const config: PioConfig = {
    program: words,
    wrapBottom: prog.wrapTarget,
    wrapTop: prog.wrap,
    sidesetCount: prog.sidesetCount,
    sidesetOpt: prog.sidesetOpt,
    sidePindir: o.sidePindir,
    inShiftRight: o.inShiftdir === 1,
    outShiftRight: o.outShiftdir === 1,
    autopush: o.autopush,
    autopull: o.autopull,
    pushThresh: o.pushThresh,
    pullThresh: o.pullThresh,
    fifoJoin: o.fifoJoin,
    outBase: base(sm?.outBase, usesOut, 'out pins'),
    // MicroPython sets the out count from out_init; with none, out(pins) still
    // reaches one pin if out_base is given.
    outCount: outCount || (usesOut ? 1 : 0),
    setBase: base(sm?.setBase, setCount > 0, 'set pins'),
    setCount,
    sidesetBase: base(sm?.sidesetBase, sideCount > 0, 'side-set pins'),
    inBase: base(sm?.inBase, usesIn, 'in pins'),
    jmpPin: base(sm?.jmpPin, usesJmpPin, 'the jmp pin'),
    smId: (sm?.id ?? 0) & 3
  }
  let freq = over.freq ?? sm?.freq ?? null
  if (!freq) {
    freq = DEFAULT_FREQ
    assumed.push('the clock is 125 MHz')
  }
  // Initial pins: each init entry sets a direction (bit 1) and level (bit 0).
  let pinOut = 0
  let pinDir = 0
  const apply = (init: number[] | null, b: number): void => {
    init?.forEach((v, i) => {
      const bit = 1 << ((b + i) & 31)
      if (v & 2) pinDir |= bit
      if (v & 1) pinOut |= bit
    })
  }
  apply(o.outInit, config.outBase)
  apply(o.setInit, config.setBase)
  apply(o.sidesetInit, config.sidesetBase)
  const roles = new Map<number, string[]>()
  const add = (b: number, n: number, role: string): void => {
    for (let i = 0; i < n; i++) {
      const g = (b + i) & 31
      const list = roles.get(g) ?? []
      if (!list.includes(role)) list.push(role)
      roles.set(g, list)
    }
  }
  add(config.outBase, config.outCount, 'out')
  add(config.setBase, setCount, 'set')
  add(config.sidesetBase, sideCount, 'side-set')
  if (usesIn) add(config.inBase, inPinsUsed(words), 'in')
  if (usesJmpPin) add(config.jmpPin, 1, 'jmp pin')
  for (const w of words) {
    if (w >> 13 === 1 && ((w >> 5) & 3) === 0) add(w & 0x1f, 1, 'wait')
  }
  const pins = [...roles.entries()].sort((a, b) => a[0] - b[0]).map(([gpio, r]) => ({ gpio, roles: r }))
  return {
    config,
    initial: initialState(pinOut >>> 0, pinDir >>> 0),
    freq,
    assumed,
    pins
  }
}

/** How many input pins the program reads: the widest `in_(pins, n)` / `wait(…, pin, i)`. */
function inPinsUsed(words: readonly number[]): number {
  let n = 0
  for (const w of words) {
    const op = w >> 13
    if (op === 2 && ((w >> 5) & 7) === 0) n = Math.max(n, w & 0x1f || 32)
    if (op === 1 && ((w >> 5) & 3) === 1) n = Math.max(n, (w & 0x1f) + 1)
    if (op === 5 && (w & 7) === 0) n = Math.max(n, 1)
  }
  return Math.min(n, 8)
}
