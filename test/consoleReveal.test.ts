import { describe, expect, it, vi } from 'vitest'
import {
  announceRunStart,
  isProgramText,
  shouldRevealConsole
} from '../src/renderer/src/lib/console-reveal'

describe('the console opens on the program’s first words', () => {
  it('counts what the program prints', () => {
    expect(isProgramText('hello\r\n')).toBe(true)
    expect(isProgramText('>>> 42\r\n')).toBe(true)
    expect(isProgramText('Traceback (most recent call last):\r\n')).toBe(true)
    expect(isProgramText('\x1b[32mok then\x1b[0m')).toBe(true)
    expect(isProgramText('[1, 2, 3]\r\n')).toBe(true)
  })

  it('ignores the REPL talking to itself', () => {
    expect(isProgramText('')).toBe(false)
    expect(isProgramText('\r\n')).toBe(false)
    expect(isProgramText('>>> ')).toBe(false)
    expect(isProgramText('... ')).toBe(false)
    expect(isProgramText('MPY: soft reboot\r\n')).toBe(false)
    expect(isProgramText('MicroPython v1.24.1 on 2024-11-29; Raspberry Pi Pico W with RP2040\r\n')).toBe(false)
    expect(isProgramText('Type "help()" for more information.\r\n>>> ')).toBe(false)
    expect(isProgramText('\r\n[stopped — simulator restarted]\r\n')).toBe(false)
    expect(isProgramText('\x1b[2K\r>>> ')).toBe(false)
  })

  it('opens once per Run, after a Run, and only from folded', () => {
    const base = { ranThisSession: true, revealedThisRun: false, sheetFolded: true }
    expect(shouldRevealConsole(base)).toBe(true)
    expect(shouldRevealConsole({ ...base, ranThisSession: false })).toBe(false)
    expect(shouldRevealConsole({ ...base, revealedThisRun: true })).toBe(false)
    expect(shouldRevealConsole({ ...base, sheetFolded: false })).toBe(false)
  })

  it('a Run that feeds an instrument opens the sheet without printing', () => {
    const seen: unknown[] = []
    const win = { dispatchEvent: (e: CustomEvent) => seen.push(e.detail) }
    vi.stubGlobal('window', win)
    vi.stubGlobal(
      'CustomEvent',
      class {
        detail: unknown
        constructor(_: string, init?: { detail?: unknown }) {
          this.detail = init?.detail
        }
      }
    )
    announceRunStart('import instruments as inst\nwhile True:\n    inst.plot(1)\n')
    expect(seen).toEqual([{ instruments: true }])
    announceRunStart('print("hello")\n')
    expect(seen).toHaveLength(1)
    vi.unstubAllGlobals()
  })
})
