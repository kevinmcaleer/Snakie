import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { partFromYaml } from '../src/shared/part-yaml'
import type { PartDefinition } from '../src/shared/part'
import { PartBody } from '../src/renderer/src/components/part-body'
import { blankPart } from '../src/renderer/src/components/part-editor.util'
import {
  placeLabels,
  rectsOverlap,
  type LabelRect,
  type LabelRequest
} from '../src/renderer/src/components/part-label-layout'

const board: LabelRect = { x: 100, y: 100, hw: 100, hh: 100 }
const req = (key: string, x: number, y: number, extra: Partial<LabelRequest> = {}): LabelRequest => ({
  key,
  at: { x, y, hw: 5, hh: 5 },
  home: { x, y: y + 16 },
  texts: [
    { text: `${key} · GP1`, hw: 24, hh: 5 },
    { text: key, hw: 10, hh: 5 }
  ],
  ...extra
})
const place = (labels: LabelRect[], requests: LabelRequest[], glyphs: LabelRect[] = []) =>
  placeLabels({ board, labels, glyphs, requests })

describe('placeLabels', () => {
  it('leaves a label in its usual place when nothing is there', () => {
    expect(place([], [req('LED', 100, 100)]).get('LED')).toEqual({ x: 100, y: 116, text: 'LED · GP1' })
  })

  it('moves a component label, never the pin label it would have hit', () => {
    const pin = { x: 100, y: 116, hw: 30, hh: 7 }
    const led = place([pin], [req('LED', 100, 100)]).get('LED')!
    expect(rectsOverlap({ x: led.x, y: led.y, hw: 24, hh: 5 }, pin)).toBe(false)
  })

  it('gives the better spot to whichever comes first', () => {
    const out = place([], [req('CONN', 100, 100), req('LED', 104, 100)])
    expect(out.get('CONN')).toMatchObject({ x: 100, y: 116 })
    expect(out.get('LED')).not.toMatchObject({ y: 116 })
  })

  it('keeps a hand-placed label where it is, and works round it', () => {
    const out = place([], [req('CONN', 100, 100), req('LED', 100, 60, { home: { x: 100, y: 116 }, fixed: true })])
    expect(out.get('LED')).toMatchObject({ x: 100, y: 116 })
    expect(out.get('CONN')).not.toMatchObject({ y: 116 })
  })

  it('moves a hand-placed label that covers a pin label', () => {
    const pin = { x: 100, y: 160, hw: 30, hh: 7 }
    const led = place([pin], [req('LED', 100, 100, { home: { x: 100, y: 160 }, fixed: true })]).get('LED')!
    expect(rectsOverlap({ x: led.x, y: led.y, hw: 24, hh: 5 }, pin)).toBe(false)
  })

  it('uses the short name in a tight spot', () => {
    // Walls either side leave a gap only the short name fits.
    const walls = [-1, 1].map((d) => ({ x: 100 + d * 113, y: 100, hw: 100, hh: 200 }))
    expect(place(walls, [req('LED', 100, 100)]).get('LED')?.text).toBe('LED')
  })

  it('leaves the label out rather than print it over another', () => {
    expect(place([{ x: 100, y: 100, hw: 500, hh: 500 }], [req('LED', 100, 100)]).has('LED')).toBe(false)
  })

  it('draws a line back when the label has to move away', () => {
    // Text above, below and both sides, with a gap below just wide enough for a line.
    const text = [
      { x: 100, y: 84, hw: 90, hh: 8 },
      { x: 58, y: 108, hw: 36, hh: 14 },
      { x: 142, y: 108, hw: 36, hh: 14 }
    ]
    const out = place(text, [req('LED', 100, 100)]).get('LED')!
    expect(out.y).toBeGreaterThan(120)
    expect(out.leader).toBeDefined()
    // Walled in completely, a line would have to cross the wall: leave it out.
    expect(place([{ x: 100, y: 100, hw: 28, hh: 24 }], [req('LED', 100, 100)]).has('LED')).toBe(false)
  })
})

/** Pull every component name out of the rendered SVG, with the box it occupies. */
const names = (part: PartDefinition, box: { x: number; y: number; w: number; h: number }) => {
  const html = renderToStaticMarkup(createElement(PartBody, { part, box, boxedPins: true, capsPins: 'all' }))
  const layer = html.slice(html.indexOf('class="pcv__names"'))
  return [...layer.matchAll(/<text[^>]*?(?:transform="rotate\((-?[\d.]+)[^"]*")?[^>]*><tspan x="([-\d.]+)" y="([-\d.]+)">([^<]*)</g)].map((m) => {
    const hw = (m[4].length * 9 * 0.6) / 2
    const turned = Math.abs(Number(m[1] ?? 0)) % 180 === 90
    return { text: m[4], x: Number(m[2]), y: Number(m[3]) - 3.06, hw: turned ? 5 : hw, hh: turned ? hw : 5 }
  })
}

