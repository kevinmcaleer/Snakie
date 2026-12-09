import { describe, expect, it } from 'vitest'
import {
  PIO_TEMPLATES,
  filterPioTemplates,
  findPioTemplate,
  templateChangeLine
} from '../src/shared/pio/templates'
import { findExample } from '../src/renderer/src/examples'
import { readPioFile } from '../src/shared/pio/assemble'

describe('PIO starter templates', () => {
  it('every template opens a bundled example that assembles', () => {
    expect(PIO_TEMPLATES).toHaveLength(7)
    for (const t of PIO_TEMPLATES) {
      const ex = findExample(t.example)
      expect(ex, t.example).toBeDefined()
      const file = readPioFile(ex!.code)
      expect(file.programs.length, t.example).toBeGreaterThan(0)
      for (const p of file.programs) expect(p.error, `${t.example} ${p.name}`).toBeNull()
    }
  })

  it('every "what to change" item points at a real line', () => {
    for (const t of PIO_TEMPLATES) {
      const code = findExample(t.example)!.code
      expect(t.changes.length).toBeGreaterThan(0)
      for (const c of t.changes) {
        const line = templateChangeLine(code, c)
        expect(line, `${t.example}: ${c.find}`).not.toBeNull()
        expect(code.split('\n')[line! - 1]).toContain(c.find)
      }
    }
  })

  it('finds a template by its pick key and filters by words', () => {
    expect(findPioTemplate('tpl:pio_pwm')?.title).toBe('Dim an LED (PWM)')
    expect(findPioTemplate('pull')).toBeUndefined()
    expect(filterPioTemplates('strip').map((t) => t.example)).toEqual([
      'pio_neopixel',
      'pio_dotstar'
    ])
    expect(filterPioTemplates('')).toHaveLength(7)
  })

  it('follows the line when the file moves', () => {
    const c = PIO_TEMPLATES[0].changes[0]
    expect(templateChangeLine(`# new line\n${findExample('pio_blink')!.code}`, c)).toBe(33)
  })
})
