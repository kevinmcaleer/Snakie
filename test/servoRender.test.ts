import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ServoInstrument } from '../src/renderer/src/components/ServoInstrument'
import { INSTRUMENTS } from '../src/renderer/src/components/instruments-registry'

const def = INSTRUMENTS.find((d) => d.id === 'servo')!
const html = renderToStaticMarkup(createElement(ServoInstrument, { def, docked: true }))

describe('ServoInstrument render', () => {
  it('registers a servo singleton in the instruments table', () => {
    expect(def).toBeTruthy()
    expect(def.kind).toBe('singleton')
    expect(def.group).toBe('output')
    expect(def.hints).toContain('servo')
  })

  it('draws the top-down dial with the arm at the default 90° (pointing up)', () => {
    expect(html).toContain('servopanel__dial')
    expect(html).toContain('servopanel__arm')
    expect(html).toContain('servopanel__hub')
    // At 90° the arm is vertical: it ends at x = 100 (CX), above the pivot.
    expect(html).toMatch(/servopanel__arm"[^>]*x2="100"/)
    expect(html).toContain('>90°</text>')
  })

  it('opens on Follow code, with By hand beside it', () => {
    expect(html).toMatch(/aria-pressed="true"[^>]*>Follow code</)
    expect(html).toMatch(/aria-pressed="false"[^>]*>By hand</)
    expect(html).toContain('Press Run to follow your code')
    expect(html).toContain('1.50 ms') // 90° is a 1.5 ms pulse
  })

  it('has the slider and Sweep, never disabled, and keeps limits behind "Limits and pin"', () => {
    expect(html).toContain('servopanel__slider')
    expect(html).toContain('Sweep')
    expect(html).not.toContain('disabled')
    expect(html).toMatch(/aria-expanded="false"[^>]*>.*Limits and pin/)
    expect(html).not.toContain('Detach')
  })
})
