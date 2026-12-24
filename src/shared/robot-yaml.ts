/**
 * `robot.yml` (de)serialisation for the robot definition file (#128).
 *
 * Tolerant on the way IN (coerces/defaults a hand-edited file) and tidy on the
 * way OUT (drops empty fields). Depends only on the `yaml` package; no
 * React/Node/Electron. Used by the main process (disk IO) and the tests.
 */

import { parse, stringify } from 'yaml'
import type { RobotConnection, RobotDefinition, RobotNet, RobotPart, RobotWaypoint } from './robot'
import { sanitiseRobotModel } from './krf'
import { normaliseLanguage } from './languages'

const NETS: RobotNet[] = ['vcc', 'gnd', 'signal']

function str(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined
  const s = String(v).trim()
  return s === '' ? undefined : s
}
function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : (v as number)
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function coercePart(raw: unknown): RobotPart | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = str(r.id)
  const lib = str(r.lib)
  const part = str(r.part)
  if (!id || !lib || !part) return null
  const out: RobotPart = { id, lib, part }
  const label = str(r.label)
  if (label) out.label = label
  const x = num(r.x)
  const y = num(r.y)
  if (x !== undefined) out.x = x
  if (y !== undefined) out.y = y
  const rotation = num(r.rotation)
  if (rotation !== undefined) {
    const snapped = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360
    if (snapped) out.rotation = snapped // drop a no-op 0
  }
  // Seated in a carrier (#166). Both halves or neither: a `mountedOn` with no
  // mount id can't be placed, and a `mount` with no carrier refers to nothing.
  const mountedOn = str(r.mountedOn)
  const mount = str(r.mount)
  if (mountedOn && mount) {
    out.mountedOn = mountedOn
    out.mount = mount
  }
  const urdfLink = str(r.urdfLink)
  if (urdfLink) out.urdfLink = urdfLink
  const busId = num(r.busId)
  if (busId !== undefined && Number.isInteger(busId) && busId >= 1 && busId <= 253) out.busId = busId
  // The catalogue copy it was made with (#1448).
  const cat = r.catalogue && typeof r.catalogue === 'object' ? (r.catalogue as Record<string, unknown>) : null
  const hash = cat ? str(cat.hash) : undefined
  if (cat && hash) {
    out.catalogue = { hash }
    const commit = str(cat.commit)
    const version = str(cat.version)
    const keep = str(cat.keep)
    if (commit) out.catalogue.commit = commit
    if (version) out.catalogue.version = version
    if (keep) out.catalogue.keep = keep
  }
  return out
}

/** Pinned wire waypoints (#1173). Anything without a finite x AND y is not a
 *  point and is dropped, so a hand-edited list can't shift a wire to NaN. */
function coerceWaypoints(raw: unknown): RobotWaypoint[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const pts: RobotWaypoint[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const x = num(r.x)
    const y = num(r.y)
    if (x === undefined || y === undefined) continue
    pts.push({ x, y })
  }
  return pts.length ? pts : undefined
}

function coerceConnection(raw: unknown): RobotConnection | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const from = str(r.from)
  const to = str(r.to)
  if (!from || !to) return null
  const out: RobotConnection = { id: str(r.id) ?? `${from}__${to}`, from, to }
  if (NETS.includes(r.net as RobotNet)) out.net = r.net as RobotNet
  const color = str(r.color)
  if (color) out.color = color
  const cable = str(r.cable)
  if (cable) out.cable = cable
  const waypoints = coerceWaypoints(r.waypoints)
  if (waypoints) out.waypoints = waypoints
  return out
}

/** Serialise a {@link RobotDefinition} to `robot.yml` text (drops empties). */
export function robotToYaml(def: RobotDefinition): string {
  const obj: Record<string, unknown> = {}
  if (str(def.name)) obj.name = def.name
  if (str(def.description)) obj.description = def.description
  if (str(def.board)) obj.board = def.board
  const language = normaliseLanguage(def.language)
  if (language) obj.language = language
  if (typeof def.boardX === 'number') obj.boardX = def.boardX
  if (typeof def.boardY === 'number') obj.boardY = def.boardY
  if (def.boardMountedOn && def.boardMount) {
    obj.boardMountedOn = def.boardMountedOn
    obj.boardMount = def.boardMount
  }
  // The KRF robot MODEL section (URDF link + servo↔joint map + limits + poses,
  // epic #309), emitted near the TOP of robot.yml — before the (potentially long)
  // parts/connections lists — so the linked `.urdf` is prominent. Round-trip
  // through the sanitiser so only clean, non-empty fields are written (and a
  // legacy wiring-only robot.yml stays untouched).
  const model = sanitiseRobotModel(def.robot)
  if (model) obj.robot = model
  obj.parts = (def.parts ?? []).map((p) => {
    const o: Record<string, unknown> = { id: p.id, lib: p.lib, part: p.part }
    if (p.label) o.label = p.label
    if (p.x !== undefined) o.x = p.x
    if (p.y !== undefined) o.y = p.y
    if (p.rotation) o.rotation = p.rotation // omit 0
    if (p.mountedOn && p.mount) {
      o.mountedOn = p.mountedOn
      o.mount = p.mount
    }
    if (p.urdfLink) o.urdfLink = p.urdfLink
    if (p.busId) o.busId = p.busId
    if (p.catalogue?.hash) {
      const c: Record<string, unknown> = { hash: p.catalogue.hash }
      if (p.catalogue.commit) c.commit = p.catalogue.commit
      if (p.catalogue.version) c.version = p.catalogue.version
      if (p.catalogue.keep) c.keep = p.catalogue.keep
      o.catalogue = c
    }
    return o
  })
  obj.connections = (def.connections ?? []).map((c) => {
    const o: Record<string, unknown> = { id: c.id, from: c.from, to: c.to }
    if (c.net) o.net = c.net
    if (c.color) o.color = c.color
    if (c.cable) o.cable = c.cable
    if (c.waypoints?.length) o.waypoints = c.waypoints.map((w) => ({ x: w.x, y: w.y }))
    return o
  })
  return stringify(obj, { lineWidth: 0 })
}

/** Parse `robot.yml` text into a {@link RobotDefinition}. Never throws on a
 *  structurally-odd doc (returns empty parts/connections). */
export function robotFromYaml(text: string): RobotDefinition {
  const raw = (parse(text) ?? {}) as Record<string, unknown>
  const def: RobotDefinition = {
    parts: Array.isArray(raw.parts)
      ? raw.parts.map(coercePart).filter((p): p is RobotPart => p !== null)
      : [],
    connections: Array.isArray(raw.connections)
      ? raw.connections.map(coerceConnection).filter((c): c is RobotConnection => c !== null)
      : []
  }
  if (str(raw.name)) def.name = str(raw.name)
  if (str(raw.description)) def.description = str(raw.description)
  if (str(raw.board)) def.board = str(raw.board)
  // A language Snakie doesn't list is dropped rather than kept verbatim: the
  // file would otherwise promise a translation that never appears.
  const language = normaliseLanguage(str(raw.language))
  if (language) def.language = language
  const bx = num(raw.boardX)
  const by = num(raw.boardY)
  if (bx !== undefined) def.boardX = bx
  if (by !== undefined) def.boardY = by
  if (str(raw.boardMountedOn) && str(raw.boardMount)) {
    def.boardMountedOn = str(raw.boardMountedOn)
    def.boardMount = str(raw.boardMount)
  }
  const model = sanitiseRobotModel(raw.robot)
  if (model) def.robot = model
  return def
}
