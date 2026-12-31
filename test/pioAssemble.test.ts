import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { readPioFile, programAtLine } from '../src/shared/pio/assemble'

const UART = `import rp2
from machine import Pin

@rp2.asm_pio(sideset_init=rp2.PIO.OUT_HIGH,
             out_init=rp2.PIO.OUT_HIGH,
             out_shiftdir=rp2.PIO.SHIFT_RIGHT)
def uart_tx():
    pull()                      # wait for a byte
    set(x, 7)  .side(0)  [7]    # start bit
    label("bitloop")
    out(pins, 1)         [6]    # one data bit
    jmp(x_dec, "bitloop")
    nop()      .side(1)  [6]    # stop bit

sm = rp2.StateMachine(0, uart_tx, freq=8 * 115200,
                      sideset_base=Pin(0), out_base=Pin(0))
sm.active(1)
sm.put(ord("H"))
`

const BLINK = `import rp2
from machine import Pin

@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    wrap_target()
    set(pins, 1)   [31]
    nop()          [31]
    set(pins, 0)   [31]
    nop()          [31]
    wrap()

sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin("LED"))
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
`

const hex = (ws: number[]): string[] => ws.map((w) => w.toString(16).padStart(4, '0'))

describe('PIO program reader (#1483)', () => {
  it('assembles the UART transmitter to the same words as MicroPython', () => {
    const f = readPioFile(UART)
    expect(f.programs).toHaveLength(1)
    const p = f.programs[0]
    expect(p.error).toBeNull()
    expect(p.name).toBe('uart_tx')
    // Side-set is optional here (pull() has none), so it takes 2 bits.
    expect(p.sidesetCount).toBe(2)
    expect(p.sidesetOpt).toBe(true)
    expect(hex(p.instructions.map((i) => i.word))).toEqual(['80a0', 'f727', '6601', '0042', 'be42'])
    expect(p.instructions.map((i) => i.line)).toEqual([8, 9, 11, 12, 13])
    expect(p.instructions[1].text).toBe('set(x, 7) .side(0) [7]')
    expect(p.wrapTarget).toBe(0)
    expect(p.wrap).toBe(4)
    expect(p.options.outShiftdir).toBe(1)
    expect(p.options.outInit).toEqual([3])
  })

  it('reads the StateMachine call and the values the file puts', () => {
    const f = readPioFile(UART)
    expect(f.machines.uart_tx).toMatchObject({ line: 15, variable: 'sm', id: 0, freq: 921600, outBase: 0, sidesetBase: 0 })
    expect(f.puts.uart_tx).toEqual([{ value: 0x48, line: 18 }])
  })

  it('assembles blink with wrap and delays, and keeps "LED" as a pin name', () => {
    const f = readPioFile(BLINK)
    const p = f.programs[0]
    expect(hex(p.instructions.map((i) => i.word))).toEqual(['ff01', 'bf42', 'ff00', 'bf42'])
    expect(p.wrapTarget).toBe(0)
    expect(p.wrap).toBe(3)
    expect(f.machines.blink.setBase).toBe('LED')
    expect(f.machines.blink.freq).toBe(2000)
  })

  it('assembles WS2812 with constants inside the body', () => {
    const p = readPioFile(WS2812).programs[0]
    expect(p.error).toBeNull()
    expect(hex(p.instructions.map((i) => i.word))).toEqual(['6221', '1123', '1400', 'a442'])
    expect(p.options).toMatchObject({ autopull: true, pullThresh: 24, outShiftdir: 0 })
    expect(p.sidesetOpt).toBe(false)
  })

  it('handles every instruction form', () => {
    const src = `@asm_pio(in_shiftdir=PIO.SHIFT_RIGHT)
def all():
    label("top")
    wait(1, gpio, 2)
    wait(0, pin, 1)
    wait(1, irq, rel(1))
    in_(pins, 8)
    in_(x, 32)
    out(exec, 16)
    out(pc, 5)
    push(iffull, noblock)
    pull(ifempty)
    push()
    mov(y, invert(x))
    mov(x, reverse(osr))
    mov(exec, x)
    irq(0)
    irq(block, 1)
    irq(clear, 2)
    set(pindirs, 0b11)
    jmp(pin, "top")
    jmp(not_osre, "top")
    jmp(5)
`
    const p = readPioFile(src).programs[0]
    expect(p.error).toBeNull()
    expect(hex(p.instructions.map((i) => i.word))).toEqual([
      '2082', // wait(1, gpio, 2)
      '2021', // wait(0, pin, 1)
      '20d1', // wait(1, irq, rel(1))
      '4008', // in_(pins, 8)
      '4020', // in_(x, 32)
      '60f0', // out(exec, 16)
      '60a5', // out(pc, 5)
      '8040', // push(iffull, noblock)
      '80e0', // pull(ifempty) (blocking)
      '8020', // push()
      'a049', // mov(y, invert(x))
      'a037', // mov(x, reverse(osr))
      'a081', // mov(exec, x)
      'c000', // irq(0)
      'c021', // irq(block, 1)
      'c042', // irq(clear, 2)
      'e083', // set(pindirs, 3)
      '00c0', // jmp(pin, "top")
      '00e0', // jmp(not_osre, "top")
      '0005' // jmp(5)
    ])
  })

  it('reports what it will not guess, with the line', () => {
    const loop = readPioFile(`@rp2.asm_pio()
def p():
    for i in range(3):
        nop()
`).programs[0]
    expect(loop.error?.line).toBe(3)
    expect(loop.error?.message).toMatch(/loops/)
    const unknown = readPioFile(`@rp2.asm_pio()
def p():
    set(x, COUNT)
`).programs[0]
    expect(unknown.error).toMatchObject({ line: 3 })
    expect(unknown.error?.message).toMatch(/COUNT/)
    const label = readPioFile(`@rp2.asm_pio()
def p():
    jmp("nowhere")
`).programs[0]
    expect(label.error?.message).toMatch(/nowhere/)
    const delay = readPioFile(`@rp2.asm_pio(sideset_init=(PIO.OUT_LOW,) * 2)
def p():
    nop() .side(1) [9]
`).programs[0]
    expect(delay.error?.message).toMatch(/at most 7/)
  })

  it('uses module-level constants, and finds the program at a line', () => {
    const f = readPioFile(`COUNT = 5
@rp2.asm_pio()
def p():
    set(x, COUNT)
`)
    expect(f.programs[0].instructions[0].word).toBe(0xe025)
    expect(programAtLine(f, 4)?.name).toBe('p')
    expect(programAtLine(f, 1)).toBeNull()
  })

  it('refuses a program longer than 32 instructions', () => {
    const body = Array.from({ length: 33 }, () => '    nop()').join('\n')
    const p = readPioFile(`@rp2.asm_pio()\ndef big():\n${body}\n`).programs[0]
    expect(p.error?.message).toMatch(/32/)
  })
})

