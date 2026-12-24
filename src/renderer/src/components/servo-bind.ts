/**
 * SERVO ↔ JOINT BINDING (#) — pure helpers that connect a breadboard servo to a
 * URDF joint. The bridge is `RobotModel.servoJointMap` (pin ↔ joint) in `robot.yml`,
 * shared by the Board View (this is where a servo gets wired to a GPIO) and the
 * Robot View (where the joint lives + the live `SNK SERVO` telemetry drives it).
 *
 * Dependency-light (only `normPin`) so both views + tests can import it.
 */
import type { PartDefinition } from '../../../shared/part'
import type { RobotConnection, RobotPart, ServoJointBinding } from '../../../shared/robot'
import { jointToServo } from '../../../shared/krf'
import { normPin } from './robot-pose'

/** Whether a placed part is a servo (something that drives a joint). Matches the
 *  word "servo" anywhere in the part's family / tags / id / name — covers the
 *  standard `SG90` (family `Motor`, tags `[servo, pwm, …]`) and hand-authored parts. */
export function isServoPart(def: PartDefinition | undefined | null): boolean {
  if (!def) return false
  // A bus-servo ADAPTER says "servo" all over, but it drives no joint itself.
  if (hasTag(def, 'bus') && hasTag(def, 'driver')) return false
  const hay = `${def.family ?? ''} ${(def.tags ?? []).join(' ')} ${def.id ?? ''} ${def.name ?? ''}`.toLowerCase()
  return /\bservo\b/.test(hay)
}

const hasTag = (def: PartDefinition, tag: string): boolean =>
  (def.tags ?? []).some((t) => String(t).toLowerCase() === tag)

/**
 * A serial BUS servo (Feetech STS3215 and family): daisy-chained on one data
 * line and addressed by an ID, so it has no signal GPIO to find. Tagged
 * `servo` + `bus`.
 */
export function isBusServoPart(def: PartDefinition | undefined | null): boolean {
  return !!def && isServoPart(def) && hasTag(def, 'bus')
}

/** The servo-map key for a bus servo: `bus<ID>`. It sits where a GPIO number
 *  does for a hobby servo, and is what the driver reports (`SNK SERVO bus3 90`). */
export function busPin(id: number): string {
  return `bus${id}`
}

/** The bus ID in a servo-map key, or `null` for a GPIO. */
export function busPinId(pin: string | null | undefined): number | null {
  const m = /^bus(\d+)$/i.exec(String(pin ?? '').trim())
  return m ? Number(m[1]) : null
}

/** A servo-map key in words: `GP16`, or `ID 3` for a bus servo. */
export function servoPinLabel(pin: string): string {
  const id = busPinId(pin)
  return id == null ? `GP${normPin(pin)}` : `ID ${id}`
}

/**
 * The bus ID of every bus servo among `parts`: the one saved on the part, else
 * the first free number in the order they were placed (new servos all ship as
 * ID 1; a robot's are set to 1, 2, 3…).
 */
export function busServoIds(
  parts: RobotPart[],
  resolveDef: (part: RobotPart) => PartDefinition | undefined | null
): Map<string, number> {
  const bus = parts.filter((p) => isBusServoPart(resolveDef(p)))
  const out = new Map<string, number>()
  const taken = new Set<number>()
  for (const p of bus) {
    if (p.busId && !taken.has(p.busId)) {
      out.set(p.id, p.busId)
      taken.add(p.busId)
    }
  }
  let next = 1
  for (const p of bus) {
    if (out.has(p.id)) continue
    while (taken.has(next)) next++
    out.set(p.id, next)
    taken.add(next)
  }
  return out
}

/** Split a wire endpoint (`"partId.PinName#12"` or `"board.GP16#3"`) into its
 *  subject key + pin name; the trailing `#index` is dropped. */
export function endpointParts(ep: string): { key: string; pin: string } {
  const hash = ep.lastIndexOf('#')
  const head = hash >= 0 ? ep.slice(0, hash) : ep
  const dot = head.indexOf('.')
  return dot >= 0 ? { key: head.slice(0, dot), pin: head.slice(dot + 1) } : { key: head, pin: '' }
}

/**
 * The board GPIO (normalised, e.g. `"16"`) a placed servo's signal is wired to, or
 * `null`. Finds a wire between the part and a NUMERIC board pin — a GPIO; power pins
 * like `3V3` / `GND` / `VBUS` normalise to non-numeric and are skipped, so the one
 * that matches is the servo's signal.
 */
export function servoBoardGpio(partId: string, connections: RobotConnection[]): string | null {
  for (const c of connections) {
    const a = endpointParts(c.from)
    const b = endpointParts(c.to)
    const board = a.key === partId ? b : b.key === partId ? a : null
    if (!board || board.key !== 'board') continue
    const gp = normPin(board.pin)
    if (/^\d+$/.test(gp)) return gp
  }
  return null
}

/** The joint a GPIO currently drives in the servo map, or `null`. */
export function boundJoint(map: ServoJointBinding[] | undefined, gpio: string): string | null {
  const b = (map ?? []).find((x) => normPin(x.pin) === normPin(gpio))
  return b ? b.joint : null
}

