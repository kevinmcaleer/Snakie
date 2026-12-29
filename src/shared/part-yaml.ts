/**
 * `parts.yml` / `library.yml` (de)serialisation for the Parts Library (#129).
 *
 * A part is stored on disk as a **human-readable, hand-editable YAML file** in
 * its own folder (the epic's explicit requirement). This module is the single
 * place that converts between the on-disk YAML text and the in-memory
 * {@link PartDefinition} / {@link PartLibrary} shapes — used by the main process
 * (disk IO), the Part Editor (preview / import-paste) and the tests.
 *
 * It is intentionally tolerant on the way IN (coerces / defaults dodgy fields so
 * a hand-edited file still loads) and tidy on the way OUT (drops empty/undefined
 * fields, and NEVER writes the runtime-only `imageData` blob — the file keeps the
 * relative `image` filename so it stays small and diff-friendly).
 *
 * Depends only on the `yaml` package (a normal dependency available to all
 * layers); no React/Node/Electron.
 */

import { parse, stringify } from 'yaml'
import { coerceMeshRotation } from './mesh-rotation'
import { coerceMeshOffset } from './mesh-offset'
import { coerceBasicModel } from './basic-model'
import {
  coerceConnectorKind,
  coerceConnectorVariant,
  coerceGroupHousing,
  coercePinShape,
  coerceSide
} from './part'
import type {
  ComponentShape,
  ComponentShapeKind,
  DisplayColour,
  DriverFile,
  SuggestedModule,
  ElectricalModel,
  ImageLayer,
  MountingHole,
  OnboardLed,
  PartButton,
  PartConnector,
  PartDefinition,
  PartSocket3d,
  PartSockets3d,
  PartDisplay,
  PartEdge,
  PartElectrical,
  PartFeature,
  PartGroup,
  PartHeader,
  PartLabel,
  PartHorn,
  PartLibrary,
  PartMount,
  PartPin,
  PartRail,
  PartPinBuses,
  PartPinCapability,
  PartPinSignals,
  PartPinType,
  PartRear,
  PartSide,
  SchematicPin,
  TextAlign
} from './part'

const PIN_TYPES: PartPinType[] = ['pwr', 'gnd', 'io', 'other']
const CAPABILITIES: PartPinCapability[] = ['digital', 'pwm', 'adc', 'spi', 'i2c', 'uart']
const ELECTRICAL_MODELS: ElectricalModel[] = ['source', 'resistor', 'led', 'diode', 'switch', 'consumer', 'potentiometer', 'regulator', 'passive']
const DISPLAY_COLOURS: DisplayColour[] = ['mono', 'gray2', 'gray4', 'gray8', 'rgb332', 'rgb565', 'rgb888']
const SPI_SIGNALS = ['RX', 'CSn', 'SCK', 'TX']

/** Coerce a raw `signals` map from YAML into a clean {@link PartPinSignals}. */
function coerceSignals(raw: unknown): PartPinSignals | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const out: PartPinSignals = {}
  const i2c = String(r.i2c ?? '').toUpperCase()
  if (i2c === 'SDA' || i2c === 'SCL') out.i2c = i2c
  const spi = String(r.spi ?? '')
  const spiMatch = SPI_SIGNALS.find((s) => s.toLowerCase() === spi.toLowerCase())
  if (spiMatch) out.spi = spiMatch as PartPinSignals['spi']
  const uart = String(r.uart ?? '').toUpperCase()
  if (uart === 'TX' || uart === 'RX') out.uart = uart
  const pwm = String(r.pwm ?? '').toUpperCase()
  if (pwm === 'A' || pwm === 'B') out.pwm = pwm
  return Object.keys(out).length ? out : undefined
}

/** Coerce a raw `buses` map from YAML into a clean {@link PartPinBuses}. */
function coerceBuses(raw: unknown): PartPinBuses | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const out: PartPinBuses = {}
  for (const k of ['i2c', 'spi', 'uart', 'adc'] as const) {
    const n = num(r[k])
    if (n !== undefined) out[k] = n
  }
  return Object.keys(out).length ? out : undefined
}
const SHAPE_KINDS: ComponentShapeKind[] = ['rect', 'circle', 'polygon']
const EDGES = ['left', 'right', 'top', 'bottom'] as const

/** Drop `undefined`/`null`, empty strings, empty arrays + empty objects. */
function pruneEmpty<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue
    if (typeof v === 'string' && v.trim() === '') continue
    if (Array.isArray(v) && v.length === 0) continue
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue
    out[k] = v
  }
  return out as Partial<T>
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : (v as number)
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function str(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined
  const s = String(v).trim()
  return s === '' ? undefined : s
}

function strArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out = v.map((x) => String(x).trim()).filter((x) => x !== '')
  return out.length ? out : undefined
}

function bool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v
  if (v === 'true') return true
  if (v === 'false') return false
  return undefined
}

/** Coerce a horizontal text alignment, ignoring anything unrecognised. */
function textAlign(v: unknown): TextAlign | undefined {
  const s = str(v)
  return s === 'left' || s === 'center' || s === 'right' ? s : undefined
}

/** Coerce a raw image-layer block. Shared by the front image and the rear face
 *  (#636) so the two can't drift apart. */
function coerceImageLayer(raw: unknown): ImageLayer | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const il = raw as Record<string, unknown>
  const x = num(il.x)
  const y = num(il.y)
  const w = num(il.w)
  const h = num(il.h)
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined
  const out: ImageLayer = { x, y, w, h }
  const op = num(il.opacity)
  const rot = num(il.rotation)
  if (op !== undefined) out.opacity = op
  if (rot !== undefined) out.rotation = rot
  return out
}

