import { describe, it, expect, beforeEach } from 'vitest'
import * as Blockly from 'blockly/core'
import 'blockly/blocks'
import { generateProgram } from '../src/renderer/src/lib/blocks/generator'
import { pythonToBlocks } from '../src/renderer/src/lib/blocks/python-to-blocks'
import {
  inventedNames,
  sameProgram,
  verifyConversion
} from '../src/renderer/src/lib/blocks/round-trip'
import { installBlockDefinitions, resetBlockRegistry } from '../src/renderer/src/lib/blocks/registry'
import { installCorePalette } from '../src/renderer/src/lib/blocks/palette'

/**
 * A name that goes into the blocks comes back out the same, and so does the
 * inside of a string. Both are things the round-trip gate forgives by design,
 * so they need tests that look at the text.
 */

beforeEach(() => {
  resetBlockRegistry()
  installCorePalette()
  installBlockDefinitions()
})

function regenerate(
  source: string,
  dialect: 'micropython' | 'circuitpython' = 'micropython'
): string {
  const ws = new Blockly.Workspace()
  try {
    Blockly.serialization.workspaces.load(pythonToBlocks(source).workspace as never, ws)
    return generateProgram(ws, dialect).code
  } finally {
    ws.dispose()
  }
}

const lines = (...text: string[]): string => `${text.join('\n')}\n`

describe('a function handed over as a value', () => {
  it('keeps its name as a button interrupt', async () => {
    const source = lines(
      'from machine import Pin',
      '',
      'def on_press(pin):',
      '    print(pin)',
      '',
      'button = Pin(14, Pin.IN, Pin.PULL_UP)',
      '',
      'button.irq(trigger=Pin.IRQ_FALLING, handler=on_press)'
    )
    expect(regenerate(source)).toBe(source)
    expect(await verifyConversion(source, pythonToBlocks(source).workspace)).toEqual({ ok: true })
  })

  it('keeps its name when it is used above where it is defined', () => {
    const code = regenerate(
      lines(
        'def start(timer):',
        '    timer.init(period=500, callback=tick)',
        '',
        'def tick(t):',
        '    print(t)'
      )
    )
    expect(code).toContain('callback=tick)')
    expect(code).toContain('def tick(t):')
  })

  it('still gives a variable the learner sets a name of its own', () => {
    const code = regenerate(lines('def jump():', '    print(1)', '', 'jump = 3', 'print(jump)'))
    expect(code).toContain('def jump():')
    expect(code).toContain('jump_ = 3')
    expect(code).toContain('print(jump_)')
  })
})

describe('a module the blocks import for the learner', () => {
  it('keeps its name', () => {
    const code = regenerate(lines('start = time.time()', 'time.sleep(1)'))
    expect(code).toContain('import time')
    expect(code).toContain('start = time.time()')
  })
})

describe('a string over several lines', () => {
  it('is not indented with the function it is in', () => {
    const source = lines(
      'def page():',
      '    """The page."""',
      '    return """<html>',
      '<body>',
      '  hello',
      '</body>',
      '</html>"""'
    )
    expect(regenerate(source)).toBe(source)
  })

  it('still indents a docstring', () => {
    const source = lines(
      'class Robot:',
      '    """A robot.',
      '',
      '    It rolls.',
      '    """',
      '    def go(self):',
      '        print(1)'
    )
    expect(regenerate(source)).toBe(source)
  })
})

describe('a bare sleep', () => {
  it.each([
    ['sleep', 'snakie_wait_seconds'],
    ['sleep_ms', 'snakie_wait_ms'],
    ['sleep_us', 'snakie_wait_us']
  ])('reads %s as its wait block and writes it back unchanged', async (fn, type) => {
    const source = lines(`from time import ${fn}`, '', `${fn}(5)  # pause`)
    const { workspace, report } = pythonToBlocks(source)
    expect(report.raw).toBe(0)
    expect(JSON.stringify(workspace)).toContain(type)
    expect(regenerate(source)).toBe(source)
    expect(await verifyConversion(source, workspace)).toEqual({ ok: true })
  })

  it('keeps both spellings in one file', () => {
    const source = lines('import time', 'from time import sleep', '', 'sleep(1)', 'time.sleep(2)')
    expect(regenerate(source)).toBe(source)
  })

  it('leaves a sleep from anywhere else alone', () => {
    expect(pythonToBlocks('from robot import sleep\nsleep(1)\n').report.raw).toBe(1)
    expect(pythonToBlocks('sleep(1)\n').report.raw).toBe(1)
  })

  it('still becomes seconds on CircuitPython, which has no sleep_ms', () => {
    expect(regenerate('from time import sleep_ms\nsleep_ms(500)\n', 'circuitpython')).toContain(
      'time.sleep(0.5)'
    )
  })
})

describe('the gate and names nothing defines', () => {
  it('catches a use renamed away from its definition', () => {
    const before = 'def tick(t):\n    pass\nt.init(callback=tick)\n'
    const after = 'def tick(t):\n    pass\nt.init(callback=tick_)\n'
    expect(inventedNames(before, after)).toEqual(['tick_'])
    expect(sameProgram(before, after)).toBe(false)
  })

  it('forgives a rename that reaches the definition too', () => {
    expect(sameProgram('id = 1\nprint(id)\n', 'id_ = 1\nprint(id_)\n')).toBe(true)
    expect(sameProgram('a, id = f()\nprint(id)\n', 'a, id_ = f()\nprint(id_)\n')).toBe(true)
    expect(sameProgram('for id in xs:\n    print(id)\n', 'for id_ in xs:\n    print(id_)\n')).toBe(
      true
    )
  })

  it('does not mind a name the original never defined either', () => {
    expect(sameProgram('print(sensor)\n', 'print(sensor)\n')).toBe(true)
  })
})
