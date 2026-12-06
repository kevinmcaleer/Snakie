import { describe, expect, it } from 'vitest'
import { classifyPartChange, stable } from '../src/shared/part-change'
import { addCredit, aliasClashes, canApproveChange, creditLine, readCredits, resolvePartAlias } from '../src/shared/part-credits'
import { voltageRange, worksWith } from '../src/shared/part-works-with'

const pin = (name: string, extra: Record<string, unknown> = {}) => ({ name, type: 'io', x: 0.1, y: 0.5, ...extra })
const part = (pins: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'hc-sr04',
  name: 'HC-SR04',
  voltage: '5V',
  headers: [{ edge: 'bottom', pins }],
  ...extra
})
const base = part([pin('VCC', { type: 'pwr', number: 1 }), pin('Trig', { number: 2 }), pin('Echo', { number: 3 }), pin('GND', { type: 'gnd', number: 4 })])
const files = [{ path: 'parts.yml', sha: 'a' }, { path: 'image.png', sha: 'b' }]

describe('classifyPartChange (#1451)', () => {
  it('a new part is new, and credits whoever made it', () => {
    expect(classifyPartChange(null, base, [], files)).toEqual({ kind: 'new', added: ['the part'], held: [] })
  })

  it('adding a 3D model is additive', () => {
    const r = classifyPartChange(base, { ...base, mesh: 'model.stl' }, files, [...files, { path: 'model.stl', sha: 'c' }])
    expect(r.kind).toBe('additive')
    expect(r.added).toContain('3D model')
  })

  it('reordering keys or changing whitespace is no change', () => {
    const reordered = JSON.parse(stable(base))
    expect(classifyPartChange(base, reordered, files, files).kind).toBe('none')
  })

  it('renaming a pin is held, with a reason', () => {
    const renamed = part([pin('VCC', { type: 'pwr', number: 1 }), pin('Trig', { number: 2 }), pin('ECHO_5V', { number: 3 }), pin('GND', { type: 'gnd', number: 4 })])
    const r = classifyPartChange(base, renamed, files, files)
    expect(r.kind).toBe('changing')
    expect(r.held[0]).toMatch(/Echo/)
  })

  it("changing a pin's number is held; moving where it's drawn is not", () => {
    const moved = part([pin('VCC', { type: 'pwr', number: 1, x: 0.2 }), pin('Trig', { number: 2 }), pin('Echo', { number: 3 }), pin('GND', { type: 'gnd', number: 4 })])
    expect(classifyPartChange(base, moved, files, files)).toMatchObject({ kind: 'additive', added: ['pinout'] })
    const renumbered = part([pin('VCC', { type: 'pwr', number: 1 }), pin('Trig', { number: 3 }), pin('Echo', { number: 3 }), pin('GND', { type: 'gnd', number: 4 })])
    expect(classifyPartChange(base, renumbered, files, files).kind).toBe('changing')
  })

  it('adding a pin is additive', () => {
    const more = part([...base.headers[0].pins, pin('OUT', { number: 5 })])
    expect(classifyPartChange(base, more, files, files)).toMatchObject({ kind: 'additive', added: ['pinout'] })
  })

  it('a repeated pin name (eight GNDs) losing one is held', () => {
    const two = part([pin('GND', { type: 'gnd' }), pin('GND', { type: 'gnd' })])
    const one = part([pin('GND', { type: 'gnd' })])
    expect(classifyPartChange(two, one, files, files).kind).toBe('changing')
  })

  it('changing the voltage, I2C address or an existing driver file is held', () => {
    expect(classifyPartChange(base, { ...base, voltage: '3.3V' }, files, files).kind).toBe('changing')
    const i2c = { ...base, i2cAddresses: [0x76] }
    expect(classifyPartChange(i2c, { ...i2c, i2cAddresses: [0x77] }, files, files).kind).toBe('changing')
    expect(classifyPartChange(i2c, { ...i2c, i2cAddresses: [0x76, 0x77] }, files, files).kind).toBe('additive')
    const withDriver = [...files, { path: 'hcsr04.py', sha: 'd' }]
    expect(classifyPartChange(base, base, withDriver, [...files, { path: 'hcsr04.py', sha: 'e' }]).kind).toBe('changing')
    expect(classifyPartChange(base, base, files, withDriver)).toMatchObject({ kind: 'additive', added: ['driver'] })
  })

  it('a better photo, how-to or description is additive', () => {
    const r = classifyPartChange(base, { ...base, description: 'Pings.' }, files, [{ path: 'parts.yml', sha: 'z' }, { path: 'image.png', sha: 'new' }, { path: 'help.md', sha: 'h' }])
    expect(r.kind).toBe('additive')
    expect(r.added).toEqual(expect.arrayContaining(['photo', 'how-to', 'details']))
  })
})

