/**
 * A 3-D BOARD FROM THE 2-D DRAWING.
 *
 * Turns a part's drawing into a simple solid model: the board's outline and
 * corners at its real thickness, mounting holes that go right through, copper
 * pads where the pins are, and a body for each socket, header, button, LED and
 * drawn component. The part's photo goes on the top face when there is one.
 *
 * The result is one COLLADA (`.dae`) file: a format Build already loads, that
 * keeps the colours and the photo in the file, and that other robot tools read.
 *
 * ## The frame
 *
 * Snakie's part convention: millimetres, Z up, the board centred on X/Y with
 * its underside on z = 0. The drawing's y grows DOWN the page, so it is flipped
 * here. The file states its unit as a millimetre, so it loads in metres and
 * needs no scale in the URDF.
 *
 * Each colour is its own mesh. That matters for the board itself: Build finds
 * holes to snap to by looking at one mesh's flat face, so the mounting holes
 * are found on the bare board without every pin pad showing up as a hole too.
 *
 * Pure apart from three's triangulator: no DOM and no WebGL, so it unit-tests.
 */
import { Color, ShapeUtils, Vector2, Vector3, SRGBColorSpace } from 'three'
import {
  cornerRadiusFraction,
  itemHidden,
  itemSide,
  padPassesThrough,
  type PartConnector,
  type PartDefinition,
  type PartItemFlags
} from '../../../shared/part'
import { boardThicknessMm } from '../../../shared/basic-model'
import {
  DEFAULT_SHAPE_FILL,
  connectorDims,
  housedGroupConnectors,
  pinShapeOf,
  resolvedPins
} from './part-editor.util'
import { connectorStyle } from './part-body'

type P2 = [number, number]

/** One colour's worth of triangles. Three corners each, millimetres. */
export interface BoardLayer {
  name: string
  /** `#rrggbb`, or ignored when the layer carries the photo. */
  color: string
  /** Flat x,y,z per corner, three corners per triangle. */
  positions: number[]
  /** Flat u,v per corner. Only the photo layer has them. */
  uvs?: number[]
}

const GOLD = '#d4af37'
const HOLE = '#14171a'
const PLASTIC = '#1c1f24'
const STEEL = '#b9bec4'
/** How far flat copper stands off the board: enough not to flicker against it. */
const COPPER = 0.08
/** The corner a board gets when its drawing doesn't say. */
const DEFAULT_CORNER_MM = 1

/** Socket heights off the board, mm, by kind (JST by family). */
const CONNECTOR_HEIGHT_MM: Record<string, number> = {
  qwiic: 2.9,
  grove: 8,
  terminal: 10,
  dupont: 2.5,
  // SUR is a low-profile family. An estimate: JST's page gives no height.
  sur: 1.4,
  sh: 2.9,
  gh: 4.1,
  zh: 4.5,
  ph: 6,
  xh: 7,
  vh: 9.5
}
/** Overall height of a standard 0.1" header pin above the board. */
const HEADER_PIN_TOP_MM = 8.5

const TAU = Math.PI * 2

function circle(cx: number, cy: number, r: number, n: number): P2[] {
  return Array.from({ length: n }, (_, i): P2 => {
    const a = (i / n) * TAU
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
  })
}

/** A `w` × `d` rectangle about (cx, cy), turned `deg` CLOCKWISE as the drawing is. */
function rect(cx: number, cy: number, w: number, d: number, deg = 0): P2[] {
  const a = (-deg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const corners: P2[] = [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2]
  ]
  return corners.map(([x, y]): P2 => [cx + x * c - y * s, cy + x * s + y * c])
}

function roundedRect(w: number, h: number, r: number): P2[] {
  const rr = Math.min(Math.max(0, r), w / 2, h / 2)
  if (rr < 0.01) return rect(0, 0, w, h)
  const out: P2[] = []
  const steps = 8
  const centres: [number, number, number][] = [
    [w / 2 - rr, -h / 2 + rr, -90],
    [w / 2 - rr, h / 2 - rr, 0],
    [-w / 2 + rr, h / 2 - rr, 90],
    [-w / 2 + rr, -h / 2 + rr, 180]
  ]
  for (const [x, y, from] of centres) {
    for (let i = 0; i <= steps; i++) {
      const a = ((from + (90 * i) / steps) * Math.PI) / 180
      out.push([x + rr * Math.cos(a), y + rr * Math.sin(a)])
    }
  }
  return tidyLoop(out)
}

