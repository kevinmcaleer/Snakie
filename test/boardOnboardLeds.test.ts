import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { partFromYaml } from '../src/shared/part-yaml'
import { BUILTIN_BOARDS } from '../src/renderer/src/components/board-defs'
import { partToBoardDefinition } from '../src/renderer/src/components/part-editor.util'
import {
  boardLedSpot,
  isBoardLedPin,
  liveLedLevel,
  liveRgbLeds,
  PHOTO_LED_SPOTS
} from '../src/renderer/src/components/board-led-live'

/**
 * Onboard LEDs on the boards a lesson is most likely to run on (#1399): the
 * blink lesson has to light something in the mini board viewer, at the LED's
 * real place on the board.
 */
const STD = join(__dirname, '..', 'examples', 'parts', 'snakie-standard')
const part = (id: string) => partFromYaml(readFileSync(join(STD, id, 'parts.yml'), 'utf8'))
const box = { x: 0, y: 0, w: 100, h: 200 }

describe('onboard LEDs on the standard boards (#1399)', () => {
  it('every board part with a physical user LED says where it is', () => {
    // Pico, Pico W and Pico 2 W: the LED is part of the photo (#1362).
    for (const id of ['pico', 'pico-w', 'pico2w']) expect(PHOTO_LED_SPOTS[id]).toBeDefined()
    // The rest declare it as part data.
    const declared: Record<string, string> = {
      'esp32-devkit': 'single',
      'seeed-xiao-rp2040': 'rgb',
      tiny2350: 'rgb'
    }
    for (const [id, kind] of Object.entries(declared)) {
      const leds = part(id).onboardLeds ?? []
      expect(
        leds.map((l) => l.kind),
        id
      ).toContain(kind)
    }
  })

  it('lights the ESP32 dev kit LED on GPIO 2 at its place on the board', () => {
    const def = BUILTIN_BOARDS.find((b) => b.id === 'esp32-devkit')!
    const p = part('esp32-devkit')
    expect(isBoardLedPin('2', def, p)).toBe(true)
    expect(isBoardLedPin('LED', def, p)).toBe(true)
    const spot = boardLedSpot(def, p, box)
    expect(spot).not.toBeNull()
    // Not the generic top-right corner dot any more.
    expect(spot!.y).toBeGreaterThan(box.h * 0.3)
  })

  it('lights the Pico 2 W LED for Pin("LED")', () => {
    const def = BUILTIN_BOARDS.find((b) => b.id === 'pico2w')!
    const p = part('pico2w')
    expect(isBoardLedPin('LED', def, p)).toBe(true)
    expect(boardLedSpot(def, p, box)).not.toBeNull()
  })

  it('keeps the RGB pin numbers the boards are wired to', () => {
    expect(part('seeed-xiao-rp2040').onboardLeds?.find((l) => l.kind === 'rgb')?.rgb).toEqual({
      r: 17,
      g: 16,
      b: 25
    })
    expect(part('tiny2350').onboardLeds?.find((l) => l.kind === 'rgb')?.rgb).toEqual({
      r: 18,
      g: 19,
      b: 20
    })
  })
})

describe('Pin("LED") and Pin(25) on the virtual Pico (#1399)', () => {
  it('both light the Pico LED, and Pin("LED") lights the Pico W and Pico 2 W', () => {
    // The board card's board when the Pico part backs it.
    const pico = partToBoardDefinition(part('pico'))
    expect(liveLedLevel([{ kind: 'p', pin: 'LED', value: 1 }], pico, part('pico'))).toBe(1)
    expect(liveLedLevel([{ kind: 'p', pin: '25', value: 1 }], pico, part('pico'))).toBe(1)
    expect(liveLedLevel([{ kind: 'p', pin: 'GP25', value: 0 }], pico, part('pico'))).toBe(0)
    expect(boardLedSpot(pico, part('pico'), box)).not.toBeNull()
    for (const id of ['pico-w', 'pico2w']) {
      const def = partToBoardDefinition(part(id))
      expect(liveLedLevel([{ kind: 'p', pin: 'LED', value: 1 }], def, part(id)), id).toBe(1)
    }
  })
})

describe('onboard RGB LEDs light live (#1399)', () => {
  it('reads the XIAO RP2040 and Tiny 2350 RGB LEDs as active low', () => {
    expect(part('seeed-xiao-rp2040').onboardLeds?.find((l) => l.kind === 'rgb')?.activeLow).toBe(true)
    expect(part('tiny2350').onboardLeds?.find((l) => l.kind === 'rgb')?.activeLow).toBe(true)
  })

  it('stays dark until the program touches a channel', () => {
    expect(liveRgbLeds([], part('seeed-xiao-rp2040'), box)).toEqual([])
    expect(liveRgbLeds([{ kind: 'p', pin: '2', value: 1 }], part('seeed-xiao-rp2040'), box)).toEqual([])
  })

  it('driving the red pin low lights the XIAO RP2040 LED red', () => {
    const [led] = liveRgbLeds([{ kind: 'p', pin: '17', value: 0 }], part('seeed-xiao-rp2040'), box)
    expect(led).toMatchObject({ r: 1, g: 0, b: 0, level: 1, color: 'rgb(255, 0, 0)' })
  })

  it('mixes channels and follows the latest event per pin', () => {
    const [led] = liveRgbLeds(
      [
        { kind: 'p', pin: 'GP18', value: 0 },
        { kind: 'p', pin: 'GP20', value: 0 },
        { kind: 'p', pin: 'GP18', value: 1 }
      ],
      part('tiny2350'),
      box
    )
    expect(led).toMatchObject({ r: 0, g: 0, b: 1, color: 'rgb(0, 0, 255)' })
  })

  it('a PWM duty dims a channel (active low: duty 0 is full on)', () => {
    const [led] = liveRgbLeds([{ kind: 'w', pin: '16', value: 49151 }], part('seeed-xiao-rp2040'), box)
    expect(led.g).toBeCloseTo(0.25, 2)
    expect(led.color).toBe('rgb(0, 255, 0)')
  })
})

describe('onboard NeoPixels light live', () => {
  const xiao = () => part('seeed-xiao-rp2040')
  it('stays dark until its power pin is driven high, like the real XIAO RP2040', () => {
    const pixel = { kind: 'x' as const, pin: '12#0', value: 0x00ff00 }
    expect(liveRgbLeds([pixel], xiao(), box)).toEqual([])
    const lit = liveRgbLeds([{ kind: 'p', pin: '11', value: 1 }, pixel], xiao(), box)
    expect(lit).toHaveLength(1)
    expect(lit[0]).toMatchObject({ g: 1, color: 'rgb(0, 255, 0)' })
  })

  it('a dim colour keeps its hue and glows less', () => {
    const [led] = liveRgbLeds(
      [
        { kind: 'p', pin: 'GP11', value: 1 },
        { kind: 'x', pin: 'GP12#0', value: 0x200010 }
      ],
      xiao(),
      box
    )
    expect(led.color).toBe('rgb(255, 0, 128)')
    expect(led.level).toBeCloseTo(32 / 255, 3)
  })

  it('ignores other pixels on the same strip and pixel events for the plain LED', () => {
    expect(
      liveRgbLeds([{ kind: 'p', pin: '11', value: 1 }, { kind: 'x', pin: '12#3', value: 0xffffff }], xiao(), box)
    ).toEqual([])
  })
})