/** Coerce one raw pin object from YAML into a clean {@link PartPin}. */
function coercePin(raw: unknown): PartPin | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const type: PartPinType = PIN_TYPES.includes(r.type as PartPinType)
    ? (r.type as PartPinType)
    : 'io'
  const name = str(r.name) ?? str(r.label) ?? ''
  if (!name) return null
  const pin: PartPin = { name, type }
  const number = num(r.number)
  if (number !== undefined) pin.number = number
  if (type === 'io') {
    const gpio = num(r.gpio)
    if (gpio !== undefined) pin.gpio = gpio
    if (Array.isArray(r.capabilities)) {
      const caps = (r.capabilities as unknown[])
        .map((c) => String(c).trim().toLowerCase())
        .filter((c): c is PartPinCapability => CAPABILITIES.includes(c as PartPinCapability))
      if (caps.length) pin.capabilities = caps
    }
    const signals = coerceSignals(r.signals)
    if (signals) pin.signals = signals
    const buses = coerceBuses(r.buses)
    if (buses) pin.buses = buses
  }
  const label = str(r.label)
  if (label && label !== name) pin.label = label
  if (r.castellated === true) pin.castellated = true
  if (r.labelHidden === true) pin.labelHidden = true
  const padShape = coercePinShape(r.shape)
  if (padShape) pin.shape = padShape
  const rotation = num(r.rotation)
  if (rotation !== undefined) pin.rotation = rotation
  const x = num(r.x)
  const y = num(r.y)
  if (x !== undefined) pin.x = x
  if (y !== undefined) pin.y = y
  const derived = str(r.derived)
  if (derived) pin.derived = derived
  readItemFlags(r, pin as unknown as Record<string, unknown>)
  if (r.labelOffset && typeof r.labelOffset === 'object') {
    const lo = r.labelOffset as Record<string, unknown>
    const lx = num(lo.x)
    const ly = num(lo.y)
    if (lx !== undefined && ly !== undefined) pin.labelOffset = { x: lx, y: ly }
  }
  return pin
}

/** Coerce a positive finite number (drops zero/negative/garbage) — used for the
 *  electrical params where a non-positive value is meaningless. */
function posNum(v: unknown): number | undefined {
  const n = num(v)
  return n !== undefined && n > 0 ? n : undefined
}

/**
 * Coerce a raw `electrical` block into a clean {@link PartElectrical}. Returns
 * null when there's no recognisable model / no params, so a garbage or bare block
 * is dropped rather than half-populated. Only positive, finite params survive.
 * Exported so `normalisePart` (the save-time whitelist) reuses the SAME validator
 * — one source of truth, so the field can't be dropped or drift on save.
 */
function vec3(v: unknown): [number, number, number] | undefined {
  if (!Array.isArray(v) || v.length !== 3) return undefined
  const n = v.map(num)
  return n.every((x): x is number => x !== undefined) ? [n[0], n[1], n[2]] : undefined
}

/**
 * A part's 3-D pin points (kevsrobots 3D scenes), or undefined when there are
 * none or the block is malformed. A socket missing its id, point, normal or
 * connector is dropped; unknown fields are not kept.
 */
export function coerceSockets3d(raw: unknown): PartSockets3d | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const size = vec3(r.size)
  if (!size || !Array.isArray(r.sockets)) return undefined
  const sockets: PartSocket3d[] = []
  for (const s of r.sockets) {
    if (!s || typeof s !== 'object') continue
    const q = s as Record<string, unknown>
    const id = str(q.id)
    const point = vec3(q.point)
    const normal = vec3(q.normal)
    const connector = str(q.connector)
    if (!id || !point || !normal || !connector) continue
    const out: PartSocket3d = { id, point, normal, connector }
    const spin = num(q.spin)
    if (spin !== undefined && spin !== 0) out.spin = spin
    for (const k of ['name', 'port', 'pin'] as const) {
      const v = str(q[k])
      if (v) out[k] = v
    }
    sockets.push(out)
  }
  return sockets.length ? { size, sockets } : undefined
}

export function coerceElectrical(raw: unknown): PartElectrical | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const model = ELECTRICAL_MODELS.includes(r.model as ElectricalModel)
    ? (r.model as ElectricalModel)
    : 'passive'
  const el: PartElectrical = { model }
  const vf = posNum(r.vf)
  if (vf !== undefined) el.vf = vf
  const resistanceOhms = posNum(r.resistanceOhms)
  if (resistanceOhms !== undefined) el.resistanceOhms = resistanceOhms
  const supplyV = num(r.supplyV) // a supply can legitimately be negative (e.g. -12V)
  if (supplyV !== undefined) el.supplyV = supplyV
  if (Array.isArray(r.supplyRange) && r.supplyRange.length === 2) {
    const lo = num(r.supplyRange[0])
    const hi = num(r.supplyRange[1])
    if (lo !== undefined && hi !== undefined && hi >= lo) el.supplyRange = [lo, hi]
  }
  // What the part needs FROM a supply (#687) — the opposite direction to
  // `supplyRange`, which is what an adjustable source can be set to.
  if (Array.isArray(r.operatingV) && r.operatingV.length === 2) {
    const lo = posNum(r.operatingV[0])
    const hi = posNum(r.operatingV[1])
    if (lo !== undefined && hi !== undefined && hi >= lo) el.operatingV = [lo, hi]
  }
  const maxCurrentA = posNum(r.maxCurrentA)
  if (maxCurrentA !== undefined) el.maxCurrentA = maxCurrentA
  const capacityMah = posNum(r.capacityMah)
  if (capacityMah !== undefined) el.capacityMah = capacityMah
  const currentDrawA = posNum(r.currentDrawA)
  if (currentDrawA !== undefined) el.currentDrawA = currentDrawA
  const stallCurrentA = posNum(r.stallCurrentA)
  if (stallCurrentA !== undefined) el.stallCurrentA = stallCurrentA
  if (r.terminals && typeof r.terminals === 'object') {
    const t = r.terminals as Record<string, unknown>
    const positive = str(t.positive)
    const negative = str(t.negative)
    const term: { positive?: string; negative?: string } = {}
    if (positive !== undefined) term.positive = positive
    if (negative !== undefined) term.negative = negative
    if (term.positive !== undefined || term.negative !== undefined) el.terminals = term
  }
  const wiper = str(r.wiper)
  if (wiper !== undefined) el.wiper = wiper
  const inputRail = str(r.inputRail)
  if (inputRail !== undefined) el.inputRail = inputRail
  const outputRail = str(r.outputRail)
  if (outputRail !== undefined) el.outputRail = outputRail
  const outputV = num(r.outputV) // regulated output can be any level; keep as-is
  if (outputV !== undefined) el.outputV = outputV
  const dropoutV = posNum(r.dropoutV)
  if (dropoutV !== undefined) el.dropoutV = dropoutV
  // A bare `passive` block with no params carries no information — drop it so an
  // empty/garbage block doesn't round-trip as noise.
  if (model === 'passive' && Object.keys(el).length === 1) return null
  return el
}