function area(poly: P2[]): number {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % poly.length]
    a += x1 * y2 - x2 * y1
  }
  return a / 2
}

/** Drop repeated corners (a drawn outline often closes on itself) and run anticlockwise. */
function tidyLoop(poly: P2[]): P2[] {
  const out: P2[] = []
  for (const p of poly) {
    const q = out[out.length - 1]
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) out.push(p)
  }
  while (
    out.length > 1 &&
    Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-4
  )
    out.pop()
  return area(out) < 0 ? out.reverse() : out
}

function inside([x, y]: P2, poly: P2[]): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** Distance from a point to the nearest edge of a loop. */
function edgeDistance([x, y]: P2, poly: P2[]): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i]
    const [bx, by] = poly[(i + 1) % poly.length]
    const dx = bx - ax
    const dy = by - ay
    const l2 = dx * dx + dy * dy || 1
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2))
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy))
  }
  return best
}

/** The board's outline in mm, centred, anticlockwise. */
export function boardOutline(part: PartDefinition): P2[] {
  const { width: w, height: h } = part.dimensions ?? { width: 20, height: 20 }
  if (part.shape?.kind === 'polygon' && (part.polygon?.length ?? 0) >= 3) {
    const poly = tidyLoop(part.polygon!.map((p): P2 => [(p.x - 0.5) * w, (0.5 - p.y) * h]))
    if (poly.length >= 3 && Math.abs(area(poly)) > 0.01) return poly
  }
  const frac = cornerRadiusFraction(part.shape, part.dimensions)
  return roundedRect(w, h, frac != null ? frac * Math.min(w, h) : DEFAULT_CORNER_MM)
}

/** The mounting holes that can be drilled: fully on the board and clear of each
 *  other. One that runs off the edge would leave the board with no solid shape. */
export function boardHoles(part: PartDefinition, outline: P2[]): { c: P2; r: number }[] {
  const { width: w, height: h } = part.dimensions ?? { width: 20, height: 20 }
  const out: { c: P2; r: number }[] = []
  for (const m of part.mountingHoles ?? []) {
    if (itemHidden(part.groups, m)) continue
    const r = m.diameter // stored as a radius: see MountingHole
    const c: P2 = [(m.x - 0.5) * w, (0.5 - m.y) * h]
    if (!(r > 0) || !inside(c, outline) || edgeDistance(c, outline) < r + 0.05) continue
    if (out.some((o) => Math.hypot(o.c[0] - c[0], o.c[1] - c[1]) < o.r + r + 0.05)) continue
    out.push({ c, r })
  }
  return out
}

/** `#rrggbb` for any CSS colour, or `null` for one that paints nothing. */
function hex(css: string | undefined, fallback: string): string | null {
  const v = (css ?? '').trim() || fallback
  if (/^(none|transparent)$/i.test(v) || /^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/i.test(v)) return null
  if (/^(rgba|hsla)\(.*,\s*0(?:\.0+)?\s*\)$/i.test(v)) return null
  // three reads neither 4- nor 8-digit hex: drop the alpha.
  const m = /^#(?:([0-9a-f]{3})[0-9a-f]|([0-9a-f]{6})[0-9a-f]{2})$/i.exec(v)
  const opaque = m ? `#${m[1] ?? m[2]}` : v
  if (!/^(#[0-9a-f]{3}|#[0-9a-f]{6}|(rgb|hsl)a?\(.*\)|[a-z]+)$/i.test(opaque)) return fallback
  return `#${new Color(opaque).getHexString(SRGBColorSpace)}`
}

/** Collects triangles by colour. */
class Builder {
  readonly layers = new Map<string, BoardLayer>()

  layer(name: string, color: string): BoardLayer {
    const key = `${name}|${color}`
    let l = this.layers.get(key)
    if (!l) this.layers.set(key, (l = { name, color, positions: [] }))
    return l
  }

  /** A flat face at height `z`, facing up or down, with holes. */
  cap(l: BoardLayer, loop: P2[], holes: P2[][], z: number, up: boolean): void {
    const v = (p: P2): Vector2 => new Vector2(p[0], p[1])
    const all = [...loop, ...holes.flat()]
    for (const [a, b, c] of ShapeUtils.triangulateShape(loop.map(v), holes.map((h) => h.map(v)))) {
      const [pa, pb, pc] = [all[a], all[b], all[c]]
      const ccw = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pc[0] - pa[0]) * (pb[1] - pa[1]) > 0
      for (const p of ccw === up ? [pa, pb, pc] : [pa, pc, pb]) l.positions.push(p[0], p[1], z)
    }
  }

  /** The side of a loop from `z0` up to `z1`. `inward` for the wall of a hole. */
  wall(l: BoardLayer, loop: P2[], z0: number, z1: number, inward = false): void {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[inward ? (i + 1) % loop.length : i]
      const q = loop[inward ? i : (i + 1) % loop.length]
      l.positions.push(p[0], p[1], z0, q[0], q[1], z0, q[0], q[1], z1)
      l.positions.push(p[0], p[1], z0, q[0], q[1], z1, p[0], p[1], z1)
    }
  }

  /** A closed solid: the loop pulled up from `z0` to `z1`. */
  solid(name: string, color: string, loop: P2[], z0: number, z1: number): void {
    const tidy = tidyLoop(loop)
    if (tidy.length < 3) return
    const l = this.layer(name, color)
    const [lo, hi] = z0 < z1 ? [z0, z1] : [z1, z0]
    this.cap(l, tidy, [], lo, false)
    this.cap(l, tidy, [], hi, true)
    this.wall(l, tidy, lo, hi)
  }
}

