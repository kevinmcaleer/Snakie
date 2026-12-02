/**
 * THE BOARD'S OWN LED, LIVE (#1362) — where it is on the drawn board, and
 * whether the running program has it on.
 *
 * Pure: no DOM, no React. The mini board view uses this to light the LED and
 * frame it while a program that drives it runs on the simulator, so the first
 * Run of the starter blink reads as a light blinking, not as text in a console.
 */
import type { BoardDefinition } from '../../../shared/board'
import type { OnboardLed, PartDefinition } from '../../../shared/part'
import type { PinEvent } from '../../../shared/sim-pins'
import { ledPoint, type BoardBox } from './board-layout'

/**
 * Boards drawn from a photo whose LED is part of the picture, not a drawn
 * `onboardLeds` glyph: where that LED sits, as a fraction of the board outline.
 * Measured from each part's `image.png` and its `imageLayer`.
 */
export const PHOTO_LED_SPOTS: Readonly<Record<string, { x: number; y: number }>> = {
  pico: { x: 0.224, y: 0.124 },
  'pico-w': { x: 0.219, y: 0.124 },
  pico2w: { x: 0.247, y: 0.126 }
}

/** The single-colour onboard LED a program can switch, if the part draws one. */
function singleLed(part: PartDefinition | null | undefined): OnboardLed | null {
  return part?.onboardLeds?.find((l) => l.kind === 'single') ?? null
}

/**
 * Does the simulator's pin name (`LED`, `25`, `GP25`) mean the board's own LED?
 * MicroPython accepts `Pin("LED")` on every Pico, so `LED` counts whenever the
 * board has an LED at all, whatever its silk label says.
 */
export function isBoardLedPin(
  token: string,
  def: BoardDefinition,
  part?: PartDefinition | null
): boolean {
  const t = token.trim().replace(/^["']|["']$/g, '').toLowerCase()
  if (!t) return false
  const led = singleLed(part)
  const hasLed = !!def.ledLabel || !!led || def.id in PHOTO_LED_SPOTS
  if (!hasLed) return false
  if (t === 'led') return true
  if (def.ledLabel && def.ledLabel.toLowerCase() === t) return true
  if (led?.label && led.label.toLowerCase() === t) return true
  if (led?.gpio != null) {
    const g = String(led.gpio)
    if (t === g || t === `gp${g}` || t === `gpio${g}`) return true
  }
  return false
}

/**
 * How bright the LED is, 0 to 1, from the pin events seen since the run began:
 * the latest event for the LED decides. A digital level is full on or off; a
 * PWM duty (`duty_u16`, 0 to 65535) is that share of full brightness, so a
 * fade loop fades. Null when the program has not touched the LED.
 */
export function liveLedLevel(
  pins: Iterable<PinEvent>,
  def: BoardDefinition,
  part?: PartDefinition | null
): number | null {
  let level: number | null = null
  for (const e of pins) {
    if (!isBoardLedPin(e.pin, def, part)) continue
    level = e.kind === 'w' ? Math.max(0, Math.min(1, e.value / 65535)) : e.value > 0 ? 1 : 0
  }
  return level
}

/**
 * Whether the LED is on: any brightness above zero, so a dim PWM duty counts.
 * Null when the program has not touched the LED.
 */
export function liveLedOn(
  pins: Iterable<PinEvent>,
  def: BoardDefinition,
  part?: PartDefinition | null
): boolean | null {
  const level = liveLedLevel(pins, def, part)
  return level === null ? null : level > 0
}

/**
 * How opaque to draw the lit LED for a brightness. Our eyes do not see PWM
 * duty linearly (a 25% duty looks about half as bright as full), so the glow
 * follows a perceptual curve rather than the raw duty, and the fade reads the
 * way it does on a real board. Full on stays fully opaque.
 */
export function ledGlowOpacity(level: number): number {
  if (level <= 0) return 0
  if (level >= 1) return 1
  return Math.pow(level, 1 / 2.2)
}

/** Where to draw and frame the LED, in the board view's SVG units. */
export interface LedSpot {
  x: number
  y: number
  /** True when the board draws its own LED glyph there (a `single` onboard LED). */
  drawn: boolean
}

/**
 * The LED's place on the drawn board: the part's own `single` LED when it has
 * one, then a photo board's known spot, then the stylised board's LED dot.
 * Null for a part-backed board whose LED we cannot place.
 */
export function boardLedSpot(
  def: BoardDefinition,
  part: PartDefinition | null | undefined,
  box: BoardBox
): LedSpot | null {
  const led = singleLed(part)
  if (led && (led.side ?? 'front') === 'front') {
    return { x: box.x + led.x * box.w, y: box.y + led.y * box.h, drawn: true }
  }
  const photo = PHOTO_LED_SPOTS[def.id]
  if (photo && part) return { x: box.x + photo.x * box.w, y: box.y + photo.y * box.h, drawn: false }
  if (!part && def.ledLabel) {
    const p = ledPoint(box)
    return { x: p.x, y: p.y, drawn: true }
  }
  return null
}

/** How far the view zooms in on the LED while it is framed. */
export const LED_FRAME_ZOOM = 2.2

/**
 * The scroll offsets that put the LED in the middle of the viewport, clamped to
 * what the scroller can actually reach. `view` is the SVG's viewBox; `svgW` /
 * `svgH` its drawn size in px; `clientW` / `clientH` the scroller's.
 */
export function scrollToCentre(
  spot: { x: number; y: number },
  view: { x: number; y: number; w: number; h: number },
  svg: { w: number; h: number },
  client: { w: number; h: number }
): { left: number; top: number } {
  const px = ((spot.x - view.x) / view.w) * svg.w
  const py = ((spot.y - view.y) / view.h) * svg.h
  const clamp = (v: number, max: number): number => Math.max(0, Math.min(Math.max(0, max), v))
  return {
    left: clamp(px - client.w / 2, svg.w - client.w),
    top: clamp(py - client.h / 2, svg.h - client.h)
  }
}
