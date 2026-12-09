import { describe, expect, it } from 'vitest'
import { readPioFile } from '../src/shared/pio/assemble'
import { put, step } from '../src/shared/pio/emulator'
import { setupMachine } from '../src/shared/pio/setup'
import {
  currentLine,
  formatFreq,
  formatTime,
  ghostText,
  parsePutValue,
  stallAction,
  toVcd
} from '../src/renderer/src/components/pio-workbench-logic'

const SRC = `import rp2
from machine import Pin
@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def b():
    pull()
    set(pins, 1) [2]
    set(pins, 0)
sm = rp2.StateMachine(0, b, freq=1000, set_base=Pin(15))
for c in "Hi":
    sm.put(ord(c))
`

describe('PIO workbench helpers (#1484)', () => {
  const f = readPioFile(SRC)
  const prog = f.programs[0]
  const m = setupMachine(prog, f.machines.b)

  it('offers the next value the file puts when pull() waits, and never a dead end', () => {
    const s = step(m.config, m.initial).state
    expect(stallAction(s, f.puts.b, 0)).toEqual({ kind: 'put', value: 72, label: 'Put "H" (0x48)' })
    expect(stallAction(s, f.puts.b, 1)?.label).toBe('Put "i" (0x69)')
    // Nothing in the file: still something to press.
    expect(stallAction(s, [], 0)?.kind).toBe('put')
    expect(stallAction(m.initial, f.puts.b, 0)).toBeNull()
  })

  it('follows the line holding its delay, then the next one', () => {
    let s = put(m.config, m.initial, 1)!
    s = step(m.config, s).state // pull
    s = step(m.config, s).state // set pins 1 [2]
    expect(s.delayLeft).toBe(2)
    expect(currentLine(s, prog)).toBe(6)
    expect(ghostText(s, m, 0)).toBe('← GP15 = 1 · X = 0 · 2 delay cycles left')
    s = step(m.config, step(m.config, s).state).state
    expect(currentLine(s, prog)).toBe(7)
  })

  it('formats times and frequencies', () => {
    expect(formatTime(37, 921600)).toBe('40.1 µs')
    expect(formatTime(8, 921600)).toBe('8.68 µs')
    expect(formatTime(0, 1000)).toBe('0 µs')
    expect(formatTime(2000, 1000)).toBe('2.00 s')
    expect(formatFreq(921600)).toBe('921.6 kHz')
    expect(formatFreq(8_000_000)).toBe('8 MHz')
    expect(formatFreq(115200)).toBe('115.2 kHz')
  })

  it('reads what people type in the Put field', () => {
    expect(parsePutValue('72')).toBe(72)
    expect(parsePutValue('0x48')).toBe(72)
    expect(parsePutValue('0b1001000')).toBe(72)
    expect(parsePutValue('"H"')).toBe(72)
    expect(parsePutValue('H')).toBe(72)
    expect(parsePutValue('')).toBeNull()
    expect(parsePutValue('hello')).toBeNull()
  })

  it('exports the timing as VCD with only the changes', () => {
    let s = put(m.config, m.initial, 1)!
    const hist = [s]
    for (let i = 0; i < 6; i++) {
      s = step(m.config, s).state
      hist.push(s)
    }
    const vcd = toVcd(hist, m, hist.map(() => 0), 'b')
    expect(vcd).toMatch(/\$timescale 1000000 ns \$end/)
    expect(vcd).toMatch(/\$var wire 1 ! GP15 \$end/)
    expect(vcd).toMatch(/#2\n1!/)
  })
})
