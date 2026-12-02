import { describe, expect, it, beforeEach, vi } from 'vitest'
import { BUILTIN_BOARDS } from '../src/renderer/src/components/board-defs'
import {
  boardLedSpot,
  isBoardLedPin,
  ledGlowOpacity,
  liveLedLevel,
  liveLedOn,
  PHOTO_LED_SPOTS,
  scrollToCentre
} from '../src/renderer/src/components/board-led-live'
import type { PartDefinition } from '../src/shared/part'
import type { BoardDefinition } from '../src/shared/board'
import { SimulatedDevice } from '../src/main/device/SimulatedDevice'
import type { ReplRuntime } from '../src/main/device/MicroPythonRuntime'
import { PIN_WATCH_PY, type PinEvent } from '../src/shared/sim-pins'

const PICO2W = BUILTIN_BOARDS.find((b) => b.id === 'pico2w')!
const ESP32 = BUILTIN_BOARDS.find((b) => b.ledLabel === '2')!
const box = { x: 10, y: 20, w: 100, h: 250 }
const PHOTO_PART = { id: 'pico2w', name: 'Raspberry Pi Pico 2 W' } as unknown as PartDefinition

const ev = (pin: string, value: number, kind: 'p' | 'w' = 'p'): PinEvent => ({ kind, pin, value })

describe("the board's own LED, live (#1362)", () => {
  it('knows the LED by the names a program uses for it', () => {
    expect(isBoardLedPin('LED', PICO2W)).toBe(true)
    expect(isBoardLedPin('"led"', PICO2W)).toBe(true)
    expect(isBoardLedPin('15', PICO2W)).toBe(false)
    // An ESP32 dev kit's LED is GPIO 2.
    expect(isBoardLedPin('2', ESP32)).toBe(true)
    expect(isBoardLedPin('LED', ESP32)).toBe(true)
  })

  it("reads a part's own LED by its GPIO", () => {
    const def = { id: 'xiao', name: 'XIAO' } as BoardDefinition
    const part = {
      id: 'xiao',
      onboardLeds: [{ kind: 'single', gpio: 25, x: 0.5, y: 0.1 }]
    } as unknown as PartDefinition
    expect(isBoardLedPin('25', def, part)).toBe(true)
    expect(isBoardLedPin('GP25', def, part)).toBe(true)
    expect(isBoardLedPin('24', def, part)).toBe(false)
    expect(boardLedSpot(def, part, box)).toEqual({ x: 60, y: 45, drawn: true })
  })

  it('takes the latest LED event since the run began; PWM above zero is on', () => {
    expect(liveLedOn([], PICO2W)).toBeNull()
    expect(liveLedOn([ev('15', 1)], PICO2W)).toBeNull()
    expect(liveLedOn([ev('LED', 1)], PICO2W)).toBe(true)
    expect(liveLedOn([ev('LED', 1), ev('LED', 0)], PICO2W)).toBe(false)
    expect(liveLedOn([ev('LED', 3000, 'w')], PICO2W)).toBe(true)
  })

  it('dims the LED to the PWM duty, and keeps on/off at full brightness', () => {
    expect(liveLedLevel([], PICO2W)).toBeNull()
    expect(liveLedLevel([ev('LED', 1)], PICO2W)).toBe(1)
    expect(liveLedLevel([ev('LED', 0)], PICO2W)).toBe(0)
    // led.duty_u16(duty) in the fade example.
    expect(liveLedLevel([ev('LED', 0, 'w')], PICO2W)).toBe(0)
    expect(liveLedLevel([ev('LED', 16384, 'w')], PICO2W)).toBeCloseTo(0.25, 3)
    expect(liveLedLevel([ev('LED', 65535, 'w')], PICO2W)).toBe(1)
    // A PWM fade, then the program goes back to plain on: full again.
    expect(liveLedLevel([ev('LED', 2048, 'w'), ev('LED', 1)], PICO2W)).toBe(1)
    // Out-of-range duties are clamped, not drawn brighter than full.
    expect(liveLedLevel([ev('LED', 99999, 'w')], PICO2W)).toBe(1)
    // A dim duty still counts as on.
    expect(liveLedOn([ev('LED', 2048, 'w')], PICO2W)).toBe(true)
    expect(liveLedOn([ev('LED', 0, 'w')], PICO2W)).toBe(false)
  })

  it('draws the glow on a perceptual curve, rising with the duty', () => {
    expect(ledGlowOpacity(0)).toBe(0)
    expect(ledGlowOpacity(1)).toBe(1)
    // A quarter duty looks about half as bright, not a quarter.
    expect(ledGlowOpacity(0.25)).toBeGreaterThan(0.5)
    expect(ledGlowOpacity(0.25)).toBeLessThan(0.6)
    let prev = 0
    for (let d = 0.05; d <= 1; d += 0.05) {
      const o = ledGlowOpacity(d)
      expect(o).toBeGreaterThan(prev)
      prev = o
    }
  })

  it('places the LED on the photo of a Pico, and on the stylised board otherwise', () => {
    const spot = boardLedSpot(PICO2W, PHOTO_PART, box)!
    expect(spot.drawn).toBe(false)
    expect(spot.x).toBeCloseTo(box.x + PHOTO_LED_SPOTS.pico2w.x * box.w)
    expect(spot.y).toBeCloseTo(box.y + PHOTO_LED_SPOTS.pico2w.y * box.h)
    // No source part: the stylised board's own LED dot.
    expect(boardLedSpot(PICO2W, null, box)?.drawn).toBe(true)
    // A part-backed board we cannot place an LED on gets no spot at all.
    const other = { id: 'mystery', name: 'Mystery', ledLabel: 'LED' } as BoardDefinition
    expect(boardLedSpot(other, { id: 'mystery' } as unknown as PartDefinition, box)).toBeNull()
  })

  it('scrolls the LED to the middle of the viewport, within reach', () => {
    const view = { x: 0, y: 0, w: 100, h: 200 }
    const svg = { w: 400, h: 800 }
    const client = { w: 200, h: 200 }
    expect(scrollToCentre({ x: 50, y: 100 }, view, svg, client)).toEqual({ left: 100, top: 300 })
    // Near the corner: clamped, never negative or past the end.
    expect(scrollToCentre({ x: 2, y: 2 }, view, svg, client)).toEqual({ left: 0, top: 0 })
    expect(scrollToCentre({ x: 99, y: 199 }, view, svg, client)).toEqual({ left: 200, top: 600 })
  })
})

