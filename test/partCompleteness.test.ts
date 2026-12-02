import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  COMPLETENESS_ITEM_IDS,
  completenessSummary,
  isPlaceholderPinName,
  partCompleteness
} from '../src/shared/part-completeness'
import { partFromYaml, partToYaml } from '../src/shared/part-yaml'

const MINIMAL_YAML = `id: tiny
name: Tiny breakout
headers:
  - edge: top
    pins:
      - name: GND
        type: gnd
`

describe('partCompleteness (#1438)', () => {
  it('needs only a name and one pin to be usable', () => {
    const c = partCompleteness({ name: 'Tiny', headers: [{ pins: [{ name: 'GND' }] }] })
    expect(c.usable).toBe(true)
    expect(c.required).toEqual([])
    expect(c.total).toBe(8) // no bus pins, so no driver to ask for
  })

  it('counts pins on connectors (a Grove module has no headers)', () => {
    const c = partCompleteness({ name: 'Grove', headers: [], connectors: [{ pins: [{ name: 'SIG' }] }] })
    expect(c.usable).toBe(true)
  })

  it('asks for a driver only where one makes sense', () => {
    const has = (p: object): boolean =>
      partCompleteness({ name: 'x', ...p }).items.some((i) => i.id === 'driver')
    const pins = (caps: string[]): object => ({ headers: [{ pins: [{ name: 'A', type: 'io', capabilities: caps }] }] })
    expect(has(pins(['i2c']))).toBe(true)
    expect(has(pins(['uart']))).toBe(true)
    expect(has({ ...pins(['digital']), i2cAddresses: [0x76] })).toBe(true)
    expect(has(pins(['digital']))).toBe(false) // a button
    expect(has({ ...pins(['i2c', 'spi']), mcu: 'RP2040' })).toBe(false) // a board
    expect(has({ ...pins([]), library: { module: 'x' } })).toBe(true) // linked anyway
  })

  it('names what a part still needs before it is usable', () => {
    expect(partCompleteness({}).required).toEqual(['name', 'pins'])
    expect(partCompleteness({ name: 'x', headers: [{ pins: [] }] }).required).toEqual(['pins'])
    expect(partCompleteness({ name: '  ', headers: [{ pins: [{ name: 'A' }] }] }).required).toEqual(['name'])
  })

  it('never throws on garbage', () => {
    for (const junk of [null, undefined, 3, 'x', [], { headers: 'no' }, { headers: [null, { pins: [null] }] }]) {
      expect(() => partCompleteness(junk as never)).not.toThrow()
    }
    expect(partCompleteness(null).usable).toBe(false)
  })

  it('counts each optional item from a raw parts.yml shape', () => {
    const c = partCompleteness({
      name: 'Full',
      description: 'A sensor',
      manufacturer: 'Acme',
      image: 'front.png',
      rear: { image: 'back.png' },
      headers: [{ pins: [{ name: 'VCC' }, { name: 'SDA', capabilities: ['i2c'] }] }],
      library: { module: 'acme' },
      mesh: 'model.stl',
      dimensions: { width: 20, height: 10 },
      help: 'help.md'
    })
    expect(c.done).toBe(9)
    expect(c.ratio).toBe(1)
    expect(c.missing).toEqual([])
    expect(completenessSummary(c)).toBe('9 of 9: complete')
  })

  it('accepts the app’s inlined fields too', () => {
    const c = partCompleteness({
      name: 'App',
      headers: [{ pins: [{ name: 'A' }] }],
      imageData: 'data:image/png;base64,AA',
      rear: { imageData: 'data:image/png;base64,AA' },
      helpText: '# How to'
    })
    const done = c.items.filter((i) => i.done).map((i) => i.id)
    expect(done).toEqual(expect.arrayContaining(['photo-front', 'photo-back', 'help']))
  })

  it('counts drivers as well as a library link', () => {
    const c = partCompleteness({ name: 'x', headers: [{ pins: [{ name: 'A' }] }], drivers: [{ source: 'a.py' }] })
    expect(c.total).toBe(9)
    expect(c.items.find((i) => i.id === 'driver')?.done).toBe(true)
  })

  it('does not count numbered-only pin names as named', () => {
    for (const n of ['1', '12', 'pin 12', 'PIN_4', '', '  ']) expect(isPlaceholderPinName(n)).toBe(true)
    for (const n of ['GND', '3V3', 'GP0', 'SDA', 'D2', 'P3']) expect(isPlaceholderPinName(n)).toBe(false)
    const c = partCompleteness({ name: 'x', headers: [{ pins: [{ name: 'GND' }, { name: '2' }] }] })
    expect(c.items.find((i) => i.id === 'pin-names')?.done).toBe(false)
  })

  it('ignores zero or missing dimensions', () => {
    const base = { name: 'x', headers: [{ pins: [{ name: 'A' }] }] }
    expect(partCompleteness({ ...base, dimensions: { width: 0, height: 5 } }).items.find((i) => i.id === 'dimensions')?.done).toBe(false)
  })

  it('suggests the most useful missing item first', () => {
    const c = partCompleteness({ name: 'x', headers: [{ pins: [{ name: 'A' }] }], description: 'd' })
    expect(c.missing[0].id).toBe('photo-front')
    expect(completenessSummary(c)).toBe('2 of 8: add a photo of the front')
  })

  it('words every item as an invitation, not an error', () => {
    const c = partCompleteness({})
    for (const i of c.items) {
      expect(i.invite).not.toMatch(/missing|required|error|must|invalid/i)
      expect(i.invite.charAt(0)).toBe(i.invite.charAt(0).toUpperCase())
    }
    expect(completenessSummary(c)).toMatch(/get started/)
    expect(COMPLETENESS_ITEM_IDS).toHaveLength(9)
  })

  it('scores every bundled Standard library part as usable', () => {
    const root = 'examples/parts/snakie-standard'
    const unusable = readdirSync(root)
      .filter((d) => existsSync(`${root}/${d}/parts.yml`))
      .filter((d) => !partCompleteness(parse(readFileSync(`${root}/${d}/parts.yml`, 'utf-8'))).usable)
    expect(unusable).toEqual([])
  })

  it('round-trips a name-and-one-pin part through parts.yml', () => {
    const part = partFromYaml(MINIMAL_YAML)
    expect(part.name).toBe('Tiny breakout')
    expect(partCompleteness(part).usable).toBe(true)
    const again = partFromYaml(partToYaml(part))
    expect(again.headers[0].pins[0].name).toBe('GND')
    expect(partCompleteness(again).done).toBe(1)
  })

  it('has no runtime imports, so the catalogue validator can use it alone', () => {
    const src = readFileSync('src/shared/part-completeness.ts', 'utf-8')
    expect(src).not.toMatch(/^import\s(?!type)/m)
  })
})
