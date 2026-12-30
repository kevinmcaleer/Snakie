import { useId, type JSX } from 'react'
import {
  DEFAULT_SHAPE_FILL,
  DEFAULT_SHAPE_STROKE,
  DEFAULT_SHAPE_STROKE_WIDTH,
  orderedComponents,
  pinShapeOf,
  resolvedPins,
  type Box,
  type ResolvedPin
} from './part-editor.util'
import { isPowerLed, powerLedState } from '../../../shared/power-led'
import type { PowerLedState } from '../../../shared/power-led'
import {
  coerceJstFamily,
  cornerRadiusFraction,
  itemSide,
  mirrorRotationX,
  mirrorX,
  padPassesThrough
} from '../../../shared/part'
import type {
  OnboardLed,
  PartConnector,
  PartDefinition,
  PartItemFlags,
  PartPin,
  PartSide,
  PartPinBuses,
  PartPinCapability,
  PartPinShape,
  PartPinSignals,
  PartPinType,
  TextAlign
} from '../../../shared/part'
import './PartCanvas.css'

/** Capability → hover-badge text + pastel colour (#…). Shared by the Part Editor
 *  and the Board Viewer breadboard. */
export const CAP_BADGE: Record<PartPinCapability, { text: string; color: string }> = {
  digital: { text: 'GPIO', color: '#d9dee4' },
  pwm: { text: 'PWM', color: '#cfe8a9' },
  adc: { text: 'ADC', color: '#a9f0ec' },
  i2c: { text: 'I2C', color: '#a9d3f5' },
  spi: { text: 'SPI', color: '#f7b6d2' },
  uart: { text: 'UART', color: '#cdb4f0' }
}

/** Fixed display order for the persistent pin-capability chips. `digital`/GPIO is
 *  the implied default for an io pin, so it isn't chipped. */
export const CAP_CHIP_ORDER: PartPinCapability[] = ['pwm', 'adc', 'spi', 'i2c', 'uart']

/** The chip text for a capability — refined to its designated signal and bus/
 *  channel when set: `SDA` / `I2C0 SDA` / `SPI1 SCK` / `UART0 TX` / `ADC2` /
 *  `PWM A`. The peripheral+bus prefix appears only once a bus number is set, so
 *  bus-less parts keep the compact signal chip. */
function signalChipText(cap: PartPinCapability, signals?: PartPinSignals, buses?: PartPinBuses): string {
  const withBus = (periph: string, bus: number | undefined, sig: string | undefined): string =>
    bus != null ? `${periph}${bus}${sig ? ` ${sig}` : ''}` : (sig ?? periph)
  switch (cap) {
    case 'pwm':
      return signals?.pwm ? `PWM ${signals.pwm}` : 'PWM'
    case 'adc':
      return buses?.adc != null ? `ADC${buses.adc}` : 'ADC'
    case 'spi':
      return withBus('SPI', buses?.spi, signals?.spi)
    case 'i2c':
      return withBus('I2C', buses?.i2c, signals?.i2c)
    case 'uart':
      return withBus('UART', buses?.uart, signals?.uart)
    default:
      return CAP_BADGE[cap].text
  }
}

/**
 * A compact row of capability chips drawn NEXT TO a pin's label (persistent, not
 * hover-only), in the fixed {@link CAP_CHIP_ORDER} using the shared
 * {@link CAP_BADGE} colours. The strip is a horizontal run of chips that's
 * positioned — and, for top/bottom pins, rotated — to continue OUTWARD from the
 * label, mirroring {@link boxedPinLabel}'s per-direction geometry. Returns null
 * when the pin has none of the chipped capabilities.
 */
export function capabilityChips(
  box: { x: number; y: number; w: number; h: number },
  cx: number,
  cy: number,
  dir: 'left' | 'right' | 'top' | 'bottom',
  label: string,
  caps: PartPinCapability[] | undefined,
  signals?: PartPinSignals,
  /** Text drawn beyond the label (e.g. the GP## variable); chips clear past it. */
  variable?: string,
  buses?: PartPinBuses,
  /** The caller's bodyScale — counter-scaled (like the pin labels) so the chips
   *  stay a consistent on-screen size regardless of the part's scale. 1 in the
   *  Part Editor (no-op). */
  bodyScale = 1
): JSX.Element | null {
  const chips = CAP_CHIP_ORDER.filter((c) => caps?.includes(c)).map((c) => ({
    color: CAP_BADGE[c].color,
    text: signalChipText(c, signals, buses)
  }))
  if (chips.length === 0) return null
  const B = 14 // pin-number box (matches boxedPinLabel)
  const G = 3 // gap (matches boxedPinLabel)
  const h = 12
  const fs = 8.5
  const cg = 2 // gap between chips
  const labelW = label.length * 6.2
  // Space already consumed beyond the label by the variable (GP##), so the chips
  // sit past it instead of on top of it.
  const varW = variable ? variable.length * 6.2 + G : 0
  const widths = chips.map((b) => b.text.length * 5.4 + 7)
  const stripW = widths.reduce((a, w) => a + w, 0) + cg * Math.max(0, chips.length - 1)

  // The chips as a horizontal strip from local (0,0), vertically centred on y=0.
  let acc = 0
  const strip = chips.map((b, i) => {
    const x = acc
    acc += widths[i] + cg
    return (
      <g key={i}>
        <rect x={x} y={-h / 2} width={widths[i]} height={h} rx={2.5} fill={b.color} />
        <text x={x + widths[i] / 2} y={3} textAnchor="middle" fontSize={fs} fontWeight={700} fill="#1a1d20" fontFamily="var(--font-mono)">
          {b.text}
        </text>
      </g>
    )
  })

  // Position/orient the strip so its first chip sits just past the label end. `na`
  // is the strip's NEAR-label anchor — the counter-scale pivots there so the chips
  // stay pinned just past the label while their size normalises across parts.
  let transform: string
  let na: { x: number; y: number }
  if (dir === 'right') {
    const lx = box.x + box.w + G + B + G // label start (left-anchored), extends right
    na = { x: lx + labelW + G + varW, y: cy }
    transform = `translate(${na.x}, ${na.y})`
  } else if (dir === 'left') {
    const lx = box.x - G - B - G // label end (right-anchored), extends left
    na = { x: lx - labelW - G - varW, y: cy }
    transform = `translate(${na.x - stripW}, ${na.y})`
  } else if (dir === 'top') {
    const labelY = box.y - G - B - G // label baseline; rotated -90 it runs upward
    // NB: no `C` here. `boxedPinLabel` shifts its rotated TEXT by C because the
    // glyphs hang off one side of the baseline, so the baseline has to sit half a
    // cap-height off the pin line for the text to straddle it. This strip is a
    // RECT already centred on local y=0, so the same shift just pushes the whole
    // strip off the pin line — which is what made the chips sit left of centre on
    // bottom pins and right of centre on top ones.
    na = { x: cx, y: labelY - labelW - G - varW }
    transform = `translate(${na.x}, ${na.y}) rotate(-90)`
  } else {
    const labelY = box.y + box.h + G + B + G // rotated +90 it runs downward
    na = { x: cx, y: labelY + labelW + G + varW }
    transform = `translate(${na.x}, ${na.y}) rotate(90)`
  }
  // Counter-scale (like the pin labels) so chips keep a constant on-screen size —
  // pivoted at the BOARD EDGE (same pivot boxedPinLabel uses) so the chips stay
  // aligned just past the edge-anchored number box + label at any part scale.
  const pv =
    dir === 'right'
      ? { x: box.x + box.w, y: cy }
      : dir === 'left'
        ? { x: box.x, y: cy }
        : dir === 'top'
          ? { x: cx, y: box.y }
          : { x: cx, y: box.y + box.h }
  const counter =
    bodyScale !== 1
      ? `translate(${pv.x} ${pv.y}) scale(${1 / bodyScale}) translate(${-pv.x} ${-pv.y})`
      : undefined
  return (
    <g className="pcv__caps" style={{ pointerEvents: 'none' }} aria-hidden="true" transform={counter}>
      <g transform={transform}>{strip}</g>
    </g>
  )
}

/**
 * Like {@link capabilityChips} but anchored directly AT a pin (cx, cy) rather than
 * relative to a part-editor box — used by the breadboard/board view, where each
 * placed pin already sits in canvas space. The chip strip starts just outside the
 * pin and runs OUTWARD in `dir`, refined to the pin's signal + bus.
 */
export function capabilityChipsAt(
  cx: number,
  cy: number,
  dir: 'left' | 'right' | 'top' | 'bottom',
  caps: PartPinCapability[] | undefined,
  signals?: PartPinSignals,
  buses?: PartPinBuses,
  /** The pin's name/label — chips clear PAST it so they don't overlap it. */
  label = '',
  /** True for boxed MCU pins (a number box sits between the pad and the label). */
  boxed = false,
  /** The part's bodyScale — scales the OUTWARD OFFSET (so chips clear labels drawn
   *  at that scale) while the chip SIZE stays constant across parts. */
  offsetScale = 1
): JSX.Element | null {
  const chips = CAP_CHIP_ORDER.filter((c) => caps?.includes(c)).map((c) => ({
    color: CAP_BADGE[c].color,
    text: signalChipText(c, signals, buses)
  }))
  if (chips.length === 0) return null
  const h = 12
  const fs = 8.5
  const cg = 2
  const B = 14 // pin-number box width (matches boxedPinLabel)
  const Gp = 3 // internal gap (matches boxedPinLabel)
  // Distance from the pad out to the first chip: clear the number box (boxed pins)
  // or the plain-label margin (pinLabelLayout ≈ 12) PLUS the name label — then
  // scale by the part's bodyScale so it matches the label's on-screen extent.
  const G = ((boxed ? 2 * Gp + B : 12) + label.length * 6.2 + 6) * offsetScale
  const widths = chips.map((b) => b.text.length * 5.4 + 7)
  const stripW = widths.reduce((a, w) => a + w, 0) + cg * Math.max(0, chips.length - 1)
  let acc = 0
  const strip = chips.map((b, i) => {
    const x = acc
    acc += widths[i] + cg
    return (
      <g key={i}>
        <rect x={x} y={-h / 2} width={widths[i]} height={h} rx={2.5} fill={b.color} />
        <text x={x + widths[i] / 2} y={3} textAnchor="middle" fontSize={fs} fontWeight={700} fill="#1a1d20" fontFamily="var(--font-mono)">
          {b.text}
        </text>
      </g>
    )
  })
  const transform =
    dir === 'right'
      ? `translate(${cx + G}, ${cy})`
      : dir === 'left'
        ? `translate(${cx - G - stripW}, ${cy})`
        : dir === 'top'
          ? `translate(${cx}, ${cy - G}) rotate(-90)`
          : `translate(${cx}, ${cy + G}) rotate(90)`
  return (
    <g style={{ pointerEvents: 'none' }} aria-hidden="true" transform={transform}>
      {strip}
    </g>
  )
}

/** A row of pastel capability badges centred above (cx, cy), sized to the pin
 *  labels. Returns null when there are no capabilities to show. */
export function capabilityBadges(cx: number, cy: number, caps: PartPinCapability[] | undefined): JSX.Element | null {
  const badges = (caps ?? []).map((c) => CAP_BADGE[c]).filter(Boolean)
  if (badges.length === 0) return null
  const fs = 11
  const h = 16
  const gap = 3
  const widths = badges.map((b) => b.text.length * 6.2 + 8)
  const total = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, badges.length - 1)
  const by = cy - 13 - h
  let acc = cx - total / 2
  return (
    <g className="pcv__badges" style={{ pointerEvents: 'none' }} aria-hidden="true">
      {badges.map((b, i) => {
        const x = acc
        acc += widths[i] + gap
        return (
          <g key={i}>
            <rect x={x} y={by} width={widths[i]} height={h} rx={3} fill={b.color} />
            <text x={x + widths[i] / 2} y={by + h - 5} textAnchor="middle" fontSize={fs} fontWeight={700} fill="#1a1d20" fontFamily="var(--font-mono)">
              {b.text}
            </text>
          </g>
        )
      })}
    </g>
  )
}

/**
 * PART BODY (#130/#139) — the static, layered life-like scene of a part.
 * =====================================================================
 *
 * Extracted from {@link PartCanvas} so the SAME drawing (PCB outline + image
 * clipped to it + holes masked through + pads by shape + component shapes +
 * labels) can be rendered BOTH by the interactive Part Editor and, read-only, at
 * an arbitrary `box` inside the wiring canvas — so a placed part looks identical
 * to how it was authored (accurate pin positions + background image).
 *
 * It is a pure `<g>` (defs + the four layers) in `box` coordinates: no `<svg>`,
 * no pan/zoom transform, no pointer handlers. Per-object SELECTION styling is
 * driven by the optional `selection` prop (null ⇒ no highlights, for embeds); the
 * interactive selection CHROME (resize/vertex handles) stays in {@link PartCanvas}.
 */

export type { Box } from './part-editor.util'
import { connectorContacts, connectorDims, housedGroupConnectors, pinLabelHidden } from './part-editor.util'
import { pinLabelScales, type PinLabelEdge, type PinLabelScales } from './pin-label-scale'
import { placeLabels, rectsOverlap, type LabelRect, type LabelRequest, type PlacedLabel } from './part-label-layout'

/** Pad fill by electrical role (kept close to the Board View's palette). */
export const PAD_FILL: Record<PartPinType, string> = {
  io: '#d6a531',
  pwr: '#c0392b',
  gnd: '#3a3f44',
  other: '#8a8f96'
}

/**
 * A Raspberry-Pi-style castellated pad: a GOLD pad with the **main hole centred on
 * the pin** and a plated **half-hole** facing the board edge. Ground pads are
 * square; signal/power pads are rounded (a stadium from the main hole to the edge).
 * The half-hole faces `rotationDeg` (0=right, 90=down, 180=left, 270=up); when
 * absent it defaults to the nearer horizontal edge (`nx`), since castellations
 * normally run along the left/right edges.
 */
/** A castellated pad's geometry (hole radius + outward direction + edge half-hole
 *  centre), shared by the pad renderer and the layer-cut mask (#171). */
