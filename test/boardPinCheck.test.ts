import { describe, it, expect } from 'vitest'
import { validateBusPins, boardPinsFromPart, type BoardPinInfo } from '../src/renderer/src/components/board-pin-check'

// A slice of the real Pico bus map: I2C0 = GP0(SDA)/GP1(SCL) & GP4/GP5,
// I2C1 = GP2/GP3 & GP6/GP7; SPI0 sck=GP2 mosi=GP3 miso=GP0 cs=GP1; UART1 = GP4/GP5.
const PICO: BoardPinInfo[] = [
  { gpio: 0, label: 'GP0', capabilities: ['i2c', 'spi'], signals: { i2c: 'SDA', spi: 'RX' }, buses: { i2c: 0, spi: 0 } },
  { gpio: 1, label: 'GP1', capabilities: ['i2c', 'spi'], signals: { i2c: 'SCL', spi: 'CSn' }, buses: { i2c: 0, spi: 0 } },
  { gpio: 2, label: 'GP2', capabilities: ['i2c', 'spi'], signals: { i2c: 'SDA', spi: 'SCK' }, buses: { i2c: 1, spi: 0 } },
  { gpio: 3, label: 'GP3', capabilities: ['i2c', 'spi'], signals: { i2c: 'SCL', spi: 'TX' }, buses: { i2c: 1, spi: 0 } },
  { gpio: 6, label: 'GP6', capabilities: ['i2c'], signals: { i2c: 'SDA' }, buses: { i2c: 1 } },
  { gpio: 7, label: 'GP7', capabilities: ['i2c'], signals: { i2c: 'SCL' }, buses: { i2c: 1 } },
  { gpio: 4, label: 'GP4', capabilities: ['uart'], signals: { uart: 'TX' }, buses: { uart: 1 } },
  { gpio: 5, label: 'GP5', capabilities: ['uart'], signals: { uart: 'RX' }, buses: { uart: 1 } },
  { gpio: 25, label: 'GP25', capabilities: ['digital'] }
]

