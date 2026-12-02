import { describe, expect, it } from 'vitest'
import { parseTraceback } from '../src/renderer/src/lib/blocks/traceback'
import {
  closestName,
  definedNames,
  editDistance,
  errorSnippet,
  explainError
} from '../src/renderer/src/lib/explain-error'
import { wordIndex } from '../src/renderer/src/lib/error-card-store'

const tb = (line: number, err: string): ReturnType<typeof parseTraceback> =>
  parseTraceback(
    `Traceback (most recent call last):\n  File "<stdin>", line ${line}, in <module>\n${err}\n`
  )

const BLINK = `from machine import Pin
from time import sleep

led = Pin("LED", Pin.OUT)
count = 0

while True:
    led.toggle()
    print("blink", count)
    sleep(0.5)
    count = cuont + 1
`

describe('explain this error (#1409, #1367)', () => {
  it('spots a typo in a name and offers the fix', () => {
    const card = explainError(tb(11, "NameError: name 'cuont' isn't defined")!, BLINK)
    expect(card.known).toBe(true)
    expect(card.title).toContain('cuont')
    expect(card.body).toContain('line 5')
    expect(card.fix).toEqual({ label: 'Change it to count', line: 11, from: 'cuont', to: 'count' })
  })

  it('offers the import for a name that needs one', () => {
    const code =
      'from machine import Pin\nled = Pin(25, Pin.OUT)\nwhile True:\n    led.toggle()\n    sleep(1)\n'
    const card = explainError(tb(5, "NameError: name 'sleep' isn't defined")!, code)
    expect(card.fix).toMatchObject({ insert: true, line: 1, to: 'from time import sleep' })
  })

  it('explains a name nobody made, with no fix to guess at', () => {
    const card = explainError(tb(1, "NameError: name 'speed' isn't defined")!, 'print(speed)\n')
    expect(card.fix).toBeUndefined()
    expect(card.body).toMatch(/Give it a value first/)
  })

  it('explains indentation', () => {
    const card = explainError(
      tb(3, 'IndentationError: unexpected indent')!,
      'a = 1\nb = 2\n    c = 3\n'
    )
    expect(card.title).toMatch(/spaces/)
  })

  it('adds a missing colon', () => {
    const card = explainError(tb(1, 'SyntaxError: invalid syntax')!, 'while True\n    pass\n')
    expect(card.fix).toMatchObject({ line: 1, from: 'while True', to: 'while True:' })
  })

  it('sends a missing library to Get libraries', () => {
    const card = explainError(tb(1, "ImportError: no module named 'ssd1306'")!, 'import ssd1306\n')
    expect(card.action).toBe('libraries')
    expect(card.module).toBe('ssd1306')
    expect(card.title).toContain('ssd1306')
  })

  it('explains OSError ENODEV as wiring', () => {
    const card = explainError(tb(4, 'OSError: [Errno 19] ENODEV')!, '')
    expect(card.title).toMatch(/Nothing answered/)
    expect(card.body).toMatch(/SDA and SCL/)
  })

  it('explains AttributeError, TypeError and friends', () => {
    expect(
      explainError(tb(2, "AttributeError: 'Pin' object has no attribute 'toggel'")!, '').title
    ).toBe('A Pin can’t do `toggel`')
    expect(
      explainError(tb(2, "TypeError: unsupported types for __add__: 'str', 'int'")!, '').title
    ).toMatch(/Text and numbers/)
    expect(explainError(tb(2, 'ZeroDivisionError: divide by zero')!, '').known).toBe(true)
    expect(explainError(tb(2, 'IndexError: list index out of range')!, '').known).toBe(true)
  })

  it('falls back to a plain card for anything else', () => {
    const card = explainError(tb(2, 'StopIteration: ')!, '')
    expect(card.known).toBe(false)
    expect(card.title).toBe('The program stopped with a StopIteration')
    expect(card.helpId).toBe('ref-exceptions')
  })

  it('knows the names a program makes', () => {
    const names = definedNames(
      'import machine as m\nfrom time import sleep, ticks_ms\nfor i, v in x:\n    pass\ndef go(speed, *args):\n    total = 0\n'
    )
    for (const n of ['m', 'sleep', 'ticks_ms', 'i', 'v', 'go', 'speed', 'args', 'total'])
      expect(names.has(n)).toBe(true)
  })

  it('treats swapped letters as one slip', () => {
    expect(editDistance('cuont', 'count')).toBe(1)
    expect(editDistance('led', 'leds')).toBe(1)
    expect(closestName('Led', ['led', 'count'])).toBe('led')
    expect(closestName('xyz', ['count'])).toBeNull()
  })

  it('sends Ask AI only the lines above the error', () => {
    expect(errorSnippet(BLINK, 11)).toMatchObject({ from: 6, to: 11 })
    expect(errorSnippet(BLINK, 2)).toMatchObject({ from: 1, to: 2 })
    expect(errorSnippet(BLINK, null)).toBeNull()
  })

  it('finds a whole word on a line, not part of one', () => {
    expect(wordIndex('    count = cuont + 1', 'cuont')).toBe(12)
    expect(wordIndex('counter = 1', 'count')).toBe(-1)
  })
})