/**
 * Coerce a raw `display` block (#780) into a clean {@link PartDisplay}. Returns
 * null unless BOTH sides are a positive whole number of pixels — a panel with no
 * width isn't a panel, and a fractional pixel doesn't exist — so a bare or
 * garbage block is dropped rather than half-populated.
 *
 * An absent / unrecognised `colour` falls back to `mono` (as `coerceElectrical`
 * falls back to `passive`): every panel has SOME depth, mono is both the most
 * common and the safe floor, and defaulting here means the rest of the app never
 * has to re-decide it.
 *
 * Exported so `normalisePart` (the save-time whitelist) reuses the SAME validator
 * — one source of truth, so the block can't be dropped or drift on save.
 */
export function coerceDisplay(raw: unknown): PartDisplay | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const width = num(r.width)
  const height = num(r.height)
  if (width === undefined || height === undefined) return null
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null
  if (width <= 0 || height <= 0) return null
  const colour = DISPLAY_COLOURS.includes(r.colour as DisplayColour)
    ? (r.colour as DisplayColour)
    : 'mono'
  return { width, height, colour }
}

/** Coerce one raw component-shape object from YAML into a {@link ComponentShape}. */
function coerceShape(raw: unknown): ComponentShape | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const kind = (SHAPE_KINDS.includes(r.kind as ComponentShapeKind) ? r.kind : 'rect') as ComponentShapeKind
  const x = num(r.x)
  const y = num(r.y)
  if (x === undefined || y === undefined) return null
  const shape: ComponentShape = { kind, x, y }
  readItemFlags(r, shape as unknown as Record<string, unknown>)
  const group = str(r.group)
  if (group) shape.group = group
  const label = str(r.label)
  if (label) shape.label = label
  const fill = str(r.fill)
  if (fill) shape.fill = fill
  const stroke = str(r.stroke)
  if (stroke) shape.stroke = stroke
  const sw = num(r.strokeWidth)
  if (sw !== undefined) shape.strokeWidth = sw
  const w = num(r.w)
  const h = num(r.h)
  if (w !== undefined) shape.w = w
  if (h !== undefined) shape.h = h
  const rad = num(r.r)
  if (rad !== undefined) shape.r = rad
  if (Array.isArray(r.points)) {
    const pts = r.points
      .map((p) => {
        const pr = p as Record<string, unknown>
        const px = num(pr?.x)
        const py = num(pr?.y)
        return px !== undefined && py !== undefined ? { x: px, y: py } : null
      })
      .filter((p): p is { x: number; y: number } => p !== null)
    if (pts.length >= 3) shape.points = pts
  }
  const z = num(r.z)
  if (z !== undefined) shape.z = z
  const rotation = num(r.rotation)
  if (rotation) shape.rotation = ((((Math.round(rotation / 90) * 90) % 360) + 360) % 360) || undefined
  const cornerRadius = num(r.cornerRadius)
  if (cornerRadius !== undefined) shape.cornerRadius = Math.max(0, cornerRadius)
  // Shape-label text styling.
  const lfs = num(r.labelFontSize)
  if (lfs !== undefined) shape.labelFontSize = lfs
  if (bool(r.labelBold)) shape.labelBold = true
  if (bool(r.labelItalic)) shape.labelItalic = true
  if (bool(r.labelUnderline)) shape.labelUnderline = true
  const la = textAlign(r.labelAlign)
  if (la) shape.labelAlign = la
  if (bool(r.labelWrap)) shape.labelWrap = true
  const lc = str(r.labelColor)
  if (lc) shape.labelColor = lc
  return shape
}

/** Coerce one raw header object from YAML into a clean {@link PartHeader}. */
function coerceHeader(raw: unknown): PartHeader | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const edge = EDGES.includes(r.edge as (typeof EDGES)[number])
    ? (r.edge as PartHeader['edge'])
    : 'left'
  const pins = Array.isArray(r.pins)
    ? r.pins.map(coercePin).filter((p): p is PartPin => p !== null)
    : []
  if (pins.length === 0) return null
  return { edge, pins }
}

/** Coerce one raw driver entry from YAML into a {@link DriverFile} (or null). */
function coerceDriver(raw: unknown): DriverFile | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const source = str(r.source)
  const target = str(r.target)
  if (source === undefined || target === undefined) return null
  const driver: DriverFile = { source, target }
  const label = str(r.label)
  if (label !== undefined) driver.label = label
  return driver
}

/** Serialise a {@link DriverFile} to a tidy plain object for YAML. */
function driverToObj(d: DriverFile): Record<string, unknown> {
  const out: Record<string, unknown> = { source: d.source, target: d.target }
  if (d.label) out.label = d.label
  return out
}

