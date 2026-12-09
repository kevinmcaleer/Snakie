import { describe, expect, it } from 'vitest'
import { readPioFile } from '../src/shared/pio/assemble'
import { setupMachine } from '../src/shared/pio/setup'
import { get, put, setIrq, step, type PioConfig, type PioState } from '../src/shared/pio/emulator'
import { disassemble, explainStep } from '../src/shared/pio/explain'

function load(src: string, name?: string): { cfg: PioConfig; s: PioState; freq: number; assumed: string[] } {
  const f = readPioFile(src)
  const p = name ? f.programs.find((x) => x.name === name)! : f.programs[0]
  if (p.error) throw new Error(p.error.message)
  const m = setupMachine(p, f.machines[p.name])
  return { cfg: m.config, s: m.initial, freq: m.freq, assumed: m.assumed }
}

function run(cfg: PioConfig, s: PioState, n: number, ext = 0): { s: PioState; trace: PioState[] } {
  const trace: PioState[] = []
  for (let i = 0; i < n; i++) {
    s = step(cfg, s, ext).state
    trace.push(s)
  }
  return { s, trace }
}

const UART = `import rp2
from machine import Pin
@rp2.asm_pio(sideset_init=rp2.PIO.OUT_HIGH, out_init=rp2.PIO.OUT_HIGH, out_shiftdir=rp2.PIO.SHIFT_RIGHT)
def uart_tx():
    pull()
    set(x, 7)  .side(0)  [7]
    label("bitloop")
    out(pins, 1)         [6]
    jmp(x_dec, "bitloop")
    nop()      .side(1)  [6]
sm = rp2.StateMachine(0, uart_tx, freq=8 * 115200, sideset_base=Pin(0), out_base=Pin(0))
`

const WS2812 = `import rp2
@rp2.asm_pio(sideset_init=rp2.PIO.OUT_LOW, out_shiftdir=rp2.PIO.SHIFT_LEFT, autopull=True, pull_thresh=24)
def ws2812():
    T1 = 2
    T2 = 5
    T3 = 3
    wrap_target()
    label("bitloop")
    out(x, 1)               .side(0)    [T3 - 1]
    jmp(not_x, "do_zero")   .side(1)    [T1 - 1]
    jmp("bitloop")          .side(1)    [T2 - 1]
    label("do_zero")
    nop()                   .side(0)    [T2 - 1]
    wrap()
sm = rp2.StateMachine(0, ws2812, freq=8_000_000, sideset_base=Pin(22))
`