/** How tall a drawn component most likely is, from its label. */
function componentHeight(label: string | undefined, cover: number): number {
  // Something drawn over most of the board is artwork, not a component.
  if (cover > 0.5) return COPPER
  const t = label ?? ''
  if (/usb/i.test(t)) return 3.2
  if (/wroom|wrover|wifi|wi-fi|module/i.test(t)) return 3
  if (/relay/i.test(t)) return 15
  return 1.2
}

/**
 * The board as coloured triangles. `photo` says a photo will be laid over the
 * top face, which then goes in a `photo` layer of its own with u,v running
 * left to right and bottom to top across the whole board.
 */
export function boardLayers(part: PartDefinition, opts: { photo?: boolean } = {}): BoardLayer[] {
  const { width: w, height: h } = part.dimensions ?? { width: 20, height: 20 }
  const t = boardThicknessMm(part)
  const b = new Builder()
  const shown = (i: PartItemFlags): boolean => !itemHidden(part.groups, i)
  const at = (p: { x: number; y: number }): P2 => [(p.x - 0.5) * w, (0.5 - p.y) * h]
  /** Heights for something `z0`..`z1` proud of the face it is on. */
  const face = (i: PartItemFlags, z0: number, z1: number): [number, number] =>
    itemSide(i) === 'rear' ? [-z1, -z0] : [t + z0, t + z1]

  // --- the board ------------------------------------------------------------
  const outline = boardOutline(part)
  const drilled = boardHoles(part, outline)
  const holes = drilled.map((o) => circle(o.c[0], o.c[1], o.r, 32))
  const pcb = b.layer('board', hex(part.pcbColor, '#0f5a2e') ?? '#0f5a2e')
  const top = opts.photo ? b.layer('photo', '#ffffff') : pcb
  b.cap(pcb, outline, holes, 0, false)
  b.cap(top, outline, holes, t, true)
  b.wall(pcb, outline, 0, t)
  for (const hole of holes) b.wall(pcb, hole, 0, t, true)
  if (opts.photo) {
    top.uvs = []
    for (let i = 0; i < top.positions.length; i += 3)
      top.uvs.push(top.positions[i] / w + 0.5, top.positions[i + 1] / h + 0.5)
  }

  // --- pins -----------------------------------------------------------------
  const housed = housedGroupConnectors(part)
  const upright = new Set(
    housed.filter((g) => g.conn.kind === 'dupont').flatMap((g) => g.conn.pins)
  )
  const gold = b.layer('copper', GOLD)
  const dark = b.layer('pin holes', HOLE)
  const headerPin = (c: P2, side: PartItemFlags): void => {
    b.solid('header', PLASTIC, rect(c[0], c[1], 2.54, 2.54), ...face(side, 0, 2.5))
    b.solid('copper', GOLD, rect(c[0], c[1], 0.64, 0.64), ...face(side, 2.5, HEADER_PIN_TOP_MM))
  }
  for (const { pin, x, y } of resolvedPins(part)) {
    if (!shown(pin)) continue
    const c = at({ x, y })
    const shape = pinShapeOf(pin)
    if (upright.has(pin) || shape === 'octagonal') {
      headerPin(c, pin)
      continue
    }
    if (shape === 'castellated') {
      // Plated right round the edge: copper on both faces and down the side.
      const x0 = Math.max(-w / 2 - 0.02, c[0] - 0.8)
      const x1 = Math.min(w / 2 + 0.02, c[0] + 0.8)
      const y0 = Math.max(-h / 2 - 0.02, c[1] - 0.8)
      const y1 = Math.min(h / 2 + 0.02, c[1] + 0.8)
      if (x1 > x0 && y1 > y0)
        b.solid('copper', GOLD, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], -COPPER, t + COPPER)
      continue
    }
    if (!padPassesThrough(shape)) {
      const pad = shape === 'smd' ? rect(c[0], c[1], 1.5, 1.5) : circle(c[0], c[1], 0.8, 16)
      b.solid('copper', GOLD, pad, ...face(pin, 0, COPPER))
      continue
    }
    // A through pin is copper with a hole on BOTH faces. The hole is a dark
    // disc: a real one would make every pin somewhere Build snaps a part to.
    const ring = shape === 'square' ? rect(c[0], c[1], 1.7, 1.7) : circle(c[0], c[1], 0.9, 16)
    const bore = circle(c[0], c[1], 0.5, 12)
    b.cap(gold, ring, [bore], t + COPPER, true)
    b.cap(gold, ring, [bore], -COPPER, false)
    b.cap(dark, bore, [], t + COPPER, true)
    b.cap(dark, bore, [], -COPPER, false)
  }

  // --- sockets and headers --------------------------------------------------
  const socket = (conn: PartConnector): void => {
    const n = Math.max(2, conn.pins.length || 4)
    const dims = connectorDims(conn)
    const cw = (n - 1) * dims.pitch + 2 * dims.sideMargin
    const c = at(conn)
    const deg = conn.rotation ?? 0
    const style = connectorStyle(conn.kind, conn.variant)
    const height =
      CONNECTOR_HEIGHT_MM[conn.kind === 'jst' ? (conn.variant ?? 'ph') : conn.kind] ?? 5
    b.solid(conn.kind, style.shell, rect(c[0], c[1], cw, dims.depthMm, deg), ...face(conn, 0, height))
    const a = (-deg * Math.PI) / 180
    for (let i = 0; i < n; i++) {
      const dx = (i - (n - 1) / 2) * dims.pitch
      const p: P2 = [c[0] + dx * Math.cos(a), c[1] + dx * Math.sin(a)]
      if (conn.kind === 'dupont')
        b.solid('copper', GOLD, rect(p[0], p[1], 0.64, 0.64), ...face(conn, height, HEADER_PIN_TOP_MM))
      else if (conn.kind === 'terminal')
        b.solid('screws', STEEL, circle(p[0], p[1], 1.5, 16), ...face(conn, height, height + COPPER))
      else
        b.solid(
          'copper',
          GOLD,
          rect(p[0], p[1], dims.pitch * 0.4, dims.depthMm * 0.6, deg),
          ...face(conn, height, height + COPPER)
        )
    }
  }
  for (const conn of part.connectors ?? []) if (shown(conn)) socket(conn)
  for (const { gid, conn } of housed) {
    if (conn.kind === 'dupont' || !conn.pins.some(shown)) continue
    const group = part.groups?.find((g) => g.id === gid)
    if (!group?.hidden) socket({ ...conn, side: conn.pins[0].side })
  }

  // --- drawn components -----------------------------------------------------
  for (const s of part.shapes ?? []) {
    // A see-through shape lets the board photo show in 2-D. One that says it is
    // a USB socket still stands up off the board here.
    const color = hex(s.fill, DEFAULT_SHAPE_FILL) ?? (/usb/i.test(s.label ?? '') ? STEEL : null)
    if (!shown(s) || !color) continue
    let loop: P2[]
    if (s.kind === 'circle') {
      const c = at(s)
      loop = circle(c[0], c[1], (s.r ?? 0.08) * w, 32)
    } else if (s.kind === 'polygon') {
      loop = (s.points ?? []).map(at)
      const deg = s.rotation ?? 0
      if (deg && loop.length) {
        const mx = loop.reduce((n, p) => n + p[0], 0) / loop.length
        const my = loop.reduce((n, p) => n + p[1], 0) / loop.length
        const a = (-deg * Math.PI) / 180
        loop = loop.map(([x, y]): P2 => [
          mx + (x - mx) * Math.cos(a) - (y - my) * Math.sin(a),
          my + (x - mx) * Math.sin(a) + (y - my) * Math.cos(a)
        ])
      }
    } else {
      const sw = s.w ?? 0.2
      const sh = s.h ?? 0.15
      const c = at({ x: s.x + sw / 2, y: s.y + sh / 2 })
      loop = rect(c[0], c[1], sw * w, sh * h, s.rotation)
    }
    if (loop.length < 3) continue
    b.solid('component', color, loop, ...face(s, 0, componentHeight(s.label, Math.abs(area(loop)) / (w * h))))
  }
  for (const f of part.features ?? []) {
    const c = at({ x: f.x + f.w / 2, y: f.y + f.h / 2 })
    const height = f.kind === 'usb' ? 3.2 : f.kind === 'wifi' ? 2.4 : f.kind === 'led' ? 0.8 : 1
    b.solid('component', f.kind === 'usb' || f.kind === 'wifi' ? STEEL : PLASTIC, rect(c[0], c[1], f.w * w, f.h * h), t, t + height)
  }
  for (const btn of part.buttons ?? []) {
    if (!shown(btn)) continue
    const c = at(btn)
    b.solid('button', STEEL, rect(c[0], c[1], 3, 3), ...face(btn, 0, 1.4))
    b.solid('button cap', PLASTIC, circle(c[0], c[1], 0.8, 16), ...face(btn, 1.4, 2))
  }
  for (const led of part.onboardLeds ?? []) {
    if (!shown(led)) continue
    const c = at(led)
    const size = led.sizeMm && led.sizeMm > 0 ? led.sizeMm : 1.6
    const color = led.kind === 'single' || led.kind === 'power' ? hex(led.color, '#4caf50') : '#f4f4f0'
    b.solid('led', color ?? '#4caf50', rect(c[0], c[1], size, size), ...face(led, 0, Math.min(size, 5) * 0.6))
  }

  return [...b.layers.values()].filter((l) => l.positions.length > 0)
}

