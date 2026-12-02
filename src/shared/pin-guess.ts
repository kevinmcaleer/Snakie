/**
 * Pin roles for the guided Part editor.
 * =============================================================================
 *
 * The guided editor asks one plain question per pin, "what does it do?", and
 * answers it with a row of chips: Power, Ground, I2C data, I2C clock, Input or
 * output, Analog, SPI, Serial, Something else. A role is a friendly name for a
 * combination of the stored fields (`type`, `capabilities`, `signals`), so a
 * chip can set them all at once and a pin's fields can be read back as a chip.
 *
 * {@link guessPinRole} reads a pin's name the way a person would ("SDA" is the
 * I2C data line, "3V3" is power) so most pins need no tap at all. A wrong guess
 * is one tap to fix, and an unguessable name falls back to Input or output.
 *
 * Pure and dependency-free (types only), so it is unit tested directly.
 */

import type { PartEdge, PartHeader, PartPin, PartPinCapability } from './part'

export type PinRole =
  | 'power'
  | 'ground'
  | 'i2c-sda'
  | 'i2c-scl'
  | 'io'
  | 'analog'
  | 'spi'
  | 'uart'
  | 'other'

/** Chips in the order the pin card shows them. */
export const PIN_ROLES: readonly PinRole[] = [
  'power',
  'ground',
  'i2c-sda',
  'i2c-scl',
  'io',
  'analog',
  'spi',
  'uart',
  'other'
]

export const PIN_ROLE_LABEL: Record<PinRole, string> = {
  power: 'Power',
  ground: 'Ground',
  'i2c-sda': 'I2C data',
  'i2c-scl': 'I2C clock',
  io: 'Input or output',
  analog: 'Analog',
  spi: 'SPI',
  uart: 'Serial (UART)',
  other: 'Something else'
}

/** The colour family a role is drawn in. Amber is kept for warnings, so no role
 *  uses it: power red, ground charcoal, buses blue, everything else violet. */
export type PinRoleTone = 'pwr' | 'gnd' | 'bus' | 'io' | 'other'

export const PIN_ROLE_TONE: Record<PinRole, PinRoleTone> = {
  power: 'pwr',
  ground: 'gnd',
  'i2c-sda': 'bus',
  'i2c-scl': 'bus',
  io: 'io',
  analog: 'io',
  spi: 'bus',
  uart: 'bus',
  other: 'other'
}

/** Upper-case a name and drop separators, so `i2c_sda`, `I2C-SDA` and `Sda`
 *  all read the same. */
function norm(name: string): string {
  return name.toUpperCase().replace(/[\s_\-./]/g, '')
}

const GROUND = /^(GND|GROUND|VSS|AGND|DGND|PGND|0V|G|NEG|V-|-)\d*$/
const POWER = /^(V(CC|DD|IN|BUS|SYS|BAT|IO|OUT|S|REF|PP)|V\+|AVCC|AVDD|BAT\+?|VBATT|PWR|POWER|\+|\d+V\d*|EXTVCC)$/
const SPI = /^(MOSI|MISO|SCK|SCLK|CLK|CS|CSN|NCS|SS|NSS|SDO|SDI|COPI|CIPO|DIN|DOUT|CE)\d*$/
const UART = /^(TX|RX|TXD|RXD|UARTTX|UARTRX)\d*$/
const ANALOG = /^(A|ADC|AIN|AN|ANALOG)\d+$|^(ADC|AIN|ANALOG|AOUT)$/

/**
 * What a pin named `name` most likely does, or `null` when the name gives no
 * clue (an empty name, a bare number). Order matters: `SDA` before SPI's
 * `SDI`/`SDO`, `SCL` before SPI's `SCK`, ground before power (`G` vs `V`).
 */
export function guessPinRole(name: string): PinRole | null {
  const raw = (name ?? '').trim()
  if (!raw) return null
  // "2-6V" and "3.3V" keep their meaning only with the dash/dot, so test the
  // supply-range shape before separators are dropped.
  if (/^\+?\d+(\.\d+)?\s*(-|to)\s*\d+(\.\d+)?\s*V$/i.test(raw) || /^\+?\d+(\.\d+)?V$/i.test(raw)) return 'power'
  const n = norm(raw)
  if (/^\d+$/.test(n)) return null
  if (GROUND.test(n)) return 'ground'
  if (/SDA/.test(n)) return 'i2c-sda'
  if (/SCL/.test(n)) return 'i2c-scl'
  if (POWER.test(n)) return 'power'
  if (SPI.test(n) || /^SPI/.test(n)) return 'spi'
  if (UART.test(n)) return 'uart'
  if (ANALOG.test(n)) return 'analog'
  return 'io'
}

/** One plain sentence saying why a guess was made, for the pin card. */
export function guessReason(name: string, role: PinRole | null): string {
  const shown = (name ?? '').trim()
  if (!role) return shown ? `"${shown}" doesn't say what it does, so pick one.` : 'Type a name and Snakie will guess what it does.'
  return `Picked ${PIN_ROLE_LABEL[role]} because it's called ${shown}. Tap another if that's wrong.`
}

/** Read a pin's stored fields back as a role (the chip to light up). */
export function roleOfPin(pin: Pick<PartPin, 'type' | 'capabilities' | 'signals'>): PinRole {
  if (pin.type === 'pwr') return 'power'
  if (pin.type === 'gnd') return 'ground'
  if (pin.type === 'other') return 'other'
  const caps = pin.capabilities ?? []
  if (caps.includes('i2c')) return pin.signals?.i2c === 'SCL' ? 'i2c-scl' : 'i2c-sda'
  if (caps.includes('spi')) return 'spi'
  if (caps.includes('uart')) return 'uart'
  if (caps.includes('adc')) return 'analog'
  return 'io'
}