const STD = join(__dirname, '..', 'examples', 'parts', 'snakie-standard')
describe('Standard parts', () => {
  for (const id of readdirSync(STD)) {
    let part: PartDefinition
    try {
      part = partFromYaml(readFileSync(join(STD, id, 'parts.yml'), 'utf8'))
    } catch {
      continue
    }
    const asks = [...(part.connectors ?? []), ...(part.onboardLeds ?? []), ...(part.buttons ?? [])]
    if (!asks.some((a) => !a.labelHidden)) continue
    it(`${id}: no two component names overlap`, () => {
      const aspect = part.dimensions ? part.dimensions.width / part.dimensions.height : (part.aspect ?? 1)
      for (const h of [240, 420]) {
        const got = names(part, { x: 0, y: 0, w: h * aspect, h })
        got.forEach((a, i) => got.slice(i + 1).forEach((b) => expect(rectsOverlap(a, b), `${a.text} / ${b.text}`).toBe(false)))
      }
    })
  }
})

describe('pins come first', () => {
  const box = { x: 0, y: 0, w: 240, h: 240 }
  const render = (part: PartDefinition): string =>
    renderToStaticMarkup(createElement(PartBody, { part, box, boxedPins: true, capsPins: 'all' }))

  it('never moves a pin label to make room for an LED', () => {
    const pin = { name: 'GND', type: 'gnd', x: 0.5, y: 0.97, rotation: 90 }
    const base = { ...blankPart(), headers: [{ edge: 'bottom', pins: [pin] }] } as PartDefinition
    const pinText = (html: string): string => html.match(/<text[^>]*class="pcv__pin-label"[^>]*>/)![0]
    const withLed = { ...base, onboardLeds: [{ kind: 'single', gpio: 1, x: 0.5, y: 0.97 }] } as PartDefinition
    expect(pinText(render(withLed))).toBe(pinText(render(base)))
    expect(render(withLed)).toContain('LED · GP1</tspan>')
  })

  it('gives every component its full name on hover, even with the label hidden', () => {
    const part = {
      ...blankPart(),
      onboardLeds: [{ kind: 'single', gpio: 25, x: 0.5, y: 0.5, labelHidden: true }]
    } as PartDefinition
    expect(render(part)).toContain('<title>LED · GP25</title>')
    expect(render(part)).not.toContain('LED · GP25</tspan>')
  })

  it("labels a side-on socket's contacts on separate lines", () => {
    const part = {
      ...blankPart(),
      headers: [],
      dimensions: { width: 30, height: 30 },
      connectors: [
        { kind: 'qwiic', x: 0.95, y: 0.2, rotation: 90, pins: ['GND', '3V3', 'SDA', 'SCL'].map((name) => ({ name, type: 'other' })) }
      ]
    } as PartDefinition
    const rows = [...render(part).matchAll(/<text x="[^"]+" y="([^"]+)"[^>]*class="pcv__pin-label"/g)].map((m) => m[1])
    expect(rows).toHaveLength(4)
    expect(new Set(rows).size).toBe(4)
  })
})

describe('Mighty FX contact labels', () => {
  const part = partFromYaml(readFileSync(join(STD, 'mighty-fx', 'parts.yml'), 'utf8'))
  const html = renderToStaticMarkup(
    createElement(PartBody, { part, box: { x: 0, y: 0, w: 425, h: 240 }, boxedPins: true, capsPins: 'all' })
  )
  it('says GP3, not a bare number in a box', () => {
    expect(html).toMatch(/>1R<\/text><text[^>]*class="pcv__pin-var"[^>]*>GP3</)
    expect(html).not.toContain('pcv__pin-numbox')
  })
  it('names all 61 contacts', () => {
    expect(html.match(/class="pcv__pin-label"/g)).toHaveLength(61)
  })
})

describe('a crowded board', () => {
  it('names every LED in a tight row', () => {
    const part = {
      ...blankPart(),
      onboardLeds: Array.from({ length: 6 }, (_, i) => ({ kind: 'single', label: `L${i}`, gpio: i, x: 0.2 + i * 0.12, y: 0.5 }))
    } as PartDefinition
    expect(names(part, { x: 0, y: 0, w: 240, h: 240 })).toHaveLength(6)
  })
})
