import { describe, expect, it } from 'vitest'
import { partGlance, partKeyPins, partPlugs, partCodeExample } from '../src/renderer/src/components/part-details'
import type { PartDefinition } from '../src/shared/part'

/** The product page and peek card (grid → peek → full page): headline facts,
 *  the pins you'd wire, how it plugs in, and a first bit of code. */
const BUZZER = {
  id: 'modulino-buzzer',
  name: 'Modulino Buzzer',
  voltage: '3.3V',
  i2cAddresses: [0x3c],
  dimensions: { width: 41, height: 25.36 },
  mass_g: 4.2,
  headers: [
    { edge: 'top', pins: [{ name: 'PA0', type: 'io' }, { name: '3v3', type: 'pwr' }, { name: 'GND', type: 'gnd' }] },
    { edge: 'bottom', pins: [{ name: 'SCL', type: 'io', capabilities: ['i2c'] }, { name: 'SDA', type: 'io', capabilities: ['i2c'] }, { name: 'GND', type: 'gnd' }] }
  ],
  connectors: [
    { kind: 'qwiic', pins: [{ name: 'GND', type: 'gnd' }, { name: '3V3', type: 'pwr' }, { name: 'SDA', type: 'io', capabilities: ['i2c'] }, { name: 'SCL', type: 'io', capabilities: ['i2c'] }] },
    { kind: 'qwiic', pins: [{ name: 'GND-B', type: 'gnd' }] }
  ]
} as unknown as PartDefinition

describe('partGlance', () => {
  it('moves a voltage aside into the label so a long value fits its box', () => {
    const pi = { id: 'pi', name: 'Pi', voltage: '5V (GPIO 3.3V)', headers: [] } as unknown as PartDefinition
    expect(partGlance(pi)[0]).toEqual({ value: '5 V', label: 'logic, GPIO 3.3 V' })
  })

  it('leads with voltage, address, size and weight', () => {
    expect(partGlance(BUZZER)).toEqual([
      { value: '3.3 V', label: 'logic' },
      { value: '0x3c', label: 'I²C address' },
      { value: '41 × 25', label: 'mm' },
      { value: '4.2 g', label: 'weight' }
    ])
  })
  it('fills a sparse part with its pin count, and offers nothing it does not know', () => {
    const bare = { id: 'x', name: 'X', headers: [{ pins: [{ name: 'A', type: 'io' }, { name: 'B', type: 'io' }] }] } as unknown as PartDefinition
    expect(partGlance(bare)).toEqual([{ value: '2', label: 'pins' }])
    expect(partGlance({ id: 'y', name: 'Y', headers: [] } as unknown as PartDefinition)).toEqual([])
  })
})

describe('partKeyPins', () => {
  it("uses the plug's pins for a part you wire with a cable", () => {
    const { pins } = partKeyPins(BUZZER)
    expect(pins.map((p) => `${p.name}:${p.kind}`)).toEqual(['GND:gnd', '3V3:pwr', 'SDA:i2c', 'SCL:i2c'])
  })
  it('puts power, ground and bus pins first otherwise, once each', () => {
    const noPlug = { ...BUZZER, connectors: [] } as unknown as PartDefinition
    const { pins, more } = partKeyPins(noPlug)
    expect(pins.map((p) => p.kind)).toEqual(['gnd', 'pwr', 'i2c', 'i2c'])
    expect(more).toBe(1) // PA0
  })
})

describe('partPlugs', () => {
  it('counts plugs and header pins in words', () => {
    expect(partPlugs(BUZZER)).toEqual(['Qwiic × 2', '6 header pins'])
  })
})

describe('partCodeExample', () => {
  it('lifts the first Python block from the help page', () => {
    const part = { ...BUZZER, helpText: '# Buzzer\n\n```python\nfrom modulino import ModulinoBuzzer\nb = ModulinoBuzzer()\n```\n' } as unknown as PartDefinition
    expect(partCodeExample(part)).toBe('from modulino import ModulinoBuzzer\nb = ModulinoBuzzer()')
    expect(partCodeExample(BUZZER)).toBeUndefined()
  })
})
