import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { partFromYaml } from '../src/shared/part-yaml'
import { rpPinMux } from '../src/shared/mcu-pinmux'
import { boardIdFromReplText, BUILTIN_BOARDS } from '../src/renderer/src/components/board-defs'
import { partToBoardDefinition } from '../src/renderer/src/components/part-editor.util'

/**
 * The pin maps below are Pimoroni's own, from github.com/pimoroni/picofx
 * (boards/PIMORONI_TINYFX/pins.csv and boards/PIMORONI_MIGHTYFX/pins.csv). A
 * wrong pin here sends someone's code, or their 5V, to the wrong place.
 */
const STD = join(__dirname, '..', 'examples', 'parts', 'snakie-standard')
const part = (id: string) => partFromYaml(readFileSync(join(STD, id, 'parts.yml'), 'utf8'))
const socket = (id: string, label: string): string[] =>
  part(id).connectors!.find((c) => c.label === label)!.pins.map((p) =>
    p.gpio === undefined ? p.name : `GP${p.gpio}`
  )

describe('Pimoroni Tiny FX', () => {
  it('has each LED output on its own GPIO', () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => socket('tiny-fx', String(n)))).toEqual(
      [3, 2, 4, 5, 8, 9].map((g) => [`GP${g}`, '5V'])
    )
    expect(socket('tiny-fx', 'RGB')).toEqual(['GP15', 'GP14', 'GP13', '5V'])
  })

  it('has power, Qw/ST and the sensor in socket order', () => {
    expect(socket('tiny-fx', '5V IN')).toEqual(['5V', 'GND'])
    expect(socket('tiny-fx', 'QW/ST')).toEqual(['GND', '3V3', 'GP16', 'GP17'])
    expect(socket('tiny-fx', 'SENSOR')).toEqual(['GND', 'GP26', '3V3'])
  })
})

describe('Pimoroni Mighty FX', () => {
  it('has each RGB output in B, G, R, + order', () => {
    const rgb = [[3, 0, 1], [4, 5, 2], [9, 6, 7], [10, 11, 8], [15, 12, 13], [38, 39, 14], [42, 40, 41]]
    rgb.forEach(([r, g, b], i) =>
      expect(socket('mighty-fx', String(i + 1))).toEqual([`GP${b}`, `GP${g}`, `GP${r}`, '5V'])
    )
  })

  it('has the ports in socket order', () => {
    expect(socket('mighty-fx', 'L')).toEqual(['GND', '5V-L', 'GP44'])
    expect(socket('mighty-fx', 'R')).toEqual(['GND', '5V-R', 'GP45'])
    expect(socket('mighty-fx', 'SENSOR')).toEqual(['GND', 'GP46', '3V3'])
    expect(socket('mighty-fx', 'SP/CE A')).toEqual(['GND', 'GP36', 'GP32', 'GP35', 'GP34', 'GP33', '3V3', 'VSYS'])
    expect(socket('mighty-fx', 'SP/CE B')).toEqual(['GND', 'GP37', 'GP24', 'GP27', 'GP26', 'GP25', '3V3', 'VSYS'])
  })
})

describe.each([['tiny-fx', 'rp2040'], ['mighty-fx', 'rp2350']] as const)('%s', (id, chip) => {
  it('only claims buses the chip has on that pin', () => {
    for (const p of part(id).connectors!.flatMap((c) => c.pins)) {
      for (const bus of ['i2c', 'spi', 'uart'] as const) {
        if (!p.signals?.[bus]) continue
        const mux = rpPinMux(chip, p.gpio!)![bus]
        expect(p.buses?.[bus], p.name).toBe(mux.bus)
        expect(mux.signals, p.name).toContain(p.signals[bus])
      }
    }
  })

  it('is recognised from the name its firmware prints', () => {
    const def = partToBoardDefinition(part(id))
    const name = id === 'tiny-fx' ? 'Pimoroni Tiny FX' : 'Pimoroni Mighty FX'
    const banner = `MicroPython v1.29.0 on 2026-12-21; ${name} with ${chip.toUpperCase()}\n>>> `
    expect(boardIdFromReplText(banner, [...BUILTIN_BOARDS, def])).toBe(id)
  })
})
