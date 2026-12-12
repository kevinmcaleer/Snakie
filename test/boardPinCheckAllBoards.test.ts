import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { partFromYaml } from '../src/shared/part-yaml'
import { mcuFamilyOf, rpPinMux } from '../src/shared/mcu-pinmux'
import { isBoardPart } from '../src/renderer/src/components/part-editor.util'
import { boardPinsFromPart, validateBusPins } from '../src/renderer/src/components/board-pin-check'

/**
 * THE BUS CHECK AGAINST EVERY BOARD WE SHIP.
 *
 * The report: on a Raspberry Pi Pico, `UART(0, baudrate=1000000, tx=Pin(0),
 * rx=Pin(1))` was squiggled with "GP0 can't be used as UART TX — it has no
 * UART capability on this board". GP0/GP1 ARE UART0 TX/RX. The Pico part
 * listed I2C and SPI on every pin and UART on none, and the check read a bus
 * the part never mentioned as a bus the board does not have.
 *
 * So this runs over every board part in the bundled libraries rather than a
 * hand-made slice of one: the check must agree with the chip, and with what
 * the board's own pinout shows, on all of them.
 */
const PARTS = join(__dirname, '..', 'examples', 'parts')
const boards = ['snakie-standard', 'snakie-basics', 'kevsrobots-catalog'].flatMap((lib) =>
  readdirSync(join(PARTS, lib))
    .filter((id) => existsSync(join(PARTS, lib, id, 'parts.yml')))
    .map((id) => ({ key: `${lib}/${id}`, part: partFromYaml(readFileSync(join(PARTS, lib, id, 'parts.yml'), 'utf8')) }))
    .filter((b) => isBoardPart(b.part) && boardPinsFromPart(b.part).length > 0)
)
const board = (key: string) => {
  const found = boards.find((b) => b.key === key)
  if (!found) throw new Error(`no board part ${key}`)
  return boardPinsFromPart(found.part)
}
const rpBoards = boards.filter((b) => mcuFamilyOf(b.part).startsWith('rp2'))
const messages = (src: string, key: string) => validateBusPins(src, board(key)).map((d) => d.message)

describe('the reported UART line', () => {
  const REPORT = 'uart = UART(0, baudrate=1000000, tx=Pin(0), rx=Pin(1), timeout=20)'

  it('finds the boards', () => {
    expect(boards.length).toBeGreaterThan(20)
    expect(rpBoards.length).toBeGreaterThan(10)
  })

  it.each(['pico', 'pico-w', 'pico2w', 'pico-carrier-base'])('is accepted on the %s', (id) => {
    expect(messages(REPORT, `snakie-standard/${id}`)).toEqual([])
  })

  it.each(rpBoards.map((b) => b.key))('is accepted on %s when it breaks out GP0 and GP1', (key) => {
    const gpios = board(key).map((p) => p.gpio)
    if (!gpios.includes(0) || !gpios.includes(1)) return
    expect(messages(REPORT, key)).toEqual([])
  })
})

describe('no board calls a pin the chip supports "not capable"', () => {
  // For every board whose chip we know, wire each bus to each pin that the
  // chip says can carry that role, with the chip's own bus number: nothing
  // may be flagged.
  it.each(rpBoards.map((b) => b.key))('%s accepts every chip-valid pin', (key) => {
    const found = boards.find((b) => b.key === key)!
    const family = mcuFamilyOf(found.part)
    for (const pin of board(key)) {
      const mux = rpPinMux(family, pin.gpio)
      if (!mux) continue
      const cases: Array<[string, string, { bus: number; signals: string[] }]> = [
        ['UART', 'tx', mux.uart], ['UART', 'rx', mux.uart],
        ['I2C', 'sda', mux.i2c], ['I2C', 'scl', mux.i2c],
        ['SPI', 'sck', mux.spi], ['SPI', 'mosi', mux.spi], ['SPI', 'miso', mux.spi]
      ]
      const want: Record<string, string> = { tx: 'TX', rx: 'RX', sda: 'SDA', scl: 'SCL', sck: 'SCK', mosi: 'TX', miso: 'RX' }
      for (const [ctor, kw, fn] of cases) {
        if (!fn.signals.includes(want[kw])) continue
        const src = `bus = ${ctor}(${fn.bus}, ${kw}=Pin(${pin.gpio}))`
        expect(validateBusPins(src, board(key)), `${key}: ${src}`).toEqual([])
      }
    }
  })

  it.each(boards.filter((b) => mcuFamilyOf(b.part) === 'matrix').map((b) => b.key))(
    '%s routes buses to any pin, so nothing is flagged',
    (key) => {
      const gpios = board(key).map((p) => p.gpio)
      const [a, b] = [gpios[0], gpios[gpios.length - 1]]
      for (const src of [`u = UART(1, tx=Pin(${a}), rx=Pin(${b}))`, `i = I2C(0, sda=Pin(${a}), scl=Pin(${b}))`, `s = SPI(1, sck=Pin(${a}), mosi=Pin(${b}))`]) {
        expect(validateBusPins(src, board(key)), `${key}: ${src}`).toEqual([])
      }
    }
  )

  it.each(boards.map((b) => b.key))('%s never reports a bus the board says nothing about', (key) => {
    const pins = board(key)
    for (const [ctor, k, kw] of [['UART', 'uart', 'tx'], ['I2C', 'i2c', 'sda'], ['SPI', 'spi', 'sck']] as const) {
      const declared = pins.some((p) => p.capabilities.includes(k) || p.signals?.[k] !== undefined || p.buses?.[k] !== undefined)
      const chipKnown = pins.some((p) => p.chip?.[k] && p.chip[k] !== 'any')
      if (declared || chipKnown) continue
      for (const pin of pins) {
        const found = validateBusPins(`bus = ${ctor}(0, ${kw}=Pin(${pin.gpio}))`, pins)
        expect(found.filter((d) => /capability on this board/.test(d.message)), `${key}: ${ctor} on GP${pin.gpio}`).toEqual([])
      }
    }
  })
})