/** Parse a {@link SuggestedModule} — an optional module this part can use (#638). */
function coerceSuggested(raw: unknown): SuggestedModule | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const module = str(r.module)
  if (module === undefined) return null
  const out: SuggestedModule = { module }
  const unlocks = str(r.unlocks)
  if (unlocks !== undefined) out.unlocks = unlocks
  return out
}

/** Serialise a {@link SuggestedModule} to a tidy plain object for YAML. */
function suggestedToObj(s: SuggestedModule): Record<string, unknown> {
  const out: Record<string, unknown> = { module: s.module }
  if (s.unlocks) out.unlocks = s.unlocks
  return out
}

/** Serialise a {@link PartPin} to a tidy plain object for YAML. */
/**
 * Read the single-hierarchy item flags off a raw record. EVERY item type goes
 * through here, so adding a flag is one edit rather than seven — this file's
 * field-by-field rebuild is exactly where flags have been silently dropped before.
 */
function readItemFlags(raw: Record<string, unknown> | undefined, out: Record<string, unknown>): void {
  if (!raw) return
  const group = str(raw.group)
  if (group) out.group = group
  if (raw.hidden === true) out.hidden = true
  if (raw.locked === true) out.locked = true
  const side = coerceSide(raw.side)
  if (side) out.side = side
  const z = num(raw.z)
  if (z !== undefined) out.z = z
}

/** The write half of {@link readItemFlags}. Only emits set flags, so an untouched
 *  part's YAML gains nothing. */
function writeItemFlags(item: { group?: string; hidden?: boolean; locked?: boolean; side?: PartSide; z?: number }, out: Record<string, unknown>): void {
  if (item.group) out.group = item.group
  if (item.hidden) out.hidden = true
  if (item.locked) out.locked = true
  if (item.side === 'rear') out.side = 'rear'
  if (item.z !== undefined) out.z = item.z
}

function pinToObj(p: PartPin): Record<string, unknown> {
  const out: Record<string, unknown> = { name: p.name, type: p.type }
  writeItemFlags(p, out)
  if (p.number !== undefined) out.number = p.number
  if (p.type === 'io' && p.gpio !== undefined) out.gpio = p.gpio
  if (p.type === 'io' && p.capabilities?.length) out.capabilities = p.capabilities
  if (p.type === 'io' && p.signals && Object.keys(p.signals).length) out.signals = p.signals
  if (p.type === 'io' && p.buses && Object.keys(p.buses).length) out.buses = p.buses
  if (p.label && p.label !== p.name) out.label = p.label
  if (p.castellated) out.castellated = true
  if (p.labelHidden === true) out.labelHidden = true
  if (p.shape) out.shape = p.shape
  if (p.rotation !== undefined) out.rotation = p.rotation
  if (p.x !== undefined) out.x = p.x
  if (p.y !== undefined) out.y = p.y
  if (p.group) out.group = p.group
  if (p.derived) out.derived = p.derived
  if (p.labelOffset) out.labelOffset = { x: p.labelOffset.x, y: p.labelOffset.y }
  return out
}

/**
 * Serialise a {@link PartDefinition} to `parts.yml` text. Strips the runtime-only
 * `imageData` and any empty fields; keeps the relative `image` filename verbatim.
 */
export function partToYaml(part: PartDefinition): string {
  const obj = pruneEmpty({
    id: part.id,
    name: part.name,
    description: part.description,
    manufacturer: part.manufacturer,
    family: part.family,
    tags: part.tags,
    package: part.package,
    pinSpacing: part.pinSpacing,
    voltage: part.voltage,
    partNumber: part.partNumber,
    properties: part.properties,
    version: part.version,
    aliases: part.aliases,
    worksWith: part.worksWith,
    mcu: part.mcu,
    micropython: part.micropython === false ? false : undefined,
    pcbColor: part.pcbColor,
    aspect: part.aspect,
    dimensions: part.dimensions,
    polygon: part.polygon,
    shape: part.shape,
    headers: part.headers?.map((h) => ({ edge: h.edge, pins: h.pins.map(pinToObj) })),
    mountingHoles: part.mountingHoles,
    buttons: part.buttons,
    features: part.features,
    shapes: part.shapes,
    labels: part.labels,
    rails: part.rails,
    groups: part.groups,
    onboardLeds: part.onboardLeds,
    // NB: field-by-field, so every new PartConnector field must be added HERE and
    // in the parser below or it's silently dropped on save (this is how connector
    // label placement used to be lost).
    connectors: part.connectors?.map((c) => ({
      ...(() => { const f: Record<string, unknown> = {}; writeItemFlags(c, f); return f })(),
      kind: c.kind,
      variant: c.variant,
      label: c.label,
      x: c.x,
      y: c.y,
      rotation: c.rotation,
      labelOffset: c.labelOffset ? { x: c.labelOffset.x, y: c.labelOffset.y } : undefined,
      labelRotation: c.labelRotation,
      labelHidden: c.labelHidden,
      pins: c.pins.map(pinToObj)
    })),
    footprint: part.footprint,
    mounts: part.mounts?.map((m) => ({
      id: m.id,
      footprint: m.footprint,
      ref: m.ref ? { lib: m.ref.lib, part: m.ref.part } : undefined,
      label: m.label,
      x: m.x,
      y: m.y,
      rotation: m.rotation,
      pinMap: m.pinMap ? { ...m.pinMap } : undefined
    })),
    ledLabel: part.ledLabel,
    // NB: `image` (the filename) is kept; `imageData` (the inlined blob) is NOT.
    image: part.image,
    imageLayer: part.imageLayer,
    // Same rule for the rear face (#636): filename + layer out, blob never.
    rear: part.rear
      ? pruneEmpty({ image: part.rear.image, imageLayer: part.rear.imageLayer })
      : undefined,
    // NB: `help` (the filename) is kept; `helpText` (the inlined markdown) is NOT.
    help: part.help,
    // The linked mesh is a relative filename (never a blob), like `image`/`help`.
    mesh: part.mesh,
    meshUnits: part.meshUnits,
    meshScale: part.meshScale,
    // The orientation correction (#741) — coerced on write like `electrical`, so
    // an identity or garbage rotation never reaches the file even if the caller
    // didn't normalise first.
    meshRotation: coerceMeshRotation(part.meshRotation),
    // The position correction (#788) — coerced on write like the rotation, so a
    // zero or garbage offset never reaches the file. Millimetres, part frame,
    // applied AFTER the rotation.
    meshOffset: coerceMeshOffset(part.meshOffset),
    // The output shaft (servo horn), dropped when malformed.
    horn: coerceHorn(part.horn),
    // The basic 3-D model's settings; defaults are never written.
    basicModel: coerceBasicModel(part.basicModel),
    // Mass in grams + optional CoM in mm (#554).
    mass_g: part.mass_g,
    com_xyz: part.com_xyz,
    // Ground-contact points in mm (#569).
    contacts: part.contacts,
    // 3-D pin points for kevsrobots scenes, kept as they are (coerced).
    sockets3d: coerceSockets3d(part.sockets3d),
    // Electrical behaviour for the Circuit Sim (#597 / #600). Coerced on write too
    // so a bare/garbage block is dropped even if the caller didn't normalise first.
    electrical: coerceElectrical(part.electrical) ?? undefined,
    schematic: part.schematic,
    i2cAddresses: part.i2cAddresses,
    // The pixel panel (#780) — coerced on write like `electrical`, so a bad block
    // is dropped even if the caller didn't normalise first. NB: this is PIXELS;
    // `dimensions` above is the physical size in mm and both are written.
    display: coerceDisplay(part.display) ?? undefined,
    library: part.library,
    drivers: part.drivers?.map(driverToObj),
    suggests: part.suggests?.map(suggestedToObj),
    layerVisibility: part.layerVisibility
  })
  return stringify(obj, { lineWidth: 0 })
}

