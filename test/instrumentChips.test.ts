import { describe, expect, it } from 'vitest'
import { chipDefs, ledChipState } from '../src/renderer/src/components/instrument-chips'

const defs = [{ id: 'scope' }, { id: 'plotter' }, { id: 'led' }, { id: 'servo' }, { id: 'buzzer' }]

describe('chipDefs', () => {
  it('lists what the file uses first, then anything else that is open', () => {
    const got = chipDefs(defs, new Set(['servo', 'led']), (id) => id === 'plotter' || id === 'led')
    expect(got.map((d) => d.id)).toEqual(['led', 'servo', 'plotter'])
  })

  it('has no chips for a file that uses nothing with nothing open', () => {
    expect(chipDefs(defs, new Set(), () => false)).toEqual([])
  })
})

describe('ledChipState', () => {
  it('follows the board LED the program drives', () => {
    expect(ledChipState([{ kind: 'p', pin: 'LED', value: 1 }])).toBe(true)
    expect(ledChipState([{ kind: 'p', pin: 'led', value: 0 }])).toBe(false)
    expect(ledChipState([{ kind: 'w', pin: 'LED', value: 20000 }])).toBe(true)
  })

  it('says nothing until the program touches the LED', () => {
    expect(ledChipState([])).toBeNull()
    expect(ledChipState([{ kind: 'p', pin: 'GP15', value: 1 }])).toBeNull()
  })
})

describe('in use: calls into the instruments module', () => {
  it('counts the Plotter as in use when the code calls inst.plot', async () => {
    const { deriveInUse } = await import('../src/renderer/src/components/instruments-registry')
    const code =
      'from machine import Pin\nimport instruments as inst\nled = Pin("LED", Pin.OUT)\ninst.plot(led.value())\n'
    expect(deriveInUse(code, true).has('plotter')).toBe(true)
    expect(
      deriveInUse('from machine import Pin\nled = Pin("LED", Pin.OUT)\n', true).has('plotter')
    ).toBe(false)
  })
})
