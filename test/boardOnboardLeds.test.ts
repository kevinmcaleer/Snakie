import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { partFromYaml } from '../src/shared/part-yaml'
import { BUILTIN_BOARDS } from '../src/renderer/src/components/board-defs'
import {
  boardLedSpot,
  isBoardLedPin,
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