export function castellationGeom(
  cx: number,
  cy: number,
  size: number,
  nx: number,
  rotationDeg?: number
): { hR: number; half: number; ox: number; oy: number; ex: number; ey: number } {
  // Chunkier than a header pad — a real castellation is ≈2.5mm (run) × 1.7mm
  // (along the edge); these keep that ~1.47 aspect while reading a bit larger.
  const hR = size * 0.26 // hole radius
  // Pad half-thickness (perpendicular to the run) → ~2·half tall. The copper round
  // the hole is 3.6 on a full-size (12) pad and shrinks with a smaller one: `size`
  // is already fitted to the pin pitch, so a fixed 3.6 ran each pad into the next.
  const half = hR + Math.min(3.6, size * 0.3)
  const ext = size * 1.06 // distance from the main hole out to the edge half-hole
  let ox: number
  let oy: number
  if (rotationDeg !== undefined) {
    const r = (((Math.round(rotationDeg / 90) * 90) % 360) + 360) % 360
    ox = r === 0 ? 1 : r === 180 ? -1 : 0
    oy = r === 90 ? 1 : r === 270 ? -1 : 0
  } else {
    ox = nx < 0.5 ? -1 : 1
    oy = 0
  }
  // The half-hole centre sits ON the pad's outer edge (so it reads as bisected).
  const ex = ox !== 0 ? cx + ox * ext : cx
  const ey = ox !== 0 ? cy : cy + oy * ext
  return { hR, half, ox, oy, ex, ey }
}

export function castellatedPad(
  cx: number,
  cy: number,
  size: number,
  nx: number,
  isGnd: boolean,
  stroke: string,
  sw: number,
  rotationDeg?: number
): JSX.Element {
  const GOLD = '#f0ce5c'
  const { hR, half, ox, oy, ex, ey } = castellationGeom(cx, cy, size, nx, rotationDeg)
  const holes = (
    <>
      <circle cx={cx} cy={cy} r={hR} fill="var(--bc-mat, #0c0f12)" />
      <circle cx={ex} cy={ey} r={hR} fill="var(--bc-mat, #0c0f12)" />
    </>
  )
  if (isGnd) {
    // GND: a square pad — sharp corners all round.
    let rx2: number
    let ry2: number
    let rw: number
    let rh: number
    if (ox !== 0) {
      const inner = cx - ox * half
      rx2 = Math.min(inner, ex)
      rw = Math.abs(ex - inner)
      ry2 = cy - half
      rh = 2 * half
    } else {
      const inner = cy - oy * half
      ry2 = Math.min(inner, ey)
      rh = Math.abs(ey - inner)
      rx2 = cx - half
      rw = 2 * half
    }
    return (
      <>
        <rect x={rx2} y={ry2} width={rw} height={rh} fill={GOLD} stroke={stroke} strokeWidth={sw} />
        {holes}
      </>
    )
  }
  // Signal/power: a half-stadium — rounded on the INNER end (around the main hole),
  // FLAT with SHARP corners on the castellated (board-edge) end. `n` is the pad's
  // perpendicular (the run direction rotated +90°); the inner semicircle bulges
  // inward (−d) with a consistent sweep of 0.
  const nX = -oy
  const nY = ox
  const oT = `${ex - half * nX} ${ey - half * nY}`
  const iT = `${cx - half * nX} ${cy - half * nY}`
  const iB = `${cx + half * nX} ${cy + half * nY}`
  const oB = `${ex + half * nX} ${ey + half * nY}`
  const d = `M ${oT} L ${iT} A ${half} ${half} 0 0 0 ${iB} L ${oB} Z`
  return (
    <>
      <path d={d} fill={GOLD} stroke={stroke} strokeWidth={sw} />
      {holes}
    </>
  )
}

/** The drilled through-hole(s) of a pin pad — the bits that should cut through the
 *  PCB + image (NOT the copper) for a realistic board (#171). Empty for a solid
 *  SMD (round) pad. Mirrors the dark hole circles each pad shape draws. */
/** An octagonal through-hole header pad — a copper octagon with a SQUARE pin/hole
 *  at its centre (the classic servo / 0.1" DuPont header look). `fill` tints it by
 *  the pin's electrical role, so a red V+ row and a dark GND row read at a glance. */
export function octagonalPad(
  cx: number,
  cy: number,
  size: number,
  fill: string,
  stroke: string,
  sw: number,
  holeFill = 'var(--bc-mat, #0c0f12)'
): JSX.Element {
  const s = size / 2
  const c = s * 0.414 // regular-octagon corner cut (√2 − 1)
  const pts = [
    [cx - s + c, cy - s],
    [cx + s - c, cy - s],
    [cx + s, cy - s + c],
    [cx + s, cy + s - c],
    [cx + s - c, cy + s],
    [cx - s + c, cy + s],
    [cx - s, cy + s - c],
    [cx - s, cy - s + c]
  ]
    .map((p) => p.join(','))
    .join(' ')
  const h = size * 0.17 // square pin/hole half-size
  return (
    <>
      <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={sw} />
      <rect x={cx - h} y={cy - h} width={h * 2} height={h * 2} fill={holeFill} />
    </>
  )
}

export function pinThroughHoles(
  shape: PartPinShape,
  cx: number,
  cy: number,
  size: number,
  nx: number,
  rotationDeg?: number
): { cx: number; cy: number; r: number }[] {
  if (shape === 'round') return []
  if (shape === 'header') return [{ cx, cy, r: size / 2 - 3.5 }]
  // Octagonal pads are opaque copper and draw their OWN dark square pin-hole, so
  // they need no mask cut (a cut would punch a round see-through over the square).
  if (shape === 'octagonal') return []
  // Surface-mount: sits ON the copper, so nothing is drilled through.
  if (shape === 'smd' || shape === 'pogo') return []
  if (shape === 'castellated') {
    const { hR, ex, ey } = castellationGeom(cx, cy, size, nx, rotationDeg)
    return [
      { cx, cy, r: hR },
      { cx: ex, cy: ey, r: hR }
    ]
  }
  return [{ cx, cy, r: 2.3 }] // square / default
}

/** The board edge a pin sits on (= the direction its silk label is pushed). Taken
 *  from the castellation `rotation` (0=right, 90=bottom, 180=left, 270=top) when set,
 *  else inferred from the nearest board border. */
export function pinOutwardDir(
  rotationDeg: number | undefined,
  nx: number,
  ny: number
): 'left' | 'right' | 'top' | 'bottom' {
  if (rotationDeg !== undefined) {
    const r = (((Math.round(rotationDeg / 90) * 90) % 360) + 360) % 360
    return r === 0 ? 'right' : r === 90 ? 'bottom' : r === 180 ? 'left' : 'top'
  }
  const dl = nx
  const dr = 1 - nx
  const dt = ny
  const db = 1 - ny
  const m = Math.min(dl, dr, dt, db)
  if (m === dt) return 'top'
  if (m === db) return 'bottom'
  if (m === dl) return 'left'
  return 'right'
}

const DIR_ROTATION = { right: 0, bottom: 90, left: 180, top: 270 } as const
export const OPPOSITE_EDGE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const
type Edge = keyof typeof OPPOSITE_EDGE

/** Fewest columns that make a two-row HEADER (not a pair of stray pads). */
const MIN_HEADER_COLUMNS = 4

/**
 * The inner row of each two-row header: for every pin, the edge its header
 * faces when it is in an inner row, else null.
 *
 * Labels are anchored to the board edge their pin faces, at the pin's position
 * along that edge. On a 2×20 header (a Raspberry Pi's GPIO) the odd and even
 * pins of a column share that position, so both rows' labels landed on the same
 * spot and only the outer row could be read. The outer row keeps the edge; the
 * inner row's labels are drawn inward over the board, just past the header,
 * and only while the pointer is over the header (see `PartBody`), so the photo
 * stays clear and the opposite edge stays free for its own pins.
 *
 * A row counts only when at least {@link MIN_HEADER_COLUMNS} columns hold
 * exactly two pins at the same pair of depths: a breadboard's holes, a servo
 * header's trio or two stray pads are left as they are.
 */
export function pinInnerRows(
  pins: ReadonlyArray<{ x: number; y: number; rotation?: number; hidden?: boolean }>
): Array<Edge | null> {
  const out: Array<Edge | null> = pins.map(() => null)
  const dirs = pins.map((p) => pinOutwardDir(p.rotation, p.x, p.y))
  const depth = (i: number): number => {
    const p = pins[i]
    const d = dirs[i]
    return d === 'top' ? p.y : d === 'bottom' ? 1 - p.y : d === 'left' ? p.x : 1 - p.x
  }
  const columns = new Map<string, number[]>()
  pins.forEach((p, i) => {
    // A pin that draws no label can't collide with one, so it isn't a row.
    if (p.hidden) return
    const along = dirs[i] === 'top' || dirs[i] === 'bottom' ? p.x : p.y
    const key = `${dirs[i]}:${Math.round(along * 1000)}`
    const c = columns.get(key)
    if (c) c.push(i)
    else columns.set(key, [i])
  })
  // Pairs grouped by edge and the two rows' depths, so one header's columns
  // count together.
  const rows = new Map<string, number[]>()
  for (const members of columns.values()) {
    if (members.length !== 2) continue
    const [a, b] = members
    const [outer, inner] = depth(a) <= depth(b) ? [a, b] : [b, a]
    if (depth(inner) - depth(outer) < 0.005) continue // the same spot: not two rows
    const key = `${dirs[a]}:${Math.round(depth(outer) * 200)}:${Math.round(depth(inner) * 200)}`
    const r = rows.get(key)
    if (r) r.push(inner)
    else rows.set(key, [inner])
  }
  for (const inners of rows.values()) {
    if (inners.length < MIN_HEADER_COLUMNS) continue
    for (const i of inners) out[i] = dirs[i]
  }
  return out
}


type BandRect = { x: number; y: number; w: number; h: number }
export interface InnerBand {
  edge: Edge
  /** Where hovering reveals the row's labels: the header, from the board edge. */
  hit: BandRect
  /** The dark fade the labels are drawn on, just inside the header. */
  fade: BandRect
}

/**
 * Each inner header row's hover area and fade, from its pins (in body pixels).
 * The fade runs from the inner row inward as far as its longest label reaches.
 */
export function innerHeaderBands(
  pins: ReadonlyArray<{ edge: Edge; x: number; y: number; name: string }>,
  box: Box,
  bodyScale = 1
): InnerBand[] {
  return (['top', 'bottom', 'left', 'right'] as const).flatMap((edge): InnerBand[] => {
    const shown = pins.filter((p) => p.edge === edge)
    if (!shown.length) return []
    const longest = Math.max(...shown.map((p) => p.name.length))
    // number box + gaps + the label itself, as `boxedPinLabel` lays it out
    // number box + gaps + label + room for the capability chips past it
    const run = (14 + 12 + longest * 6.2 + 80) / (bodyScale > 0 ? bodyScale : 1)
    const xs = shown.map((p) => p.x)
    const ys = shown.map((p) => p.y)
    const pad = 10
    if (edge === 'top' || edge === 'bottom') {
      const x0 = Math.min(...xs) - pad
      const w = Math.max(...xs) - x0 + pad
      if (edge === 'top') {
        const inner = Math.max(...ys) + pad
        return [{ edge, hit: { x: x0, y: box.y, w, h: inner - box.y }, fade: { x: x0, y: inner - pad, w, h: run + pad } }]
      }
      const inner = Math.min(...ys) - pad
      return [{ edge, hit: { x: x0, y: inner, w, h: box.y + box.h - inner }, fade: { x: x0, y: inner - run, w, h: run + pad } }]
    }
    const y0 = Math.min(...ys) - pad
    const h = Math.max(...ys) - y0 + pad
    if (edge === 'left') {
      const inner = Math.max(...xs) + pad
      return [{ edge, hit: { x: box.x, y: y0, w: inner - box.x, h }, fade: { x: inner - pad, y: y0, w: run + pad, h } }]
    }
    const inner = Math.min(...xs) - pad
    return [{ edge, hit: { x: inner, y: y0, w: box.x + box.w - inner, h }, fade: { x: inner - run, y: y0, w: run + pad, h } }]
  })
}

/** The label box an inner-row pin is labelled against: the board's edge moved
 *  to just past its own pad, on the inward side, so the label runs over the
 *  board from there. */
export function innerLabelBox(box: Box, inward: Edge, cx: number, cy: number, reach: number): Box {
  return inward === 'bottom'
    ? { ...box, h: cy + reach - box.y }
    : inward === 'top'
      ? { ...box, y: cy - reach, h: box.y + box.h - (cy - reach) }
      : inward === 'right'
        ? { ...box, w: cx + reach - box.x }
        : { ...box, x: cx - reach, w: box.x + box.w - (cx - reach) }
}

/**
 * The inner rows' hover areas and fades, plus the rule that reveals them: any
 * element marked `data-inner-zone={zoneKey}` under the pointer shows every one
 * marked `data-inner-show={zoneKey}`. Plain CSS, so it works across the two
 * layers some views split a part into. The hit areas sit under the pads, so a
 * pad still answers its own hover.
 */
export function InnerRowShade({
  bands,
  zoneKey,
  uid,
  fade = true,
  hit = true
}: {
  bands: InnerBand[]
  zoneKey: string
  uid: string
  fade?: boolean
  hit?: boolean
}): JSX.Element | null {
  if (!bands.length) return null
  return (
    <>
      <style>{`[data-inner-show="${zoneKey}"]{opacity:0;transition:opacity .12s;pointer-events:none}svg:has([data-inner-zone="${zoneKey}"]:hover) [data-inner-show="${zoneKey}"]{opacity:1}`}</style>
      {bands.map((b) => {
        const gid = `inner-fade-${uid}-${b.edge}`
        const [x1, y1, x2, y2] =
          b.edge === 'top' ? [0, 0, 0, 1] : b.edge === 'bottom' ? [0, 1, 0, 0] : b.edge === 'left' ? [0, 0, 1, 0] : [1, 0, 0, 0]
        return (
          <g key={b.edge}>
            {fade && (
              <>
                <defs>
                  <linearGradient id={gid} x1={x1} y1={y1} x2={x2} y2={y2}>
                    <stop offset="0" stopColor="#0b0d10" stopOpacity={0.88} />
                    <stop offset="0.75" stopColor="#0b0d10" stopOpacity={0.7} />
                    <stop offset="1" stopColor="#0b0d10" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <rect x={b.fade.x} y={b.fade.y} width={b.fade.w} height={b.fade.h} rx={4} fill={`url(#${gid})`} data-inner-show={zoneKey} />
              </>
            )}
            {hit && <rect x={b.hit.x} y={b.hit.y} width={b.hit.w} height={b.hit.h} fill="transparent" data-inner-zone={zoneKey} />}
          </g>
        )
      })}
    </>
  )
}

/** The outer pin of each inner pin's column (hovering it reveals the row too). */
export function innerRowPartners(
  pins: ReadonlyArray<{ x: number; y: number }>,
  innerRow: ReadonlyArray<Edge | null>
): Set<number> {
  const out = new Set<number>()
  innerRow.forEach((edge, i) => {
    if (!edge) return
    const along = (j: number): number => (edge === 'top' || edge === 'bottom' ? pins[j].x : pins[j].y)
    pins.forEach((_, j) => {
      if (j !== i && !innerRow[j] && Math.abs(along(j) - along(i)) < 0.0005) out.add(j)
    })
  })
  return out
}

