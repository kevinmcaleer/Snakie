import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  followLedLevel,
  followServo,
  ledCaption,
  ledLevelText,
  pinNumber,
  servoCaption
} from '../src/renderer/src/components/instrument-follow'
import { angleToDuty } from '../src/renderer/src/components/servo-logic'
import { LedInstrument } from '../src/renderer/src/components/LedInstrument'
import { INSTRUMENTS } from '../src/renderer/src/components/instruments-registry'
import type { PinEvent } from '../src/shared/sim-pins'

const p = (pin: string, value: number): PinEvent => ({ kind: 'p', pin, value })
const w = (pin: string, value: number): PinEvent => ({ kind: 'w', pin, value })
const duty = (deg: number): number => Math.round(angleToDuty(deg) * 65535)

describe('follow code: the LED', () => {
  it('is null until the program touches the LED', () => {
    expect(followLedLevel([])).toBeNull()
    expect(followLedLevel([p('15', 1)])).toBeNull()
  })

  it('reads a digital level as on or off, and a PWM duty as a share', () => {
    expect(followLedLevel([p('LED', 1)])).toBe(1)
    expect(followLedLevel([p('led', 0)])).toBe(0)
    expect(followLedLevel([w('LED', 32768)])).toBeCloseTo(0.5, 2)
  })

  it('says the level in words', () => {
    expect(ledLevelText(0)).toBe('Off')
    expect(ledLevelText(1)).toBe('On')
    expect(ledLevelText(0.5)).toBe('50%')
    expect(ledLevelText(0.001)).toBe('1%')
  })

  it('always says what is driving the LED or what to do next', () => {
    const base = { source: 'follow' as const, level: null, running: false, realBoard: false }
    expect(ledCaption(base)).toMatch(/Press Run/)
    expect(ledCaption({ ...base, running: true })).toMatch(/not switched the LED yet/)
    expect(ledCaption({ ...base, realBoard: true })).toMatch(/Watch the LED on your board/)
    expect(ledCaption({ ...base, level: 1 })).toBe('Following your code')
    expect(ledCaption({ ...base, source: 'hand', level: 1 })).toMatch(/Follow code hands it back/)
  })
})

describe('follow code: the servo', () => {
  it('reads pin numbers however the program wrote them', () => {
    expect(pinNumber('15')).toBe(15)
    expect(pinNumber('GP15')).toBe(15)
    expect(pinNumber('gpio2')).toBe(2)
    expect(pinNumber('LED')).toBeNull()
  })

  it("follows the card's pin when the program drives it", () => {
    expect(followServo([w('16', duty(45))], 16)).toEqual({ pin: 16, angle: 45 })
  })

  it('otherwise follows the first PWM that looks like a servo', () => {
    expect(followServo([w('LED', 30000), w('GP15', duty(120))], 16)).toEqual({ pin: 15, angle: 120 })
  })

  it('ignores digital pins and PWM far outside a servo pulse', () => {
    expect(followServo([p('15', 1), w('14', 40000)], 16)).toBeNull()
  })

  it('says what is driving the servo or what to do next', () => {
    const base = { source: 'follow' as const, live: false, running: false }
    expect(servoCaption(base)).toMatch(/Press Run/)
    expect(servoCaption({ ...base, running: true })).toBe('No servo moved yet')
    expect(servoCaption({ ...base, live: true })).toBe('Following your code')
    expect(servoCaption({ ...base, source: 'hand' })).toBe('By hand')
  })
})

describe('LedInstrument render', () => {
  const def = INSTRUMENTS.find((d) => d.id === 'led')!
  const html = renderToStaticMarkup(createElement(LedInstrument, { def, docked: true }))

  it('opens on Follow code with On and Off ready to press', () => {
    expect(html).toMatch(/aria-pressed="true"[^>]*>Follow code</)
    expect(html).toMatch(/aria-pressed="false"[^>]*>On</)
    expect(html).toMatch(/aria-pressed="false"[^>]*>Off</)
    expect(html).not.toContain('disabled')
  })

  it('guides to Run while there is nothing to follow, and tucks the extras away', () => {
    expect(html).toContain('Press Run and this lights up with your program.')
    expect(html).toMatch(/aria-expanded="false"[^>]*>.*Brightness and colour/)
    expect(html).not.toContain('ledpanel__slider')
  })
})