describe('validateBusPins — I2C', () => {
  it('accepts a correct I2C0 wiring', () => {
    expect(validateBusPins('i2c = I2C(0, sda=Pin(0), scl=Pin(1))', PICO)).toEqual([])
  })

  it('flags id=0 when the pins are on I2C1, and offers a fix to id=1', () => {
    const src = 'i2c = I2C(0, sda=Pin(6), scl=Pin(7))'
    const diags = validateBusPins(src, PICO)
    expect(diags).toHaveLength(1)
    expect(diags[0].message).toMatch(/id=0, but these pins are I2C1/)
    expect(diags[0].fix?.text).toBe('1')
    // The fix/diagnostic targets the `0` in `I2C(0,` (column of that digit).
    expect(src.slice(diags[0].startCol - 1, diags[0].endCol - 1)).toBe('0')
    expect(diags[0].fix?.title).toBe('Change I2C id to 1')
  })

  it('resolves pins passed as variables before validating (the GP0 report)', () => {
    const src = ['sda = Pin(6)', 'scl = Pin(7)', 'id = 0', 'i2c = I2C(id=0, sda=sda, scl=scl)'].join('\n')
    const diags = validateBusPins(src, PICO)
    expect(diags).toHaveLength(1)
    expect(diags[0].line).toBe(4)
    expect(diags[0].message).toMatch(/these pins are I2C1/)
    expect(diags[0].fix?.text).toBe('1')
  })

  it('flags a pin with no I2C capability', () => {
    const diags = validateBusPins('i2c = I2C(0, sda=Pin(25), scl=Pin(1))', PICO)
    expect(diags.some((d) => /GP25 can't be used as I2C SDA/.test(d.message))).toBe(true)
  })

  it('flags swapped SDA/SCL roles', () => {
    const diags = validateBusPins('i2c = I2C(0, sda=Pin(1), scl=Pin(0))', PICO)
    // GP1 is SCL used as sda; GP0 is SDA used as scl.
    expect(diags.some((d) => /GP1 is I2C0 SCL — not SDA/.test(d.message))).toBe(true)
    expect(diags.some((d) => /GP0 is I2C0 SDA — not SCL/.test(d.message))).toBe(true)
  })

  it('flags SDA/SCL resolving to different I2C buses', () => {
    const diags = validateBusPins('i2c = I2C(0, sda=Pin(0), scl=Pin(3))', PICO)
    expect(diags.some((d) => /different I2C buses \(I2C0 vs I2C1\)/.test(d.message))).toBe(true)
  })

  it('accepts bare pin numbers and GP-labels', () => {
    expect(validateBusPins('i2c = I2C(1, sda=6, scl=7)', PICO)).toEqual([])
    expect(validateBusPins('i2c = I2C(1, sda="GP6", scl="GP7")', PICO)).toEqual([])
  })
})

describe('validateBusPins — SPI + UART', () => {
  it('accepts a correct SPI0 wiring and flags a wrong id', () => {
    expect(validateBusPins('spi = SPI(0, sck=Pin(2), mosi=Pin(3), miso=Pin(0))', PICO)).toEqual([])
    const diags = validateBusPins('spi = SPI(1, sck=Pin(2), mosi=Pin(3), miso=Pin(0))', PICO)
    expect(diags).toHaveLength(1)
    expect(diags[0].message).toMatch(/SPI id=1, but these pins are SPI0/)
    expect(diags[0].fix?.text).toBe('0')
  })

  it('validates UART tx/rx and the bus id', () => {
    expect(validateBusPins('u = UART(1, tx=Pin(4), rx=Pin(5))', PICO)).toEqual([])
    const diags = validateBusPins('u = UART(0, tx=Pin(4), rx=Pin(5))', PICO)
    expect(diags[0].message).toMatch(/UART id=0, but these pins are UART1/)
    expect(diags[0].fix?.text).toBe('1')
  })
})

describe('validateBusPins — guards', () => {
  it('stays silent when the board carries no bus metadata', () => {
    const plain: BoardPinInfo[] = [{ gpio: 0, label: 'GP0', capabilities: ['digital'] }]
    expect(validateBusPins('i2c = I2C(0, sda=Pin(0), scl=Pin(1))', plain)).toEqual([])
  })

  it('says nothing about a bus the board never mentions (the Pico UART report)', () => {
    // I2C on every pin, UART on none: the part's author left UART out, which
    // is not the same as the board having no UART.
    const noUart: BoardPinInfo[] = [
      { gpio: 0, label: 'GP0', capabilities: ['i2c'], signals: { i2c: 'SDA' }, buses: { i2c: 0 } },
      { gpio: 1, label: 'GP1', capabilities: ['i2c'], signals: { i2c: 'SCL' }, buses: { i2c: 0 } },
      { gpio: 25, label: 'GP25', capabilities: ['digital'] }
    ]
    expect(validateBusPins('uart = UART(0, baudrate=1000000, tx=Pin(0), rx=Pin(1))', noUart)).toEqual([])
    // A bus it does describe is still checked.
    expect(validateBusPins('i2c = I2C(0, sda=Pin(25), scl=Pin(1))', noUart)).toHaveLength(1)
  })

  it('trusts the chip over an incomplete board part', () => {
    const pins = boardPinsFromPart({
      mcu: 'RP2040',
      headers: [{ pins: [
        { gpio: 0, name: 'GP0', capabilities: ['digital', 'i2c'], signals: { i2c: 'SDA' }, buses: { i2c: 0 } },
        { gpio: 1, name: 'GP1', capabilities: ['digital', 'i2c'], signals: { i2c: 'SCL' }, buses: { i2c: 0 } },
        { gpio: 4, name: 'GP4', capabilities: ['digital'] },
        { gpio: 5, name: 'GP5', capabilities: ['digital'] }
      ] }]
    })
    expect(validateBusPins('u = UART(0, tx=Pin(0), rx=Pin(1))', pins)).toEqual([])
    expect(validateBusPins('u = UART(1, tx=Pin(4), rx=Pin(5))', pins)).toEqual([])
    expect(validateBusPins('u = UART(0, tx=Pin(4), rx=Pin(5))', pins)[0].message).toMatch(/these pins are UART1/)
    // The dropdowns' capabilities are the part's own, untouched.
    expect(pins.map((p) => p.capabilities)).toEqual([['digital', 'i2c'], ['digital', 'i2c'], ['digital'], ['digital']])
  })

  it('checks nothing on a chip that routes buses to any pin', () => {
    const pins = boardPinsFromPart({
      mcu: 'ESP32',
      headers: [{ pins: [
        { gpio: 16, name: 'RX2', capabilities: ['digital', 'uart'], signals: { uart: 'RX' }, buses: { uart: 2 } },
        { gpio: 17, name: 'TX2', capabilities: ['digital', 'uart'], signals: { uart: 'TX' }, buses: { uart: 2 } },
        { gpio: 21, name: 'D21', capabilities: ['digital'] }
      ] }]
    })
    expect(validateBusPins('u = UART(1, tx=Pin(21), rx=Pin(17))', pins)).toEqual([])
  })

  it('ignores pins not on the board (custom/unknown) rather than false-flagging', () => {
    expect(validateBusPins('i2c = I2C(0, sda=Pin(40), scl=Pin(41))', PICO)).toEqual([])
  })

  it('boardPinsFromPart flattens header + connector pins with gpio', () => {
    const pins = boardPinsFromPart({
      headers: [{ pins: [{ gpio: 0, name: 'GP0', capabilities: ['i2c'], signals: { i2c: 'SDA' }, buses: { i2c: 0 } }] }],
      connectors: [{ pins: [{ gpio: 4, name: 'SDA', capabilities: ['i2c'], signals: { i2c: 'SDA' }, buses: { i2c: 0 } }, { name: 'GND' }] }]
    })
    expect(pins.map((p) => p.gpio)).toEqual([0, 4])
  })

  it('boardPinsFromPart includes a user button and an onboard LED that carry a gpio', () => {
    // The Maker Pi RP2040: two buttons on GP20/GP21 and NeoPixels on GP18, none
    // of them on any header — so before this they were pins the dropdowns
    // could not offer (the whole reason a learner could not pick 20).
    const pins = boardPinsFromPart({
      connectors: [{ pins: [{ gpio: 0, name: 'GP0', capabilities: ['digital', 'i2c'] }] }],
      buttons: [{ label: 'GP20', gpio: 20 }, { label: 'GP21', gpio: 21 }, { label: 'RST' }],
      onboardLeds: [{ gpio: 18 }]
    })
    expect(pins.map((p) => [p.gpio, p.label, p.capabilities])).toEqual([
      [0, 'GP0', ['digital', 'i2c']],
      [20, 'GP20', ['digital']],
      [21, 'GP21', ['digital']],
      [18, 'GP18', ['digital', 'pwm']]
    ])
  })

  it('boardPinsFromPart lists a gpio once however many connectors route it', () => {
    // Maker Pi again: GP26 is on Grove 5 and Grove 6. Two GP26 rows in a menu is
    // a bug; the first keeps its place and picks up any extra capability.
    const pins = boardPinsFromPart({
      connectors: [
        { pins: [{ gpio: 26, name: 'GP26', capabilities: ['digital'] }] },
        { pins: [{ gpio: 26, name: 'GP26', capabilities: ['digital', 'adc'] }] }
      ],
      onboardLeds: [{ gpio: 26 }]
    })
    expect(pins).toEqual([{ gpio: 26, label: 'GP26', capabilities: ['digital', 'adc', 'pwm'] }])
  })
})