const num = (n: number, dp: number): string => {
  const v = Number(n.toFixed(dp))
  return (v === 0 ? 0 : v).toString()
}

const xml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** One layer's `<geometry>`: flat-shaded, with repeated corners stored once. */
function geometryXml(id: string, l: BoardLayer): string {
  const seen = new Map<string, number>()
  const pos: string[] = []
  const nor: string[] = []
  const uv: string[] = []
  const index: number[] = []
  const p = l.positions
  for (let i = 0; i < p.length; i += 9) {
    const u = [p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]]
    const v = [p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]]
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const len = Math.hypot(n[0], n[1], n[2])
    if (len < 1e-9) continue
    const ns = n.map((k) => num(k / len, 3)).join(' ')
    for (let k = 0; k < 3; k++) {
      const at = i + k * 3
      const ps = `${num(p[at], 4)} ${num(p[at + 1], 4)} ${num(p[at + 2], 4)}`
      const ts = l.uvs ? `${num(l.uvs[(at / 3) * 2], 5)} ${num(l.uvs[(at / 3) * 2 + 1], 5)}` : ''
      const key = `${ps}|${ns}|${ts}`
      let j = seen.get(key)
      if (j === undefined) {
        seen.set(key, (j = pos.length))
        pos.push(ps)
        nor.push(ns)
        if (l.uvs) uv.push(ts)
      }
      index.push(j)
    }
  }
  const source = (name: string, rows: string[], params: string[]): string =>
    `<source id="${id}-${name}"><float_array id="${id}-${name}-a" count="${rows.length * params.length}">${rows.join(' ')}</float_array>` +
    `<technique_common><accessor source="#${id}-${name}-a" count="${rows.length}" stride="${params.length}">` +
    params.map((q) => `<param name="${q}" type="float"/>`).join('') +
    `</accessor></technique_common></source>`
  return (
    `<geometry id="${id}" name="${xml(l.name)}"><mesh>` +
    source('p', pos, ['X', 'Y', 'Z']) +
    source('n', nor, ['X', 'Y', 'Z']) +
    (l.uvs ? source('t', uv, ['S', 'T']) : '') +
    `<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-p"/></vertices>` +
    `<triangles material="m" count="${index.length / 3}">` +
    `<input semantic="VERTEX" source="#${id}-v" offset="0"/>` +
    `<input semantic="NORMAL" source="#${id}-n" offset="0"/>` +
    (l.uvs ? `<input semantic="TEXCOORD" source="#${id}-t" offset="0" set="0"/>` : '') +
    `<p>${index.join(' ')}</p></triangles></mesh></geometry>`
  )
}