describe('the bundled PIO examples (#1486)', () => {
  const read = (n: string): string =>
    readFileSync(join(__dirname, '../src/renderer/src/examples', n), 'utf8')
  it.each(['pio_blink.py', 'pio_square_wave.py', 'pio_neopixel.py', 'pio_uart_tx.py'])('%s assembles with a StateMachine', (n) => {
    const f = readPioFile(read(n))
    expect(f.programs).toHaveLength(1)
    expect(f.programs[0].error).toBeNull()
    expect(f.machines[f.programs[0].name]?.freq).toBeGreaterThan(0)
  })
  it('reads the characters a loop puts, and shifted puts', () => {
    expect(readPioFile(read('pio_uart_tx.py')).puts.uart_tx.map((p) => String.fromCharCode(p.value)).join('')).toBe(
      'Hello from PIO\r\n'
    )
    expect(readPioFile(read('pio_neopixel.py')).puts.ws2812[0].value).toBe(0x00ff0000)
  })
})

describe('options newer firmware adds', () => {
  it('reads origin= (MicroPython 1.30) and builds the same words', () => {
    const placed = BLINK.replace('set_init=rp2.PIO.OUT_LOW', 'set_init=rp2.PIO.OUT_LOW, origin=0')
    const [a] = readPioFile(BLINK).programs
    const [b] = readPioFile(placed).programs
    expect(b.error).toBeFalsy()
    expect(b.instructions.map((i) => i.word)).toEqual(a.instructions.map((i) => i.word))
    expect(b.instructions.length).toBe(4)
  })
})