/**
 * Parse `parts.yml` text into a {@link PartDefinition}. Tolerant: coerces/defaults
 * fields so a hand-edited file still loads. Throws only on syntactically invalid
 * YAML; a structurally-empty doc yields a minimal part with the given/`""` id.
 */
export function partFromYaml(text: string): PartDefinition {
  const raw = (parse(text) ?? {}) as Record<string, unknown>
  const headers = Array.isArray(raw.headers)
    ? raw.headers.map(coerceHeader).filter((h): h is PartHeader => h !== null)
    : []

  const part: PartDefinition = {
    id: str(raw.id) ?? '',
    name: str(raw.name) ?? str(raw.id) ?? 'Untitled Part',
    headers
  }

  const assign = <K extends keyof PartDefinition>(key: K, value: PartDefinition[K] | undefined): void => {
    if (value !== undefined) part[key] = value
  }

  assign('description', str(raw.description))
  assign('manufacturer', str(raw.manufacturer))
  assign('family', str(raw.family))
  assign('tags', strArray(raw.tags))
  if (raw.package === 'THT' || raw.package === 'SMD') part.package = raw.package
  assign('pinSpacing', num(raw.pinSpacing))
  assign('voltage', str(raw.voltage))
  assign('partNumber', str(raw.partNumber))
  if (raw.properties && typeof raw.properties === 'object' && !Array.isArray(raw.properties)) {
    const props: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw.properties as Record<string, unknown>)) {
      const sv = str(v)
      if (sv !== undefined) props[k] = sv
    }
    if (Object.keys(props).length) part.properties = props
  }
  assign('version', str(raw.version))
  assign('aliases', strArray(raw.aliases))
  assign('worksWith', strArray(raw.worksWith))
  assign('mcu', str(raw.mcu))
  if (raw.micropython === false) part.micropython = false
  assign('pcbColor', str(raw.pcbColor))
  assign('aspect', num(raw.aspect))
  if (raw.dimensions && typeof raw.dimensions === 'object') {
    const d = raw.dimensions as Record<string, unknown>
    const width = num(d.width)
    const height = num(d.height)
    if (width !== undefined && height !== undefined) part.dimensions = { width, height }
  }
  if (Array.isArray(raw.polygon)) {
    const pts = raw.polygon
      .map((p) => {
        const x = num((p as Record<string, unknown>)?.x)
        const y = num((p as Record<string, unknown>)?.y)
        return x !== undefined && y !== undefined ? { x, y } : null
      })
      .filter((p): p is { x: number; y: number } => p !== null)
    if (pts.length >= 3) part.polygon = pts
  }
  if (raw.shape && typeof raw.shape === 'object') {
    const s = raw.shape as Record<string, unknown>
    const kind = s.kind === 'polygon' ? 'polygon' : 'rect'
    part.shape = { kind }
    const cr = num(s.cornerRadius)
    if (cr !== undefined) part.shape.cornerRadius = cr
    // #739: the mm form. Negative is meaningless; 0 is not — it means square
    // corners, so it must survive rather than being treated as absent.
    const crMm = num(s.cornerRadiusMm)
    if (crMm !== undefined && crMm >= 0) part.shape.cornerRadiusMm = crMm
  }
  if (Array.isArray(raw.mountingHoles)) {
    const holes = raw.mountingHoles
      .map((h) => {
        const x = num((h as Record<string, unknown>)?.x)
        const y = num((h as Record<string, unknown>)?.y)
        const diameter = num((h as Record<string, unknown>)?.diameter)
        if (x === undefined || y === undefined) return null
        const hole: Record<string, unknown> = { x, y, diameter: diameter ?? 2 }
        readItemFlags(h as Record<string, unknown>, hole)
        return hole as unknown as MountingHole
      })
      .filter((h): h is { x: number; y: number; diameter: number } => h !== null)
    if (holes.length) part.mountingHoles = holes
  }
  if (Array.isArray(raw.buttons)) {
    const btns = raw.buttons
      .map((b) => {
        const label = str((b as Record<string, unknown>)?.label) ?? ''
        const x = num((b as Record<string, unknown>)?.x)
        const y = num((b as Record<string, unknown>)?.y)
        if (x === undefined || y === undefined) return null
        const btn: Record<string, unknown> = { label, x, y }
        const gpio = num((b as Record<string, unknown>)?.gpio)
        if (gpio !== undefined) btn.gpio = gpio
        if ((b as Record<string, unknown>)?.labelHidden === true) btn.labelHidden = true
        readItemFlags(b as Record<string, unknown>, btn)
        return btn as unknown as PartButton
      })
      .filter((b): b is PartButton => b !== null)
    if (btns.length) part.buttons = btns
  }
  if (Array.isArray(raw.features)) {
    const KINDS = ['mcu', 'wifi', 'usb', 'chip', 'led']
    const features = raw.features
      .map((f): PartFeature | null => {
        if (!f || typeof f !== 'object') return null
        const r = f as Record<string, unknown>
        const x = num(r.x)
        const y = num(r.y)
        const w = num(r.w)
        const h = num(r.h)
        if (x === undefined || y === undefined || w === undefined || h === undefined) return null
        const kind = (KINDS.includes(r.kind as string) ? r.kind : 'chip') as PartFeature['kind']
        return { label: str(r.label) ?? '', kind, x, y, w, h }
      })
      .filter((f): f is PartFeature => f !== null)
    if (features.length) part.features = features
  }
  if (Array.isArray(raw.shapes)) {
    const shapes = raw.shapes.map(coerceShape).filter((s): s is ComponentShape => s !== null)
    if (shapes.length) part.shapes = shapes
  }
  if (Array.isArray(raw.labels)) {
    const labels = raw.labels
      .map((l) => {
        const rec = l as Record<string, unknown>
        const text = str(rec?.text)
        const x = num(rec?.x)
        const y = num(rec?.y)
        if (text === undefined || x === undefined || y === undefined) return null
        const out: PartLabel = { text, x, y }
        readItemFlags(rec, out as unknown as Record<string, unknown>)
        const fs = num(rec?.fontSize)
        if (fs !== undefined) out.fontSize = fs
        const z = num(rec?.z)
        if (z !== undefined) out.z = z
        const rot = num(rec?.rotation)
        if (rot) out.rotation = ((((Math.round(rot / 90) * 90) % 360) + 360) % 360) || undefined
        if (bool(rec?.bold)) out.bold = true
        if (bool(rec?.italic)) out.italic = true
        if (bool(rec?.underline)) out.underline = true
        const al = textAlign(rec?.align)
        if (al) out.align = al
        const col = str(rec?.color)
        if (col) out.color = col
        const grp = str(rec?.group)
        if (grp) out.group = grp
        return out
      })
      .filter((l): l is PartLabel => l !== null)
    if (labels.length) part.labels = labels
  }
  if (Array.isArray(raw.rails)) {
    const rails = raw.rails
      .map((r): PartRail | null => {
        const o = r as Record<string, unknown>
        const name = str(o?.name)
        const pins = Array.isArray(o?.pins)
          ? (o.pins as unknown[]).map((x) => str(x)).filter((x): x is string => !!x)
          : []
        // Fewer than two pins joins nothing.
        return name && pins.length >= 2 ? { name, pins } : null
      })
      .filter((r): r is PartRail => r !== null)
    if (rails.length) part.rails = rails
  }
  if (Array.isArray(raw.groups)) {
    const groups = raw.groups
      .map((g): PartGroup | null => {
        const gr = g as Record<string, unknown>
        const id = str(gr?.id)
        if (!id) return null
        const out: PartGroup = { id }
        readItemFlags(gr, out as unknown as Record<string, unknown>)
        const name = str(gr?.name)
        if (name) out.name = name
        const parent = str(gr?.parent)
        if (parent) out.parent = parent
        const housing = coerceGroupHousing(gr?.housing)
        if (housing) out.housing = housing
        return out
      })
      .filter((g): g is PartGroup => g !== null)
    if (groups.length) part.groups = groups
  }
  if (Array.isArray(raw.onboardLeds)) {
    const leds = raw.onboardLeds
      .map((l): OnboardLed | null => {
        if (!l || typeof l !== 'object') return null
        const r = l as Record<string, unknown>
        const x = num(r.x)
        const y = num(r.y)
        if (x === undefined || y === undefined) return null
        const kind: OnboardLed['kind'] =
          r.kind === 'rgb'
            ? 'rgb'
            : r.kind === 'neopixel'
              ? 'neopixel'
              : r.kind === 'power'
                ? 'power'
                : 'single'
        const led: OnboardLed = { kind, x, y }
        readItemFlags(r, led as unknown as Record<string, unknown>)
        const label = str(r.label)
        if (label) led.label = label
        if (r.activeLow === true) led.activeLow = true
        if (kind === 'rgb') {
          if (r.rgb && typeof r.rgb === 'object') {
            const rc = r.rgb as Record<string, unknown>
            const obj: { r?: number; g?: number; b?: number } = {}
            const rr = num(rc.r)
            const gg = num(rc.g)
            const bb = num(rc.b)
            if (rr !== undefined) obj.r = rr
            if (gg !== undefined) obj.g = gg
            if (bb !== undefined) obj.b = bb
            if (Object.keys(obj).length) led.rgb = obj
          }
        } else {
          // A `power` LED sits across the supply — nothing drives it, so there is
          // no GPIO to read (#698). It keeps its colour like any single LED.
          if (kind !== 'power') {
            const g = num(r.gpio)
            if (g !== undefined) led.gpio = g
          }
          if (kind === 'neopixel') {
            const p = num(r.power)
            if (p !== undefined) led.power = p
          } else {
            const col = str(r.color)
            if (col) led.color = col
          }
        }
        // NB: the writer passes an LED through whole, so anything NOT read back
        // here is lost on the first load — which is how the LED Bar's ten 2.5 mm
        // segments were silently drawn at the legacy fixed size.
        const sizeMm = posNum(r.sizeMm)
        if (sizeMm !== undefined) led.sizeMm = sizeMm
        if (r.labelOffset && typeof r.labelOffset === 'object') {
          const lo = r.labelOffset as Record<string, unknown>
          const lx = num(lo.x)
          const ly = num(lo.y)
          if (lx !== undefined && ly !== undefined) led.labelOffset = { x: lx, y: ly }
        }
        const labelRot = num(r.labelRotation)
        if (labelRot !== undefined) led.labelRotation = labelRot
        if (r.labelHidden === true) led.labelHidden = true
        return led
      })
      .filter((l): l is OnboardLed => l !== null)
    if (leds.length) part.onboardLeds = leds
  }
  if (Array.isArray(raw.connectors)) {
    const connectors = raw.connectors
      .map((c): PartConnector | null => {
        if (!c || typeof c !== 'object') return null
        const r = c as Record<string, unknown>
        const x = num(r.x)
        const y = num(r.y)
        if (x === undefined || y === undefined) return null
        const kind = coerceConnectorKind(r.kind)
        const pins = Array.isArray(r.pins)
          ? r.pins.map(coercePin).filter((p): p is PartPin => p !== null)
          : []
        const conn: PartConnector = { kind, x, y, pins }
        readItemFlags(r, conn as unknown as Record<string, unknown>)
        const variant = coerceConnectorVariant(kind, r.variant)
        if (variant) conn.variant = variant
        const label = str(r.label)
        if (label) conn.label = label
        const rot = num(r.rotation)
        if (rot !== undefined) conn.rotation = rot
        if (r.labelOffset && typeof r.labelOffset === 'object') {
          const lo = r.labelOffset as Record<string, unknown>
          const lx = num(lo.x)
          const ly = num(lo.y)
          if (lx !== undefined && ly !== undefined) conn.labelOffset = { x: lx, y: ly }
        }
        const labelRot = num(r.labelRotation)
        if (labelRot !== undefined) conn.labelRotation = labelRot
        if (r.labelHidden === true) conn.labelHidden = true
        return conn
      })
      .filter((c): c is PartConnector => c !== null)
    if (connectors.length) part.connectors = connectors
  }
  assign('footprint', str(raw.footprint))
  if (Array.isArray(raw.mounts)) {
    const mounts = raw.mounts
      .map((m): PartMount | null => {
        if (!m || typeof m !== 'object') return null
        const r = m as Record<string, unknown>
        const id = str(r.id)
        const footprint = str(r.footprint)
        const x = num(r.x)
        const y = num(r.y)
        // A mount is meaningless without all four — an unnamed socket can't be
        // referenced by a placed part, and one with no footprint accepts nothing.
        if (!id || !footprint || x === undefined || y === undefined) return null
        const mount: PartMount = { id, footprint, x, y }
        if (r.ref && typeof r.ref === 'object') {
          const rr = r.ref as Record<string, unknown>
          const lib = str(rr.lib)
          const part = str(rr.part)
          if (lib && part) mount.ref = { lib, part }
        }
        const label = str(r.label)
        if (label) mount.label = label
        const rot = num(r.rotation)
        if (rot !== undefined) mount.rotation = rot
        if (r.pinMap && typeof r.pinMap === 'object') {
          const pm: Record<string, string> = {}
          for (const [k, v] of Object.entries(r.pinMap as Record<string, unknown>)) {
            const to = str(v)
            if (k && to) pm[k] = to
          }
          if (Object.keys(pm).length) mount.pinMap = pm
        }
        return mount
      })
      .filter((m): m is PartMount => m !== null)
    if (mounts.length) part.mounts = mounts
  }
  if (raw.rear && typeof raw.rear === 'object') {
    const r = raw.rear as Record<string, unknown>
    const rear: PartRear = {}
    const img = str(r.image)
    if (img) rear.image = img
    const lay = coerceImageLayer(r.imageLayer)
    if (lay) rear.imageLayer = lay
    if (Object.keys(rear).length) part.rear = rear
  }
  assign('ledLabel', str(raw.ledLabel))
  assign('image', str(raw.image))
  assign('help', str(raw.help))
  assign('mesh', str(raw.mesh))
  const meshUnits = str(raw.meshUnits)
  if (meshUnits === 'mm' || meshUnits === 'm') assign('meshUnits', meshUnits)
  assign('meshScale', num(raw.meshScale))
  // The orientation correction (#741). The coercer drops a malformed OR identity
  // rotation, so `[0, 0, 0]` on disk reads back as "no correction".
  assign('meshRotation', coerceMeshRotation(raw.meshRotation))
  // The position correction (#788). Same rule: a malformed OR zero offset reads
  // back as "no translation", so `[0, 0, 0]` on disk means absence.
  assign('meshOffset', coerceMeshOffset(raw.meshOffset))
  // The output shaft (servo horn). A malformed one reads back as absent.
  assign('horn', coerceHorn(raw.horn))
  assign('basicModel', coerceBasicModel(raw.basicModel))
  // Mass in grams (#554); ignore non-positive/garbage so a bad file doesn't
  // poison the CoM maths downstream.
  const massG = num(raw.mass_g)
  if (massG !== undefined && massG > 0) assign('mass_g', massG)
  if (Array.isArray(raw.com_xyz) && raw.com_xyz.length === 3) {
    const v = raw.com_xyz.map(num)
    if (v.every((n): n is number => n !== undefined)) {
      assign('com_xyz', [v[0], v[1], v[2]])
    }
  }
  // Ground-contact points (#569): a list of finite mm vec3s; drop malformed points.
  if (Array.isArray(raw.contacts)) {
    const pts = raw.contacts
      .filter((p): p is unknown[] => Array.isArray(p) && p.length === 3)
      .map((p) => p.map(num))
      .filter((v): v is [number, number, number] => v.every((n) => n !== undefined))
      .map((v) => [v[0], v[1], v[2]] as [number, number, number])
    if (pts.length) assign('contacts', pts)
  }
  assign('sockets3d', coerceSockets3d(raw.sockets3d))
  const frontLayer = coerceImageLayer(raw.imageLayer)
  if (frontLayer) part.imageLayer = frontLayer
  if (raw.schematic && typeof raw.schematic === 'object' && !Array.isArray(raw.schematic)) {
    const s = raw.schematic as Record<string, unknown>
    if (Array.isArray(s.pins)) {
      const pins = s.pins
        .map((sp): SchematicPin | null => {
          if (!sp || typeof sp !== 'object') return null
          const r = sp as Record<string, unknown>
          const pin = str(r.pin)
          if (pin === undefined) return null
          const side = EDGES.includes(r.side as PartEdge) ? (r.side as PartEdge) : 'left'
          return { pin, side, order: num(r.order) ?? 0 }
        })
        .filter((p): p is SchematicPin => p !== null)
      if (pins.length) {
        part.schematic = { pins }
        const aspect = num(s.aspect)
        if (aspect !== undefined) part.schematic.aspect = aspect
      }
    }
  }

  // Electrical behaviour (#597 / #600) — coerced/validated; garbage → dropped.
  const electrical = coerceElectrical(raw.electrical)
  if (electrical) part.electrical = electrical

  // I²C address list (#214): accepts numbers or hex strings ("0x76"), 7-bit range.
  if (Array.isArray(raw.i2cAddresses)) {
    const addrs = raw.i2cAddresses
      .map((a) => (typeof a === 'string' ? Number(a) : (a as number)))
      .filter((a): a is number => Number.isInteger(a) && a >= 0 && a <= 0x7f)
    if (addrs.length) part.i2cAddresses = addrs
  }

  // The pixel panel (#780) — coerced/validated; a non-integer or non-positive
  // size drops the whole block.
  const display = coerceDisplay(raw.display)
  if (display) part.display = display

  if (raw.library && typeof raw.library === 'object' && !Array.isArray(raw.library)) {
    const l = raw.library as Record<string, unknown>
    const lib: NonNullable<PartDefinition['library']> = {}
    const mod = str(l.module)
    const url = str(l.url)
    const docs = str(l.docs)
    if (mod !== undefined) lib.module = mod
    if (url !== undefined) lib.url = url
    if (docs !== undefined) lib.docs = docs
    if (Object.keys(lib).length) part.library = lib
  }

  if (Array.isArray(raw.suggests)) {
    const suggests = raw.suggests
      .map(coerceSuggested)
      .filter((s): s is SuggestedModule => s !== null)
    if (suggests.length) part.suggests = suggests
  }
  if (Array.isArray(raw.drivers)) {
    const drivers = raw.drivers.map(coerceDriver).filter((d): d is DriverFile => d !== null)
    if (drivers.length) part.drivers = drivers
  }

  if (raw.layerVisibility && typeof raw.layerVisibility === 'object' && !Array.isArray(raw.layerVisibility)) {
    const lv = raw.layerVisibility as Record<string, unknown>
    const out: NonNullable<PartDefinition['layerVisibility']> = {}
    for (const key of ['pcb', 'image', 'holes', 'pins', 'components'] as const) {
      const b = bool(lv[key])
      if (b !== undefined) out[key] = b
    }
    if (Object.keys(out).length) part.layerVisibility = out
  }

  return part
}