function spiSignal(n: string): 'RX' | 'CSn' | 'SCK' | 'TX' {
  if (/^(MISO|CIPO|SDO|DOUT)/.test(n)) return 'RX'
  if (/^(SCK|SCLK|CLK)/.test(n)) return 'SCK'
  if (/^(CS|CSN|NCS|SS|NSS|CE)/.test(n)) return 'CSn'
  return 'TX'
}

/**
 * The pin with `role` applied: its type, capabilities and signal set from the
 * role, everything else (position, number, shape, label…) kept. A pin that
 * already had the role keeps its extra capabilities (PWM on an IO pin, say), so
 * re-tapping the lit chip never loses detail.
 */
export function applyPinRole<P extends PartPin>(pin: P, role: PinRole): P {
  if (roleOfPin(pin) === role) return pin
  const { capabilities: _c, signals: _s, buses: _b, ...rest } = pin
  void _c
  void _s
  void _b
  const n = norm(pin.name ?? '')
  const io = (caps: PartPinCapability[], signals?: PartPin['signals']): P =>
    ({ ...rest, type: 'io', capabilities: caps, ...(signals ? { signals } : {}) }) as P
  switch (role) {
    case 'power':
      return { ...rest, type: 'pwr' } as P
    case 'ground':
      return { ...rest, type: 'gnd' } as P
    case 'other':
      return { ...rest, type: 'other' } as P
    case 'i2c-sda':
      return io(['digital', 'i2c'], { i2c: 'SDA' })
    case 'i2c-scl':
      return io(['digital', 'i2c'], { i2c: 'SCL' })
    case 'analog':
      return io(['digital', 'adc'])
    case 'spi':
      return io(['digital', 'spi'], { spi: spiSignal(n) })
    case 'uart':
      return io(['digital', 'uart'], { uart: /^(RX|RXD|UARTRX)/.test(n) ? 'RX' : 'TX' })
    default:
      return io(['digital'])
  }
}

/** Rename a pin and, unless the author already chose a role by hand, re-guess
 *  its role from the new name. */
export function renamePinWithGuess<P extends PartPin>(pin: P, name: string, roleChosen: boolean): P {
  const renamed = { ...pin, name }
  if (roleChosen) return renamed
  return applyPinRole(renamed, guessPinRole(name) ?? 'io')
}

// --- Typing the names in a line ----------------------------------------------

/**
 * Split typed or pasted pin names. Commas, semicolons, tabs and new lines
 * separate names; when there are none, spaces do ("VCC GND SCL SDA"). Empty
 * entries are dropped and the list is capped so a pasted page can't freeze the
 * editor.
 */
export function parsePinNames(text: string, max = 200): string[] {
  const t = (text ?? '').trim()
  if (!t) return []
  const parts = /[,;\t\n]/.test(t) ? t.split(/[,;\t\n]+/) : t.split(/\s+/)
  return parts
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, max)
}

/** Where a typed row of pins goes. `sides` is the chip DIP layout: down the
 *  left, then up the right, numbered anticlockwise like a chip. */
export type PinRowPlacement = PartEdge | 'sides'

export const PIN_ROW_PLACEMENTS: readonly PinRowPlacement[] = ['bottom', 'top', 'left', 'right', 'sides']

export const PIN_ROW_PLACEMENT_LABEL: Record<PinRowPlacement, string> = {
  bottom: 'Bottom edge',
  top: 'Top edge',
  left: 'Left edge',
  right: 'Right edge',
  sides: 'Left and right'
}

/** The standard 0.1" header pitch, in millimetres. */
export const HEADER_PITCH_MM = 2.54

/**
 * Headers for a typed list of names: every pin numbered from 1 and given its
 * guessed role. Positions are left out so the editor lays them evenly along
 * their edge (withPinPositions).
 */
export function headersFromNames(names: string[], placement: PinRowPlacement): PartHeader[] {
  const pins: PartPin[] = names.map((name, i) =>
    applyPinRole({ name, type: 'io', number: i + 1 }, guessPinRole(name) ?? 'io')
  )
  return headersFromPins(pins, placement)
}

/** Lay already-made pins (in pin-number order) along the chosen edge(s). */
export function headersFromPins(pins: PartPin[], placement: PinRowPlacement): PartHeader[] {
  if (placement !== 'sides') return pins.length ? [{ edge: placement, pins }] : []
  const half = Math.ceil(pins.length / 2)
  const left = pins.slice(0, half)
  // Up the right side: the last pin sits at the top, as on a DIP chip.
  const right = pins.slice(half).reverse()
  return [
    ...(left.length ? [{ edge: 'left' as const, pins: left }] : []),
    ...(right.length ? [{ edge: 'right' as const, pins: right }] : [])
  ]
}

/**
 * The board size that fits `count` pins at the 2.54 mm pitch along the chosen
 * edge(s), never shrinking the board. Returns `dims` unchanged when they fit.
 */
export function boardSizeForPins(
  count: number,
  placement: PinRowPlacement,
  dims: { width: number; height: number }
): { width: number; height: number } {
  const along = placement === 'sides' ? Math.ceil(count / 2) : count
  const need = Math.round((along + 1) * HEADER_PITCH_MM * 100) / 100
  if (placement === 'top' || placement === 'bottom') return { width: Math.max(dims.width, need), height: dims.height }
  return { width: dims.width, height: Math.max(dims.height, need) }
}