/**
 * Return an updated servo map that binds `gpio` → `joint` (replacing any existing
 * binding on that pin). An empty `joint` UNBINDS the pin. A NEW binding takes a
 * neutral 0…180 servo range and, when `jointRange` (the joint's real limits in
 * deg / mm) is given, that joint range — so the full servo sweep maps onto exactly
 * what the joint can do. Without it we fell back to a flat 0…180, which made the
 * 3-D model CLAMP on a joint limited to, say, ±90° (the servo moved, the model
 * stopped halfway). Re-binding a pin to the SAME joint keeps its existing calibration.
 */
export function bindServoJoint(
  map: ServoJointBinding[] | undefined,
  gpio: string,
  joint: string,
  jointRange?: { min: number; max: number }
): ServoJointBinding[] {
  const rest = (map ?? []).filter((x) => normPin(x.pin) !== normPin(gpio))
  if (!joint) return rest
  const prev = (map ?? []).find((x) => normPin(x.pin) === normPin(gpio))
  // A bus servo reports a full turn (0..360, 180 at its centre).
  const servoMax = busPinId(gpio) == null ? 180 : 360
  const jointMin = jointRange ? jointRange.min : 0
  const jointMax = jointRange ? jointRange.max : servoMax
  return [
    ...rest,
    prev && prev.joint === joint
      ? prev
      : { pin: gpio, joint, servoMin: 0, servoMax, jointMin, jointMax }
  ]
}

/** A breadboard servo the URDF editor can bind — its instance id, label, and the
 *  GPIO its signal is wired to (null when not yet wired). */
export interface BindableServo {
  id: string
  label: string
  pin: string | null
  /** Set for a bus servo: its ID on the bus. `pin` is then `bus<ID>`, with no
   *  wire to look for. */
  busId?: number
  /** The name of a LOOSE URDF link this servo's dropped mesh created, if the servo
   *  is already modelled as a joint — lets the panel offer "remove the 3-D copy".
   *  Set by the Robot View (which has the URDF); absent otherwise. */
  meshLink?: string
}

/**
 * The servo parts placed on the breadboard, for the URDF editor's bindable-servos
 * list (#). Filters `parts` to servos (via `resolveDef` → {@link isServoPart}) and
 * resolves each one's signal GPIO from the wiring. Pure — `resolveDef` looks a
 * placed part up in the installed libraries.
 */
export function bindableServos(
  parts: RobotPart[],
  connections: RobotConnection[],
  resolveDef: (part: RobotPart) => PartDefinition | undefined | null
): BindableServo[] {
  const busIds = busServoIds(parts, resolveDef)
  return parts
    .filter((p) => isServoPart(resolveDef(p)))
    .map((p) => {
      const label = p.label || resolveDef(p)?.name || p.part
      const busId = busIds.get(p.id)
      return busId == null
        ? { id: p.id, label, pin: servoBoardGpio(p.id, connections) }
        : { id: p.id, label, pin: busPin(busId), busId }
    })
}

/** The servo-map key for ONE placed servo: its bus ID, or the GPIO its signal
 *  is wired to (`null` until it is wired). */
export function servoPinFor(
  partId: string,
  parts: RobotPart[],
  connections: RobotConnection[],
  resolveDef: (part: RobotPart) => PartDefinition | undefined | null
): string | null {
  const busId = busServoIds(parts, resolveDef).get(partId)
  return busId == null ? servoBoardGpio(partId, connections) : busPin(busId)
}

/** The servos a board takes over its control channel: GPIO servos only. A bus
 *  servo is moved by its own driver, so its key is left out of that send. */
export function gpioServoAngles(byPin: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [pin, deg] of Object.entries(byPin)) if (busPinId(pin) == null) out[pin] = deg
  return out
}

/**
 * The servo angle (whole degree, 0..180) each bound GPIO should hold to reach a
 * pose — `{ "16": 90, … }`, keyed by the NUMERIC pin ({@link normPin}) so it drops
 * straight into `buildServosPayload` and the on-device `servos_command` (which
 * parses `pin:deg` with an integer pin). Applies each binding's calibration via
 * {@link jointToServo}; joints the pose doesn't set are skipped. Pure — the live
 * Pose instrument (#) uses it to snap every servo to a saved pose.
 */
export function poseServoAngles(
  bindings: ServoJointBinding[] | undefined,
  poseValues: Record<string, number> | undefined
): Record<string, number> {
  const byPin: Record<string, number> = {}
  for (const b of bindings ?? []) {
    const v = (poseValues ?? {})[b.joint]
    if (typeof v === 'number' && Number.isFinite(v)) byPin[normPin(b.pin)] = jointToServo(b, v)
  }
  return byPin
}

/**
 * One frame of a pin→angle tween at progress `t` (0..1, already eased): each pin
 * in `to` is lerped from its `from` angle (or, if `from` doesn't have it, held at
 * the target so it doesn't jump from 0) and rounded to a whole servo degree. Pins
 * only in `from` are dropped — the tween moves exactly the target set. Pure, so
 * the live Pose instrument can smoothly glide between poses (#).
 */
export function tweenServoAngles(
  from: Record<string, number>,
  to: Record<string, number>,
  t: number
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [pin, target] of Object.entries(to)) {
    const start = typeof from[pin] === 'number' ? from[pin] : target
    out[pin] = Math.round(start + (target - start) * t)
  }
  return out
}
