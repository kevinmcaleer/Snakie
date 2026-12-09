/**
 * PIO EMULATOR CORE (epic #1480, #1482).
 * =============================================================================
 *
 * One RP2040 PIO state machine, one clock cycle per `step()`. State is a plain
 * immutable object: `step` returns a new one, so the workbench can keep every
 * cycle, rewind to any of them and draw the timing diagram from the history.
 *
 * It runs the assembled 16-bit words (the same thing the hardware runs), so
 * `exec`, `out(exec, …)` and `mov(exec, …)` work, and the program reader's
 * output can be checked against words dumped from a real Pico.
 *
 * Modelled: all nine instructions and their variants; side-set (optional and
 * pindirs), delay, wrap; autopush and autopull with thresholds; shift
 * directions; joined FIFOs; blocking and non-blocking push/pull; IRQ flags
 * (set, clear, wait, `rel`); `wait` on GPIO, mapped pin and IRQ; the JMP pin;
 * stalls, with the reason.
 *
 * NOT modelled (honest limits, see #1487 and the epic):
 *   - other state machines in the block (one machine; IRQ flags it waits on can
 *     be set from the panel instead);
 *   - RP2350-only encodings (reported as unsupported) and the RP2350's extra pins;
 *   - autopull's background refill: the OSR refills when an `out` needs it
 *     (the hardware refills a cycle earlier when the FIFO already has data, which
 *     only shows if you read `!OSRE` straight after an `out`);
 *   - `mov(…, status)` beyond its reset setting (all zeros);
 *   - pin input synchronisers (2 cycles of input delay on real hardware),
 *     clock dividers with fractions (one step = one state machine clock);
 *   - electrical behaviour: a pin reads what it drives, or what you set.
 */

export interface PioConfig {
  program: readonly number[]
  wrapBottom: number
  wrapTop: number
  /** Side-set bits including the enable bit when optional. */
  sidesetCount: number
  sidesetOpt: boolean
  sidePindir: boolean
  inShiftRight: boolean
  outShiftRight: boolean
  autopush: boolean
  autopull: boolean
  /** 1..32 (MicroPython passes 32 for the default; 0 also means 32). */
  pushThresh: number
  pullThresh: number
  /** 0 none, 1 join TX (8-deep TX, no RX), 2 join RX. */
  fifoJoin: number
  outBase: number
  outCount: number
  setBase: number
  setCount: number
  sidesetBase: number
  inBase: number
  jmpPin: number
  /** The state machine number, for `irq(rel(n))`. */
  smId: number
}

export type StallReason =
  | { kind: 'tx-empty' }
  | { kind: 'rx-full' }
  | { kind: 'wait-gpio'; gpio: number; level: number }
  | { kind: 'wait-irq'; flag: number; level: number }
  | { kind: 'irq-wait'; flag: number }
  | { kind: 'autopull'; }
  | { kind: 'autopush' }

export interface PioState {
  cycle: number
  pc: number
  x: number
  y: number
  isr: number
  isrCount: number
  osr: number
  /** 32 = empty (the reset state, so the first `out` with autopull refills). */
  osrCount: number
  tx: readonly number[]
  rx: readonly number[]
  /** Delay cycles still to wait after the last instruction. */
  delayLeft: number
  /** Why the instruction at `pc` is waiting, or null. */
  stall: StallReason | null
  /** Pin levels this machine drives (bit n = GPIO n). */
  pinOut: number
  /** Pin directions this machine set (1 = output). */
  pinDir: number
  /** The 8 IRQ flags of the block. */
  irq: number
  /** An instruction from `out(exec)`/`mov(exec)`/`sm.exec()` to run next. */
  execNext: number | null
  /** The address of the instruction that ran last (for the listing). */
  lastPc: number | null
}

/** What one step did, for the explanation line. */
export interface StepEvent {
  kind: 'ran' | 'delay' | 'stall'
  /** The instruction word involved, and its address (null for an exec'd one). */
  word: number
  pc: number | null
  /** For `ran`: the jump was taken / an OUT or IN moved this value. */
  jumped?: boolean
  value?: number
  /** True when a side-set value was applied this cycle. */
  sideApplied?: boolean
  /** IN/OUT auto push/pull happened. */
  autoPushed?: boolean
  autoPulled?: boolean
  /** A non-blocking pull on an empty FIFO copied X. */
  copiedX?: boolean
  /** An `iffull`/`ifempty` push/pull that did nothing. */
  skipped?: boolean
}

export interface StepResult {
  state: PioState
  event: StepEvent
}

const U32 = (v: number): number => v >>> 0
const mask = (n: number): number => (n >= 32 ? 0xffffffff : ((1 << n) >>> 0) - 1)

