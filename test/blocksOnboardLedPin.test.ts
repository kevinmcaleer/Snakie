import { describe, it, expect, beforeEach } from 'vitest'
import * as Blockly from 'blockly/core'
import 'blockly/blocks'
import { readFileSync } from 'node:fs'
import { generateProgram } from '../src/renderer/src/lib/blocks/generator'
import { installBlockDefinitions, resetBlockRegistry } from '../src/renderer/src/lib/blocks/registry'
import { installCorePalette } from '../src/renderer/src/lib/blocks/palette'
import { pythonToBlocks } from '../src/renderer/src/lib/blocks/python-to-blocks'
import {
  FALLBACK_PINS,
  ONBOARD_LED,
  isPinName,
  pinLabel,
  pinOptionsFor,
  setBoardPins
} from '../src/renderer/src/lib/blocks/board-pins'
import { collectPinClaims, pinConflicts } from '../src/renderer/src/lib/blocks/pin-conflicts'

/**
 * THE ONBOARD LED AS A PIN CHOICE.
 * =============================================================================
 *
 * The blink lesson's `toggle LED on [GP15 ▾]` needed an LED wired to GP15 before
 * it did anything. The LED blocks now offer the board's own LED at the top of
 * their pin menu, and the code they write asks the BOARD which pin that is:
 * `Pin('LED')` on a Pico W / Pico 2 W, `Pin(25)` on a plain Pico.
 */

beforeEach(() => {
  resetBlockRegistry()
  installCorePalette()
  installBlockDefinitions()
  setBoardPins(FALLBACK_PINS, "'LED'")
})

function workspace(blocks: unknown[]): Blockly.Workspace {
  const ws = new Blockly.Workspace()
  Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks } }, ws)
  return ws
}

function gen(blocks: unknown[], dialect?: 'circuitpython'): string {
  const out = generateProgram(workspace(blocks), dialect)
  expect(out.missing).toEqual([])
  return out.code
}

const toggle = (pin = ONBOARD_LED, id = 't'): Record<string, unknown> => ({
  type: 'snakie_led_toggle',
  id,
  fields: { PIN: pin }
})

function regenerate(source: string): string {
  const ws = new Blockly.Workspace()
  Blockly.serialization.workspaces.load(pythonToBlocks(source).workspace as never, ws)
  return generateProgram(ws).code
}

describe('the menu', () => {
  it('puts the onboard LED first on the LED blocks, and nowhere else', () => {
    expect(pinOptionsFor('digital', true)[0]).toEqual(['Onboard LED', ONBOARD_LED])
    expect(pinOptionsFor('digital', true)[1]).toEqual(['GP0', '0'])
    // An analogue read on the onboard LED is not a thing.
    expect(pinOptionsFor('adc').map(([, v]) => v)).not.toContain(ONBOARD_LED)
    expect(pinOptionsFor('digital').map(([, v]) => v)).not.toContain(ONBOARD_LED)
  })

  it('shows the label on the block', () => {
    const ws = workspace([toggle()])
    expect(ws.getBlockById('t')!.getField('PIN')!.getText()).toBe('Onboard LED')
  })

  it('is neither a GPIO number nor a learner’s name', () => {
    expect(isPinName(ONBOARD_LED)).toBe(false)
    expect(pinLabel(ONBOARD_LED)).toBe('the onboard LED')
  })
})

describe('the code it writes', () => {
  it("is Pin('LED') on a Pico W", () => {
    const code = gen([toggle()])
    expect(code).toContain("onboard_led = Pin('LED', Pin.OUT)")
    expect(code).toContain('onboard_led.toggle()')
  })

  it('is Pin(25) on a plain Pico', () => {
    setBoardPins(FALLBACK_PINS, '25')
    expect(gen([toggle()])).toContain('onboard_led = Pin(25, Pin.OUT)')
  })

  it('falls back to "LED" on a board that declares none', () => {
    setBoardPins(FALLBACK_PINS, null)
    expect(gen([toggle()])).toContain('onboard_led = Pin("LED", Pin.OUT)')
  })

  it('shares one object with the "turn the onboard LED" block and "set pin"', () => {
    const code = gen([
      {
        ...toggle(),
        next: {
          block: {
            type: 'snakie_onboard_led',
            id: 'o',
            fields: { STATE: 'ON' },
            next: {
              block: { type: 'snakie_pin_write', id: 'w', fields: { PIN: ONBOARD_LED, VALUE: '0' } }
            }
          }
        }
      }
    ])
    expect(code.match(/= Pin\(/g)).toHaveLength(1)
    expect(code).toContain('onboard_led.value(1)')
    expect(code).toContain('onboard_led.value(0)')
  })

  it('gives "turn LED on" its own Led', () => {
    const code = gen([
      { type: 'snakie_led_set', id: 'l', fields: { PIN: ONBOARD_LED, STATE: 'ON' } }
    ])
    expect(code).toContain("led_onboard = Led(pin=Pin('LED', Pin.OUT))")
    expect(code).toContain('led_onboard.set(True)')
  })

  it('is board.LED on CircuitPython', () => {
    const code = gen([toggle()], 'circuitpython')
    expect(code).toContain('pin_onboard = digitalio.DigitalInOut(board.LED)')
    expect(code).toContain('pin_onboard.value = not pin_onboard.value')
  })
})

describe('warnings', () => {
  it('never says the board has no such pin, or that a name is missing', () => {
    const ws = workspace([toggle(ONBOARD_LED, 'a')])
    expect(pinConflicts(collectPinClaims(ws)).size).toBe(0)
  })
})

describe('reading it back', () => {
  it('round-trips a blink on the onboard LED', () => {
    const src = gen([
      {
        type: 'snakie_forever',
        id: 'f',
        inputs: { DO: { block: toggle() } }
      }
    ])
    const { workspace: ws } = pythonToBlocks(src)
    expect(JSON.stringify(ws)).toContain(`"PIN":"${ONBOARD_LED}"`)
    expect(regenerate(src)).toBe(src)
  })

  it('round-trips the Pico (25) and the Led forms', () => {
    setBoardPins(FALLBACK_PINS, '25')
    const pico = gen([toggle()])
    expect(regenerate(pico)).toBe(pico)
    const led = gen([
      { type: 'snakie_led_set', id: 'l', fields: { PIN: ONBOARD_LED, STATE: 'OFF' } }
    ])
    expect(regenerate(led)).toBe(led)
  })
})

describe('the blink lesson', () => {
  it('starts on the onboard LED, so it works with no wiring', () => {
    const yml = readFileSync('src/renderer/src/courses/blocks/course.yml', 'utf8')
    const lesson = yml.slice(yml.indexOf('id: l1-toggle'), yml.indexOf('id: l1-wait'))
    expect(lesson).toContain(`PIN: ${ONBOARD_LED}`)
  })
})
