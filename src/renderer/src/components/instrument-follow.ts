import type { PinEvent } from '../../../shared/sim-pins'
import { dutyToAngle } from './servo-logic'

/**
 * FOLLOW CODE — what an output instrument shows while it mirrors the program.
 * =============================================================================
 *
 * An output instrument (LED, Servo) opens on "Follow code": it shows what the
 * running program is doing with that part. Pressing On / Off, or moving the
 * servo by hand, takes over; "Follow code" hands it back. Pure and unit tested.
 */

/** Who is driving the instrument: the program, or the person. */
export type InstrumentSource = 'follow' | 'hand'

const LED_PIN = /^(led|wl_gpio0)$/i

/**
 * The board's own LED as the program has it, 0 to 1: a digital level is full on
 * or off, a PWM duty is that share of full. Null when the program has not
 * touched the LED.
 */
export function followLedLevel(pins: Iterable<PinEvent>): number | null {
  let level: number | null = null
  for (const e of pins) {
    if (!LED_PIN.test(e.pin)) continue
    level = e.kind === 'w' ? Math.max(0, Math.min(1, e.value / 65535)) : e.value > 0 ? 1 : 0
  }
  return level
}

/** `15`, `GP15`, `gpio15` → 15. Null for a named pin such as `LED`. */
export function pinNumber(token: string): number | null {
  const m = /^(?:gp|gpio)?(\d+)$/i.exec(token.trim())
  return m ? Number(m[1]) : null
}

/** A 50 Hz servo pulse is 0.5 to 2.5 ms of a 20 ms frame: a duty of 2.5% to 12.5%. */
function looksLikeServoDuty(duty: number): boolean {
  return duty >= 0.02 && duty <= 0.13
}

/**
 * The servo the program is driving: the PWM on `pin` when there is one,
 * otherwise the first PWM pin whose duty is in a servo's range (so
 * `PWM(Pin(15), freq=50)` is followed without naming the pin in the card).
 * Null when the program drives nothing that looks like a servo.
 */
export function followServo(
  pins: Iterable<PinEvent>,
  pin: number
): { pin: number; angle: number } | null {
  let guess: { pin: number; angle: number } | null = null
  for (const e of pins) {
    if (e.kind !== 'w') continue
    const n = pinNumber(e.pin)
    if (n === null) continue
    const duty = e.value / 65535
    if (n === pin) return { pin: n, angle: Math.round(dutyToAngle(duty)) }
    if (!guess && looksLikeServoDuty(duty)) guess = { pin: n, angle: Math.round(dutyToAngle(duty)) }
  }
  return guess
}

/** `On`, `Off`, or a percentage for a dimmed LED. */
export function ledLevelText(level: number): string {
  if (level <= 0) return 'Off'
  if (level >= 1) return 'On'
  return `${Math.max(1, Math.round(level * 100))}%`
}

/**
 * The line under the LED's state: what is driving it, and the next step when
 * there is nothing to show yet.
 */
export function ledCaption(o: {
  source: InstrumentSource
  /** The program's LED level, or null when it has not touched the LED. */
  level: number | null
  running: boolean
  /** A real board is connected: Snakie cannot see its pins. */
  realBoard: boolean
}): string {
  if (o.source === 'hand') return 'You are in charge. Follow code hands it back to your program.'
  if (o.level !== null) return 'Following your code'
  if (o.realBoard) return 'Watch the LED on your board. Press On or Off to switch it from here.'
  if (o.running) return 'Your program has not switched the LED yet.'
  return 'Press Run and this lights up with your program.'
}

/** The line under the servo dial, in the same spirit as {@link ledCaption}. */
export function servoCaption(o: {
  source: InstrumentSource
  /** The program is driving a servo we can see. */
  live: boolean
  running: boolean
}): string {
  if (o.source === 'hand') return 'By hand'
  if (o.live) return 'Following your code'
  if (o.running) return 'No servo moved yet'
  return 'Press Run to follow your code'
}
