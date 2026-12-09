import { describe, expect, it } from 'vitest'
import { createContext } from '../src/shared/refactor/engine'
import { speedableFunctionAt } from '../src/shared/make-faster'
import {
  argSuggestions,
  buildTimingProbe,
  explainTimingError,
  parseTimingResult,
  requiredArgCount,
  timingHarness,
  timingLabelOf
} from '../src/shared/function-timing'
import { parsePython } from '../src/shared/refactor/parser'

const SRC = `from machine import Pin
import time

led = Pin("LED", Pin.OUT)
frame = bytearray(64 * 3)

@micropython.native
def checksum(buf, seed=0):
    total = seed
    for i in range(len(buf)):
        total = (total + buf[i] * 31) & 0xFFFF
    return total

while True:
    led.toggle()
    print("sum", checksum(frame))
    checksum(frame)
    time.sleep(0.5)
`

describe('function timing', () => {
  const ctx = createContext(SRC)!
  const fn = speedableFunctionAt(ctx, SRC.indexOf('total = seed'))!

  it('counts required arguments', () => {
    expect(requiredArgCount(fn)).toBe(1)
  })

  it('suggests arguments from calls in the file, once each', () => {
    expect(argSuggestions(ctx, fn)).toEqual([{ args: 'frame', line: 16, call: 'checksum(frame)' }])
  })

  it('builds a harness without the main loop, keeping decorators', () => {
    const h = timingHarness(ctx)
    expect(h).toContain('frame = bytearray(64 * 3)')
    expect(h).toContain('@micropython.native\ndef checksum(buf, seed=0):')
    expect(h).not.toContain('while True')
    expect(parsePython(h).errors).toEqual([])
  })

  it('labels the emitter', () => {
    expect(timingLabelOf(fn)).toBe('native')
  })

  it('builds a probe that parses as Python', () => {
    const probe = buildTimingProbe(timingHarness(ctx), 'checksum', 'frame', 200)
    expect(parsePython(probe).errors).toEqual([])
    expect(probe).toContain('"(frame,)"')
    expect(probe).toContain('time.ticks_diff')
    expect(buildTimingProbe('x=1\n', 'f', '')).toContain('"()"')
  })

  it('parses results and errors', () => {
    expect(parseTimingResult('>>> {"median": 96, "min": 90, "n": 200}\r\n')).toEqual({
      ok: true,
      medianUs: 96,
      minUs: 90,
      calls: 200
    })
    expect(parseTimingResult('{"error": "NameError: name \'x\' isn\'t defined"}')).toEqual({
      ok: false,
      error: "NameError: name 'x' isn't defined"
    })
    expect(parseTimingResult('').ok).toBe(false)
    expect(explainTimingError('SyntaxError: invalid micropython decorator', 'f')).toMatch(/firmware/)
  })
})