describe('real mistakes are still caught', () => {
  it('flags a UART id that does not match the pins', () => {
    const found = validateBusPins('u = UART(1, tx=Pin(0), rx=Pin(1))', board('snakie-standard/pico'))
    expect(found).toHaveLength(1)
    expect(found[0].message).toMatch(/UART id=1, but these pins are UART0/)
    expect(found[0].fix?.text).toBe('0')
  })

  it('flags swapped TX and RX', () => {
    const found = messages('u = UART(0, tx=Pin(1), rx=Pin(0))', 'snakie-standard/pico')
    expect(found.some((m) => /GP1 is UART0 RX — not TX/.test(m))).toBe(true)
    expect(found.some((m) => /GP0 is UART0 TX — not RX/.test(m))).toBe(true)
  })

  it('flags TX and RX on different UARTs', () => {
    expect(messages('u = UART(0, tx=Pin(0), rx=Pin(5))', 'snakie-standard/pico').some((m) => /different UART buses \(UART0 vs UART1\)/.test(m))).toBe(true)
  })

  it('flags a flow-control pin used as TX on an RP2040, and allows it on an RP2350', () => {
    expect(messages('u = UART(0, tx=Pin(2), rx=Pin(3))', 'snakie-standard/pico').some((m) => /GP2 is UART0 CTS — not TX/.test(m))).toBe(true)
    expect(messages('u = UART(0, tx=Pin(2), rx=Pin(3))', 'snakie-standard/pico2w')).toEqual([])
  })

  it('still checks I2C and SPI on the Pico', () => {
    expect(messages('i2c = I2C(0, sda=Pin(0), scl=Pin(1))', 'snakie-standard/pico')).toEqual([])
    expect(messages('i2c = I2C(0, sda=Pin(6), scl=Pin(7))', 'snakie-standard/pico').some((m) => /these pins are I2C1/.test(m))).toBe(true)
    expect(messages('spi = SPI(0, sck=Pin(2), mosi=Pin(3), miso=Pin(4))', 'snakie-standard/pico')).toEqual([])
  })
})

describe('the board parts agree with the chip', () => {
  // The pinout the board view draws comes from the part's own signals and
  // buses. Where a part states one, it must be what the chip really does, or
  // the picture and the check tell two stories.
  it.each(rpBoards.map((b) => b.key))('%s declares only what its chip can do', (key) => {
    const found = boards.find((b) => b.key === key)!
    const family = mcuFamilyOf(found.part)
    const pins = [...(found.part.headers ?? []), ...(found.part.connectors ?? [])].flatMap((h) => h.pins ?? [])
    for (const pin of pins) {
      if (typeof pin.gpio !== 'number') continue
      const mux = rpPinMux(family, pin.gpio)
      if (!mux) continue
      for (const k of ['i2c', 'spi', 'uart'] as const) {
        const sig = pin.signals?.[k]
        const bus = pin.buses?.[k]
        if (sig !== undefined) expect(mux[k].signals, `${key} GP${pin.gpio} ${k} signal ${sig}`).toContain(sig)
        if (bus !== undefined) expect(bus, `${key} GP${pin.gpio} ${k} bus`).toBe(mux[k].bus)
      }
    }
  })

  it.each(['pico', 'pico-w', 'pico2w', 'pico-carrier-base'])('the %s pinout shows UART0 TX/RX on GP0/GP1', (id) => {
    const pins = board(`snakie-standard/${id}`)
    const gp = (n: number) => pins.find((p) => p.gpio === n)!
    expect([gp(0).signals?.uart, gp(0).buses?.uart]).toEqual(['TX', 0])
    expect([gp(1).signals?.uart, gp(1).buses?.uart]).toEqual(['RX', 0])
    expect(gp(0).capabilities).toContain('uart')
  })
})
