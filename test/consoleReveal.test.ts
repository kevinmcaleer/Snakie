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

  it('shows the output when a lesson hides the console on a small screen', () => {
    const up = { ranThisSession: true, revealedThisRun: false, sheetFolded: false }
    expect(shouldRevealConsole({ ...up, onLessonTab: true })).toBe(true)
    expect(shouldRevealConsole({ ...up, onLessonTab: false })).toBe(false)
    // Still once per Run: reading the lesson again mid-run is left alone.
    expect(shouldRevealConsole({ ...up, onLessonTab: true, revealedThisRun: true })).toBe(false)
  })

  it('every Run opens the sheet, on the instruments when that is all it uses', () => {
    const seen: unknown[] = []
    vi.stubGlobal('window', { dispatchEvent: (e: CustomEvent) => seen.push(e.detail) })
    vi.stubGlobal(
      'CustomEvent',
      class {
        detail: unknown
        constructor(_: string, init?: { detail?: unknown }) {
          this.detail = init?.detail
        }
      }
    )
    const plot = 'import instruments as inst\nwhile True:\n    inst.plot(1)\n'
    announceRunStart(plot)
    announceRunStart('x = 1\n')
    announceRunStart(plot + '    print("hi")\n')
    expect(seen).toEqual([{ instruments: true }, { instruments: false }, { instruments: false }])
    vi.unstubAllGlobals()
  })
})
