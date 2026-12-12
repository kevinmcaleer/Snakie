/**
 * WHAT A MICROCONTROLLER'S PINS CAN DO, FROM THE CHIP ITSELF
 * ==========================================================
 *
 * A board part's pins carry hand-written `capabilities` / `signals` / `buses`,
 * and nothing makes that list complete: the Raspberry Pi Pico part declared
 * I2C and SPI on every pin and UART on none, so the editor's bus check told
 * people `UART(0, tx=Pin(0), rx=Pin(1))` was impossible on the very pins the
 * Pico prints UART0 TX/RX beside.
 *
 * Which bus a pin can carry is a property of the CHIP, not of the board
 * drawing, so the check asks the chip first:
 *
 *   - **RP2040 / RP2350**: every GPIO has one fixed I2C, SPI and UART function
 *     (the datasheet's function-select table), and the table is regular enough
 *     to compute — see {@link rpPinMux}.
 *   - **ESP32 family, nRF52**: buses route to (nearly) any pin through a GPIO
 *     matrix, so no pin is ever "wrong" for a bus and the check stays silent.
 *   - **anything else**: unknown, so the check falls back to what the board
 *     part declares.
 *
 * Pure and dependency-free, so it unit-tests directly and can be shared.
 */

/** How a chip maps buses to pins. */
export type McuFamily = 'rp2040' | 'rp2350' | 'matrix' | 'unknown'

/** One bus function on one pin: its hardware instance and the signal(s) the
 *  pin can carry on it. More than one signal when the chip offers a choice
 *  (an RP2350 pin can be UART CTS *or*, through the aux function, UART TX). */
export interface PinBusFunction {
  bus: number
  signals: string[]
}

/** A pin's bus functions as the chip defines them. */
export interface PinMux {
  i2c: PinBusFunction
  spi: PinBusFunction
  uart: PinBusFunction
}

const classify = (text: string): McuFamily => {
  const t = text.toLowerCase()
  if (/rp235\d|pico[\s_-]?2/.test(t)) return 'rp2350'
  if (/rp2040/.test(t)) return 'rp2040'
  if (/esp32|esp8266|nrf5\d/.test(t)) return 'matrix'
  return 'unknown'
}

/**
 * The chip family behind a board part. The part's `mcu` field decides when it
 * is set; otherwise its tags, id and name are searched (the QT Py RP2040 names
 * its chip only in its id). A part that only says "Pico" could hold either
 * chip, so it gets the RP2350's table, which allows everything the RP2040's
 * does and more: the check must never call a working pin wrong.
 */
export function mcuFamilyOf(part: { mcu?: string; tags?: string[]; id?: string; name?: string } | null | undefined): McuFamily {
  if (!part) return 'unknown'
  if (part.mcu && part.mcu.trim()) return classify(part.mcu)
  const text = [...(part.tags ?? []), part.id ?? '', part.name ?? ''].join(' ')
  const family = classify(text)
  if (family !== 'unknown') return family
  return /\bpico\b/i.test(text) ? 'rp2350' : 'unknown'
}

/** The highest GPIO number each RP chip has (the RP2350B goes to GPIO47). */
const RP_MAX_GPIO: Record<'rp2040' | 'rp2350', number> = { rp2040: 29, rp2350: 47 }

const SPI_SIGNALS = ['RX', 'CSn', 'SCK', 'TX']
const UART_SIGNALS = ['TX', 'RX', 'CTS', 'RTS']

/**
 * An RP2040 / RP2350 GPIO's I2C, SPI and UART functions, or `undefined` when
 * the chip has no such GPIO.
 *
 * The function-select table repeats every four pins, so it is computed rather
 * than listed:
 *
 *   - I2C: even pins are SDA, odd are SCL; the instance alternates every pair
 *     (GP0/1 = I2C0, GP2/3 = I2C1, GP4/5 = I2C0 …).
 *   - SPI: RX, CSn, SCK, TX in turn; the instance alternates every eight pins
 *     (GP0–7 = SPI0, GP8–15 = SPI1 …).
 *   - UART: TX, RX, CTS, RTS in turn; UART0 on GP0–3, then alternating every
 *     eight pins from GP4 (GP4–11 = UART1, GP12–19 = UART0 …).
 *   - RP2350 only: the aux UART function puts TX on the CTS pin and RX on the
 *     RTS pin, so GP2/GP3 can also be UART0 TX/RX.
 */
export function rpPinMux(family: McuFamily, gpio: number): PinMux | undefined {
  if (family !== 'rp2040' && family !== 'rp2350') return undefined
  if (!Number.isInteger(gpio) || gpio < 0 || gpio > RP_MAX_GPIO[family]) return undefined
  const slot = gpio % 4
  const uartSignals = [UART_SIGNALS[slot]]
  if (family === 'rp2350' && slot >= 2) uartSignals.push(UART_SIGNALS[slot - 2])
  return {
    i2c: { bus: (gpio >> 1) & 1, signals: [gpio % 2 === 0 ? 'SDA' : 'SCL'] },
    spi: { bus: (gpio >> 3) & 1, signals: [SPI_SIGNALS[slot]] },
    uart: { bus: ((gpio + 4) >> 3) & 1, signals: uartSignals }
  }
}