/** The rotation that points a label at an edge. */
export function edgeRotation(edge: Edge): number {
  return DIR_ROTATION[edge]
}

/** Placement for a pin's silk label, node-graph style: pushed OUTWARD to the
 *  board edge the pin's rotation points to — so labels always sit in the margin
 *  *outside* the part, even for pins set in from the edge (never over the
 *  artwork). The perpendicular coordinate stays at the pin so the label lines up
 *  with its row/column. Left/right labels stay horizontal; top/bottom labels are
 *  turned 90° (never 180°/upside-down) so dense rows don't overlap. */
export interface PinLabelLayout {
  lx: number
  ly: number
  anchor: 'start' | 'middle' | 'end'
  /** Degrees to rotate the text about (lx, ly); 0 = horizontal (right-side-up). */
  rotate: number
}
export function pinLabelLayout(
  cx: number,
  cy: number,
  rotationDeg: number | undefined,
  nx: number,
  ny: number,
  gap: number,
  box: { x: number; y: number; w: number; h: number }
): PinLabelLayout {
  // Clearance beyond the board edge — past a pad straddling that edge.
  const m = gap / 2 + 4
  switch (pinOutwardDir(rotationDeg, nx, ny)) {
    case 'right':
      return { lx: box.x + box.w + m, ly: cy + 4, anchor: 'start', rotate: 0 }
    case 'left':
      return { lx: box.x - m, ly: cy + 4, anchor: 'end', rotate: 0 }
    case 'top':
      return { lx: cx, ly: box.y - m, anchor: 'start', rotate: -90 }
    default: // bottom
      return { lx: cx, ly: box.y + box.h + m, anchor: 'start', rotate: 90 }
  }
}

/**
 * The boxed pin annotation: a grey board-pin-number box at the board edge, then
 * the silk label, then (optionally) the code variable — ordered OUTWARD per pin
 * facing and mirrored for each edge. Shared by the breadboard MCU, the mini board
 * view and the Part Editor so they all render pins the same way. Assumes an
 * unrotated, unscaled body.
 */
/** Zero-pad a single-digit pin number ("1" → "01") so a column of board pins
 *  reads uniformly and their capability chips line up. Multi-digit / non-numeric
 *  / empty values are left unchanged. */
export function padPinNumber(num: string): string {
  return /^\d$/.test(num) ? `0${num}` : num
}

export function boxedPinLabel(
  box: { x: number; y: number; w: number; h: number },
  cx: number,
  cy: number,
  dir: 'left' | 'right' | 'top' | 'bottom',
  num: string,
  label: string,
  variable: string | undefined,
  color: string,
  /**
   * The rotation the CALLER applied to the body, in degrees. Each text is
   * counter-rotated by it about its own anchor, so the glyphs read upright on
   * screen however the part is turned — the annotation itself stays laid out in
   * the part's frame, which is what keeps it on the outward side of its pin.
   *
   * This used to be a boolean that fired only at exactly 180°, and only for
   * left/right pins — so a part turned a quarter turn had its numbers and
   * labels turn with it, and a top/bottom pin at 180° was left upside down.
   *
   * A HALF turn is the one case that also needs the anchor swapped: rotating a
   * text 180° about its anchor throws the glyphs across it, so start↔end puts
   * them back in the same span. A quarter turn doesn't mirror, so it doesn't.
   */
  bodyRotate = 0
): JSX.Element {
  const counter = (((-bodyRotate % 360) + 360) % 360) || 0
  const halfTurn = counter === 180
  const B = 14
  const G = 3
  const labelW = label.length * 6.2
  const shownNum = padPinNumber(num)
  const flipAt = (x: number, y: number): string | undefined =>
    counter ? `rotate(${counter} ${x} ${y})` : undefined
  const anchor = (a: 'start' | 'end'): 'start' | 'end' =>
    halfTurn ? (a === 'start' ? 'end' : 'start') : a
  const numBox = (bx: number, by: number): JSX.Element => (
    <>
      {/* No number and no GPIO ⇒ no chip. An empty grey box is noise, and every
          connector contact would draw one now that contacts label this way. */}
      {shownNum !== '' && <rect x={bx} y={by} width={B} height={B} rx={2} className="pcv__pin-numbox" />}
      {shownNum && (
        <text
          x={bx + B / 2}
          y={by + B / 2}
          textAnchor="middle"
          dominantBaseline="central"
          transform={flipAt(bx + B / 2, by + B / 2)}
          className="pcv__pin-num"
        >
          {shownNum}
        </text>
      )}
    </>
  )
  if (dir === 'left') {
    const bx = box.x - G - B
    const lx = bx - G
    return (
      <>
        {numBox(bx, cy - B / 2)}
        <text x={lx} y={cy + 3.5} textAnchor={anchor('end')} transform={flipAt(lx, cy + 3.5)} className="pcv__pin-label">{label}</text>
        {variable && <text x={lx - labelW - G} y={cy + 3.5} textAnchor={anchor('end')} transform={flipAt(lx - labelW - G, cy + 3.5)} className="pcv__pin-var" fill={color}>{variable}</text>}
      </>
    )
  }
  if (dir === 'right') {
    const bx = box.x + box.w + G
    const lx = bx + B + G
    return (
      <>
        {numBox(bx, cy - B / 2)}
        <text x={lx} y={cy + 3.5} textAnchor={anchor('start')} transform={flipAt(lx, cy + 3.5)} className="pcv__pin-label">{label}</text>
        {variable && <text x={lx + labelW + G} y={cy + 3.5} textAnchor={anchor('start')} transform={flipAt(lx + labelW + G, cy + 3.5)} className="pcv__pin-var" fill={color}>{variable}</text>}
      </>
    )
  }
  // Top/bottom pins read VERTICALLY (rotated ±90° away from the board) so a dense
  // column of pins doesn't collide — the box stays upright, the label/variable run
  // outward along the pin. `C` re-centres the rotated glyphs on the pin line.
  const C = 3.5
  if (dir === 'top') {
    const by = box.y - G - B
    const lx = cx + C
    const labelY = by - G
    const varY = labelY - labelW - G
    return (
      <>
        {numBox(cx - B / 2, by)}
        <text x={lx} y={labelY} textAnchor="start" transform={`rotate(-90 ${lx} ${labelY})`} className="pcv__pin-label">{label}</text>
        {variable && <text x={lx} y={varY} textAnchor="start" transform={`rotate(-90 ${lx} ${varY})`} className="pcv__pin-var" fill={color}>{variable}</text>}
      </>
    )
  }
  const by = box.y + box.h + G
  const lx = cx - C
  const labelY = by + B + G
  const varY = labelY + labelW + G
  return (
    <>
      {numBox(cx - B / 2, by)}
      <text x={lx} y={labelY} textAnchor="start" transform={`rotate(90 ${lx} ${labelY})`} className="pcv__pin-label">{label}</text>
      {variable && <text x={lx} y={varY} textAnchor="start" transform={`rotate(90 ${lx} ${varY})`} className="pcv__pin-var" fill={color}>{variable}</text>}
    </>
  )
}

/** Greedy word-wrap into lines that fit `maxWidthPx` at `fontSize` (the mono font
 *  is ≈0.6·size per glyph). Honours explicit newlines and hard-breaks an
 *  over-long word. Pure + exported for unit testing. */