/** Serialise a {@link PartLibrary} manifest to `library.yml` text. */
export function libraryToYaml(lib: PartLibrary): string {
  const obj = pruneEmpty({
    id: lib.id,
    name: lib.name,
    description: lib.description,
    author: lib.author,
    homepage: lib.homepage,
    version: lib.version
  })
  return stringify(obj, { lineWidth: 0 })
}

/** Parse `library.yml` text into a {@link PartLibrary} manifest. */
export function libraryFromYaml(text: string): PartLibrary {
  const raw = (parse(text) ?? {}) as Record<string, unknown>
  const lib: PartLibrary = {
    id: str(raw.id) ?? '',
    name: str(raw.name) ?? str(raw.id) ?? 'Untitled Library'
  }
  if (str(raw.description)) lib.description = str(raw.description)
  if (str(raw.author)) lib.author = str(raw.author)
  if (str(raw.homepage)) lib.homepage = str(raw.homepage)
  if (str(raw.version)) lib.version = str(raw.version)
  return lib
}

/**
 * A part's output shaft ({@link PartDefinition.horn}) from untrusted YAML: three
 * finite numbers for the tip, a non-zero axis (normalised to the nearest whole
 * direction is NOT done, a skewed shaft is legal), and an optional low/high
 * range in degrees with low < high. Anything else is `undefined`.
 */
export function coerceHorn(raw: unknown): PartHorn | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as { xyz?: unknown; axis?: unknown; range?: unknown }
  const vec3 = (v: unknown): [number, number, number] | undefined =>
    Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
      ? [v[0], v[1], v[2]]
      : undefined
  const xyz = vec3(r.xyz)
  const axis = vec3(r.axis)
  if (!xyz || !axis || Math.hypot(...axis) < 1e-9) return undefined
  const horn: PartHorn = { xyz, axis }
  if (
    Array.isArray(r.range) &&
    r.range.length === 2 &&
    r.range.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    r.range[0] < r.range[1]
  ) {
    horn.range = [r.range[0], r.range[1]]
  }
  return horn
}