describe('PIO emulator core (#1482)', () => {
  it('stalls on pull() with an empty TX FIFO and says why', () => {
    const { cfg, s } = load(UART)
    expect(s.pinOut & 1).toBe(1) // OUT_HIGH idle
    const r = step(cfg, s)
    expect(r.event.kind).toBe('stall')
    expect(r.state.stall).toEqual({ kind: 'tx-empty' })
    expect(r.state.pc).toBe(0)
    expect(explainStep(r.event, s, r.state, cfg)).toMatch(/TX FIFO is empty/)
  })

  it('sends a UART frame cycle by cycle: start, 8 bits LSB first, stop', () => {
    const { cfg, s: s0, freq } = load(UART)
    expect(freq).toBe(921600)
    const s = put(cfg, s0, 0x48)!
    const { trace } = run(cfg, s, 90)
    const pin = trace.map((t) => t.pinOut & 1)
    expect(pin[0]).toBe(1) // cycle 1: pull
    expect(pin.slice(1, 9)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]) // start bit, 8 cycles
    for (let b = 0; b < 8; b++) {
      const bit = (0x48 >> b) & 1
      expect(pin.slice(9 + 8 * b, 17 + 8 * b)).toEqual(Array(8).fill(bit))
    }
    expect(pin.slice(73, 81)).toEqual(Array(8).fill(1)) // stop bit
    // Back on pull(), waiting for the next byte.
    expect(trace[85].pc).toBe(0)
    expect(trace[85].stall?.kind).toBe('tx-empty')
  })

  it('counts X down in jmp(x_dec) and explains it', () => {
    const { cfg, s: s0 } = load(UART)
    let s = put(cfg, s0, 0x48)!
    s = run(cfg, s, 16).s // through bit 0's out and delays
    const before = s
    const r = step(cfg, s) // the jmp
    expect(r.event.jumped).toBe(true)
    expect(before.x).toBe(7)
    expect(r.state.x).toBe(6)
    expect(explainStep(r.event, before, r.state, cfg, { 2: 'bitloop' })).toBe(
      'X was 7, not 0, so it jumped to "bitloop". X is now 6.'
    )
  })

  it('times WS2812 bits: a 1 is high 7 cycles, a 0 is high 2 (T1+T2 / T1)', () => {
    const { cfg, s: s0 } = load(WS2812)
    // GRB 0b1000_0000_… : first bit 1, second 0 (left shift, top 24 of 32).
    let s = put(cfg, s0, 0x80000000)!
    const { trace } = run(cfg, s, 40)
    const p = trace.map((t) => (t.pinOut >> 22) & 1).join('')
    // bit 1: low 3 (out), high 2 (jmp not_x), high 5 (jmp bitloop) -> 3 low, 7 high
    // bit 0: low 3, high 2, low 5 (nop) -> 3 low, 2 high, 5 low
    expect(p.slice(0, 20)).toBe('000' + '1111111' + '000' + '11' + '00000')
    s = trace[39]
    expect(s.osrCount).toBeGreaterThan(0)
  })

  it('autopull refills after 24 bits and stalls when the FIFO is empty', () => {
    const { cfg, s: s0 } = load(WS2812)
    let s = put(cfg, s0, 0)!
    // 24 bits x 10 cycles each
    s = run(cfg, s, 240).s
    const r = step(cfg, s)
    expect(r.state.stall?.kind).toBe('autopull')
    expect(explainStep(r.event, s, r.state, cfg)).toMatch(/autopull/)
  })

  it('in_ with autopush fills the RX FIFO, then push blocks when full', () => {
    const src = `@rp2.asm_pio(in_shiftdir=rp2.PIO.SHIFT_LEFT, autopush=True, push_thresh=8)
def reader():
    in_(pins, 1)
sm = rp2.StateMachine(0, reader, freq=1000, in_base=Pin(3))
`
    const { cfg, s: s0 } = load(src)
    // GP3 high: every bit is 1, every 8 cycles a 0xFF is pushed.
    const { s } = run(cfg, s0, 32, 1 << 3)
    expect(s.rx).toEqual([0xff, 0xff, 0xff, 0xff])
    const r = step(cfg, run(cfg, s, 7, 1 << 3).s, 1 << 3)
    expect(r.state.stall?.kind).toBe('autopush')
    const g = get(r.state)!
    expect(g.value).toBe(0xff)
    expect(step(cfg, g.state, 1 << 3).event.kind).toBe('ran')
  })

  it('waits on a pin, an IRQ flag, and irq(block) until cleared', () => {
    const src = `@rp2.asm_pio()
def w():
    wait(1, gpio, 5)
    wait(1, irq, 2)
    irq(block, 3)
    set(x, 1)
`
    const { cfg, s: s0 } = load(src)
    let r = step(cfg, s0, 0)
    expect(r.state.stall).toEqual({ kind: 'wait-gpio', gpio: 5, level: 1 })
    r = step(cfg, r.state, 1 << 5)
    expect(r.state.pc).toBe(1)
    r = step(cfg, r.state)
    expect(r.state.stall).toEqual({ kind: 'wait-irq', flag: 2, level: 1 })
    r = step(cfg, setIrq(r.state, 2, true))
    expect(r.state.pc).toBe(2)
    expect(r.state.irq & (1 << 2)).toBe(0) // waiting cleared it
    r = step(cfg, r.state)
    expect(r.state.stall).toEqual({ kind: 'irq-wait', flag: 3 })
    expect(r.state.irq & (1 << 3)).not.toBe(0)
    r = step(cfg, r.state)
    expect(r.state.stall?.kind).toBe('irq-wait')
    r = step(cfg, setIrq(r.state, 3, false))
    expect(r.state.pc).toBe(3)
  })

  it('mov, set, non-blocking pull and out(exec)', () => {
    const src = `@rp2.asm_pio()
def m():
    set(x, 21)
    mov(y, invert(x))
    mov(isr, reverse(x))
    pull(noblock)
    out(exec, 16)
    nop()
`
    const { cfg, s: s0 } = load(src)
    let s = run(cfg, s0, 3).s
    expect(s.x).toBe(21)
    expect(s.y).toBe((~21) >>> 0)
    expect(s.isr).toBe(0xa8000000) // 10101 reversed into the top bits
    s = put(cfg, s, 0xe03f)! // set(x, 31) as data, then exec it
    s = step(cfg, s).state // pull
    expect(s.osr).toBe(0xe03f)
    // MicroPython's default shift is LEFT: out(exec, 16) takes the TOP 16 bits (0).
    s = step(cfg, s).state
    expect(s.execNext).toBe(0)
  })

  it('pull(noblock) on an empty FIFO copies X', () => {
    const src = `@rp2.asm_pio(out_shiftdir=rp2.PIO.SHIFT_RIGHT)
def m():
    set(x, 9)
    pull(noblock)
    out(exec, 16)
    jmp(0)
`
    const { cfg, s: s0 } = load(src)
    let s = run(cfg, s0, 2).s
    expect(s.osr).toBe(9)
    // Right shift: out(exec) runs 0x0009 = jmp(9)
    s = step(cfg, s).state
    expect(s.execNext).toBe(9)
    s = step(cfg, s).state
    expect(s.pc).toBe(9)
  })

  it('assumes and says so when there is no StateMachine call', () => {
    const { assumed, freq } = load(`@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def b():
    set(pins, 1)
`)
    expect(freq).toBe(125_000_000)
    expect(assumed.join(' ')).toMatch(/GP0/)
    expect(assumed.join(' ')).toMatch(/125 MHz/)
  })

  it('disassembles back to MicroPython spelling', () => {
    const { cfg } = load(UART)
    expect(disassemble(cfg.program[1], cfg)).toBe('set(x, 7) .side(0) [7]')
    expect(disassemble(cfg.program[3], cfg, { 2: 'bitloop' })).toBe('jmp(x_dec, "bitloop")')
    expect(disassemble(0xa042)).toBe('nop()')
    expect(disassemble(0x80a0)).toBe('pull()')
  })

  it('delay cycles are described with how many are left', () => {
    const { cfg, s: s0 } = load(UART)
    let s = put(cfg, s0, 0x48)!
    s = run(cfg, s, 2).s // pull, set
    const r = step(cfg, s)
    expect(r.event.kind).toBe('delay')
    expect(explainStep(r.event, s, r.state, cfg)).toBe('Holding still: delay cycle 1 of 7, 6 to go.')
  })
})