export function fifoDepth(cfg: PioConfig): { tx: number; rx: number } {
  if (cfg.fifoJoin === 1) return { tx: 8, rx: 0 }
  if (cfg.fifoJoin === 2) return { tx: 0, rx: 8 }
  return { tx: 4, rx: 4 }
}

const thresh = (t: number): number => (t <= 0 || t > 32 ? 32 : t)

/** The pins mask for `count` pins from `base`, wrapping at 32. */
export function pinMask(base: number, count: number): number {
  let m = 0
  for (let i = 0; i < count; i++) m |= 1 << ((base + i) & 31)
  return U32(m)
}

/** Write the low `count` bits of `value` to pins from `base`. */
function writePins(word: number, base: number, count: number, value: number): number {
  let out = word
  for (let i = 0; i < count; i++) {
    const bit = 1 << ((base + i) & 31)
    out = (value >> i) & 1 ? out | bit : out & ~bit
  }
  return U32(out)
}

/** The reset state, with pin directions and levels from the `*_init` settings. */
export function initialState(pinOut = 0, pinDir = 0): PioState {
  return {
    cycle: 0,
    pc: 0,
    x: 0,
    y: 0,
    isr: 0,
    isrCount: 0,
    osr: 0,
    osrCount: 32,
    tx: [],
    rx: [],
    delayLeft: 0,
    stall: null,
    pinOut: U32(pinOut),
    pinDir: U32(pinDir),
    irq: 0,
    execNext: null,
    lastPc: null
  }
}

/** What a pin reads: what the machine drives if it's an output, else the outside world. */
export function readPins(s: PioState, external: number): number {
  return U32((s.pinOut & s.pinDir) | (external & ~s.pinDir))
}

function nextPc(cfg: PioConfig, pc: number): number {
  if (pc === cfg.wrapTop) return cfg.wrapBottom
  return (pc + 1) & 31
}

/** Delay and side-set from an instruction's 5-bit field. */
export function delaySide(cfg: PioConfig, word: number): { delay: number; side: number | null } {
  const field = (word >> 8) & 0x1f
  const n = cfg.sidesetCount
  if (!n) return { delay: field, side: null }
  const delay = field & mask(5 - n)
  const bits = field >> (5 - n)
  if (cfg.sidesetOpt) {
    const enabled = (bits >> (n - 1)) & 1
    return { delay, side: enabled ? bits & mask(n - 1) : null }
  }
  return { delay, side: bits }
}

function sidePinCount(cfg: PioConfig): number {
  return cfg.sidesetCount - (cfg.sidesetOpt ? 1 : 0)
}

function bitReverse(v: number): number {
  let r = 0
  for (let i = 0; i < 32; i++) r = (r << 1) | ((v >>> i) & 1)
  return U32(r)
}

/** True if this word uses an RP2350-only encoding. */
export function isRp2350Only(word: number): boolean {
  const op = word >> 13
  if (op === 1 && ((word >> 5) & 3) === 3) return true // wait jmppin
  if (op === 4 && (word & 0x10)) return true // mov rx fifo
  if (op === 5 && ((word >> 5) & 7) === 3) return true // mov pindirs
  if (op === 6 && (word & 0x18)) return true // irq prev/next
  return false
}

/**
 * Advance one state machine clock cycle.
 * `external` is what the outside world drives on each GPIO (bit n = GPIO n).
 */