/**
 * The board as a `.dae` file. `photo` is the finished picture of the top face
 * (see `board-photo.ts`), as a data URL, so the file needs nothing beside it.
 */
export function boardDae(part: PartDefinition, photo?: string | null): string {
  const layers = boardLayers(part, { photo: !!photo })
  const effects = layers.map((l, i) => {
    const textured = !!photo && !!l.uvs
    const c = new Color(l.color).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace)
    const diffuse = textured
      ? `<texture texture="photo-sampler" texcoord="UV"/>`
      : `<color>${num(c.r, 4)} ${num(c.g, 4)} ${num(c.b, 4)} 1</color>`
    return (
      `<effect id="e${i}"><profile_COMMON>` +
      (textured
        ? `<newparam sid="photo-surface"><surface type="2D"><init_from>photo</init_from></surface></newparam>` +
          `<newparam sid="photo-sampler"><sampler2D><source>photo-surface</source></sampler2D></newparam>`
        : '') +
      `<technique sid="common"><lambert><diffuse>${diffuse}</diffuse></lambert></technique>` +
      `</profile_COMMON></effect>`
    )
  })
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">\n` +
    `<asset><contributor><authoring_tool>Snakie</authoring_tool></contributor>` +
    `<title>${xml(part.name || part.id)}</title>` +
    `<unit name="millimeter" meter="0.001"/><up_axis>Z_UP</up_axis></asset>\n` +
    (photo
      ? `<library_images><image id="photo" name="photo"><init_from>${xml(photo)}</init_from></image></library_images>\n`
      : '') +
    `<library_effects>${effects.join('\n')}</library_effects>\n` +
    `<library_materials>${layers.map((l, i) => `<material id="mat${i}" name="${xml(l.name)}"><instance_effect url="#e${i}"/></material>`).join('')}</library_materials>\n` +
    `<library_geometries>\n${layers.map((l, i) => geometryXml(`g${i}`, l)).join('\n')}\n</library_geometries>\n` +
    `<library_visual_scenes><visual_scene id="scene">` +
    layers
      .map(
        (l, i) =>
          `<node id="n${i}" name="${xml(l.name)}"><instance_geometry url="#g${i}"><bind_material><technique_common>` +
          `<instance_material symbol="m" target="#mat${i}">` +
          (l.uvs ? `<bind_vertex_input semantic="UV" input_semantic="TEXCOORD" input_set="0"/>` : '') +
          `</instance_material></technique_common></bind_material></instance_geometry></node>`
      )
      .join('') +
    `</visual_scene></library_visual_scenes>\n` +
    `<scene><instance_visual_scene url="#scene"/></scene>\n</COLLADA>\n`
  )
}

/**
 * The board as a binary STL in millimetres, for saving with the part: the one
 * model format the parts catalogue and other tools all read. No colours.
 */
export function boardStl(part: PartDefinition): Uint8Array {
  const p = boardLayers(part).flatMap((l) => l.positions)
  const count = p.length / 9
  const out = new Uint8Array(84 + count * 50)
  out.set(new TextEncoder().encode('Basic board made by Snakie'))
  const v = new DataView(out.buffer)
  v.setUint32(80, count, true)
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  for (let t = 0; t < count; t++) {
    a.fromArray(p, t * 9)
    b.fromArray(p, t * 9 + 3)
    c.fromArray(p, t * 9 + 6)
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    const nums = [n, a, b, c].flatMap((q) => q.toArray())
    nums.forEach((x, i) => v.setFloat32(84 + t * 50 + i * 4, x, true))
  }
  return out
}