class FakeRuntime implements ReplRuntime {
  emit: ((chunk: Buffer) => void) | null = null
  captured: string[] = []
  async init(onOutput: (chunk: Buffer) => void): Promise<void> {
    this.emit = onOutput
  }
  async feed(): Promise<void> {}
  async runCaptured(code: string): Promise<string> {
    this.captured.push(code)
    return ''
  }
  async runStream(): Promise<void> {
    this.emit?.(Buffer.from('LED on\r\n\x1b]7373;p;LED;1\x07', 'utf8'))
    this.emit?.(Buffer.from('\x1b]7373;p;LE', 'utf8'))
    this.emit?.(Buffer.from('D;0\x07LED off\r\n', 'utf8'))
  }
  async interrupt(): Promise<void> {}
  dispose(): void {}
}

describe('the simulated device reports its pins (#1362)', () => {
  let rt: FakeRuntime
  let dev: SimulatedDevice
  beforeEach(async () => {
    vi.useFakeTimers()
    rt = new FakeRuntime()
    dev = new SimulatedDevice(rt)
    await dev.connect()
  })

  it('turns pin watching on for each run, and lifts the messages out of the console', async () => {
    const text: string[] = []
    const pins: PinEvent[] = []
    dev.on('data', (c) => {
      const s = c.toString('utf8')
      if (!s.startsWith('SNK')) text.push(s)
    })
    dev.on('pin', (e) => pins.push(e))
    await dev.runProgram('print(1)')
    expect(rt.captured).toContain(PIN_WATCH_PY)
    expect(text.join('')).toBe('LED on\r\nLED off\r\n')
    expect(pins).toEqual([ev('LED', 1), ev('LED', 0)])
    await dev.disconnect()
    vi.useRealTimers()
  })
})