export function wrapTextLines(text: string, maxWidthPx: number, fontSize: number): string[] {
  const charW = 0.6 * fontSize
  const maxChars = Math.max(1, Math.floor(maxWidthPx / charW))
  const out: string[] = []
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter((w) => w.length > 0)
    if (words.length === 0) {
      out.push('')
      continue
    }
    let line = ''
    for (let word of words) {
      while (word.length > maxChars) {
        if (line) {
          out.push(line)
          line = ''
        }
        out.push(word.slice(0, maxChars))
        word = word.slice(maxChars)
      }
      if (!line) line = word
      else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`
      else {
        out.push(line)
        line = word
      }
    }
    if (line) out.push(line)
  }
  return out
}

/**
 * Render a styled text block as a single `<text>` with one `<tspan>` per line —
 * shared by free labels and shape captions so they style identically. Supports
 * bold / italic / underline, horizontal `align`, and (with `wrapWidth`) wrapping
 * to a shape's width; otherwise it splits on explicit newlines. Vertically
 * centred on `cy`. Pure SVG (no foreignObject) so it survives PNG/PDF export.
 */
export function styledText(opts: {
  text: string
  cx: number
  cy: number
  fontSize: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  align?: TextAlign
  /** When set, wrap to this width (px) and left/right-align within it. */
  wrapWidth?: number
  fill?: string
  transform?: string
  /** Weight when NOT bold (e.g. 600 for free labels, which were semibold). */
  baseWeight?: number
}): JSX.Element {
  const align: TextAlign = opts.align ?? 'center'
  const lines = opts.wrapWidth ? wrapTextLines(opts.text, opts.wrapWidth, opts.fontSize) : opts.text.split('\n')
  const lineH = opts.fontSize * 1.25
  const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle'
  const half = (opts.wrapWidth ?? 0) / 2
  const pad = opts.wrapWidth ? 3 : 0
  const lineX = align === 'left' ? opts.cx - half + pad : align === 'right' ? opts.cx + half - pad : opts.cx
  const top = opts.cy - ((lines.length - 1) * lineH) / 2
  return (
    <text
      style={{ fontFamily: 'var(--font-mono)' }}
      fontSize={opts.fontSize}
      fontWeight={opts.bold ? 700 : opts.baseWeight}
      fontStyle={opts.italic ? 'italic' : undefined}
      textDecoration={opts.underline ? 'underline' : undefined}
      textAnchor={anchor}
      fill={opts.fill}
      transform={opts.transform}
    >
      {lines.map((ln, i) => (
        <tspan key={i} x={lineX} y={top + i * lineH + opts.fontSize * 0.34}>
          {ln === '' ? '​' : ln}
        </tspan>
      ))}
    </text>
  )
}

/** Which layers are currently shown (driven by the Layers panel). */
export interface LayerVisibility {
  /** The PCB body (outline + fill) — separate from the photo (board-less parts). */
  pcb: boolean
  image: boolean
  holes: boolean
  pins: boolean
  components: boolean
}

export const DEFAULT_LAYERS: LayerVisibility = { pcb: true, image: true, holes: true, pins: true, components: true }

/** What is currently selected (drives the editor's contextual inspector). */
export type CanvasSelection =
  | { type: 'pin'; hi: number; pi: number }
  | { type: 'hole'; index: number }
  | { type: 'button'; index: number }
  | { type: 'led'; index: number }
  | { type: 'connector'; index: number }
  | { type: 'shape'; index: number }
  | { type: 'shape-vertex'; index: number; vi: number }
  | { type: 'label'; index: number }
  | { type: 'vertex'; index: number }
  | { type: 'image' }
  | null

/** The part's outline aspect (w/h): physical dimensions win, else `aspect`. */
export function boardAspect(part: PartDefinition): number {
  if (part.dimensions && part.dimensions.width > 0 && part.dimensions.height > 0) {
    return part.dimensions.width / part.dimensions.height
  }
  if (typeof part.aspect === 'number' && part.aspect > 0) return part.aspect
  return 0.6
}

/**
 * Fit a board of the part's aspect into a `maxW`×`maxH` footprint. When `viewW`/
 * `viewH` are given the box is CENTRED within that mat (the Part Editor's 460×460);
 * otherwise it sits at the origin (the wiring canvas, where the caller translates).
 */
export function partBodyBox(
  part: PartDefinition,
  opts: { maxW: number; maxH: number; viewW?: number; viewH?: number }
): Box {
  const aspect = boardAspect(part)
  let w = opts.maxW
  let h = w / aspect
  if (h > opts.maxH) {
    h = opts.maxH
    w = h * aspect
  }
  const vw = opts.viewW ?? w
  const vh = opts.viewH ?? h
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h }
}

export interface PartBodyProps {
  part: PartDefinition
  /** Where to draw the board outline (the pads/image scale to this). */
  box: Box
  /** Per-layer visibility. Defaults to all visible. */
  visible?: LayerVisibility
  /** Draw the pin-spacing grid behind the board. */
  showGrid?: boolean
  /** Current selection — per-object highlights. Null/omitted ⇒ none (embeds). */
  selection?: CanvasSelection
  /** Override the clip/mask id prefix (defaults to a per-instance useId). */
  idPrefix?: string
  /** The clockwise rotation (deg) the CALLER applies around this body's centre
   *  (e.g. a rotated part on the breadboard). Text is counter-rotated so it never
   *  ends up upside down (#180). 0 in the Part Editor. */
  rotation?: number
  /** The uniform scale the caller applies to the body. Pin labels are counter-
   *  scaled by 1/bodyScale so they stay a consistent on-screen size across parts
   *  regardless of each part's real-world size (#180). 1 in the Part Editor. */
  bodyScale?: number
  /** Render pins with the boxed annotation (grey GPIO number box → label →
   *  variable, ordered outward) instead of the single silk label — used for the
   *  microcontroller on the breadboard. Assumes an unrotated, unscaled body.
   *  `true` boxes EVERY pin; a `Set` of pin flat-indices boxes only those (the
   *  rest draw a plain pad, no label) — the mini board boxes only the used pins so
   *  a dense board's number boxes don't overlap. */
  boxedPins?: boolean | Set<number>
  /** Per pin flat-index, the code variable + colour to show (boxed mode only;
   *  used pins only — others show just the number box + label). */
  pinVariables?: Map<number, { variable: string; color: string }>
  /** Pins (flat-index) to spotlight because the code's cursor is on their
   *  variable: a ring on the pad, a highlighted label, the other used pins dimmed. */
  focusedPins?: ReadonlySet<number>
  /** Click on a pin (flat-index) — the mini board uses it to jump the editor to
   *  the pin's variable. Absent ⇒ pins are not clickable. */
  onPinClick?: (index: number) => void
  /** Which pins draw their capability chips (the breadboard hover): `'all'` or a
   *  set of pin flat-indices. Chips clear the number box/label and fade in from the
   *  board centre outward. Absent ⇒ none (the default everywhere else). */
  capsPins?: 'all' | ReadonlySet<number>
  /** The hovered pin's flat-index — the other pins' chips dim to 40%. */
  capsHoverPin?: number | null
  /** Which FACE of the board to draw (#636). Items carrying the other side are
   *  skipped, and shared geometry (mounting holes) mirrors, because turning a
   *  board over swaps left and right. Absent ⇒ front, so every existing caller
   *  draws exactly what it drew before. */
  side?: PartSide
  /** Which of the two paint layers to render (SVG has no z-index, so the caller
   *  paints the body under an overlay and the labels over it):
   *  - `'all'` (default): body + pads + pin labels + shapes, one pass.
   *  - `'hidden'`: everything EXCEPT the pin labels/variables — the board body.
   *  - `'only'`: ONLY the pin labels/variables — nothing else.
   *  The node-graph draws `'hidden'` under the wires and `'only'` over them so
   *  the wires never obscure a pin label / variable name. */
  pinLabels?: 'all' | 'hidden' | 'only'
  /**
   * The supply voltage this placed part is sitting on, from the DC solver (#698)
   * — it lights a `power` LED. Absent ⇒ nothing solved, so a power LED draws like
   * any other indicator rather than claiming the part is unpowered.
   */
  supplyV?: number
}

/** On-board push-button size (viewBox units) — the tactile-switch cap + base. */
export const PART_BUTTON_SIZE = 18

/**
 * A push-button (tactile switch) glyph centred at (cx, cy): a metal base with two
 * faint solder shoulders and a round pressable cap. `selected` outlines it white
 * for the Part Editor's selection highlight (read-only everywhere else).
 */
export function partButtonGlyph(cx: number, cy: number, size: number, selected = false): JSX.Element {
  const half = size / 2
  const capR = size * 0.28
  const stroke = selected ? '#fff' : '#0b0d10'
  const sw = selected ? 2.5 : 1
  return (
    <g style={{ pointerEvents: 'none' }}>
      <rect x={cx - half} y={cy - half} width={size} height={size} rx={size * 0.18} fill="#20262d" stroke={stroke} strokeWidth={sw} />
      {/* faint solder shoulders top + bottom */}
      <rect x={cx - half} y={cy - half} width={size} height={size * 0.16} fill="#12161a" opacity={0.55} />
      <rect x={cx - half} y={cy + half - size * 0.16} width={size} height={size * 0.16} fill="#12161a" opacity={0.55} />
      {/* pressable cap + specular highlight */}
      <circle cx={cx} cy={cy} r={capR} fill="#3a424b" stroke="#12161a" strokeWidth={1} />
      <circle cx={cx - capR * 0.3} cy={cy - capR * 0.32} r={capR * 0.34} fill="#525c66" />
    </g>
  )
}

/**
 * An onboard indicator LED glyph at (cx, cy): a soft glowing disc (single) or a
 * red/green/blue cluster (RGB), with a selection ring in the editor. Read-only
 * everywhere else. `selected` drives the Part Editor highlight.
 */
export function onboardLedGlyph(
  cx: number,
  cy: number,
  led: OnboardLed,
  selected = false,
  pxPerMm = 0,
  /** For a `power` LED: whether its supply is actually present (#698). `unknown`
   *  draws it exactly as every other LED, so nothing changes off the Board View. */
  state: PowerLedState = 'unknown'
): JSX.Element {
  const ring = selected ? <circle cx={cx} cy={cy} r={11} fill="none" stroke="#fff" strokeWidth={2} /> : null
  if (led.kind === 'neopixel') {
    // A 5050 addressable pixel: a white package with a glowing RGB centre. When the
    // board has real dimensions and the pixel declares a physical size, scale the
    // whole glyph so the package footprint is life-size (e.g. a 1.5mm pixel).
    const s = 7
    const k = led.sizeMm && pxPerMm > 0 ? (led.sizeMm * pxPerMm) / (s * 2) : 1
    const scaleTf =
      k !== 1 ? `translate(${cx} ${cy}) scale(${k}) translate(${-cx} ${-cy})` : undefined
    return (
      <g style={{ pointerEvents: 'none' }} transform={scaleTf}>
        <circle cx={cx} cy={cy} r={10} fill="#fff" opacity={0.16} />
        <rect x={cx - s} y={cy - s} width={s * 2} height={s * 2} rx={2} fill="#f2f2f2" stroke="#b9bec6" strokeWidth={0.8} />
        <circle cx={cx} cy={cy - 2} r={2.1} fill="#ff5555" />
        <circle cx={cx - 2.2} cy={cy + 1.6} r={2.1} fill="#54e08a" />
        <circle cx={cx + 2.2} cy={cy + 1.6} r={2.1} fill="#5aa0ff" />
        {ring}
      </g>
    )
  }
  if (led.kind === 'rgb') {
    const rr = 3.6
    const off = 3.4
    return (
      <g style={{ pointerEvents: 'none' }}>
        <circle cx={cx} cy={cy} r={9} fill="#fff" opacity={0.14} />
        <circle cx={cx} cy={cy - off} r={rr} fill="#ff5555" />
        <circle cx={cx - off} cy={cy + off * 0.72} r={rr} fill="#54e08a" />
        <circle cx={cx + off} cy={cy + off * 0.72} r={rr} fill="#5aa0ff" />
        {ring}
      </g>
    )
  }
  const color = led.color || '#39d353'
  const r = onboardLedRadius(led, pxPerMm)
  const k = r / SINGLE_LED_R
  // A power indicator that the solver says has no supply: the unlit package —
  // the LED's own colour dimmed almost out, no glow, no specular highlight. It
  // reads as "this part isn't powered" at a glance, which is the point (#698).
  if (state === 'dark') {
    return (
      <g style={{ pointerEvents: 'none' }}>
        <circle cx={cx} cy={cy} r={r} fill={color} opacity={0.22} stroke="#0006" strokeWidth={0.8} />
        {ring}
      </g>
    )
  }
  // Supplied: the same LED with a wider, stronger halo, so lit reads as brighter
  // than an ordinary indicator rather than merely different.
  //
  // The glow is a constant RING around the package, not a constant multiple of it:
  // a 5 mm LED on a 20 mm module is a quarter of the board, and a proportional halo
  // would then be half of it — a translucent disc spilling over the whole part. A
  // fixed ring keeps a default-sized indicator looking exactly as it always has.
  const halo = state === 'lit' ? { r: 12, o: 0.45 } : { r: 9, o: 0.3 }
  return (
    <g style={{ pointerEvents: 'none' }}>
      <circle cx={cx} cy={cy} r={r + (halo.r - SINGLE_LED_R)} fill={color} opacity={halo.o} />
      <circle cx={cx} cy={cy} r={r} fill={color} stroke="#0006" strokeWidth={0.8} />
      <circle cx={cx - 1.6 * k} cy={cy - 1.6 * k} r={1.5 * k} fill="#fff" opacity={0.85} />
      {ring}
    </g>
  )
}

/** The drawn radius, in px, of a `single` LED's package. */
const SINGLE_LED_R = 5

/**
 * How big to draw an onboard LED's package, in px.
 *
 * A board with real dimensions and an LED that declares its physical
 * {@link OnboardLed.sizeMm} is drawn LIFE-SIZE, so a 5 mm through-hole LED on a
 * 20 mm Grove module reads as the quarter of the board it actually is instead of
 * the same small dot every indicator gets. Without either, the legacy fixed size —
 * which is what every board that doesn't declare a footprint still wants.
 *
 * Exported because the silk label has to clear the package: with a scaled LED the
 * old fixed drop put "LED" inside the lens.
 */
export function onboardLedRadius(led: OnboardLed, pxPerMm = 0): number {
  if (led.kind === 'rgb') return 9
  if (led.sizeMm && led.sizeMm > 0 && pxPerMm > 0) return (led.sizeMm * pxPerMm) / 2
  return led.kind === 'neopixel' ? 7 : SINGLE_LED_R
}

/** An onboard LED's name on its own, without the GPIOs. */
export function onboardLedName(led: OnboardLed): string {
  return (
    led.label ||
    (led.kind === 'rgb'
      ? 'RGB'
      : led.kind === 'neopixel'
        ? 'NeoPixel'
        : led.kind === 'power'
          ? 'PWR'
          : 'LED')
  )
}

/** The silk label for an onboard LED: its name + GPIO(s) — e.g. `LED · GP25`,
 *  `RGB · GP18 GP19 GP20`, `NeoPixel · GP22 · PWR GP23`. */
export function onboardLedLabel(led: OnboardLed): string {
  const name = onboardLedName(led)
  let gps = ''
  if (led.kind === 'rgb') {
    gps = [led.rgb?.r, led.rgb?.g, led.rgb?.b]
      .filter((g): g is number => g != null)
      .map((g) => `GP${g}`)
      .join(' ')
  } else {
    if (led.gpio != null) gps = `GP${led.gpio}`
    if (led.kind === 'neopixel' && led.power != null) gps += `${gps ? ' · ' : ''}PWR GP${led.power}`
  }
  return gps ? `${name} · ${gps}` : name
}

/** Real-world footprint of a connector housing, in **mm** — so it can be drawn
 *  to scale on a board with accurate dimensions. QWIIC / STEMMA QT are the JST-SH
 *  1.0 mm-pitch family; a plain JST here is the 2.0 mm-pitch PH family; Grove is
 *  Seeed's 4-way 2.0 mm keyed shell; DuPont is a 0.1" male header strip. Values
 *  are the visible top-down housing (a touch larger than the contact span). */

/**
 * Per-kind housing palette. `male` distinguishes a **header block you push a lead
 * ONTO** (DuPont/servo — a black base with square gold pins) from a **socket you
 * plug INTO** (QWIIC/JST/Grove — a shell with recessed contacts), because the two
 * are drawn differently and only the socket gets a shell lip.
 */
export function connectorStyle(
  kind: PartConnector['kind'],
  variant?: string
): {
  shell: string
  edge: string
  contact: string
  male: boolean
} {
  // JST SH board header — "PA (Heat resistance), natural (ivory)" straight off
  // JST's datasheet. A QWIIC port really is that pale; it drew near-black here,
  // which is the DuPont colour. The lead that plugs into it is a shade lighter
  // still (white PBT) — see `cablePlugStyle`.
  const shIvory = { shell: '#efe9d8', edge: '#b3ab95', contact: '#e6c34a', male: false }
  switch (kind) {
    case 'grove':
      // Grove's instantly-recognisable off-white keyed shell.
      return { shell: '#f1efe6', edge: '#8e8a7e', contact: '#e6c34a', male: false }
    case 'dupont':
      return { shell: '#15181c', edge: '#0b0d10', contact: '#e6c34a', male: true }
    case 'terminal':
      // The colour these blocks are known by. Screws are steel, not gold — the
      // one visual cue that says "screw terminal" rather than "pin header".
      return { shell: '#1f7a3a', edge: '#0d3d1d', contact: '#c9ccd1', male: false }
    case 'jst':
      // A JST declared as the SH family IS a QWIIC port — same moulding, so the
      // two spellings must not look different (their SIZES were unified for the
      // same reason). XH is checked too: JST's XH datasheet gives the header as
      // "PA66, natural" — the white 2.5 mm ports on bus servos and their
      // adapters (Molex 5264 is the same look and pitch). Other families keep
      // the dark shell: their colours aren't datasheet-checked, so this doesn't
      // guess for them.
      switch (coerceJstFamily(variant)) {
        case 'sh':
        case 'sur': // the same ivory moulding, one size down
          return shIvory
        case 'xh':
          return { shell: '#f1ecdc', edge: '#a39b84', contact: '#e6c34a', male: false }
        default:
          return { shell: '#1c1f24', edge: '#0b0d10', contact: '#e6c34a', male: false }
      }
    default:
      return shIvory // qwiic / STEMMA QT
  }
}

/**
 * The palette for the housing on the END OF A LEAD — the plug drawn over the
 * wires where a cable seats into a socket.
 *
 * Separate from {@link connectorStyle} because a plug and the socket it seats
 * into are genuinely different mouldings: a QWIIC/JST-SH **lead** is white PBT
 * (JST's SH datasheet: *"PBT, natural (white)"*) while the board header beside
 * it is a darker moulding, and a DuPont lead is black nylon over a black header.
 * Grove is off-white at both ends. Sizes still come from the one
 * {@link connectorSize}, so the two can't disagree about the shape — only the
 * colour differs, which is what the real parts do.
 *
 * `edge` is always darker than `shell` so a white plug still reads against the
 * light (skeuomorph) breadboard as well as the dark one.
 */
export function cablePlugStyle(kind: PartConnector['kind']): { shell: string; edge: string } {
  switch (kind) {
    case 'grove':
      return { shell: '#e8e5da', edge: '#9a968a' }
    case 'qwiic':
      // The white JST-SH housing every QWIIC / STEMMA QT lead ships with.
      return { shell: '#f5f3ee', edge: '#8e8a80' }
    default:
      return { shell: '#22262c', edge: '#0b0d10' }
  }
}

/**
 * The connector housing's drawn size (px). When `pxPerMm > 0` (the board has real
 * mm dimensions) it's the true physical footprint scaled to the board — a JST/QWIIC
 * then looks life-size next to the pins. Without dimensions it falls back to the
 * legacy fixed size. A small floor keeps it visible when the board is zoomed right out.
 */
export function connectorSize(conn: PartConnector, pxPerMm = 0): { n: number; w: number; h: number } {
  const n = Math.max(2, conn.pins.length || 4)
  if (pxPerMm > 0) {
    const { pitch, sideMargin, depthMm } = connectorDims(conn)
    const wMm = (n - 1) * pitch + 2 * sideMargin
    return { n, w: Math.max(16, wMm * pxPerMm), h: Math.max(8, depthMm * pxPerMm) }
  }
  return { n, w: Math.max(18, n * 5 + 6), h: 11 }
}

/**
 * The same socket, measured in the coordinates of a canvas that draws the BODY at
 * `bodyScale` (#772).
 *
 * The order matters. A part body is laid out in its own reference frame and then
 * uniformly scaled, so the socket glyph is sized with the BODY's px/mm and shrinks
 * with everything else. Anything drawing over that socket — a seated plug — has to
 * do the same two steps in the same order: calling {@link connectorSize} straight
 * with the CANVAS px/mm looks equivalent but isn't, because the minimum sizes that
 * keep a socket visible are absolute pixels. They bite at the smaller scale and not
 * the larger one, so the plug came out bigger than the socket it plugs into — and
 * only on some boards, which is what made it look like an offset rather than a
 * units mix-up.
 */
export function seatedConnectorSize(
  conn: PartConnector,
  bodyPxPerMm: number,
  bodyScale: number
): { w: number; h: number } {
  const { w, h } = connectorSize(conn, bodyPxPerMm)
  const k = bodyScale > 0 ? bodyScale : 1
  return { w: w * k, h: h * k }
}

/** A connector glyph at (cx, cy): a dark JST-SH housing with gold contacts (a
 *  QWIIC / STEMMA QT / JST socket). `selected` drives the Part Editor highlight.
 *  `pxPerMm` scales the housing to the board's real size (0 ⇒ legacy fixed size).
 *  `withLabels` draws the per-contact silk labels (SDA/SCL/…); the board view gates
 *  this on part-hover so a dense board isn't cluttered, the Part Editor keeps them. */
/**
 * Does a HOUSED GROUP of this kind draw a shell behind its pads? (#678)
 *
 * A shelled socket — QWIIC, Grove, JST, a screw terminal — is a body you plug
 * into, and without it the part is just loose pads. A servo/DuPont header is the
 * opposite: the pins ARE the connector, and a block drawn behind them doubles the
 * visual (servo2040's trios read correctly as bare pads).
 *
 * That distinction is exactly the `male` flag `connectorStyle` already carries.
 */
export function housingDrawsShell(kind: PartConnector['kind']): boolean {
  return !connectorStyle(kind).male
}

export function connectorGlyph(
  cx: number,
  cy: number,
  conn: PartConnector,
  selected = false,
  pxPerMm = 0,
  /** Draw the housing only — its contacts are real pins, drawn separately (#678). */
  bodyOnly = false
): JSX.Element {
  const { n, w, h } = connectorSize(conn, pxPerMm)
  const { shell, edge, contact, male } = connectorStyle(conn.kind, conn.variant)
  const x0 = cx - w / 2
  const y0 = cy - h / 2
  // Contacts scale with the housing. A socket gets thin recessed blades; a male
  // header gets a chunky square pin filling most of its 2.54 mm cell.
  const contactW = male ? Math.max(1, (w / n) * 0.34) : Math.max(1, w * 0.09)
  const contactInset = male ? h * 0.28 : h * 0.2
  // Real JST/QWIIC housings are a plain dark block with SHARP corners and no white
  // trim — so no `rx` rounding and a subtle dark edge (the accent blue only marks
  // the current selection in the Part Editor, never a white border).
  // Per-contact silk labels (SDA/SCL/GND/pwr) so a QWIIC socket's pinout is legible
  // Contact 1 is the ORIENTATION reference: a cable can only seat one way round, so
  // mark it the way a PCB does — pin 1 square, the rest plain. Drawn as a hairline
  // box around the first contact, big enough to spot without shouting.
  const p1x = x0 + (w / (n + 1)) * 1
  const markR = Math.max(1.5, Math.min(contactW * 1.5, h * 0.42))
  const showMark = w >= 14
  return (
    <g style={{ pointerEvents: 'none' }}>
      <rect x={x0} y={y0} width={w} height={h} fill={shell} stroke={selected ? '#4ea1ff' : edge} strokeWidth={selected ? 2 : 1} />
      {/* Grove's shell has a visible opening lip along its mating face — the cue
          that tells you which way the plug goes in. */}
      {conn.kind === 'grove' && h >= 6 && (
        <rect x={x0 + w * 0.06} y={y0 + h * 0.12} width={w * 0.88} height={h * 0.34} fill="#d9d5c7" stroke="none" />
      )}
      {bodyOnly
        ? null
        : conn.kind === 'terminal'
        ? // A screw terminal reads by its SCREWS, not by contact blades: a slotted
          // steel head per way, with the wire aperture below it on the mating face.
          Array.from({ length: n }, (_, i) => {
            const cxp = x0 + (w / (n + 1)) * (i + 1)
            const r = Math.max(1, Math.min((w / n) * 0.3, h * 0.22))
            const sy = y0 + h * 0.34 // screw sits in the upper half of the body
            const wy = y0 + h * 0.74 // wire entry below it
            const wh = Math.max(0.8, h * 0.16)
            const ww = Math.max(1.2, r * 1.7)
            return (
              <g key={i}>
                <rect x={cxp - ww / 2} y={wy - wh / 2} width={ww} height={wh} fill="#0a2413" />
                <circle cx={cxp} cy={sy} r={r} fill={contact} stroke="#6f7478" strokeWidth={Math.max(0.25, r * 0.16)} />
                <line
                  x1={cxp - r * 0.6}
                  y1={sy}
                  x2={cxp + r * 0.6}
                  y2={sy}
                  stroke="#5a5f63"
                  strokeWidth={Math.max(0.35, r * 0.26)}
                  strokeLinecap="round"
                />
              </g>
            )
          })
        : Array.from({ length: n }, (_, i) => {
            const cxp = x0 + (w / (n + 1)) * (i + 1)
            // A servo / DuPont block is a PIN HEADER, and its three pins read at a
            // glance by electrical role — amber signal, red V+, dark ground — the
            // same palette the board's own pads use. A shelled socket (QWIIC /
            // Grove / JST) is gold metal in a housing, so those stay one colour.
            const fill =
              conn.kind === 'dupont' ? (PAD_FILL[conn.pins[i]?.type ?? 'other'] ?? contact) : contact
            return <rect key={i} x={cxp - contactW / 2} y={y0 + contactInset} width={contactW} height={h - contactInset * 2} fill={fill} />
          })}
      {/* The pin-1 box would land on top of a screw head and read as damage, and a
          terminal block's ordering is already legible from its T1…Tn silk. */}
      {showMark && conn.kind !== 'terminal' && (
        <rect
          x={p1x - markR}
          y={cy - markR}
          width={markR * 2}
          height={markR * 2}
          fill="none"
          stroke={male ? '#eef1f4' : edge === '#0b0d10' ? '#eef1f4' : '#4a4638'}
          strokeWidth={Math.max(0.5, markR * 0.22)}
          opacity={0.85}
        />
      )}
    </g>
  )
}

/**
 * What a contact's label says after its name: the GPIO, as `GP3`.
 *
 * It used to be a bare number in the box a header pin has its BOARD pin number in,
 * so a socket's "03" looked like a pin count. Spelling it out says what it is, and
 * losing the box leaves room for bigger type on a fine-pitch socket. Left off when
 * the name already says it.
 */
function contactGpioText(pin: PartPin): string | undefined {
  if (pin.gpio == null || new RegExp(`^GP(IO)?${pin.gpio}\\b`, 'i').test(pin.label || pin.name)) return undefined
  return `GP${pin.gpio}`
}

/** Room a contact label wants along its edge: a line of text, or a number box. */
const CONTACT_TEXT_PX = 11
/** How far a label with no number box is drawn in, to close the gap it leaves. */
const NO_BOX_PX = 14

/** Where one contact's label goes: which board edge, how big, how far out. */
export interface ContactLabelSpot {
  /** The contact's index in `conn.pins`. */
  index: number
  cx: number
  cy: number
  dir: PinLabelEdge
  scale: number
  /** How far it's pushed out past the edge to clear the labels already there. */
  push: number
}

/**
 * Where a connector's contact labels go, before anything else is in the way.
 *
 * The labels of one connector all leave the same way: a socket whose contacts run
 * across the board is labelled at the top or bottom edge, one whose contacts run
 * down it at the left or right. Judging each contact by its own nearest edge sent
 * a side-on socket's labels to a line they all shared, on top of each other. They
 * are sized by the socket's own pitch, the way header pins are by theirs (#778),
 * so a 1 mm JST-SH doesn't print eight full-size labels into one smudge.
 */
function contactLabelSpots(part: PartDefinition, conn: PartConnector, box: Box, bodyScale = 1): ContactLabelSpot[] {
  const pts = connectorContacts(part, conn)
  const shown = conn.pins.flatMap((pin, index) => {
    const p = pts[index]
    if (!p || !pin.name || contactLabelHidden(conn, pin)) return []
    return [{ index, nx: p.x, ny: p.y, cx: box.x + p.x * box.w, cy: box.y + p.y * box.h }]
  })
  const span = (k: 'cx' | 'cy'): number =>
    pts.length ? Math.max(...pts.map((p) => p[k === 'cx' ? 'x' : 'y'])) - Math.min(...pts.map((p) => p[k === 'cx' ? 'x' : 'y'])) : 0
  const across = span('cx') * box.w >= span('cy') * box.h
  const dir: PinLabelEdge = across ? (conn.y <= 0.5 ? 'top' : 'bottom') : conn.x < 0.5 ? 'left' : 'right'
  const scale = pinLabelScales({
    pins: shown.map((p) => ({ edge: dir, along: across ? p.cx : p.cy })),
    bodyScale,
    refPx: shown.some((p) => conn.pins[p.index].number != null) ? undefined : CONTACT_TEXT_PX
  })[dir]
  return shown.map(({ index, cx, cy }) => ({ index, cx, cy, dir, scale: scale / (bodyScale > 0 ? bodyScale : 1), push: 0 }))
}

/**
 * A connector's contact labels, drawn through the SHARED pin-label path (#672).
 *
 * `connectorGlyph` used to draw these itself, reimplementing what
 * {@link boxedPinLabel} already does — and got it wrong three times: the wrong
 * board edge, off-centre on the contact, and swinging onto the neighbouring
 * header when the housing was rotated.
 *
 * Two things fall out of routing them through the shared path. Contacts label
 * exactly like every other pin, out at the board edge. And because these are
 * rendered OUTSIDE the housing's rotation transform, at positions that already
 * account for that rotation, the whole counter-rotation dance disappears — a
 * rotated header's labels simply stay where they belong.
 *
 * `spots` is the connector's share of {@link partLabelLayout}, which moves these
 * clear of the other pin labels; without it they go where they'd like to.
 */
export function connectorContactLabels(
  part: PartDefinition,
  conn: PartConnector,
  box: Box,
  key: string,
  spots: readonly ContactLabelSpot[] = contactLabelSpots(part, conn, box),
  bodyRotate = 0
): JSX.Element[] {
  return spots.map(({ index, cx, cy, dir, scale, push }) => {
    const pin = conn.pins[index]
    const [ox, oy] = EDGE_OUT[dir]
    const { x, y } = edgePoint(box, dir, cx, cy)
    const out = push - (pin.number == null ? NO_BOX_PX * scale : 0)
    const tf = [
      out ? `translate(${ox * out} ${oy * out})` : '',
      scale !== 1 ? `translate(${x} ${y}) scale(${scale}) translate(${-x} ${-y})` : ''
    ]
      .filter(Boolean)
      .join(' ')
    return (
      <g key={`${key}-cl${index}`} transform={tf || undefined}>
        {boxedPinLabel(box, cx, cy, dir, String(pin.number ?? ''), pin.label || pin.name, contactGpioText(pin), '#f0d58a', bodyRotate)}
      </g>
    )
  })
}

/** Outward unit vector for each board edge. */
const EDGE_OUT: Record<PinLabelEdge, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1]
}

/** The point on the board's edge that a pin's annotation is anchored to. */
function edgePoint(box: Box, dir: PinLabelEdge, cx: number, cy: number): { x: number; y: number } {
  return {
    x: dir === 'left' ? box.x : dir === 'right' ? box.x + box.w : cx,
    y: dir === 'top' ? box.y : dir === 'bottom' ? box.y + box.h : cy
  }
}

/**
 * The space a pin's annotation takes, from the board edge outwards: the number
 * box, the label, its GP number and its capability chips. All of it is counted
 * whether or not the view is showing it right now, so nothing else on the board
 * jumps about when the pinout is revealed or the code starts using a pin.
 */
function pinAnnotationRects(
  box: Box,
  cx: number,
  cy: number,
  dir: PinLabelEdge,
  label: string,
  scale: number,
  textRot = 0,
  pin?: PartPin
): LabelRect[] {
  const gpio = pin?.gpio != null ? `GP${pin.gpio}` : ''
  const chips = pin
    ? CAP_CHIP_ORDER.filter((c) => pin.capabilities?.includes(c)).map((c) => signalChipText(c, pin.signals, pin.buses).length * 5.4 + 9)
    : []
  const textW = label.length * 6.2 + (gpio ? 3 + gpio.length * 6.2 : 0)
  const length = 20 + textW + (chips.length ? 3 + chips.reduce((a, w) => a + w, 0) : 0)
  const { x, y } = edgePoint(box, dir, cx, cy)
  const [ox, oy] = EDGE_OUT[dir]
  const along = (length * scale) / 2
  const half = 7 * scale
  const out: LabelRect[] = [
    { x: x + ox * along, y: y + oy * along, hw: ox ? along : half, hh: oy ? along : half }
  ]
  // On a part given a quarter turn, a left/right label is turned back upright
  // about its anchor, so its text runs along the edge instead of away from it.
  if (ox && textRot % 180 !== 0) {
    const down = (textRot === 270) === (dir === 'right') ? 1 : -1
    out.push({ x: x + ox * 20 * scale, y: y + (down * textW * scale) / 2, hw: half, hh: (textW * scale) / 2 })
  }
  return out
}

/** Size of the component labels: 9px mono, a shade over 0.6em per character. */
const COMPONENT_LABEL_FS = 9
const labelHalf = (text: string): { hw: number; hh: number } => ({
  hw: (text.length * COMPONENT_LABEL_FS * 0.61) / 2,
  hh: COMPONENT_LABEL_FS * 0.6
})

/** The half-size of a box turned by `deg`. */
function turned(hw: number, hh: number, deg = 0): { hw: number; hh: number } {
  const a = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(a))
  const n = Math.abs(Math.sin(a))
  return { hw: hw * c + hh * n, hh: hw * n + hh * c }
}

/** Every label on one face of a part, placed. */
export interface PartLabelLayout {
  /** By `conn0`, `led0`, `btn0`, …: missing ⇒ there was no clear place for it. */
  names: Map<string, PlacedLabel>
  /** Contact label spots, by connector index. */
  contacts: ContactLabelSpot[][]
}

/** Where each component's label goes with nothing in the way, and its footprint. */
export function componentLabelHome(
  part: PartDefinition,
  box: Box,
  key: 'conn' | 'led' | 'btn',
  index: number
): { at: LabelRect; home: { x: number; y: number } } {
  const pxPerMm = part.dimensions && part.dimensions.width > 0 ? box.w / part.dimensions.width : 0
  const at = (p: { x: number; y: number }, hw: number, hh: number): LabelRect => ({
    x: box.x + p.x * box.w,
    y: box.y + p.y * box.h,
    hw,
    hh
  })
  if (key === 'conn') {
    const conn = part.connectors![index]
    const { w, h } = connectorSize(conn, pxPerMm)
    const t = turned(w / 2, h / 2, conn.rotation)
    const r = at(conn, t.hw, t.hh)
    return { at: r, home: { x: r.x, y: r.y + r.hh + 11 } }
  }
  if (key === 'led') {
    const led = part.onboardLeds![index]
    const rad = onboardLedRadius(led, pxPerMm)
    const r = at(led, rad, rad)
    // Clear the package: a life-size 5 mm LED is far wider than the fixed drop,
    // which would print its name across the lens.
    return { at: r, home: { x: r.x, y: r.y + Math.max(18, rad + 11) } }
  }
  const half = PART_BUTTON_SIZE / 2
  const r = at(part.buttons![index], half, half)
  return { at: r, home: { x: r.x, y: r.y + half + 9 } }
}

/**
 * Lay out every label on one face of a part so that none of them clash. Pins come
 * first, then connectors, then LEDs and NeoPixels, then buttons — the rule itself
 * is in `part-label-layout.ts`; this measures the part for it. Shared by
 * {@link PartBody} and the Part Editor's canvas, so a board reads the same in both.
 */
export function partLabelLayout(opts: {
  part: PartDefinition
  box: Box
  side?: 'front' | 'rear'
  pins: readonly ResolvedPin[]
  innerRow: readonly (PinLabelEdge | null)[]
  labelScales: PinLabelScales
  padSize: number
  /** The view shows inner-row labels all the time, not just on hover. */
  innerAlways?: boolean
  bodyScale?: number
  textRot?: number
  /** Leave out anything the view isn't drawing. */
  drawn?: (item: PartItemFlags) => boolean
  showPins?: boolean
}): PartLabelLayout {
  const { part, box, side = 'front', pins, innerRow, labelScales, padSize, textRot = 0 } = opts
  const bodyScale = opts.bodyScale && opts.bodyScale > 0 ? opts.bodyScale : 1
  const drawn = (item: PartItemFlags): boolean => itemSide(item) === side && (opts.drawn?.(item) ?? true)
  const px = (nx: number): number => box.x + nx * box.w
  const py = (ny: number): number => box.y + ny * box.h
  const labels: LabelRect[] = []
  const glyphs: LabelRect[] = []
  const shift = (r: LabelRect, o?: { x: number; y: number }): LabelRect =>
    o ? { ...r, x: r.x + o.x * box.w, y: r.y + o.y * box.h } : r

  // 1. Pins.
  if (opts.showPins !== false) {
    pins.forEach((rp, i) => {
      const own = itemSide(rp.pin) === side
      if (!own && !padPassesThrough(rp.pin.shape)) return
      if (opts.drawn && !opts.drawn(rp.pin)) return
      const nx = own ? rp.x : mirrorX(rp.x)
      const cx = px(nx)
      const cy = py(rp.y)
      glyphs.push({ x: cx, y: cy, hw: padSize / 2, hh: padSize / 2 })
      if (pinLabelHidden(part, rp.pin)) return
      const inner = innerRow[i]
      const inward = inner ? OPPOSITE_EDGE[inner] : null
      const lbox = inward ? innerLabelBox(box, inward, cx, cy, padSize * 0.9) : box
      const dir = inward ?? pinOutwardDir(own ? rp.pin.rotation : mirrorRotationX(rp.pin.rotation), nx, rp.y)
      const rects = pinAnnotationRects(
        lbox,
        cx,
        cy,
        dir,
        rp.pin.label || rp.pin.name,
        labelScales[inner ?? dir] / bodyScale,
        textRot,
        rp.pin
      )
      ;(inner && !opts.innerAlways ? glyphs : labels).push(...rects.map((r) => shift(r, rp.pin.labelOffset)))
    })
  }

  const connectors = part.connectors ?? []
  // 2–4. The component names, in priority order. Gathered first because the ones
  // placed by hand are fixed points that contact labels have to clear as well.
  const requests: LabelRequest[] = []
  const ask = (
    key: 'conn' | 'led' | 'btn',
    index: number,
    item: PartItemFlags & { labelHidden?: boolean; labelOffset?: { x: number; y: number }; labelRotation?: number },
    wordings: string[]
  ): void => {
    if (!drawn(item)) return
    const { at, home } = componentLabelHome(part, box, key, index)
    glyphs.push(at)
    if (item.labelHidden || !wordings[0]) return
    const o = item.labelOffset
    requests.push({
      key: `${key}${index}`,
      at,
      home: o ? { x: home.x + o.x * box.w, y: home.y + o.y * box.h } : home,
      texts: [...new Set(wordings)].map((text) => {
        const { hw, hh } = labelHalf(text)
        return { text, ...turned(hw, hh, (item.labelRotation ?? 0) - textRot) }
      }),
      fixed: !!o
    })
  }
  connectors.forEach((c, i) => ask('conn', i, c, [connectorLabel(c), c.label || connectorDefaultName(c)]))
  ;(part.onboardLeds ?? []).forEach((l, i) => ask('led', i, l, [onboardLedLabel(l), onboardLedName(l)]))
  ;(part.buttons ?? []).forEach((b, i) => ask('btn', i, b, [b.label]))

  const byHand = requests.flatMap((r) => (r.fixed ? [{ ...r.home, hw: r.texts[0].hw, hh: r.texts[0].hh }] : []))

  // 1, continued: connector contacts, which step outwards past any label they'd hit.
  const contacts = connectors.map((conn) => {
    if (!drawn(conn)) return []
    const mine: LabelRect[] = []
    const spots = contactLabelSpots(part, conn, box, bodyScale).flatMap((spot) => {
      const pin = conn.pins[spot.index]
      const [ox, oy] = EDGE_OUT[spot.dir]
      const text = [pin.label || pin.name, contactGpioText(pin)].filter(Boolean).join(' ')
      const base = pinAnnotationRects(box, spot.cx, spot.cy, spot.dir, text, spot.scale, textRot).map((r) => {
        if (pin.number != null) return r
        const inward = NO_BOX_PX * spot.scale
        const thick = (CONTACT_TEXT_PX / 2) * spot.scale
        return { x: r.x - ox * inward, y: r.y - oy * inward, hw: ox ? r.hw : Math.min(r.hw, thick), hh: ox ? Math.min(r.hh, thick) : r.hh }
      })
      for (let push = 0; push <= 120; push += 6) {
        const rects = base.map((r) => ({ ...r, x: r.x + ox * push, y: r.y + oy * push }))
        if (rects.some((r) => [...labels, ...byHand].some((l) => rectsOverlap(r, l)))) continue
        mine.push(...rects)
        return [{ ...spot, push }]
      }
      return []
    })
    labels.push(...mine)
    return spots
  })

  // The author's own text stays exactly where they put it.
  for (const l of part.labels ?? []) {
    if (!drawn(l)) continue
    const fs = l.fontSize ?? 12
    const lines = l.text.split('\n')
    const w = Math.max(...lines.map((t) => t.length)) * fs * 0.61
    const t = turned(w / 2, (lines.length * fs * 1.25) / 2, (l.rotation ?? 0) - textRot)
    const off = l.align === 'left' ? w / 2 : l.align === 'right' ? -w / 2 : 0
    labels.push({ x: px(l.x) + off, y: py(l.y), ...t })
  }
  for (const s of part.shapes ?? []) {
    if (!drawn(s) || !s.label || s.kind === 'polygon') continue
    const fs = s.labelFontSize ?? 10
    const t = turned((s.label.length * fs * 0.61) / 2, fs * 0.6, -textRot)
    const w = s.kind === 'circle' ? 0 : (s.w ?? 0.2) * box.w
    const h = s.kind === 'circle' ? 0 : (s.h ?? 0.15) * box.h
    const hw = s.labelWrap && w ? Math.min(t.hw, w / 2) : t.hw
    labels.push({ x: px(s.x) + w / 2, y: py(s.y) + h / 2, hw, hh: t.hh })
  }

  const names = placeLabels({
    board: { x: box.x + box.w / 2, y: box.y + box.h / 2, hw: box.w / 2, hh: box.h / 2 },
    labels,
    glyphs,
    requests
  })
  return { names, contacts }
}

/** A placed component label, with a line back to its component if it moved away. */
export function PlacedLabelText({
  placed,
  rotation = 0,
  selected = false
}: {
  placed: PlacedLabel
  rotation?: number
  selected?: boolean
}): JSX.Element {
  const { x, y, text, leader } = placed
  return (
    <>
      {leader && <line {...leader} stroke="#cfd6dd" strokeWidth={0.75} opacity={0.7} />}
      {/* A thin dark edge, so the name reads over whatever the photo has there. */}
      <g style={{ paintOrder: 'stroke' }} stroke="#0c0f12" strokeOpacity={0.75} strokeWidth={2.5} strokeLinejoin="round">
      {styledText({
        text,
        cx: x,
        cy: y,
        fontSize: COMPONENT_LABEL_FS,
        fill: selected ? '#fff' : '#cfd6dd',
        transform: rotation ? `rotate(${rotation} ${x} ${y})` : undefined
      })}
      </g>
    </>
  )
}

/**
 * Should this contact's silk label be suppressed? (#666)
 *
 * A servo / DuPont header is three contacts of which only ONE is interesting: the
 * signal. Its V+ and GND are the same two rails on every header, so printing them
 * across a row of eight headers is sixteen labels of pure noise over the part
 * that most needs its signal names readable.
 *
 * Power and ground therefore DEFAULT to hidden on that kind — a default, not
 * stored data, so it applies to headers already on a board and nothing is
 * rewritten on disk. An explicit `labelHidden` still wins either way, which is
 * how the pin-based servo trios (which set the flag themselves) already behave.
 */
function contactLabelHidden(conn: PartConnector, pin: PartPin): boolean {
  if (pin.labelHidden !== undefined) return pin.labelHidden
  return conn.kind === 'dupont' && (pin.type === 'pwr' || pin.type === 'gnd')
}

/** The default silk name for a connector when the author hasn't set one. A Grove
 *  port names its variant too (`GROVE I2C`), because that's what the silk on a
 *  Seeed board says and it's what tells you what the port is wired to. */
export function connectorDefaultName(conn: PartConnector): string {
  switch (conn.kind) {
    case 'grove':
      return conn.variant ? `GROVE ${conn.variant.toUpperCase()}` : 'GROVE'
    case 'dupont':
      return conn.pins.length === 3 ? 'SERVO' : 'HDR'
    case 'jst':
      return 'JST'
    case 'terminal':
      return 'TERM'
    default:
      return 'QWIIC'
  }
}

/** The silk label for a connector: its name + the GPIOs of its signal pins —
 *  e.g. `QWIIC · SDA GP4 · SCL GP5`. */
export function connectorLabel(conn: PartConnector): string {
  const name = conn.label || connectorDefaultName(conn)
  const sig = conn.pins
    .filter((p) => p.type === 'io' && p.gpio != null)
    .map((p) => `${p.name} GP${p.gpio}`)
    .join(' · ')
  return sig ? `${name} · ${sig}` : name
}

/** The static life-like scene of a part, drawn into `box`. */
export function PartBody({
  part,
  box,
  visible: visibleProp,
  showGrid = false,
  selection = null,
  idPrefix,
  rotation = 0,
  bodyScale = 1,
  boxedPins = false,
  pinVariables,
  focusedPins,
  onPinClick,
  capsPins,
  capsHoverPin,
  pinLabels = 'all',
  side = 'front',
  supplyV
}: PartBodyProps): JSX.Element {
  // Two-layer split so a caller (the node-graph) can paint the board body under
  // its wires and the pin labels over them.
  const bodyOnly = pinLabels === 'hidden' // draw the board, skip the pin labels
  const labelsOnly = pinLabels === 'only' // draw only the pin labels
  // Text-orientation/size correction for a rotated/scaled body (#180): counter the
  // caller's rotation so text is never upside down, and (pin labels only) counter
  // the scale so they read at a consistent size across parts. No-ops in the editor.
  const textRot = (((rotation % 360) + 360) % 360) || 0
  const uprightRotate = (x: number, y: number, localRotate = 0): string | undefined => {
    const r = localRotate - textRot
    return r ? `rotate(${r} ${x} ${y})` : undefined
  }
  const pinLabelTransform = (x: number, y: number, localRotate: number): string | undefined => {
    const r = localRotate - textRot
    const s = bodyScale > 0 ? 1 / bodyScale : 1
    if (!r && s === 1) return undefined
    return `translate(${x} ${y}) rotate(${r}) scale(${s}) translate(${-x} ${-y})`
  }
  // Honour the part's own saved layer visibility (so the Board View / library
  // preview hide what the author hid, e.g. a traced PCB image) unless the caller
  // overrides it.
  const visible: LayerVisibility = visibleProp ?? { ...DEFAULT_LAYERS, ...(part.layerVisibility ?? {}) }
  const rawId = useId()
  const uid = idPrefix ?? rawId.replace(/:/g, '') // colons are awkward in funcIRI refs
  const clipId = `pcb-clip-${uid}`
  const maskId = `pcb-holes-${uid}`

  // Face filtering (#636). `mx` mirrors a normalised x on the rear: a mounting
  // hole has no side of its own (it goes through the board), so it has to move to
  // where it really is when you flip the board over.
  const rear = side === 'rear'
  const faces = (item: PartItemFlags): boolean => itemSide(item) === side
  const mx = (nx: number): number => (rear ? mirrorX(nx) : nx)
  /** A pad is shown if it was authored for this face, OR it drills through — one
   *  pad, visible from either side. `x` is its position on the face being drawn:
   *  a through pad seen from the far side appears mirrored. */
  const padOnFace = (pin: PartPin, nx: number): { show: boolean; x: number } =>
    itemSide(pin) === side
      ? { show: true, x: nx }
      : { show: padPassesThrough(pin.shape), x: mirrorX(nx) }

  const pins = resolvedPins(part)
  const holes = part.mountingHoles ?? []
  const features = part.features ?? [] // legacy chips (read-only; migrated on edit)
  const shapes = part.shapes ?? []
  const labels = part.labels ?? []
  const buttons = part.buttons ?? []
  const onboardLeds = part.onboardLeds ?? []
  const connectors = part.connectors ?? []
  const spacing = part.pinSpacing && part.pinSpacing > 0 ? part.pinSpacing : 2.54
  // Each face has its own photo. The rear falls back to nothing rather than to
  // the front's picture — showing the front's artwork on the back would be a lie.
  const faceImage = rear ? part.rear?.imageData : part.imageData
  const layer = (rear ? part.rear?.imageLayer : part.imageLayer) ?? { x: 0, y: 0, w: 1, h: 1 }

  const px = (nx: number): number => box.x + nx * box.w
  const py = (ny: number): number => box.y + ny * box.h
  // Board px-per-mm (from the real dimensions) so physical parts like JST/QWIIC
  // connectors draw life-size; 0 when the part has no mm dimensions (legacy size).
  const connPxPerMm = part.dimensions && part.dimensions.width > 0 ? box.w / part.dimensions.width : 0
  // Pad diameter scaled to the board's REAL size (a pad/hole is ~1.9mm) so pins
  // never dwarf the pitch on a small render (the mini board) or look tiny on a big
  // one — consistent across the mini board + breadboard. Falls back to the legacy
  // fixed size when the part has no mm dimensions.
  const physicalPad = connPxPerMm > 0 ? Math.max(5, Math.min(16, 1.9 * connPxPerMm)) : 12
  // Some boards pack pins FAR tighter than the nominal pitch (e.g. the Servo 2040's
  // 3-pin servo clusters render barely one pad-width apart), so a physical 1.9mm pad
  // would touch its neighbour. Measure the tightest ACTUAL centre-to-centre gap
  // between ANY two pins — a pad collides with whatever is nearest it, whichever
  // edge that pin faces — and cap the pad to fit.
  let minPinGapPx = Infinity
  for (let i = 0; i < pins.length; i++) {
    for (let j = i + 1; j < pins.length; j++) {
      const d = Math.hypot((pins[i].x - pins[j].x) * box.w, (pins[i].y - pins[j].y) * box.h)
      if (d > 0.5 && d < minPinGapPx) minPinGapPx = d
    }
  }
  // A pad never exceeds ~0.82× the tightest gap, so neighbouring pads never touch.
  const padSize = Number.isFinite(minPinGapPx)
    ? Math.max(3, Math.min(physicalPad, minPinGapPx * 0.82))
    : physicalPad
  // How big each edge's pin annotations (number box + label + variable + chips) are
  // drawn (#778). Unlike a pad, an annotation is anchored to the board EDGE its pin
  // faces, so it can only collide with the other annotations on that same edge —
  // and only along that edge's line. `pinLabelScales` sizes each edge from the room
  // its own labels have, physically (see that module): identical hardware drawn at
  // the same canvas scale gets identical type, whatever outline it sits on.
  //
  // Only pins that actually DRAW an annotation count — a hidden label (a servo
  // header's V+/GND rows) collides with nothing. `boxedPins` is deliberately NOT
  // consulted: the mini board boxes only the pins the code uses, and the type must
  // not resize as that code is edited.
  // Inner rows of two-row headers: labelled inward, shown on hover (below).
  const innerRow = pinInnerRows(
    pins.map((rp) => ({ x: rp.x, y: rp.y, rotation: rp.pin.rotation, hidden: pinLabelHidden(part, rp.pin) }))
  )
  // Each inner row's header band (where hovering shows its labels) and the
  // fade drawn under them, so they read against the photo. Keyed so a page
  // with several parts only reveals the one under the pointer.
  const innerPartner = innerRowPartners(pins, innerRow)
  const zoneKey = (idPrefix ?? part.id ?? 'part').replace(/[^A-Za-z0-9_-]/g, '')
  const innerBands = innerHeaderBands(
    innerRow.flatMap((edge, i) => {
      if (!edge) return []
      const f = padOnFace(pins[i].pin, pins[i].x)
      return f.show ? [{ edge, x: px(f.x), y: py(pins[i].y), name: pins[i].pin.label || pins[i].pin.name }] : []
    }),
    box,
    bodyScale
  )
  const labelScales = pinLabelScales({
    pins: pins.flatMap((rp, idx) => {
      if (pinLabelHidden(part, rp.pin) || innerRow[idx]) return []
      const f = padOnFace(rp.pin, rp.x)
      if (!f.show) return []
      const rot = f.x === rp.x ? rp.pin.rotation : mirrorRotationX(rp.pin.rotation)
      const edge = pinOutwardDir(rot, f.x, rp.y)
      return [{ edge, along: edge === 'left' || edge === 'right' ? py(rp.y) : px(f.x) }]
    }),
    nominalPitchPx: spacing * connPxPerMm,
    bodyScale
  })
  // Where every label goes: pins first, then connectors, LEDs and buttons.
  const labelLayout = partLabelLayout({ part, box, side, pins, innerRow, labelScales, padSize, bodyScale, textRot, showPins: visible.pins })
  const placedLabel = (key: string, sel: boolean, turn = 0): JSX.Element | null => {
    const placed = labelLayout.names.get(key)
    return placed ? <PlacedLabelText key={`${key}-name`} placed={placed} rotation={turn - textRot} selected={sel} /> : null
  }
  const holeR = (diameter: number): number =>
    part.dimensions && part.dimensions.width > 0
      ? Math.max(3, (diameter / part.dimensions.width) * box.w)
      : 6
  const gridSteps = (axis: 'x' | 'y'): number => {
    const sizeMm = axis === 'x' ? part.dimensions?.width : part.dimensions?.height
    const n = sizeMm && sizeMm > 0 ? Math.round(sizeMm / spacing) : axis === 'x' ? 8 : 16
    return Math.min(axis === 'x' ? 60 : 80, Math.max(2, n))
  }

  const usePolygon = part.shape?.kind === 'polygon' && (part.polygon?.length ?? 0) >= 3
  // Honour an explicit 0 (square corners); only fall back when truly unset.
  // mm wins over the fraction when the part knows its size (#739).
  const cornerFrac = cornerRadiusFraction(part.shape, part.dimensions)
  const cornerR = cornerFrac != null ? cornerFrac * Math.min(box.w, box.h) : 8
  const polyPoints = (part.polygon ?? []).map((p) => `${px(p.x)},${py(p.y)}`).join(' ')

  const shapeEl = (props: Record<string, unknown>): JSX.Element =>
    usePolygon ? (
      <polygon points={polyPoints} {...props} />
    ) : (
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={cornerR} {...props} />
    )

  const cutHoles = visible.holes && holes.length > 0
  // Pin/castellation through-holes to cut through the PCB + image + copper (#171),
  // so a realistic board shows the real background through its holes.
  const pinHoleList = visible.pins
    ? pins.flatMap((rp) => {
        const f = padOnFace(rp.pin, rp.x)
        const rot = f.x === rp.x ? rp.pin.rotation : mirrorRotationX(rp.pin.rotation)
        return f.show ? pinThroughHoles(pinShapeOf(rp.pin), px(f.x), py(rp.y), padSize, f.x, rot) : []
      })
    : []
  const hasCuts = cutHoles || pinHoleList.length > 0

  const gridLines: JSX.Element[] = []
  if (showGrid) {
    const cols = gridSteps('x')
    const rows = gridSteps('y')
    for (let c = 1; c < cols; c++)
      gridLines.push(<line key={`gc${c}`} x1={px(c / cols)} y1={box.y} x2={px(c / cols)} y2={box.y + box.h} stroke="var(--bc-grid, #ffffff30)" strokeWidth={0.5} />)
    for (let r = 1; r < rows; r++)
      gridLines.push(<line key={`gr${r}`} x1={box.x} y1={py(r / rows)} x2={box.x + box.w} y2={py(r / rows)} stroke="var(--bc-grid, #ffffff30)" strokeWidth={0.5} />)
  }

  const isSel = (s: CanvasSelection): boolean => !!selection && JSON.stringify(selection) === JSON.stringify(s)

  return (
    <g>
      {!labelsOnly && (
      <>
      <defs>
        {/* Clip the image to the board outline (image sits ON the PCB). */}
        <clipPath id={clipId}>{shapeEl({})}</clipPath>
        {/* Punch mounting holes + pin/castellation through-holes through the PCB +
            image (and, where applied, the copper pads). The white field is a
            generous rect — not the board outline — so masking a castellation pad
            that straddles the edge doesn't clip its outer half (#171). */}
        {hasCuts && (
          <mask id={maskId}>
            <rect x={box.x - 40} y={box.y - 40} width={box.w + 80} height={box.h + 80} fill="white" />
            {cutHoles &&
              holes.map((h, i) => (
                <circle key={`mh${i}`} cx={px(mx(h.x))} cy={py(h.y)} r={holeR(h.diameter)} fill="black" />
              ))}
            {pinHoleList.map((h, i) => (
              <circle key={`ph${i}`} cx={h.cx} cy={h.cy} r={h.r} fill="black" />
            ))}
          </mask>
        )}
      </defs>

      {/* Layer 1: PCB (outline + image), with holes cut through via the mask */}
      <g mask={hasCuts ? `url(#${maskId})` : undefined}>
        {visible.pcb && shapeEl({ fill: part.pcbColor || '#0f5a2e', stroke: '#0008', strokeWidth: 2 })}
        {visible.image && faceImage && (
          <image
            href={faceImage}
            x={px(layer.x)}
            y={py(layer.y)}
            width={layer.w * box.w}
            height={layer.h * box.h}
            opacity={layer.opacity ?? 1}
            preserveAspectRatio="none"
            clipPath={`url(#${clipId})`}
            style={{ pointerEvents: 'none' }}
          />
        )}
      </g>

      {/* The pin-pitch grid, on top of the image so you can align to it. */}
      {showGrid && (
        <g aria-hidden="true" clipPath={`url(#${clipId})`} style={{ pointerEvents: 'none' }}>
          {gridLines}
        </g>
      )}

      {/* Layer 2: a mounting hole is a bare cutout (punched by the mask) — no
          border. A ring shows ONLY when it's selected (editor use). */}
      {visible.holes &&
        holes.map((h, i) =>
          isSel({ type: 'hole', index: i }) ? (
            <circle key={`h${i}`} cx={px(mx(h.x))} cy={py(h.y)} r={holeR(h.diameter)} fill="none" stroke="#fff" strokeWidth={3} />
          ) : null
        )}
      </>
      )}

      {/* Layer 3a: housed-group shells (#678). Drawn BEFORE the pins so the pads
          of a QWIIC/Grove/JST/terminal sit inside their housing. A servo header
          draws none — its pins are the connector, and a block behind them just
          doubles the visual. */}
      {!labelsOnly && visible.components &&
        housedGroupConnectors(part).map(({ gid, conn }) =>
          housingDrawsShell(conn.kind) ? (
            <g key={`hg${gid}`} transform={conn.rotation ? `rotate(${conn.rotation} ${px(conn.x)} ${py(conn.y)})` : undefined}>
              {connectorGlyph(px(conn.x), py(conn.y), conn, false, connPxPerMm, true)}
            </g>
          ) : null
        )}

      {/* Hover a socket, LED or button for its full name: its label may be short,
          hidden, or have had no clear place. The glyphs themselves let the pointer
          through, so these are what it lands on — under the pins, so a pad still
          answers its own hover and click. */}
      {!labelsOnly && visible.components && (
        <g className="pcv__name-hits">
          {[
            ...connectors.map((c, i) => ({ key: 'conn' as const, i, item: c, name: connectorLabel(c) })),
            ...onboardLeds.map((l, i) => ({ key: 'led' as const, i, item: l, name: onboardLedLabel(l) })),
            ...buttons.map((b, i) => ({ key: 'btn' as const, i, item: b, name: b.label }))
          ].map(({ key, i, item, name }) => {
            if (!name || !faces(item)) return null
            const { at } = componentLabelHome(part, box, key, i)
            return (
              <rect
                key={`${key}${i}`}
                x={at.x - at.hw}
                y={at.y - at.hh}
                width={at.hw * 2}
                height={at.hh * 2}
                fill="none"
                pointerEvents="all"
              >
                <title>{name}</title>
              </rect>
            )
          })}
        </g>
      )}

      {/* Inner header rows (#1436): their labels and the fade under them show
          while the pointer is over the header. The hit area sits under the
          pads, so a pad still answers its own hover. */}
      {visible.pins && (
        <InnerRowShade bands={innerBands} zoneKey={zoneKey} uid={uid} fade={!bodyOnly} hit={!labelsOnly} />
      )}

      {/* Layer 3: pins — pads (body layer) + their labels (overlay layer). The
          pinLabels mode paints the pads with the body and the labels on top. */}
      {visible.pins &&
        pins.map((rp: ResolvedPin, i) => {
          const face = padOnFace(rp.pin, rp.x)
          if (!face.show) return null
          // Seen from the far side, a through pad is mirrored — so its FACING
          // mirrors too (#688). Without this a castellation kept its half-hole
          // on the original edge and pointed back into the board.
          rp =
            face.x === rp.x
              ? rp
              : { ...rp, x: face.x, pin: { ...rp.pin, rotation: mirrorRotationX(rp.pin.rotation) } }
          // `true` boxes every pin; a Set boxes only those indices (mini board:
          // just the used pins, so a dense board's number boxes don't overlap).
          const boxAll = boxedPins === true
          const boxThis = boxAll || (boxedPins instanceof Set && boxedPins.has(i))
          const boxedActive = boxAll || boxedPins instanceof Set
          const fill = PAD_FILL[rp.pin.type] ?? PAD_FILL.other
          const sel = isSel({ type: 'pin', hi: rp.hi, pi: rp.pi })
          const shape = pinShapeOf(rp.pin)
          // Octagonal servo/DuPont header pads draw at a fixed physical 2.4mm — big
          // and close like the real thing — not the density-scaled generic pad size.
          const size = shape === 'octagonal' && connPxPerMm > 0 ? 2.4 * connPxPerMm : padSize
          const cx = px(rp.x)
          const cy = py(rp.y)
          const stroke = sel ? '#fff' : '#0008'
          const sw = sel ? 3 : 1
          let pad: JSX.Element
          if (shape === 'round') {
            pad = <circle cx={cx} cy={cy} r={size / 2} fill={fill} stroke={stroke} strokeWidth={sw} />
          } else if (shape === 'castellated') {
            pad = castellatedPad(cx, cy, size, rp.x, rp.pin.type === 'gnd', stroke, sw, rp.pin.rotation)
          } else if (shape === 'header') {
            // Through-hole header pad: copper annular ring; the drill scales with the
            // pad (proportional, not a fixed subtraction that inverts when small).
            pad = (
              <>
                <circle cx={cx} cy={cy} r={size / 2} fill="#c79a4e" stroke={stroke} strokeWidth={sw} />
                <circle cx={cx} cy={cy} r={size * 0.26} fill="var(--bc-mat, #0c0f12)" />
              </>
            )
          } else if (shape === 'octagonal') {
            pad = octagonalPad(cx, cy, size, fill, stroke, sw)
          } else if (shape === 'pogo') {
            // A sprung contact, not copper: a bright core in a barrel ring, so it
            // reads as something that PRESSES on a pad rather than being one.
            pad = (
              <>
                <circle cx={cx} cy={cy} r={size / 2} fill="none" stroke="#9aa4b0" strokeWidth={Math.max(1, size * 0.14)} />
                <circle cx={cx} cy={cy} r={size * 0.26} fill="#e2e7ec" stroke={stroke} strokeWidth={sw * 0.6} />
              </>
            )
          } else if (shape === 'smd') {
            // Solid rectangular copper, no drill — and slightly taller than wide
            // so it reads as a surface pad rather than a square through-hole one.
            pad = (
              <rect
                x={cx - size * 0.42}
                y={cy - size * 0.5}
                width={size * 0.84}
                height={size}
                rx={1.5}
                fill={fill}
                stroke={stroke}
                strokeWidth={sw}
              />
            )
          } else {
            pad = (
              <>
                <rect x={cx - size / 2} y={cy - size / 2} width={size} height={size} rx={2} fill={fill} stroke={stroke} strokeWidth={sw} />
                <circle cx={cx} cy={cy} r={size * 0.19} fill="var(--bc-mat, #0c0f12)" />
              </>
            )
          }
          const text = `${rp.pin.number != null ? `${rp.pin.number} ` : ''}${rp.pin.label || rp.pin.name}`
          // Node-graph style: grey label pushed OUTWARD from the pin's edge, turned
          // 90° on the top/bottom edges so dense rows don't collide.
          // An inner header row (#1436) is labelled INWARD, from just past its
          // own pad, as though the board's edge ran along the header: `lbox` is
          // that edge. It shows while the pointer is over the header.
          const innerEdge = innerRow[i]
          const inward = innerEdge ? OPPOSITE_EDGE[innerEdge] : null
          const lbox: Box = inward ? innerLabelBox(box, inward, cx, cy, size * 0.9) : box
          const lrot = inward ? edgeRotation(inward) : rp.pin.rotation
          const ll = pinLabelLayout(cx, cy, lrot, rp.x, rp.y, size, lbox)
          const bdir = inward ?? pinOutwardDir(lrot, rp.x, rp.y)
          // Counter-scale the annotation, pivoted at the board EDGE, so the number
          // box + label stay edge-anchored at a constant on-screen size on a scaled
          // placed part (matching the main board). No-op at scale 1.
          //
          // This used to apply to the BOXED annotation only, so a placed part's silk
          // label kept its body's scale — the same 2.54mm header set in 2.7× the type
          // on a 51mm part as on a 19mm one, which is half of #778. The capability
          // chips already counter-scale themselves (see `capabilityChips`), so they
          // are left to do it and are not wrapped here.
          const epx = bdir === 'left' ? lbox.x : bdir === 'right' ? lbox.x + lbox.w : cx
          const epy = bdir === 'top' ? lbox.y : bdir === 'bottom' ? lbox.y + lbox.h : cy
          const counterTf =
            bodyScale !== 1
              ? `translate(${epx} ${epy}) scale(${1 / bodyScale}) translate(${-epx} ${-epy})`
              : undefined
          // Shrink the annotation (number box + label + chips) about the board edge
          // when THIS edge's labels are tight, so a dense row stays legible (no-op at
          // scale 1).
          const labelScale = labelScales[innerEdge ?? bdir]
          const densityTf =
            labelScale !== 1
              ? `translate(${epx} ${epy}) scale(${labelScale}) translate(${-epx} ${-epy})`
              : undefined
          // Manual label placement (#…): shift the whole annotation by the pin's
          // saved labelOffset (a fraction of the board box).
          const lo = rp.pin.labelOffset
          const labelShift = lo ? `translate(${lo.x * box.w} ${lo.y * box.h})` : undefined
          const labelGroupTf = [densityTf, labelShift].filter(Boolean).join(' ') || undefined
          // The text drawn between the pin name and the capability badges: the
          // GP<gpio> while hovering, and the code variable when one is set — BOTH,
          // in that order.
          //
          // They used to share the slot with a `??`, so a pin your code used lost
          // its GPIO number exactly when you hovered to look it up — the variable
          // displaced the very thing you were hovering to read.
          //
          // `capabilityChips` is given the same string, so a longer one pushes the
          // badges outward instead of colliding with them.
          const isHovered = capsPins === 'all' || !!capsPins?.has(i)
          const gpioText = isHovered && rp.pin.gpio != null ? `GP${rp.pin.gpio}` : undefined
          const varText = pinVariables?.get(i)?.variable
          const pinVar = [gpioText, varText].filter(Boolean).join('  ') || undefined
          const focused = !!focusedPins?.has(i)
          const dimmed = !focused && !!focusedPins?.size && pinVariables?.has(i)
          const clickable = !!onPinClick && !!pinVariables?.has(i)
          return (
            <g
              key={`p${i}`}
              data-inner-zone={innerBands.length > 0 && (innerRow[i] || innerPartner.has(i)) ? zoneKey : undefined}
              className={focused ? 'pcv__pin--focus' : dimmed ? 'pcv__pin--dim' : undefined}
              onClick={clickable ? () => onPinClick?.(i) : undefined}
              style={clickable ? { cursor: 'pointer' } : undefined}
            >
              {/* Mask the pad (not its label) so the through-hole shows the real
                  background, not a painted dot (#171). */}
              {!labelsOnly && (hasCuts ? <g mask={`url(#${maskId})`}>{pad}</g> : pad)}
              {!labelsOnly && focused && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={size * 0.95}
                  className="pcv__focus-ring"
                  stroke={pinVariables?.get(i)?.color ?? '#f5b942'}
                />
              )}
              {!labelsOnly && clickable && (
                <circle cx={cx} cy={cy} r={size * 0.8} fill="transparent" className="pcv__pin-hit" />
              )}
              {!bodyOnly && !pinLabelHidden(part, rp.pin) && (
              <g
                transform={labelGroupTf}
                className={innerEdge ? 'pcv__inner-label' : undefined}
                data-inner-show={innerEdge ? zoneKey : undefined}
              >
              {boxThis ? (
                <g transform={counterTf}>
                  {boxedPinLabel(
                    lbox,
                    cx,
                    cy,
                    bdir,
                    String(rp.pin.number ?? rp.pin.gpio ?? ''),
                    rp.pin.label || rp.pin.name,
                    pinVar,
                    pinVariables?.get(i)?.color ?? '#cfd6dd',
                    textRot
                  )}
                </g>
              ) : boxedActive ? null : (
                text && (
                  <g transform={counterTf}>
                    <text
                      x={ll.lx}
                      y={ll.ly}
                      className="pcv__pin-label"
                      textAnchor={ll.anchor}
                      transform={pinLabelTransform(ll.lx, ll.ly, ll.rotate)}
                    >
                      {text}
                    </text>
                  </g>
                )
              )}
              {/* Capability chips (breadboard hover) — box-relative like the labels
                  so they always clear the number box + label; fade in from the board
                  centre outward, dimming when another pin is hovered. */}
              {(capsPins === 'all' || !!capsPins?.has(i)) &&
                (rp.pin.capabilities?.length ?? 0) > 0 &&
                (() => {
                  const cf = capabilityChips(
                    lbox,
                    cx,
                    cy,
                    bdir,
                    rp.pin.label || rp.pin.name,
                    rp.pin.capabilities,
                    rp.pin.signals,
                    boxThis ? pinVar : undefined,
                    rp.pin.buses,
                    bodyScale
                  )
                  if (!cf) return null
                  const delay = Math.round(
                    (Math.hypot(cx - (box.x + box.w / 2), cy - (box.y + box.h / 2)) /
                      Math.max(1, 0.5 * Math.hypot(box.w, box.h))) *
                      150
                  )
                  const dim = capsHoverPin != null && capsHoverPin !== i
                  return (
                    <g className="pcv__caps-hover" style={{ animationDelay: `${delay}ms` }}>
                      <g style={{ opacity: dim ? 0.4 : 1, transition: 'opacity 120ms ease-out' }}>{cf}</g>
                    </g>
                  )
                })()}
              </g>
              )}
            </g>
          )
        })}

      {/* Layer 4a: legacy feature chips (read-only; migrated to shapes on edit) */}
      {!labelsOnly && visible.components &&
        features.map((f, i) => (
          <g key={`f${i}`} style={{ pointerEvents: 'none' }}>
            <rect x={px(f.x)} y={py(f.y)} width={f.w * box.w} height={f.h * box.h} rx={3} fill="#1c2227" stroke="#0006" />
            <text
              x={px(f.x) + (f.w * box.w) / 2}
              y={py(f.y) + (f.h * box.h) / 2}
              className="pcv__feat-label"
              transform={uprightRotate(px(f.x) + (f.w * box.w) / 2, py(f.y) + (f.h * box.h) / 2)}
            >
              {f.label}
            </text>
          </g>
        ))}

      {/* Layer 4b/4c: shapes + text labels in one unified z-order (so they stack). */}
      {!labelsOnly && visible.components &&
        orderedComponents(part).map((c) => {
          if (!faces(c.kind === 'label' ? labels[c.index] : shapes[c.index])) return null
          if (c.kind === 'label') {
            const i = c.index
            const l = labels[i]
            return (
              <g key={`l${i}`}>
                {styledText({
                  text: l.text,
                  cx: px(l.x),
                  cy: py(l.y),
                  fontSize: l.fontSize ?? 12,
                  bold: l.bold,
                  italic: l.italic,
                  underline: l.underline,
                  align: l.align,
                  fill: isSel({ type: 'label', index: i }) ? '#fff' : (l.color ?? 'var(--text, #e9edf1)'),
                  baseWeight: 600,
                  transform: uprightRotate(px(l.x), py(l.y), l.rotation ?? 0)
                })}
              </g>
            )
          }
          const i = c.index
          const s = shapes[i]
          const sel = isSel({ type: 'shape', index: i }) || selection?.type === 'shape-vertex'
          const fill = s.fill ?? DEFAULT_SHAPE_FILL
          const stroke = sel && isSel({ type: 'shape', index: i }) ? '#4ea1ff' : (s.stroke ?? DEFAULT_SHAPE_STROKE)
          const sw = (s.strokeWidth ?? DEFAULT_SHAPE_STROKE_WIDTH) + (isSel({ type: 'shape', index: i }) ? 1.5 : 0)
          let el: JSX.Element
          let lcx: number
          let lcy: number
          let labelW: number
          if (s.kind === 'circle') {
            const r = (s.r ?? 0.08) * box.w
            el = <circle cx={px(s.x)} cy={py(s.y)} r={r} fill={fill} stroke={stroke} strokeWidth={sw} />
            lcx = px(s.x)
            lcy = py(s.y)
            labelW = 2 * r
          } else if (s.kind === 'polygon') {
            const pts = s.points ?? []
            el = <polygon points={pts.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')} fill={fill} stroke={stroke} strokeWidth={sw} />
            const xs = pts.map((p) => px(p.x))
            lcx = pts.length ? px(pts.reduce((a, p) => a + p.x, 0) / pts.length) : px(s.x)
            lcy = pts.length ? py(pts.reduce((a, p) => a + p.y, 0) / pts.length) : py(s.y)
            labelW = xs.length ? Math.max(...xs) - Math.min(...xs) : 80
          } else {
            const w = (s.w ?? 0.2) * box.w
            const h = (s.h ?? 0.15) * box.h
            el = <rect x={px(s.x)} y={py(s.y)} width={w} height={h} rx={s.cornerRadius ?? 3} fill={fill} stroke={stroke} strokeWidth={sw} />
            lcx = px(s.x) + w / 2
            lcy = py(s.y) + h / 2
            labelW = w
          }
          const rot = s.rotation ?? 0
          return (
            <g key={`s${i}`} transform={rot ? `rotate(${rot} ${lcx} ${lcy})` : undefined}>
              {el}
              {s.label &&
                styledText({
                  text: s.label,
                  cx: lcx,
                  cy: lcy,
                  fontSize: s.labelFontSize ?? 10,
                  bold: s.labelBold,
                  italic: s.labelItalic,
                  underline: s.labelUnderline,
                  align: s.labelAlign,
                  wrapWidth: s.labelWrap ? labelW : undefined,
                  fill: s.labelColor ?? '#cfd6dd',
                  transform: uprightRotate(lcx, lcy)
                })}
            </g>
          )
        })}

      {/* Layer 4d: on-board push-buttons (#130) — a tactile-switch glyph + silk label. */}
      {!labelsOnly && visible.components &&
        buttons.map((b, i) => {
          if (!faces(b)) return null
          const cx = px(b.x)
          const cy = py(b.y)
          return (
            <g key={`btn${i}`}>
              {partButtonGlyph(cx, cy, PART_BUTTON_SIZE, isSel({ type: 'button', index: i }))}
            </g>
          )
        })}

      {/* Layer 4e: onboard indicator LEDs (single / RGB) — a glowing glyph + a
          "LED · GP25" / "RGB · GP18 GP19 GP20" silk label. */}
      {!labelsOnly && visible.components &&
        onboardLeds.map((led, i) => {
          if (!faces(led)) return null
          const cx = px(led.x)
          const cy = py(led.y)
          const sel = isSel({ type: 'led', index: i })
          return (
            <g key={`led${i}`}>
              {onboardLedGlyph(
                cx,
                cy,
                led,
                sel,
                connPxPerMm,
                isPowerLed(led) ? powerLedState(supplyV, part.electrical) : 'unknown'
              )}
            </g>
          )
        })}

      {/* Layer 4f: connectors (QWIIC / STEMMA QT / JST) — a JST housing + label. */}
      {!labelsOnly && visible.components &&
        connectors.map((conn, i) => {
          if (!faces(conn)) return null
          const cx = px(conn.x)
          const cy = py(conn.y)
          const sel = isSel({ type: 'connector', index: i })
          return (
            // Turn the connector (body, pins + label) about its centre when it has
            // a body rotation — mirrors the Part Editor (PartCanvas).
            <g key={`conn${i}`}>
              {/* Only the HOUSING turns. Labels sit outside this transform, at
                  resolved positions that already account for the rotation. */}
              <g transform={conn.rotation ? `rotate(${conn.rotation} ${cx} ${cy})` : undefined}>
                {connectorGlyph(cx, cy, conn, sel, connPxPerMm)}
              </g>
              {!labelsOnly && capsPins === 'all' && connectorContactLabels(part, conn, box, `c${i}`, labelLayout.contacts[i], textRot)}
            </g>
          )
        })}

      {/* Layer 5: the component names, over every glyph so none of them is cut
          off by a neighbour. `partLabelLayout` has kept them clear of the pins. */}
      {!labelsOnly && visible.components && (
        <g className="pcv__names" style={{ pointerEvents: 'none' }}>
          {connectors.map((c, i) => placedLabel(`conn${i}`, isSel({ type: 'connector', index: i }), c.labelRotation))}
          {onboardLeds.map((l, i) => placedLabel(`led${i}`, isSel({ type: 'led', index: i }), l.labelRotation))}
          {buttons.map((_, i) => placedLabel(`btn${i}`, isSel({ type: 'button', index: i })))}
        </g>
      )}
    </g>
  )
}
