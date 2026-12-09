import { describe, expect, it } from 'vitest'
import { createContext } from '../src/shared/refactor/engine'
import { makeFasterPlan, speedableFunctionAt, asmTemplate } from '../src/shared/make-faster'
import { parsePython } from '../src/shared/refactor/parser'
import type { BoardCapabilities } from '../src/shared/refactor/types'

const SRC = `from machine import Pin

frame = bytearray(8)

def checksum(buf):
    total = 0
    for i in range(len(buf)):
        total = (total + buf[i] * 31) & 0xFFFF
    return total

def crc8(seed, byte):
    crc = seed ^ byte
    for _ in range(8):
        crc = (crc << 1) & 0xFF
    return crc

print(checksum(frame))
`
const PICO: BoardCapabilities = { native: true, viper: true, asm: 'thumb', pio: true, machine: 'RP2350', version: '1.29', memFree: 100000 }
const C3: BoardCapabilities = { native: true, viper: false, asm: null, pio: false, machine: 'ESP32C3', version: '1.29', memFree: 100000 }

function plan(src: string, at: string, target: Parameters<typeof makeFasterPlan>[2]) {
  const ctx = createContext(src)!
  const fn = speedableFunctionAt(ctx, src.indexOf(at))!
  return makeFasterPlan(ctx, fn, target)
}

describe('make faster', () => {
  it('finds the function under the cursor, from the def line or its body', () => {
    const ctx = createContext(SRC)!
    expect(speedableFunctionAt(ctx, SRC.indexOf('def checksum'))?.name).toBe('checksum')
    expect(speedableFunctionAt(ctx, SRC.indexOf('total = 0'))?.name).toBe('checksum')
    expect(speedableFunctionAt(ctx, SRC.indexOf('print('))).toBeNull()
  })

  it('leaves PIO programs to the PIO workbench', () => {
    const src = `import rp2\n@rp2.asm_pio()\ndef blink():\n    set(pins, 1)\n`
    const ctx = createContext(src)!
    expect(speedableFunctionAt(ctx, src.indexOf('set('))).toBeNull()
  })

  it('offers all three rungs on a Pico, recommending native', () => {
    const p = plan(SRC, 'def checksum', { kind: 'board', caps: PICO, name: 'Pico 2 W' })
    expect(p.options.map((o) => o.step)).toEqual(['native', 'viper', 'asm'])
    expect(p.recommended).toBe('native')
    expect(p.options[0].after).toContain('import micropython\n')
    expect(p.options[0].after).toContain('@micropython.native\ndef checksum')
    // checksum indexes a buffer: viper needs a hand.
    expect(p.options[1].after).toBeNull()
    expect(p.options[1].why).toMatch(/whole-number/)
    expect(p.options[2].after).toContain('@micropython.asm_thumb\ndef checksum_asm(r0, r1):')
    expect(p.boardLine).toBe('Your Pico 2 W can run native, viper and Thumb assembler.')
    for (const o of p.options) if (o.after) expect(parsePython(o.after).errors).toEqual([])
  })

  it('converts integer work to viper with hints', () => {
    const p = plan(SRC, 'def crc8', { kind: 'board', caps: PICO, name: 'Pico' })
    expect(p.options[1].after).toContain('@micropython.viper\ndef crc8(seed: int, byte: int) -> int:')
  })

  it('goes from native to viper', () => {
    const src = SRC.replace('def crc8', '@micropython.native\ndef crc8').replace('from machine', 'import micropython\nfrom machine')
    const p = plan(src, 'def crc8', { kind: 'board', caps: PICO, name: 'Pico' })
    expect(p.current).toBe('native')
    expect(p.recommended).toBe('viper')
    const after = p.options[1].after!
    expect(after).toContain('@micropython.viper\ndef crc8(seed: int, byte: int) -> int:')
    expect(after).not.toContain('@micropython.native')
  })

  it('warns, never hides, when the board lacks a rung', () => {
    const p = plan(SRC, 'def crc8', { kind: 'board', caps: C3, name: 'ESP32-C3' })
    const viper = p.options[1]
    expect(viper.support).toBe('no')
    expect(viper.after).not.toBeNull()
    expect(viper.warning).toMatch(/no viper/)
    expect(p.recommended).toBe('native')
  })

  it('with no board, everything is unknown and still applicable', () => {
    const p = plan(SRC, 'def checksum', { kind: 'none' })
    expect(p.options.every((o) => o.support === 'unknown')).toBe(true)
    expect(p.options[0].after).not.toBeNull()
    expect(p.recommended).toBe('native')
  })

  it('says the virtual board cannot run machine code', () => {
    const p = plan(SRC, 'def checksum', { kind: 'virtual' })
    expect(p.options[0].support).toBe('no')
    expect(p.options[0].warning).toMatch(/virtual board/)
  })

  it('templates each assembler', () => {
    expect(asmTemplate('f', 'xtensa', '', '\n')).toContain('@micropython.asm_xtensa')
    expect(asmTemplate('f', 'rv32', '', '\n')).toContain('@micropython.asm_rv32')
  })
})