export function step(cfg: PioConfig, s0: PioState, external = 0): StepResult {
  const s: PioState = { ...s0, cycle: s0.cycle + 1 }
  // Delay cycles after an instruction: nothing else happens.
  if (s0.delayLeft > 0) {
    s.delayLeft = s0.delayLeft - 1
    const word = s0.lastPc !== null ? cfg.program[s0.lastPc] ?? 0 : 0
    return { state: s, event: { kind: 'delay', word, pc: s0.lastPc } }
  }
  const fromExec = s0.execNext !== null
  const word = fromExec ? s0.execNext! : cfg.program[s0.pc] ?? 0
  const pc: number | null = fromExec ? null : s0.pc
  s.execNext = null
  const op = word >> 13
  const { delay, side } = delaySide(cfg, word)
  const ev: StepEvent = { kind: 'ran', word, pc }
  // Side-set happens on the instruction's first cycle, even if it then stalls.
  if (side !== null) {
    const n = sidePinCount(cfg)
    if (cfg.sidePindir) s.pinDir = writePins(s.pinDir, cfg.sidesetBase, n, side)
    else {
      s.pinOut = writePins(s.pinOut, cfg.sidesetBase, n, side)
      // A side-set pin is an output once it's driven (the init sets the direction).
    }
    ev.sideApplied = true
  }
  const pins = (): number => readPins(s, external)
  const depth = fifoDepth(cfg)
  let jumpTo: number | null = null
  const stall = (reason: StallReason): StepResult => {
    s.stall = reason
    if (fromExec) s.execNext = word // an exec'd instruction that stalls is retried
    s.lastPc = pc
    return { state: s, event: { ...ev, kind: 'stall' } }
  }
  const a = word & 0xff
  switch (op) {
    case 0: {
      // JMP
      const cond = (a >> 5) & 7
      let take = false
      switch (cond) {
        case 0:
          take = true
          break
        case 1:
          take = s.x === 0
          break
        case 2:
          take = s.x !== 0
          s.x = U32(s.x - 1)
          break
        case 3:
          take = s.y === 0
          break
        case 4:
          take = s.y !== 0
          s.y = U32(s.y - 1)
          break
        case 5:
          take = s.x !== s.y
          break
        case 6:
          take = ((pins() >>> (cfg.jmpPin & 31)) & 1) === 1
          break
        case 7:
          take = s.osrCount < thresh(cfg.pullThresh)
          break
      }
      ev.jumped = take
      if (take) jumpTo = a & 0x1f
      break
    }
    case 1: {
      // WAIT
      const pol = (a >> 7) & 1
      const src = (a >> 5) & 3
      const index = a & 0x1f
      if (src === 0 || src === 1) {
        const gpio = src === 0 ? index : (cfg.inBase + index) & 31
        if (((pins() >>> gpio) & 1) !== pol) return stall({ kind: 'wait-gpio', gpio, level: pol })
      } else if (src === 2) {
        const flag = irqIndex(index, cfg.smId)
        if (((s.irq >> flag) & 1) !== pol) return stall({ kind: 'wait-irq', flag, level: pol })
        if (pol === 1) s.irq &= ~(1 << flag)
      }
      break
    }
    case 2: {
      // IN
      const src = (a >> 5) & 7
      const n = a & 0x1f || 32
      const pt = thresh(cfg.pushThresh)
      if (cfg.autopush && s.isrCount + n >= pt && s.rx.length >= depth.rx) {
        return stall({ kind: 'autopush' })
      }
      let data = 0
      if (src === 0) data = U32(pins() >>> (cfg.inBase & 31) | (cfg.inBase ? pins() << (32 - cfg.inBase) : 0))
      else if (src === 1) data = s.x
      else if (src === 2) data = s.y
      else if (src === 6) data = s.isr
      else if (src === 7) data = s.osr
      data = U32(data & mask(n))
      ev.value = data
      if (cfg.inShiftRight) s.isr = n === 32 ? data : U32((s.isr >>> n) | (data << (32 - n)))
      else s.isr = n === 32 ? data : U32((s.isr << n) | data)
      s.isrCount = Math.min(32, s.isrCount + n)
      if (cfg.autopush && s.isrCount >= pt) {
        s.rx = [...s.rx, s.isr]
        s.isr = 0
        s.isrCount = 0
        ev.autoPushed = true
      }
      break
    }
    case 3: {
      // OUT
      const dest = (a >> 5) & 7
      const n = a & 0x1f || 32
      const pt = thresh(cfg.pullThresh)
      if (cfg.autopull && s.osrCount >= pt) {
        if (!s.tx.length) return stall({ kind: 'autopull' })
        s.osr = s.tx[0]
        s.tx = s.tx.slice(1)
        s.osrCount = 0
        ev.autoPulled = true
      }
      let data: number
      if (cfg.outShiftRight) {
        data = U32(s.osr & mask(n))
        s.osr = n === 32 ? 0 : U32(s.osr >>> n)
      } else {
        data = n === 32 ? s.osr : U32(s.osr >>> (32 - n))
        s.osr = n === 32 ? 0 : U32(s.osr << n)
      }
      s.osrCount = Math.min(32, s.osrCount + n)
      ev.value = data
      switch (dest) {
        case 0:
          s.pinOut = writePins(s.pinOut, cfg.outBase, cfg.outCount, data)
          break
        case 1:
          s.x = data
          break
        case 2:
          s.y = data
          break
        case 4:
          s.pinDir = writePins(s.pinDir, cfg.outBase, cfg.outCount, data)
          break
        case 5:
          jumpTo = data & 0x1f
          break
        case 6:
          s.isr = data
          s.isrCount = n
          break
        case 7:
          s.execNext = data & 0xffff
          break
      }
      break
    }
    case 4: {
      const isPull = (a >> 7) & 1
      const ifFlag = (a >> 6) & 1
      const block = (a >> 5) & 1
      if (!isPull) {
        if (ifFlag && s.isrCount < thresh(cfg.pushThresh)) {
          ev.skipped = true
          break
        }
        if (s.rx.length >= depth.rx) {
          if (block) return stall({ kind: 'rx-full' })
        } else s.rx = [...s.rx, s.isr]
        ev.value = s.isr
        s.isr = 0
        s.isrCount = 0
      } else {
        if (ifFlag && s.osrCount < thresh(cfg.pullThresh)) {
          ev.skipped = true
          break
        }
        if (!s.tx.length) {
          if (block) return stall({ kind: 'tx-empty' })
          s.osr = s.x
          ev.copiedX = true
        } else {
          s.osr = s.tx[0]
          s.tx = s.tx.slice(1)
        }
        ev.value = s.osr
        s.osrCount = 0
      }
      break
    }
    case 5: {
      // MOV
      const dest = (a >> 5) & 7
      const opn = (a >> 3) & 3
      const src = a & 7
      let v = 0
      if (src === 0) v = pins() >>> (cfg.inBase & 31) | (cfg.inBase ? pins() << (32 - cfg.inBase) : 0)
      else if (src === 1) v = s.x
      else if (src === 2) v = s.y
      else if (src === 5) v = 0 // status, reset setting
      else if (src === 6) v = s.isr
      else if (src === 7) v = s.osr
      v = U32(v)
      if (opn === 1) v = U32(~v)
      else if (opn === 2) v = bitReverse(v)
      ev.value = v
      switch (dest) {
        case 0:
          s.pinOut = writePins(s.pinOut, cfg.outBase, cfg.outCount, v)
          break
        case 1:
          s.x = v
          break
        case 2:
          s.y = v
          break
        case 4:
          s.execNext = v & 0xffff
          break
        case 5:
          jumpTo = v & 0x1f
          break
        case 6:
          s.isr = v
          s.isrCount = 0
          break
        case 7:
          s.osr = v
          s.osrCount = 0
          break
      }
      break
    }
    case 6: {
      // IRQ
      const clr = (a >> 6) & 1
      const wait = (a >> 5) & 1
      const flag = irqIndex(a & 0x1f, cfg.smId)
      if (s0.stall?.kind === 'irq-wait') {
        // Still waiting for the flag we raised to be cleared.
        if ((s.irq >> flag) & 1) return stall({ kind: 'irq-wait', flag })
        break
      }
      if (clr) s.irq &= ~(1 << flag)
      else {
        s.irq |= 1 << flag
        if (wait) return stall({ kind: 'irq-wait', flag })
      }
      break
    }
    case 7: {
      // SET
      const dest = (a >> 5) & 7
      const v = a & 0x1f
      ev.value = v
      if (dest === 0) s.pinOut = writePins(s.pinOut, cfg.setBase, cfg.setCount, v)
      else if (dest === 1) s.x = v
      else if (dest === 2) s.y = v
      else if (dest === 4) s.pinDir = writePins(s.pinDir, cfg.setBase, cfg.setCount, v)
      break
    }
  }
  s.stall = null
  s.lastPc = pc
  s.delayLeft = delay
  if (fromExec) {
    // An exec'd instruction doesn't move the PC unless it jumps.
    if (jumpTo !== null) s.pc = jumpTo
  } else if (jumpTo !== null) s.pc = jumpTo
  else s.pc = nextPc(cfg, s0.pc)
  // `out(exec)`/`mov(exec)` skip the delay of the exec'ing instruction (datasheet 3.4.5.2).
  if (s.execNext !== null) s.delayLeft = 0
  return { state: s, event: ev }
}

/** `irq(rel(n))`: the low two bits add the state machine number. */
function irqIndex(index: number, smId: number): number {
  if (index & 0x10) return (index & 4) | (((index & 3) + smId) & 3)
  return index & 7
}

/** Put a word in the TX FIFO, if there is room. */
export function put(cfg: PioConfig, s: PioState, value: number): PioState | null {
  if (s.tx.length >= fifoDepth(cfg).tx) return null
  return { ...s, tx: [...s.tx, U32(value)] }
}

/** Take the oldest word from the RX FIFO. */
export function get(s: PioState): { state: PioState; value: number } | null {
  if (!s.rx.length) return null
  return { state: { ...s, rx: s.rx.slice(1) }, value: s.rx[0] }
}

/** Set or clear an IRQ flag from outside (stands in for the CPU or another machine). */
export function setIrq(s: PioState, flag: number, on: boolean): PioState {
  return { ...s, irq: on ? s.irq | (1 << flag) : s.irq & ~(1 << flag) }
}