describe('credits (#1452)', () => {
  const file = readCredits({ 'hc-sr04': [{ name: 'Kev', login: 'kevinmcaleer', made: true, what: ['the part'], date: '2026-12-02' }], bad: 'x' })

  it('reads credits and drops malformed entries', () => {
    expect(Object.keys(file)).toEqual(['hc-sr04'])
  })

  it('the author and the maintainer may agree to a held change; others may not', () => {
    const withSam = addCredit(file, 'hc-sr04', { name: 'Sam', login: 'sam' }, ['back photo'], { date: '2026-12-05', pr: 9 })
    expect(canApproveChange('KevinMcAleer', withSam['hc-sr04'])).toBe(true)
    expect(canApproveChange('sam', withSam['hc-sr04'])).toBe(false)
    const samsPart = addCredit({}, 'new-part', { name: 'Sam', login: 'sam' }, ['the part'], { made: true, date: '2026-12-05' })
    expect(canApproveChange('sam', samsPart['new-part'])).toBe(true)
  })

  it('a second contribution adds to what the person did', () => {
    let f = addCredit(file, 'hc-sr04', { name: 'Priya', login: 'priya' }, ['3D model'], { date: '2026-12-04' })
    f = addCredit(f, 'hc-sr04', { name: 'Priya', login: 'priya' }, ['photo'], { date: '2026-12-05' })
    expect(f['hc-sr04']).toHaveLength(2)
    expect(f['hc-sr04'][1].what).toEqual(['3D model', 'photo'])
    expect(creditLine(f['hc-sr04'])).toEqual({ text: 'Made by Kev · 3D model and photo by Priya', more: 0 })
  })

  it('counts the rest after three', () => {
    const list = ['a', 'b', 'c', 'd'].map((n) => ({ name: n, what: ['photo'] }))
    expect(creditLine(list)).toEqual({ text: 'Photo by a · Photo by b · Photo by c', more: 1 })
  })
})

describe('aliases (#1446)', () => {
  const parts = [
    { id: 'raspberry-pi-zero-2w', aliases: ['pi-zero-2-w'] },
    { id: 'battery-18650', aliases: ['18650'] },
    { id: 'pico' }
  ]
  it('an old id finds the part', () => {
    expect(resolvePartAlias('pi-zero-2-w', parts)).toBe('raspberry-pi-zero-2w')
    expect(resolvePartAlias('pico', parts)).toBe('pico')
    expect(resolvePartAlias('nope', parts)).toBeNull()
  })
  it('an alias may not be another id or another part’s alias', () => {
    expect(aliasClashes(parts)).toEqual([])
    expect(aliasClashes([...parts, { id: 'x', aliases: ['pico', '18650'] }])).toHaveLength(2)
  })
})

describe('works with (#1449)', () => {
  it('reads the first voltage or range', () => {
    expect(voltageRange('3.3-5V')).toEqual([3.3, 5])
    expect(voltageRange('1.8–5.5V')).toEqual([1.8, 5.5])
    expect(voltageRange('5V logic, 5-12V motors')).toEqual([5, 5])
    expect(voltageRange('Servo supply per servo spec')).toBeNull()
  })
  it('3.3 V sensors work with the 3.3 V boards; 5 V-only parts and boards get none', () => {
    expect(worksWith({ family: 'Sensor', voltage: '2-6V' })).toEqual(['pico', 'esp32', 'xiao'])
    expect(worksWith({ family: 'Sensor', voltage: '5V' })).toEqual([])
    expect(worksWith({ family: 'Microcontroller', voltage: '3.3V', mcu: 'RP2040' })).toEqual([])
    expect(worksWith({ family: 'Power', voltage: '3.3V' })).toEqual([])
    expect(worksWith({ family: 'Sensor', voltage: '5V', worksWith: ['Pico', 'nonsense'] })).toEqual(['pico'])
  })
})
