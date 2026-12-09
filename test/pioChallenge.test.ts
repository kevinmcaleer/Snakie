import { describe, expect, it } from 'vitest'
import {
  checkPioChallenge,
  formatTime,
  parseFrequency,
  parsePioChallenge,
  parseTime
} from '../src/shared/pio/challenge'
import { findExample } from '../src/renderer/src/examples'

const BLINK_2HZ = `
what: blink
pin: 25
period: 0.5 s
duty: 50%
button: Check my blink
hint: Make it wait longer with a loop.
---
import rp2
from machine import Pin

@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    wrap_target()
    set(pins, 1)
    set(x, 15)
    label("on")
    jmp(x_dec, "on")    [31]
    set(pins, 0)
    set(x, 15)
    label("off")
    jmp(x_dec, "off")   [31]
    wrap()

sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(25))
sm.active(1)
`

const FAST = `import rp2
from machine import Pin
@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    wrap_target()
    set(pins, 1) [31]
    set(pins, 0) [31]
    wrap()
sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(25))
`

describe('PIO challenges', () => {
  it('reads units', () => {
    expect(parseTime('0.5 s')).toBe(0.5)
    expect(parseTime('250ms')).toBeCloseTo(0.25)
    expect(parseTime('8.68 µs')).toBeCloseTo(8.68e-6)
    expect(parseFrequency('1 MHz')).toBe(1e6)
    expect(parseFrequency('115_200')).toBe(115200)
    expect(formatTime(0.032)).toBe('32 ms')
    expect(formatTime(0.5)).toBe('0.5 s')
    expect(formatTime(8.68e-6)).toBe('8.68 µs')
  })

  it('reads the block, with the answer after ---', () => {
    const c = parsePioChallenge(BLINK_2HZ)
    expect(c).toMatchObject({ what: 'blink', pin: 25, period: 0.5, duty: 0.5, button: 'Check my blink' })
    expect(c.answer).toMatch(/^import rp2/)
    expect(c.errors).toEqual([])
    expect(parsePioChallenge('pin: GP15\nfrequency: 2 Hz\nnonsense').errors).toEqual(['nonsense'])
  })

  it('passes the answer and says what it measured', () => {
    const c = parsePioChallenge(BLINK_2HZ)
    const r = checkPioChallenge(c, c.answer)
    expect(r.problem).toBeNull()
    expect(r.checks.map((x) => x.ok)).toEqual([true, true, true])
    expect(r.passed).toBe(true)
    expect(r.summary).toMatch(/^You did it\. 0\.2\d+ s on, 0\.2\d+ s off/)
  })

  it('says by how much a fast blink misses', () => {
    const r = checkPioChallenge(parsePioChallenge(BLINK_2HZ), FAST)
    expect(r.passed).toBe(false)
    expect(r.checks[0]).toEqual({ ok: true, text: 'GP25 turns on and off' })
    expect(r.checks[1].ok).toBe(true)
    expect(r.checks[2].text).toBe('One blink takes 0.5 s. Yours takes 32 ms, 16 times too fast.')
  })

  it('guides when there is no program, an error or the wrong pin', () => {
    const c = parsePioChallenge(BLINK_2HZ)
    expect(checkPioChallenge(c, 'print(1)\n').problem).toMatch(/no PIO program/)
    expect(checkPioChallenge(c, FAST.replace('Pin(25)', 'Pin(15)')).problem).toMatch(
      /doesn't drive GP25 yet/
    )
    expect(checkPioChallenge(c, FAST.replace('set(pins, 0)', 'foo()')).problem).toMatch(/^Line \d+/)
  })

  it('explains a machine that is stuck waiting for data', () => {
    const src = findExample('pio_pwm')!.code.replace('sm.put(8)', '')
    const r = checkPioChallenge(parsePioChallenge('pin: 25\nduty: 25%'), src.replace('pull(noblock)', 'pull()'))
    expect(r.passed).toBe(false)
    expect(r.checks[0].text).toMatch(/waiting at pull\(\)/)
  })

  it('checks a serial bit and a measured pulse', () => {
    const uart = findExample('pio_uart_tx')!.code
    const r = checkPioChallenge(parsePioChallenge('pin: 0\nshortest: 8.68 us'), uart)
    expect(r.checks.at(-1)).toMatchObject({ ok: true })
    const pulse = findExample('pio_pulse_in')!.code
    const p = checkPioChallenge(parsePioChallenge('press: 16\npushes: 1'), pulse)
    expect(p.passed).toBe(true)
    const nopush = checkPioChallenge(parsePioChallenge('press: 16\npushes: 1'), pulse.replace('    push()', '    nop()'))
    expect(nopush.passed).toBe(false)
  })
})

describe('bundled PIO courses', async () => {
  const { loadCourses } = await import('../src/renderer/src/lib/courses')
  const { splitLessonSteps, splitSegments } = await import('../src/shared/lesson-steps')
  const pio = loadCourses().filter((c) => c.track === 'pio')

  it('lists PIO from zero, then LED strips with PIO', () => {
    expect(pio.map((c) => c.id)).toEqual(['pio', 'pio-strips'])
    expect(pio[0].lessons.map((l) => l.title)).toEqual([
      'Why PIO?',
      'Blink without the CPU',
      'A square wave',
      'Read a button',
      'Send serial',
      'Drive an LED strip'
    ])
  })

  const cases = pio.flatMap((c) =>
    c.lessons.flatMap((l) =>
      splitLessonSteps(l.body, l.title).flatMap((s) =>
        splitSegments(s.body)
          .filter((g) => g.kind === 'pio-challenge')
          .map((g) => ({ name: `${c.id}: ${l.title}: ${s.title}`, text: g.text, starter: l.code ?? '' }))
      )
    )
  )

  it('has the challenges', () => {
    expect(cases.length).toBe(6)
  })

  for (const k of cases) {
    it(`${k.name}: the answer passes and the starter doesn't`, () => {
      const c = parsePioChallenge(k.text)
      expect(c.errors).toEqual([])
      expect(c.answer).not.toBe('')
      const good = checkPioChallenge(c, c.answer)
      expect(good.problem, JSON.stringify(good)).toBeNull()
      expect(good.passed, JSON.stringify(good.checks)).toBe(true)
      if (k.name.includes('A DotStar driver')) return // the starter already ticks: it's a "check it works" step
      const bad = checkPioChallenge(c, k.starter)
      expect(bad.passed, JSON.stringify(bad.checks)).toBe(false)
    })
  }

  it('every program in the courses assembles', () => {
    for (const c of pio)
      for (const l of c.lessons) {
        if (!l.code?.includes('asm_pio')) continue
        const r = checkPioChallenge(parsePioChallenge('pushes: 0'), l.code)
        expect(r.problem, `${c.id}: ${l.title}`).toBeNull()
      }
  })
})
