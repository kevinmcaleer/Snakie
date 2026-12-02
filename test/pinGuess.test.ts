import { describe, expect, it } from 'vitest'
import type { PartPin } from '../src/shared/part'
import {
  applyPinRole,
  boardSizeForPins,
  guessPinRole,
  headersFromNames,
  parsePinNames,
  renamePinWithGuess,
  roleOfPin
} from '../src/shared/pin-guess'
import { normaliseProductUrl, parseProductPage, pinNamesFromText } from '../src/shared/product-page'

describe('guessPinRole', () => {
  const cases: Array<[string, ReturnType<typeof guessPinRole>]> = [
    ['GND', 'ground'],
    ['gnd2', 'ground'],
    ['VSS', 'ground'],
    ['VCC', 'power'],
    ['3V3', 'power'],
    ['3.3V', 'power'],
    ['5V', 'power'],
    ['2-6V', 'power'],
    ['VIN', 'power'],
    ['VBUS', 'power'],
    ['SDA', 'i2c-sda'],
    ['I2C_SDA', 'i2c-sda'],
    ['SCL', 'i2c-scl'],
    ['MOSI', 'spi'],
    ['SCK', 'spi'],
    ['CS', 'spi'],
    ['TX', 'uart'],
    ['RXD', 'uart'],
    ['A0', 'analog'],
    ['ADC2', 'analog'],
    ['GP0', 'io'],
    ['INT', 'io'],
    ['D7', 'io'],
    ['12', null],
    ['', null]
  ]
  for (const [name, role] of cases) it(`${JSON.stringify(name)} → ${role}`, () => expect(guessPinRole(name)).toBe(role))
})

describe('applyPinRole / roleOfPin', () => {
  it('round-trips every role and keeps position', () => {
    for (const role of ['power', 'ground', 'i2c-sda', 'i2c-scl', 'io', 'analog', 'spi', 'uart', 'other'] as const) {
      const p = applyPinRole({ name: 'X', type: 'io', x: 0.2, y: 0.9, number: 3 }, role)
      expect(roleOfPin(p)).toBe(role)
      expect(p.x).toBe(0.2)
      expect(p.number).toBe(3)
    }
  })
  it('sets the SPI and UART signal from the name', () => {
    expect(applyPinRole<PartPin>({ name: 'MISO', type: 'io' }, 'spi').signals).toEqual({ spi: 'RX' })
    expect(applyPinRole<PartPin>({ name: 'RX', type: 'io' }, 'uart').signals).toEqual({ uart: 'RX' })
  })
  it('drops bus signals when a pin becomes power', () => {
    const p = applyPinRole({ name: 'SDA', type: 'io', capabilities: ['i2c'], signals: { i2c: 'SDA' } }, 'power')
    expect(p).toEqual({ name: 'SDA', type: 'pwr' })
  })
  it('keeps extra capabilities when the role is unchanged', () => {
    const p = { name: 'GP2', type: 'io' as const, capabilities: ['digital' as const, 'pwm' as const] }
    expect(applyPinRole(p, 'io')).toBe(p)
  })
  it('renaming re-guesses unless the role was chosen by hand', () => {
    const p = { name: 'P0', type: 'io' as const }
    expect(roleOfPin(renamePinWithGuess(p, 'GND', false))).toBe('ground')
    expect(roleOfPin(renamePinWithGuess(p, 'GND', true))).toBe('io')
  })
})

describe('parsePinNames', () => {
  it('splits on commas and new lines, or spaces when there are none', () => {
    expect(parsePinNames('2-6V, SDA, SCL, INT, GND')).toEqual(['2-6V', 'SDA', 'SCL', 'INT', 'GND'])
    expect(parsePinNames('VCC\nGND\n\nSCL')).toEqual(['VCC', 'GND', 'SCL'])
    expect(parsePinNames('VCC GND SCL SDA')).toEqual(['VCC', 'GND', 'SCL', 'SDA'])
    expect(parsePinNames('   ')).toEqual([])
  })
})

describe('headersFromNames', () => {
  it('numbers and guesses each pin on one edge', () => {
    const [h] = headersFromNames(['VCC', 'GND', 'SDA'], 'bottom')
    expect(h.edge).toBe('bottom')
    expect(h.pins.map((p) => [p.number, roleOfPin(p)])).toEqual([
      [1, 'power'],
      [2, 'ground'],
      [3, 'i2c-sda']
    ])
  })
  it('lays a chip out down the left and up the right', () => {
    const hs = headersFromNames(['1', '2', '3', '4', '5'], 'sides')
    expect(hs.map((h) => h.edge)).toEqual(['left', 'right'])
    expect(hs[0].pins.map((p) => p.name)).toEqual(['1', '2', '3'])
    expect(hs[1].pins.map((p) => p.name)).toEqual(['5', '4'])
  })
})

describe('boardSizeForPins', () => {
  it('grows the board to fit the 2.54 mm pitch, never shrinks it', () => {
    expect(boardSizeForPins(10, 'bottom', { width: 20, height: 20 })).toEqual({ width: 27.94, height: 20 })
    expect(boardSizeForPins(3, 'bottom', { width: 20, height: 20 })).toEqual({ width: 20, height: 20 })
    expect(boardSizeForPins(40, 'sides', { width: 21, height: 20 })).toEqual({ width: 21, height: 53.34 })
  })
})

describe('parseProductPage', () => {
  const html = `<html><head>
    <title>BME280 Breakout - Temperature, Pressure, Humidity Sensor | Pimoroni</title>
    <meta property="og:site_name" content="Pimoroni">
    <meta property="og:title" content="BME280 Breakout &amp; friends | Pimoroni">
    <meta property="og:image" content="//shop.pimoroni.com/img/bme280.jpg">
    <meta name="description" content="Measure temperature, pressure and humidity.">
  </head><body><p>Pinout: 2-6V, SDA, SCL, INT, GND</p><script>var x = "Pins: a, b"</script></body></html>`
  it('reads the name, photo, maker, description and pins', () => {
    expect(parseProductPage(html, 'https://shop.pimoroni.com/products/bme280')).toEqual({
      name: 'BME280 Breakout & friends',
      description: 'Measure temperature, pressure and humidity.',
      manufacturer: 'Pimoroni',
      imageUrl: 'https://shop.pimoroni.com/img/bme280.jpg',
      pinNames: ['2-6V', 'SDA', 'SCL', 'INT', 'GND']
    })
  })
  it('falls back to <title> and copes with an empty page', () => {
    expect(parseProductPage('<title>Thing</title>', 'https://x.com/').name).toBe('Thing')
    expect(parseProductPage('', 'https://x.com/')).toEqual({})
  })
  it('ignores sentences that only start with "Pins"', () => {
    expect(pinNamesFromText('Pins: these are soldered on for you, so no work needed')).toBeUndefined()
  })
})

describe('normaliseProductUrl', () => {
  it('adds https and refuses non-web links', () => {
    expect(normaliseProductUrl('shop.pimoroni.com/products/bme280')).toBe('https://shop.pimoroni.com/products/bme280')
    expect(normaliseProductUrl('javascript:alert(1)')).toBeNull()
    expect(normaliseProductUrl('nope')).toBeNull()
  })
})
