import { describe, expect, it } from 'vitest'
import { mcuFamilyOf, rpPinMux } from '../src/shared/mcu-pinmux'

/**
 * The chip-level pin table the bus check trusts. Spot values are from the
 * RP2040 and RP2350 datasheets' function-select tables.
 */
describe('mcuFamilyOf', () => {
  it('reads the chip from the mcu field', () => {
    expect(mcuFamilyOf({ mcu: 'RP2040' })).toBe('rp2040')
    expect(mcuFamilyOf({ mcu: 'RP2350' })).toBe('rp2350')
    expect(mcuFamilyOf({ mcu: 'RP2350B' })).toBe('rp2350')
    expect(mcuFamilyOf({ mcu: 'ESP32-S3' })).toBe('matrix')
    expect(mcuFamilyOf({ mcu: 'nRF52840' })).toBe('matrix')
    expect(mcuFamilyOf({ mcu: 'ATmega328P' })).toBe('unknown')
  })

  it('lets a named chip win over a tag or id that says otherwise', () => {
    expect(mcuFamilyOf({ mcu: 'ATmega328P', id: 'pico-shaped', tags: ['rp2040'] })).toBe('unknown')
  })

  it('falls back to tags, id and name when no chip is named', () => {
    expect(mcuFamilyOf({ id: 'adafruit-qt-py-rp2040' })).toBe('rp2040')
    expect(mcuFamilyOf({ tags: ['rp2350', 'wifi'] })).toBe('rp2350')
    expect(mcuFamilyOf({ name: 'Raspberry Pi Pico 2 W' })).toBe('rp2350')
    expect(mcuFamilyOf({ id: 'arduino-nano-esp32' })).toBe('matrix')
    expect(mcuFamilyOf({ id: 'my-board' })).toBe('unknown')
    expect(mcuFamilyOf(null)).toBe('unknown')
  })

  it('gives a bare "Pico" the more permissive RP2350 table', () => {
    expect(mcuFamilyOf({ id: 'pico-carrier-base', name: 'Pico Carrier Base' })).toBe('rp2350')
  })
})

describe('rpPinMux', () => {
  it('puts UART0 TX/RX on GP0/GP1 (the pins the Pico prints them beside)', () => {
    expect(rpPinMux('rp2040', 0)?.uart).toEqual({ bus: 0, signals: ['TX'] })
    expect(rpPinMux('rp2040', 1)?.uart).toEqual({ bus: 0, signals: ['RX'] })
  })

  it('matches the RP2040 UART table', () => {
    const tx = (bus: number) => ({ bus, signals: ['TX'] })
    const rx = (bus: number) => ({ bus, signals: ['RX'] })
    // UART0: GP0/1, GP12/13, GP16/17, GP28/29. UART1: GP4/5, GP8/9, GP20/21, GP24/25.
    for (const g of [0, 12, 16, 28]) expect(rpPinMux('rp2040', g)?.uart).toEqual(tx(0))
    for (const g of [1, 13, 17, 29]) expect(rpPinMux('rp2040', g)?.uart).toEqual(rx(0))
    for (const g of [4, 8, 20, 24]) expect(rpPinMux('rp2040', g)?.uart).toEqual(tx(1))
    for (const g of [5, 9, 21, 25]) expect(rpPinMux('rp2040', g)?.uart).toEqual(rx(1))
    // The flow-control pins are neither TX nor RX on an RP2040.
    expect(rpPinMux('rp2040', 2)?.uart).toEqual({ bus: 0, signals: ['CTS'] })
    expect(rpPinMux('rp2040', 7)?.uart).toEqual({ bus: 1, signals: ['RTS'] })
  })

  it('adds the RP2350 aux TX/RX on the flow-control pins', () => {
    expect(rpPinMux('rp2350', 2)?.uart).toEqual({ bus: 0, signals: ['CTS', 'TX'] })
    expect(rpPinMux('rp2350', 3)?.uart).toEqual({ bus: 0, signals: ['RTS', 'RX'] })
    expect(rpPinMux('rp2350', 6)?.uart).toEqual({ bus: 1, signals: ['CTS', 'TX'] })
    expect(rpPinMux('rp2350', 0)?.uart).toEqual({ bus: 0, signals: ['TX'] })
  })

  it('matches the I2C and SPI tables', () => {
    expect(rpPinMux('rp2040', 0)?.i2c).toEqual({ bus: 0, signals: ['SDA'] })
    expect(rpPinMux('rp2040', 3)?.i2c).toEqual({ bus: 1, signals: ['SCL'] })
    expect(rpPinMux('rp2040', 26)?.i2c).toEqual({ bus: 1, signals: ['SDA'] })
    expect(rpPinMux('rp2040', 2)?.spi).toEqual({ bus: 0, signals: ['SCK'] })
    expect(rpPinMux('rp2040', 3)?.spi).toEqual({ bus: 0, signals: ['TX'] })
    expect(rpPinMux('rp2040', 4)?.spi).toEqual({ bus: 0, signals: ['RX'] })
    expect(rpPinMux('rp2040', 13)?.spi).toEqual({ bus: 1, signals: ['CSn'] })
    expect(rpPinMux('rp2040', 18)?.spi).toEqual({ bus: 0, signals: ['SCK'] })
  })

  it('knows where each chip runs out of pins', () => {
    expect(rpPinMux('rp2040', 29)).toBeDefined()
    expect(rpPinMux('rp2040', 30)).toBeUndefined()
    expect(rpPinMux('rp2350', 47)).toBeDefined()
    expect(rpPinMux('rp2350', 48)).toBeUndefined()
    expect(rpPinMux('rp2040', -1)).toBeUndefined()
    expect(rpPinMux('unknown', 0)).toBeUndefined()
    expect(rpPinMux('matrix', 0)).toBeUndefined()
  })
})
