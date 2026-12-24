import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MutableRefObject,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent
} from 'react'
import { flushSync } from 'react-dom'
import { loadPin, savePin, shouldAutoHide, PIN_KEYS } from './pin-overlay'
import { isPhoneViewport } from '../hooks/useViewportSize'
import {
  connectionColor,
  connectionId,
  signalColor,
  type RobotConnection,
  type RobotDefinition,
  type RobotNet,
  type RobotPart,
  type RobotWaypoint
} from '../../../shared/robot'
import { isServoPart, servoBoardGpio, boundJoint, bindServoJoint } from './servo-bind'
import type { BoardDefinition } from '../../../shared/board'
import type { PartDefinition, PartLibraryWithParts } from '../../../preload/index.d'
import { findPart, type PartConnector, type PartPinBuses, type PartPinCapability, type PartPinSignals } from '../../../shared/part'
import { cablePlugGeometry, cableRole, conductorColour, connectorFit, housingPlugAngle } from './cable'
import { partSupplyVoltage } from '../../../shared/power-led'
import type { SmokeSite } from '../../../shared/erc'
import { BOARD_KEY, type HierarchyNode, type MassCoverage } from './hierarchy-tree'
import { HierarchyPanel, type RowWarning } from './HierarchyPanel'
import { useHierarchy } from './use-hierarchy'
import { useHierarchySelection } from './hierarchy-selection'
import { linkBaseName } from './sync-plan'
import { lerpView, prefersReducedMotion, VIEW_ANIM_MS } from './board-viewport'
import { boardBox, layoutPads, mcuSymbolLayout, padKey, padLabelPlacement, type PadPoint } from './board-layout'
import {
  partBodyBox,
  PartBody,
  pinOutwardDir,
  connectorSize,
  seatedConnectorSize,
  cablePlugStyle
} from './part-body'
import { cableRoute } from './cable-route'
import {
  serializeLiveSvg,
  exportSvgString,
  downloadBlob,
  stageBackground,
  inlineImageHrefs,
  type ExportFmt
} from './svg-export'
import { inlineFontCss } from './export-fonts'
import { bomMarkdown, pinoutMarkdown } from '../../../shared/robot-docs'
import {
  allConnectors,
  connectorEndpointIndices,
  pinPositions,
  resolvedPins,
  schematicSymbolLayout,
  type Box
} from './part-editor.util'
import { Board, BoardDefs } from './BoardGraph'
import { McuSymbol, PartSchematicSymbol } from './SchematicSymbols'
import { routeOrthogonal, toSvgPath, type RBox, type RSide, type RWire } from './ortho-router'
import {
  pinDropAction,
  pinHitIndex,
  pinInsertIndex,
  pinnedNoodle,
  pinnedOrtho,
  polylineMidpoint
} from './wire-pins'
import { PART_DRAG_MIME, decodePartDrag } from './part-drag'
import { classifyBusWire } from '../../../shared/bus-wires'
import { partSignature, mountSignature, signaturesMatch } from '../../../shared/footprint-signature'
import { voltageColour, formatVoltage } from '../../../shared/circuit-probe'
import { BoardMeter, type BoardMeterReading } from './BoardMeter'
import { useFloatPlacement } from './InstrumentWindow'
import { registerShareCapture } from '../lib/share-captures'
import { DOT_STROKE_SHARE, MAX_DOT_R, dotRadii } from '../lib/wiring-dots'
import { modKeys, redoKeys, withKeys } from '../lib/command-title'
import './WiringCanvas.css'

/** The pin NAME in an endpoint id (`board.3V3#54` → `3V3`, `sensor.VCC#0` → `VCC`). */
function endpointName(ep: string): string {
  const hash = ep.lastIndexOf('#')
  const head = hash >= 0 ? ep.slice(0, hash) : ep
  const dot = head.indexOf('.')
  return dot >= 0 ? head.slice(dot + 1) : head
}

/**
 * WIRING STAGE (#139 / #140) — the Board Viewer's Life-like & Schematic views.
 *
 * Lays the selected microcontroller + the project's placed parts onto one canvas
 * and lets you drag **noodle** (bezier) wires between any two pins — node-RED
 * style. Two render modes share ALL the wiring machinery:
 *   - **life-like** — the board's real PCB drawing (pads at their edge positions)
 *     and each part's footprint, every pad a connectable dot.
 *   - **schematic** — every component as a labelled block symbol with pin stubs.
 *
 * Pin identity is index-based (`"<key>.<pin>#<index>"`, the flattened header
 * order) so it is **identical in both modes** — toggling never breaks a wire.
 * Power wires are red, ground white (the mat is dark), signal wires take a
 * palette colour (or one you pick). Everything persists to `robot.yml` via
 * `onChange`, mirrored in the connections table beneath the canvas.
 */

export type WiringRenderMode = 'lifelike' | 'schematic'

const VIEW_W = 1180
const VIEW_H = 720

/**
 * The mat a wiring canvas is drawn on. `transparent` is for a picture that
 * goes on someone else's page: dark ink like the white mat, a faint grid on
 * screen, and no sheet or grid in the export.
 */
export type WiringMat = 'dark' | 'blueprint' | 'white' | 'transparent'

/** The choices the background picker offers, in order. */
export const WIRING_MAT_CHOICES: { mat: WiringMat; label: string }[] = [
  { mat: 'transparent', label: 'Transparent' },
  { mat: 'dark', label: 'Black blueprint' },
  { mat: 'blueprint', label: 'Blue blueprint' }
]

/** The breadboard "paper" grid pitch: the 2.54 mm (0.1") standard pin pitch. */
const GRID_PITCH_MM = 2.54

/** localStorage key for the snap-to-grid toggle. */
const SNAP_GRID_KEY = 'snakie.board.snapGrid'

/**
 * The WORLD-coordinate rectangle currently visible across the whole stage. The
 * SVG uses viewBox 1180×720 with `preserveAspectRatio=meet`, so the viewBox is
 * fitted + centred and leaves letterbox margins where user-space coords fall
 * outside [0,VIEW_W]×[0,VIEW_H] — this accounts for them so world-space layers
 * (grid, paper) fill the entire stage, not just the viewBox.
 */
function visibleWorldBounds(
  view: { tx: number; ty: number; scale: number },
  stageW: number,
  stageH: number,
  /** Extra world-unit overscan on every side — so the grid/paper fill past the
   *  viewport edges (and past an export's frame margin) with no bare band. */
  padWorld = 0
): { minX: number; maxX: number; minY: number; maxY: number } {
  const { tx, ty, scale } = view
  const fit = stageW > 0 && stageH > 0 ? Math.min(stageW / VIEW_W, stageH / VIEW_H) : 1
  const uW = fit > 0 ? stageW / fit : VIEW_W
  const uH = fit > 0 ? stageH / fit : VIEW_H
  const uMinX = (VIEW_W - uW) / 2
  const uMaxX = (VIEW_W + uW) / 2
  const uMinY = (VIEW_H - uH) / 2
  const uMaxY = (VIEW_H + uH) / 2
  return {
    minX: (uMinX - tx) / scale - padWorld,
    maxX: (uMaxX - tx) / scale + padWorld,
    minY: (uMinY - ty) / scale - padWorld,
    maxY: (uMaxY - ty) / scale + padWorld
  }
}

/** Overscan (world units) for the grid/paper so they fill past the viewport +
 *  any export frame margin — comfortably beyond the 24-unit export margin. */
const GRID_OVERSCAN = 90

interface WorldRect {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * The world rect the grid/paper should COVER: the visible area (overscanned)
 * UNION the placed content's bounds. The union means an EXPORT — which frames to
 * all parts regardless of the on-screen zoom — always has grid/paper to its
 * edges, even for parts currently scrolled off-screen. Off-screen coverage is
 * clipped by the viewport on screen, so it's free visually.
 */
function coverBounds(
  view: { tx: number; ty: number; scale: number },
  stageW: number,
  stageH: number,
  content: WorldRect | null
): WorldRect {
  const v = visibleWorldBounds(view, stageW, stageH, GRID_OVERSCAN)
  if (!content) return v
  return {
    minX: Math.min(v.minX, content.minX - GRID_OVERSCAN),
    minY: Math.min(v.minY, content.minY - GRID_OVERSCAN),
    maxX: Math.max(v.maxX, content.maxX + GRID_OVERSCAN),
    maxY: Math.max(v.maxY, content.maxY + GRID_OVERSCAN)
  }
}

/**
 * PROCEDURAL PAPER (blueprint mode): a whisper-subtle fractal-noise mottle drawn
 * INSIDE the pan/zoom content group so it pans + scales with the grid + parts,
 * like real paper. Generated with `feTurbulence` (no image asset) and tiled via
 * a `stitchTiles` pattern so the filter runs once on a small tile — cheap. The
 * grain is greyscale + alpha-solid; CSS (soft-light blend, low opacity, scoped
 * to blueprint) turns it into the faint light/dark undulation of drawing paper.
 */
function WiringPaper({
  view,
  stageW,
  stageH,
  content
}: {
  view: { tx: number; ty: number; scale: number }
  stageW: number
  stageH: number
  content: WorldRect | null
}): JSX.Element | null {
  if (!(view.scale > 0)) return null
  const { minX, maxX, minY, maxY } = coverBounds(view, stageW, stageH, content)
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null
  return (
    <>
      <defs>
        <filter id="wc-paper-fx" x="0%" y="0%" width="100%" height="100%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.55"
            numOctaves={2}
            seed={11}
            stitchTiles="stitch"
            result="n"
          />
          <feColorMatrix in="n" type="saturate" values="0" result="g" />
          <feComponentTransfer in="g">
            <feFuncA type="linear" slope="0" intercept="1" />
          </feComponentTransfer>
        </filter>
        {/* Tiled in world units so the grain pans/scales with the content. */}
        <pattern id="wc-paper" patternUnits="userSpaceOnUse" width="90" height="90">
          <rect width="90" height="90" filter="url(#wc-paper-fx)" />
        </pattern>
        {/* Roughen filter (applied to the grid via CSS in blueprint mode): the
            same paper fibre displaces the lines a hair, so they wobble like ink
            on textured paper instead of being machine-perfect. Low frequency +
            small scale keeps it a subtle undulation. */}
        <filter id="wc-grid-rough" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.028"
            numOctaves={2}
            seed={11}
            stitchTiles="stitch"
            result="warp"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="warp"
            scale={3}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
      <rect
        className="wc__paper"
        x={minX}
        y={minY}
        width={maxX - minX}
        height={maxY - minY}
        fill="url(#wc-paper)"
      />
    </>
  )
}

/**
 * The graph-paper background grid (#…): drawn INSIDE the pan/zoom content group
 * (in world coordinates) so it moves + scales with the parts like paper they're
 * placed on, with `non-scaling-stroke` keeping the lines crisp at any zoom. The
 * smallest square is the real 2.54 mm pin pitch; a finer half-pitch grid fades
 * IN as you zoom in, and the minor grid fades OUT as you zoom out, leaving the
 * 1-inch major lines as the anchor. Rendered as one `<path>` per level (cheap).
 */
function WiringGrid({
  view,
  pxPerMm,
  stageW,
  stageH,
  content
}: {
  view: { tx: number; ty: number; scale: number }
  pxPerMm: number
  /** The SVG element's pixel size, to fill the letterbox margins too. */
  stageW: number
  stageH: number
  /** Placed-content bounds — covered too, so exports fill to the edges. */
  content: WorldRect | null
}): JSX.Element | null {
  const { scale } = view
  if (!(scale > 0) || !(pxPerMm > 0)) return null

  const { minX: wMinX, maxX: wMaxX, minY: wMinY, maxY: wMaxY } = coverBounds(
    view,
    stageW,
    stageH,
    content
  )

  // Levels: [mm spacing, class, base opacity, fade-in start/full in viewBox px].
  // A fadeFull of 0 means "always on" (the major anchor lines).
  const levels: Array<{
    mm: number
    cls: string
    base: number
    fadeStart: number
    fadeFull: number
  }> = [
    { mm: GRID_PITCH_MM / 2, cls: 'wc__grid--fine', base: 0.14, fadeStart: 12, fadeFull: 26 },
    { mm: GRID_PITCH_MM, cls: 'wc__grid--minor', base: 0.3, fadeStart: 5, fadeFull: 14 },
    { mm: GRID_PITCH_MM * 10, cls: 'wc__grid--major', base: 0.42, fadeStart: 0, fadeFull: 0 }
  ]

  const paths: JSX.Element[] = []
  for (const lvl of levels) {
    const worldStep = lvl.mm * pxPerMm
    const viewStep = worldStep * scale // spacing in viewBox units
    const opacity =
      lvl.fadeFull > 0
        ? Math.max(0, Math.min(1, (viewStep - lvl.fadeStart) / (lvl.fadeFull - lvl.fadeStart))) *
          lvl.base
        : lvl.base
    if (opacity < 0.012) continue
    // Safety cap: never emit an absurd number of lines (a level this dense has
    // already faded to ~0 above, but guard the fully-opaque major just in case).
    if ((wMaxX - wMinX) / worldStep > 1200 || (wMaxY - wMinY) / worldStep > 1200) continue

    let d = ''
    const kx0 = Math.ceil(wMinX / worldStep)
    const kx1 = Math.floor(wMaxX / worldStep)
    for (let k = kx0; k <= kx1; k++) {
      const x = k * worldStep
      d += `M${x.toFixed(1)} ${wMinY.toFixed(1)}L${x.toFixed(1)} ${wMaxY.toFixed(1)}`
    }
    const ky0 = Math.ceil(wMinY / worldStep)
    const ky1 = Math.floor(wMaxY / worldStep)
    for (let k = ky0; k <= ky1; k++) {
      const y = k * worldStep
      d += `M${wMinX.toFixed(1)} ${y.toFixed(1)}L${wMaxX.toFixed(1)} ${y.toFixed(1)}`
    }
    if (d) paths.push(<path key={lvl.cls} className={`wc__grid ${lvl.cls}`} d={d} strokeOpacity={opacity} />)
  }
  return <g className="wc__grid-layer" aria-hidden="true">{paths}</g>
}
// Left inset (viewBox units) reserved for the floating BROWSER (14rem, pinned
// top-left) so a fit places the leftmost item to the RIGHT of it, not under it.
const BROWSER_INSET = 300
/** Pin grab radius (screen px, divided by zoom): the mouse one hugs the dot; the
 *  touch one is finger-sized (#525) — `dotAt` picks the NEAREST dot, so a fat
 *  radius can't mis-wire dense footprints, it just wins over pan/box-drag. */
const DOT_TOL = MAX_DOT_R + 5
const TOUCH_DOT_TOL = MAX_DOT_R + 15

// Zoom bounds + per-click step for the viewport (shared by wheel + buttons).
// Max is generous (600%) so dense boards like the Servo 2040 — which pack their
// pin labels tightly even after density-scaling — can be zoomed in far enough to
// read the number boxes + labels comfortably.
const WC_MIN_ZOOM = 0.35
const WC_MAX_ZOOM = 6
const WC_ZOOM_STEP = 1.2
const clampScale = (s: number): number => Math.min(WC_MAX_ZOOM, Math.max(WC_MIN_ZOOM, s))

// Life-like body footprints (fitted by aspect within these). Exported so the
// node-graph board view sizes the board's PartBody box IDENTICALLY — PartBody
// draws pads at a fixed pixel size, so a different box would make the
// castellations look a different relative size between the two views.
export const BOARD_BODY_W = 190
export const BOARD_BODY_H = 300
const PART_BODY_W = 140

// Real-world scale for the breadboard: every body — the board AND each placed
// part — is drawn at its REAL dimensions (mm → px) at ONE FIXED px/mm, so e.g. an
// HC-SR04 reads larger than a small sensor and a Pico is always the same size.
// 3.7 px/mm puts a Pico-ish 51 mm board at ~190 px (BOARD_BODY_W). The scale is
// deliberately NOT derived from what is on the canvas (the old #637 "fit the
// widest body to a cap" rule): dropping a large chassis used to shrink every other
// body while PartBody's pads kept their fixed pixel size, so the pins piled up on
// top of each other. Pan/zoom is how a big part fits, not rescaling the parts.
export const PX_PER_MM = 3.7
/** @deprecated alias — the canvas scale is now always {@link PX_PER_MM}. */
export const PX_PER_MM_DEFAULT = PX_PER_MM
// Parts are rendered at a NATIVE reference size then uniformly scaled, so pads,
// silk text and strokes shrink together (not just positions) — fixing labels that
// looked huge on a small body. A part with real mm dimensions is never clamped
// (that would break its true size relative to the board); only the legacy
// dimension-less fallback footprint is bounded so an odd part can't vanish or
// swamp the canvas.
const PART_NATIVE_W = 300
const PART_NATIVE_H = 300
const PART_MIN_W = 48
const PART_MAX_W = 380
const PART_MAX_H = 380
// Pointer travel (screen px) below which a press counts as a click, not a drag.
const DRAG_DEADZONE_PX = 3
// Minimum clearance a Bézier wire leaves a pin along its outward normal (#182), so
// noodles curve cleanly out of a pad even when the other end is on the far side.
const WIRE_CLEARANCE = 40
// Perpendicular lead out of a schematic pin before its wire turns — the orthogonal
// router's default, shared with the hand-pinned routes so both leave a symbol the
// same way (#1173).
const SCHEMATIC_STUB = 14
// How close (canvas units) a press has to be to a pinned point to grab it.
const PIN_GRAB_R = 9
// The settle after a pin lands: a fraction of the drag's throw, hard-capped, so a
// long drag rings no harder than a short one.
const PIN_SETTLE_K = 0.16
const PIN_SETTLE_MAX = 14
/** How far above the body a part's title sits when top-edge pin labels occupy
 *  the space immediately above it — clear of the label band rather than through
 *  it. (No top pins ⇒ the title stays snug at 7px.) */
const TITLE_GAP_OVER_LABELS = 30

/** Snap any angle to the nearest of 0/90/180/270 (#176). */
/**
 * Whether a keydown on the wiring canvas should delete the currently-selected
 * part: the Delete or Backspace key, and NOT while the user is typing in an
 * editable field (the rename input, project name/description). Pure, so the guard
 * is unit-testable without a DOM.
 */
export function shouldDeleteSelectedPart(
  key: string,
  target: { tagName?: string; isContentEditable?: boolean } | null
): boolean {
  if (key !== 'Delete' && key !== 'Backspace') return false
  if (target?.isContentEditable) return false
  return !/^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '')
}

function normRot(deg?: number): 0 | 90 | 180 | 270 {
  return ((((Math.round((deg ?? 0) / 90) * 90) % 360) + 360) % 360) as 0 | 90 | 180 | 270
}
/** Rotate a point clockwise (SVG y-down) by a 90° multiple about (cx,cy). */
function rotatePoint(x: number, y: number, cx: number, cy: number, deg: 0 | 90 | 180 | 270): { x: number; y: number } {
  const dx = x - cx
  const dy = y - cy
  if (deg === 90) return { x: cx - dy, y: cy + dx }
  if (deg === 180) return { x: cx - dx, y: cy - dy }
  if (deg === 270) return { x: cx + dy, y: cy - dx }
  return { x, y }
}
/** Rotate an outward unit normal clockwise by a 90° multiple. */
function rotateNormal(ox: number, oy: number, deg: 0 | 90 | 180 | 270): { ox: number; oy: number } {
  if (deg === 90) return { ox: -oy, oy: ox }
  if (deg === 180) return { ox: -ox, oy: -oy }
  if (deg === 270) return { ox: oy, oy: -ox }
  return { ox, oy }
}

/** A connection anchor in a subject's LOCAL coordinate space + its outward dir. */
interface Anchor {
  x: number
  y: number
  ox: number
  oy: number
}
/** A pin flattened onto a subject: its net, anchors, and label placement. */
interface PlacedPin {
  name: string
  net: RobotNet
  index: number
  anchors: Anchor[]
  label: { x: number; y: number; anchor: 'start' | 'middle' | 'end' }
  /** False for pads merged into a shared schematic rail terminal (extra GND / same
   *  power rail) — their dot/label is not drawn (but the pin still resolves). */
  primary?: boolean
  /** All pin indices sharing this terminal (a rail) — its dot shows if ANY is wired. */
  railIndices?: number[]
  /** Pin capabilities (for the breadboard hover badges); part pins only. */
  caps?: PartPinCapability[]
  /** Per-capability signal designation + bus/channel (for the hover chips). */
  signals?: PartPinSignals
  buses?: PartPinBuses
  /** The GPIO an MCU pad breaks out (drives the schematic bus-tag id, #217). */
  gpio?: number
}
/** Board pads used by the parsed code, keyed by board pad index (combine view). */
export type UsedByCode = Map<number, { color: string; label: string }>

/** A drawn component (the MCU or a placed part). */
interface Subject {
  key: string // 'board' for the MCU, else the part instance id
  kind: 'board' | 'part'
  title: string
  x: number // canvas placement of the body's local origin
  y: number
  w: number // body size
  h: number
  mode: WiringRenderMode
  pins: PlacedPin[]
  // --- life-like render payload (drawn with the REAL Part/Board renderers) ---
  /** The placed part definition (life-like part body via PartBody). */
  partDef?: PartDefinition
  /** The board definition + its drawn pads (life-like board via Board). */
  boardDef?: BoardDefinition
  /** The local box the life-like body draws into. */
  box?: Box
  /** Uniform scale applied to the life-like part body (so pads/text/strokes scale
   *  together and the body reflects its real dimensions). 1/undefined = as-drawn. */
  scale?: number
  /** Clockwise rotation of the life-like part body, in degrees (0/90/180/270). */
  rotation?: 0 | 90 | 180 | 270
  /** Offset (local coords) of the rotated body's bounding box from the subject
   *  origin — non-zero only for a 90/270° non-square part. Used so the obstacle
   *  box + title/✕ decorations track the visible body. */
  bodyDX?: number
  bodyDY?: number
  /** True when this part is SEATED in a carrier's mount (#166) — its position is
   *  derived from the carrier, so dragging it un-seats it rather than moving it. */
  seated?: boolean
  pads?: PadPoint[]
  usedPadKeys?: Set<string>
  ledLit?: boolean
  /** Code-used pad highlights to overlay on the board (combine view). */
  codeUsed?: UsedByCode
  /** A placed part whose library isn't installed — drawn as a placeholder. */
  missing?: boolean
  /** Draggable hit region in CANVAS coords (generous; dots are tested first). */
  hit: { x: number; y: number; w: number; h: number }
}

/**
 * A point in a part's OWN body frame (normalised 0..1 of its `box`) → canvas
 * coords (#772).
 *
 * This is the one transform a life-like body's contents go through: scale to the
 * drawn size, then turn about the body centre, then offset by the subject's
 * placement — the same three steps {@link partLifelikePins}' anchors take. Any
 * overlay that wants to sit on something `PartBody` drew (a connector housing, a
 * mount point) has to go through it too, or it lands somewhere else.
 */
function bodyPoint(s: Subject, nx: number, ny: number): { x: number; y: number } | null {
  const box = s.box
  // No life-like body to place against — the SCHEMATIC view, where a symbol's
  // terminals bear no relation to where anything sits on the real part.
  if (!box) return null
  const k = s.scale ?? 1
  const r = rotatePoint(
    (box.x + nx * box.w) * k,
    (box.y + ny * box.h) * k,
    (box.w * k) / 2,
    (box.h * k) / 2,
    normRot(s.rotation)
  )
  return { x: s.x + r.x, y: s.y + r.y }
}

/**
 * The rectangle the selection ring is drawn round, in canvas coords.
 *
 * A life-like body's `hit` region is deliberately generous (it adds a 20-unit
 * title band above the body so the title is grabbable too), and the body box
 * itself is the part's full PCB outline. When the part's artwork only covers
 * part of that outline (`imageLayer`), the PCB behind it is hidden by the
 * picture, so a ring round the box reads as floating in empty space. Ring the
 * picture instead: map the image layer's corners through {@link bodyPoint} so
 * scale and rotation are honoured. Schematic symbols keep their hit box.
 */
function selectionRect(s: Subject): { x: number; y: number; w: number; h: number } {
  if (s.mode !== 'lifelike' || !s.box) return s.hit
  const clamp = (v: number): number => Math.max(0, Math.min(1, v))
  const lay = s.partDef?.imageData ? s.partDef.imageLayer : undefined
  const x0 = clamp(lay?.x ?? 0)
  const y0 = clamp(lay?.y ?? 0)
  const x1 = clamp(lay ? lay.x + lay.w : 1)
  const y1 = clamp(lay ? lay.y + lay.h : 1)
  const a = bodyPoint(s, x0, y0)
  const b = bodyPoint(s, x1, y1)
  if (!a || !b || x1 <= x0 || y1 <= y0) return s.hit
  // A hair of breathing room so the dashes sit just outside the picture's edge.
  const PAD = 3
  return {
    x: Math.min(a.x, b.x) - PAD,
    y: Math.min(a.y, b.y) - PAD,
    w: Math.abs(b.x - a.x) + PAD * 2,
    h: Math.abs(b.y - a.y) + PAD * 2
  }
}

function boardPinNet(type: string | undefined): RobotNet {
  if (type === 'vcc') return 'vcc'
  if (type === 'gnd') return 'gnd'
  return 'signal'
}
function partPinNet(type: string): RobotNet {
  if (type === 'pwr') return 'vcc'
  if (type === 'gnd') return 'gnd'
  return 'signal'
}
/** Outward unit normal for a header edge (wires leave the body this way). */
function edgeNormal(edge: PadPoint['edge']): [number, number] {
  switch (edge) {
    case 'left':
      return [-1, 0]
    case 'right':
      return [1, 0]
    case 'top':
      return [0, -1]
    default:
      return [0, 1] // bottom / led
  }
}

/** Router side from an outward unit normal (for orthogonal schematic routing). */
function sideFromNormal(ox: number, oy: number): RSide {
  if (ox < -0.5) return 'W'
  if (ox > 0.5) return 'E'
  if (oy < -0.5) return 'N'
  return 'S'
}

/** Life-like MCU pins: real pad positions (canvas-local to the board's `box`). */
function boardLifelikePins(pads: PadPoint[]): PlacedPin[] {
  return pads.map((p, i) => {
    const [ox, oy] = edgeNormal(p.edge)
    const pl = padLabelPlacement(p.edge, 11)
    return {
      name: p.pad.label,
      net: boardPinNet(p.pad.type),
      index: i,
      anchors: [{ x: p.x, y: p.y, ox, oy }],
      label: { x: p.x + pl.dx, y: p.y + pl.dy, anchor: pl.anchor }
    }
  })
}

/** Life-like part pins: real pad positions from {@link pinPositions} (== endpoint
 *  order), THEN the connector (QWIIC/JST) pins appended so they're wire terminals
 *  too — the index continues after the header pins, mirroring `flattenPartPins` in
 *  netlist.ts so a connector-pin endpoint's `#index` resolves the same both sides. */
function partLifelikePins(def: PartDefinition, box: Box): PlacedPin[] {
  const rps = resolvedPins(def)
  const header: PlacedPin[] = pinPositions(def, box).map((pp) => {
    const rp = rps[pp.index]
    // A wire leaves along the pin's ORIENTATION (its rotation — the same direction
    // its silk label points), not its header edge, so it originates from the side
    // the pin actually faces (#182 follow-up). Falls back to the edge normal.
    const [ox, oy] = rp ? edgeNormal(pinOutwardDir(rp.pin.rotation, rp.x, rp.y)) : [pp.ox, pp.oy]
    return {
      name: pp.name,
      net: partPinNet(pp.type),
      index: pp.index,
      anchors: [{ x: pp.x, y: pp.y, ox, oy }],
      label: { x: pp.x, y: pp.y, anchor: 'middle' as const }, // label drawn by PartBody
      caps: rps[pp.index]?.pin.capabilities,
      signals: rps[pp.index]?.pin.signals,
      buses: rps[pp.index]?.pin.buses
    }
  })
  // Connector pins — positioned along each connector's socket (matching the glyph
  // in PartBody), turned by the connector's own body rotation. `connPxPerMm` is
  // derived exactly as PartBody does so the dots sit on the drawn contacts.
  const connPxPerMm = def.dimensions && def.dimensions.width > 0 ? box.w / def.dimensions.width : 0
  const connectorPins: PlacedPin[] = []
  let idx = header.length
  for (const conn of def.connectors ?? []) {
    const { n, w, h } = connectorSize(conn, connPxPerMm)
    const ccx = box.x + conn.x * box.w
    const ccy = box.y + conn.y * box.h
    const rad = ((conn.rotation ?? 0) * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    conn.pins.forEach((pin, pi) => {
      // Contact centre along the socket (== connectorGlyph), at the front edge, then
      // rotate the offset + outward normal by the connector's rotation.
      const dxL = -w / 2 + (w / (n + 1)) * (pi + 1)
      const dyL = h / 2
      connectorPins.push({
        name: pin.name,
        net: partPinNet(pin.type),
        index: idx++,
        anchors: [{ x: ccx + dxL * cos - dyL * sin, y: ccy + dxL * sin + dyL * cos, ox: -sin, oy: cos }],
        label: { x: ccx + dxL * cos - dyL * sin, y: ccy + dxL * sin + dyL * cos, anchor: 'middle' as const },
        caps: pin.capabilities,
        signals: pin.signals,
        buses: pin.buses
      })
    })
  }
  return [...header, ...connectorPins]
}

/** Schematic MCU pins: stub-end anchors from the IC-block layout (== pad order).
 *  Merged ground pads share the GND terminal's anchor; only the primary is drawn. */
function boardSchematicPins(def: BoardDefinition): { w: number; h: number; placed: PlacedPin[] } {
  const lay = mcuSymbolLayout(def)
  const placed = lay.terminals.map((t) => {
    const [ox, oy] = edgeNormal(t.side)
    return {
      name: t.pad.label,
      net: boardPinNet(t.pad.type),
      index: t.flatIndex,
      anchors: [{ x: t.outer.x, y: t.outer.y, ox, oy }],
      label: { x: t.label.x, y: t.label.y, anchor: t.label.anchor }, // label drawn by McuSymbol
      primary: t.primary,
      railIndices: t.railIndices,
      gpio: t.pad.gpio // → the schematic bus-tag id (#217)
    }
  })
  return { w: lay.box.w, h: lay.box.h, placed }
}

/** Schematic part pins: stub-end anchors from the symbol layout (== endpoint order).
 *  Merged rail pads share the rail terminal's anchor; only the primary is drawn. */
function partSchematicPins(def: PartDefinition): { w: number; h: number; placed: PlacedPin[] } {
  const lay = schematicSymbolLayout(def)
  const placed = lay.terminals.map((t) => {
    const [ox, oy] = edgeNormal(t.side)
    return {
      name: t.pin.name,
      net: partPinNet(t.pin.type),
      index: t.flatIndex,
      anchors: [{ x: t.outer.x, y: t.outer.y, ox, oy }],
      label: { x: t.label.x, y: t.label.y, anchor: t.label.anchor }, // label drawn by the symbol
      primary: t.primary,
      railIndices: t.railIndices,
      // Capabilities/bus metadata → the schematic bus classifier (#217).
      caps: t.pin.capabilities,
      signals: t.pin.signals,
      buses: t.pin.buses
    }
  })
  return { w: lay.box.w, h: lay.box.h, placed }
}

/**
 * Undo/redo over the wiring document, owned by the HOST (the Electronics pane
 * keeps the stack — see {@link ./robot-history}). Absent ⇒ the host has no
 * history and the canvas shows no undo controls, which is the popped-out Board
 * View window today.
 */
export interface WiringHistory {
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
}

export interface WiringCanvasProps {
  robot: RobotDefinition
  onChange: (next: RobotDefinition) => void
  /** Undo/redo for `onChange`'s document, when the host keeps one. */
  history?: WiringHistory
  /**
   * The project folder — needed to read the Build model for the shared
   * hierarchy (#718). **Deliberately NOT optional**: both board hosts must
   * supply it, or the popped-out window would quietly show a tree with no
   * Build rows while the in-window pane showed the full one (the divergence
   * that caused #453). `null`/`undefined` is a real answer ("no project yet"),
   * but it has to be given.
   */
  folder: string | null | undefined
  /** The linked URDF's joint names — lets a servo's inspector bind to a joint (#). */
  joints?: string[]
  /** Each joint's real travel (deg / mm), to seed a new binding's joint range from
   *  the joint's limits instead of a flat 0…180 (which clamped the 3-D model). */
  jointLimits?: Record<string, { min: number; max: number }>
  /** Installed libraries (to resolve a placed part's pins). */
  libraries: PartLibraryWithParts[]
  /** The microcontroller to show as the board (the board view's selection). */
  boardDef: BoardDefinition | null
  /** The board's SOURCE part (when it came from a Parts Library microcontroller
   *  part) — drawn life-like via PartBody so it looks exactly as authored. */
  boardPart?: PartDefinition | null
  /** Which representation to draw — driven by the board view's toggle. */
  renderMode: WiringRenderMode
  /**
   * The mat this canvas is drawn ON, when the host is not using the window's
   * (#1168). The skins are CSS on an ancestor's `data-breadboard-bg`, but which
   * way round the INK goes is a JS decision ({@link isDark} below), so a host
   * that scopes the attribute to its own subtree — the PDF export, rendering
   * one board on the white print mat — has to say so here too.
   */
  mat?: WiringMat
  /**
   * When set, the zoom toolbar gets a background picker (transparent, black
   * blueprint, blue blueprint) that reports the pick here; the host owns the
   * value and hands it back as {@link mat}. The embed uses it (kevsrobots).
   */
  onMatChange?: (mat: WiringMat) => void
  /**
   * Filled with a function that runs `fn` against the canvas framed to fit
   * everything on it, then puts the user's pan/zoom back, all before the next
   * paint. A host saving a picture of the drawing (the embed's `exportSvg`)
   * reads the DOM inside it, so the grid and paper — drawn for the current
   * view — cover the whole drawing, whatever the user had zoomed to.
   */
  captureRef?: MutableRefObject<(<T>(fn: () => T) => T) | null>
  /** Board pads used by the parsed code, keyed by board pad index (combine view). */
  usedByCode?: UsedByCode
  /** Where magic smoke pours out — the terminals an ERC **error** implicates
   *  (#618). Empty/absent ⇒ nothing is on fire. */
  smoking?: readonly SmokeSite[]
  /** Drop a library part onto the canvas at a world position (#159). When set, the
   *  canvas accepts drags from the Parts panel; `pos` is the body's top-left. */
  onDropPart?: (libraryId: string, part: PartDefinition, pos: { x: number; y: number }) => void
  /** Open the Board View help drawer for a placed part (its instance id). When set,
   *  the selected part's mini-toolbar shows a help button if that part ships help. */
  onShowHelp?: (partInstanceId: string) => void
  /**
   * Show "Send to kevsrobots…" in the export menu (#1310). Called with the
   * wiring picture (the same SVG the SVG export saves) or null when it couldn't
   * be drawn. Only the app passes it: the kevsrobots.com embed is already there.
   */
  onSendToKevsrobots?: (svg: string | null) => void
  /**
   * Focused chrome (modes review): true in the EMBEDDED Board mode, where the
   * canvas is the star — the project browser starts collapsed and the
   * connections table starts collapsed + unpinned (Obsidian-style: it auto-
   * collapses on focus loss unless pinned). The floating Board window leaves
   * this unset and keeps the roomier always-open defaults.
   */
  focusedChrome?: boolean
  /** Circuit Sim node-voltage overlay (#604): a live endpoint→solved-voltage map, the
   *  colour-scale reference (the top rail), whether it's on / has a valid solve, and a
   *  toggle. Absent ⇒ no solvable circuit (no electrical parts wired up). */
  voltage?: {
    byEndpoint: Map<string, number>
    /** Signed current per wire id (#604) — drives the travelling-dash flow animation
     *  (magnitude → speed + thickness, sign → direction). */
    currentByWire: Map<string, number>
    ref: number
    /** The overlay toggle state. */
    on: boolean
    /** Whether the DC solve succeeded (so there are voltages to show). */
    ready: boolean
    /** Why the solve degraded (when not ready) — surfaced so the user knows why
     *  nothing colours: no ground, a floating node, a short, or nothing to solve. */
    reason?: 'empty' | 'no-ground' | 'singular' | 'floating'
    toggle: () => void
  }
  /** LIVE device readings (#…), keyed by board pad index — the running board's
   *  per-pin values (digital/adc/pwm) badged on each code-used board pad. Absent /
   *  empty ⇒ LIVE off. `connected` gates the "no board" placeholder. */
  live?: {
    byPad: Map<number, { text: string; asserted: boolean }>
    connected: boolean
  }
  /** ERC "Show me" net highlight (#601): the endpoint set of a net to spotlight —
   *  its wires drawn bright yellow with the rest greyed, plus its node id labelled.
   *  Any click on the board calls `clear`. Absent ⇒ nothing highlighted. */
  highlight?: {
    endpoints: Set<string>
    /** The node id(s) shown on the net (e.g. `N1`). */
    label: string
    clear: () => void
  }
  /** All nets (netlist nodes) in the model — powers the Connections panel's "Nets"
   *  tab. Each is a node id, its kind + rail, solved voltage (if any), and the pins
   *  on it. Absent ⇒ the Nets tab shows nothing (no solvable circuit / no board). */
  nets?: NetRow[]
  /** Highlight a net by node id (null clears) — the Nets tab's "show" action reuses
   *  the ERC "Show me" spotlight. */
  onHighlightNet?: (id: string | null) => void
  /**
   * Show the project's name, description and mass readout at the top of the
   * floating browser. Default true. An embedding host (kevsrobots.com) keeps
   * those on its own page, so it hides them.
   */
  projectMeta?: boolean
  /** What the canvas says when there's no board and no parts. Default: pick a
   *  board above, then add parts from the library panel. */
  emptyHint?: string
  /** Wiring warnings by part (`'board'` or a part instance id): a warning icon
   *  on the browser row and on the drawing, the messages in its tooltip. */
  partWarnings?: Record<string, RowWarning[]>
}

/** One net (netlist node) row for the Connections panel's "Nets" tab. */
export interface NetRow {
  /** The node id (e.g. `N1`). */
  id: string
  /** `power` | `ground` | `signal`. */
  kind: string
  /** Rail label for a power/ground net (`GND`, `5V`, `3V3`), else undefined. */
  rail?: string
  /** Solved node voltage, when the DC solve succeeded. */
  voltage?: number
  /** The pin endpoints on this net (e.g. `board.VSYS`, `bat.V+`). */
  members: string[]
}

interface Drag {
  kind: 'box' | 'pan' | 'wire' | 'pinch' | 'pin'
  /** box drag */
  boxKey?: string
  startX?: number
  startY?: number
  ox?: number
  oy?: number
  liveX?: number
  liveY?: number
  moved?: boolean
  /** pan */
  panX?: number
  panY?: number
  panTX?: number
  panTY?: number
  /** wire drag: originating endpoint + live cursor (world coords) */
  from?: string
  cx?: number
  cy?: number
  /** When set, this wire drag is RE-attaching an existing wire (its id) — the grabbed
   *  end moves to the released pin, or snaps back if dropped on empty space (#…). */
  reconnectId?: string
  /** pin drag (#1173): the index of the EXISTING pin being moved, or undefined
   *  when the drag started on the wire itself and will drop a new one. */
  pinIndex?: number
  /** pinch (two-finger touch, #525): starting finger distance + view snapshot */
  pinchDist?: number
  pinchScale?: number
  pinchWX?: number
  pinchWY?: number
}

export function WiringCanvas({ robot, onChange, history, folder, joints = [], jointLimits = {}, libraries, boardDef, boardPart, renderMode, mat, onMatChange, captureRef, usedByCode, smoking, onDropPart, onShowHelp, onSendToKevsrobots, focusedChrome = false, voltage, live, highlight, nets, onHighlightNet, projectMeta = true, emptyHint, partWarnings }: WiringCanvasProps): JSX.Element {
  const svgRef = useRef<SVGSVGElement>(null)
  // The focusable canvas root — focused when a part is selected so the Delete /
  // Backspace shortcut is scoped to THIS canvas (a selected part can't be nuked by
  // a Delete pressed in the code editor, and two board views don't cross-fire).
  const rootRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const [view, setView] = useState({ tx: 0, ty: 0, scale: 1 })
  // Eased zoom: clicking a zoom control (− / + / the 100%↔fit readout, and a
  // browser row's zoom-to-fit) GLIDES to its new pan+zoom instead of snapping,
  // so the eye can follow where the board went. The content lives in an SVG
  // `<g transform="…">` — a presentation attribute, which a CSS transition
  // cannot touch and which the exporter serialises — so we tween the numbers
  // frame-by-frame instead. Continuous input (wheel, pinch, drag-pan) is never
  // eased and cancels an in-flight glide: it already tracks the pointer.
  const viewRef = useRef(view)
  viewRef.current = view
  const easeRafRef = useRef<number | null>(null)
  const cancelViewEase = (): void => {
    if (easeRafRef.current !== null) {
      cancelAnimationFrame(easeRafRef.current)
      easeRafRef.current = null
    }
  }
  useEffect(() => cancelViewEase, [])
  /**
   * Glide the viewport to `to`. Any change in scale is eased — however small —
   * which is the whole point of the zoom controls easing: a 10% step reads as a
   * move, not a jump. A pan-only change (same scale) lands immediately, so
   * framing a part from the browser at the current zoom stays instant, as does
   * a reduced-motion user's every change.
   */
  const easeViewTo = (to: { tx: number; ty: number; scale: number }): void => {
    cancelViewEase()
    const from = viewRef.current
    if (prefersReducedMotion() || Math.abs(to.scale - from.scale) < 1e-4) {
      setView(to)
      return
    }
    const t0 = performance.now()
    const step = (now: number): void => {
      const t = Math.min(1, (now - t0) / VIEW_ANIM_MS)
      setView(t >= 1 ? to : lerpView(from, to, t))
      easeRafRef.current = t >= 1 ? null : requestAnimationFrame(step)
    }
    easeRafRef.current = requestAnimationFrame(step)
  }
  // The SVG's pixel size, so the graph-paper grid fills the letterbox margins
  // (the viewBox is fitted + centred; the visible region is wider/taller).
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const measure = (): void => setStageSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Snap-to-grid: when on, a dragged part's TOP-LEFT PIN lands on the nearest
  // 2.54 mm grid intersection. Persisted across sessions.
  const [snapEnabled, setSnapEnabledState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SNAP_GRID_KEY) === '1'
    } catch {
      return false
    }
  })
  const toggleSnap = (): void =>
    setSnapEnabledState((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SNAP_GRID_KEY, next ? '1' : '0')
      } catch {
        // storage off — the toggle just won't persist
      }
      return next
    })
  // The floating project BROWSER's open state — lifted here so the fit math can
  // inset content to the right of it (so the leftmost item isn't hidden under it).
  // Defaults OPEN + PINNED, consistent with the Build panel's hierarchy (#…).
  // A phone has no room for a floating browser beside the board: there it is a
  // sheet, and starts closed.
  const [browserOpen, setBrowserOpen] = useState(() => !(focusedChrome && isPhoneViewport()))
  const [browserPinned, setBrowserPinnedState] = useState<boolean>(() =>
    focusedChrome ? loadPin(window.localStorage, PIN_KEYS.browser, true) : true
  )
  const setBrowserPinned = (v: boolean): void => {
    setBrowserPinnedState(v)
    savePin(window.localStorage, PIN_KEYS.browser, v)
  }
  // Whether the browser's Components branch is expanded.
  const [compOpen, setCompOpen] = useState(true)
  // The SHARED hierarchy (#718) — the exact tree the Build workspace shows. The
  // live robot.yml + libraries come from props (they're fresher than disk while
  // a part is being dragged); the Build model is read off the project folder by
  // the hook, so both board hosts get it without either having to remember to
  // pass it through.
  const { nodes: hierarchy, coverage: massCoverageInfo } = useHierarchy({
    folder,
    robot,
    libraries,
    boardLabel: boardDef?.name
  })
  const [, force] = useState(0) // re-render during a wire/pan/box drag (ref-driven)
  /**
   * The last REFUSED cable drop — the reason, and the socket it was dropped on
   * (#771).
   *
   * A refused pairing was silent: the reason lived only in the hover badge, which
   * goes with the drag, so releasing looked identical to a drag that failed to
   * land. A refusal a user cannot see is indistinguishable from a bug. This holds
   * the reason where the lead was dropped until it is read (or another drag
   * starts).
   */
  const [refusal, setRefusal] = useState<{
    reason: string
    cx: number
    cy: number
    r: number
    seq: number
  } | null>(null)
  useEffect(() => {
    if (!refusal) return
    const t = window.setTimeout(() => setRefusal(null), 6000)
    return () => window.clearTimeout(t)
  }, [refusal])
  // What the pointer is over (breadboard view): a part (`pin: null`) reveals all
  // its pins' capability chips; a specific pin emphasises its own.
  const [hover, setHover] = useState<{ key: string; pin: number | null } | null>(null)
  // The selected placed part (#176) — shows a mini-toolbar (rotate/rename/delete).
  // Held in the SHARED hierarchy selection (#718), not local state: the key is a
  // unified-hierarchy key, so selecting a part here and switching to Build lands
  // on the same component (and vice versa). A Build-only key (`link:…`) simply
  // matches no canvas subject, which is exactly right — there's nothing here to
  // ring.
  const [selectedKey, setSelectedKey] = useHierarchySelection()
  // The selected WIRE (connection id), mutually exclusive with a selected part —
  // click a wire to select it (highlighted), Delete removes it (#…).
  const [selectedWire, setSelectedWire] = useState<string | null>(null)
  // Circuit-Sim floating multimeter (#620, replaces the #604 pill + clamp): ONE
  // toggle opens a draggable DMM over the board. While open, tapping a PAD reads its
  // node voltage and tapping a WIRE reads its current — both shown in the meter (the
  // old separate clamp tool is folded in). Its state is entirely local here, so it
  // never touches the Code-workspace instrument.
  const [meterOpen, setMeterOpen] = useState(false)
  const [meterReading, setMeterReading] = useState<BoardMeterReading | null>(null)
  const toggleMeter = (on: boolean): void => {
    setMeterOpen(on)
    if (!on) setMeterReading(null)
  }
  // A pad has a node voltage (vs ground). A wire additionally carries a well-defined
  // current, so the meter fills BOTH readings (#620) — one tap, voltage + current.
  const probePad = (endpoint: string): void => {
    setMeterReading({ label: endpointName(endpoint), voltage: voltage?.byEndpoint.get(endpoint) })
  }
  const probeWire = (id: string, from: string, to: string): void => {
    setMeterReading({
      label: `${endpointName(from)} → ${endpointName(to)}`,
      voltage: voltage?.byEndpoint.get(from),
      current: voltage?.currentByWire.get(id) ?? 0
    })
  }
  // Draggable placement for the floating meter (mirrors the code instruments).
  const meterFloat = useFloatPlacement({ x: 20, y: 52 }, () => {
    const r = rootRef.current?.getBoundingClientRect()
    return { w: r?.width ?? 800, h: r?.height ?? 600 }
  })
  // Wire settle (#1173): a dropped pin doesn't land dead — the wire overshoots it
  // and rings down to rest with a damped oscillation, driven by requestAnimationFrame
  // ticks, the way a real lead pushed into place springs and settles. (It used to be
  // a snap-BACK: the belly you dragged wobbled all the way home to where the curve
  // wanted it, which is why a wire never stayed where it was put.)
  const wobbleRef = useRef<{ wireId: string; pinIndex: number; ox: number; oy: number; start: number } | null>(null)
  const wobbleRafRef = useRef<number | null>(null)
  const startWobble = (wireId: string, pinIndex: number, ox: number, oy: number): void => {
    wobbleRef.current = { wireId, pinIndex, ox, oy, start: performance.now() }
    const tick = (): void => {
      if (!wobbleRef.current) return
      if (performance.now() - wobbleRef.current.start > 650) wobbleRef.current = null
      else wobbleRafRef.current = requestAnimationFrame(tick)
      force((n) => n + 1)
    }
    if (wobbleRafRef.current != null) cancelAnimationFrame(wobbleRafRef.current)
    wobbleRafRef.current = requestAnimationFrame(tick)
  }
  useEffect(
    () => () => {
      if (wobbleRafRef.current != null) cancelAnimationFrame(wobbleRafRef.current)
    },
    []
  )
  // Inline rename: the draft alias being typed, or null when not renaming.
  const [renameText, setRenameText] = useState<string | null>(null)
  // Whether a rename-input blur should commit (Esc sets it false to cancel cleanly,
  // since closing the input fires a blur we must not treat as a save).
  const renameCommitRef = useRef(true)
  // Whether the bottom connections table is expanded (collapse it to a header
  // bar). Focused chrome (Board mode): starts collapsed and — unless PINNED —
  // auto-collapses again when focus leaves it (Obsidian-style).
  const [connOpen, setConnOpen] = useState(!focusedChrome)
  const [connPinned, setConnPinnedState] = useState<boolean>(() =>
    focusedChrome ? loadPin(window.localStorage, PIN_KEYS.connections, false) : true
  )
  const connRef = useRef<HTMLDivElement | null>(null)
  const setConnPinned = (v: boolean): void => {
    setConnPinnedState(v)
    savePin(window.localStorage, PIN_KEYS.connections, v)
  }
  // The image-export format menu (PNG / SVG / PDF) on the zoom toolbar.
  const [exportOpen, setExportOpen] = useState(false)
  // The background picker's menu (only when the host passed `onMatChange`).
  const [matOpen, setMatOpen] = useState(false)

  // By library, then by id anywhere (`findPart`): a part placed from a library
  // that has since been renamed, promoted or — on the web — never installed
  // still draws as itself rather than as a `part library not installed` box.
  const resolvePart = (lib: string, part: string): PartDefinition | null =>
    findPart(libraries, lib, part)

  // --- build the subjects ---------------------------------------------------
  const subjects: Subject[] = []

  // Real-world scale: ONE fixed px/mm for every body (board + placed parts), so
  // adding a large part never rescales the others (see PX_PER_MM). Pads are drawn
  // at a fixed pixel size, so a shrinking body used to leave its pins overlapping.
  const boardMmW = boardPart?.dimensions?.width
  const boardMmH = boardPart?.dimensions?.height
  const pxPerMm = PX_PER_MM
  // The board's real drawn box at this scale. Falls back to the legacy fixed box
  // for a built-in board with no source part (no mm dimensions to scale from).
  const boardBoxW = boardMmW && boardMmW > 0 ? boardMmW * pxPerMm : BOARD_BODY_W
  const boardBoxH = boardMmH && boardMmH > 0 ? boardMmH * pxPerMm : BOARD_BODY_H

  if (boardDef) {
    const x = robot.boardX ?? 60
    const y = robot.boardY ?? 90
    if (renderMode === 'lifelike' && boardPart) {
      // The MCU is a Parts-Library microcontroller part — draw it with its REAL part
      // body (background image + accurate x/y pins + castellations), exactly like a
      // placed part. Pin flat-index order matches the board pad enumeration, so the
      // `board.<pin>#<index>` wiring identity is unchanged.
      const box = partBodyBox(boardPart, { maxW: boardBoxW, maxH: boardBoxH })
      subjects.push({
        key: 'board',
        kind: 'board',
        title: boardDef.name,
        x,
        y,
        w: box.w,
        h: box.h,
        mode: 'lifelike',
        pins: partLifelikePins(boardPart, box),
        partDef: boardPart,
        boardDef,
        box,
        codeUsed: usedByCode,
        hit: hitRegion('lifelike', x, y, box.w, box.h)
      })
    } else if (renderMode === 'lifelike') {
      // Legacy built-in board (no source part): the node-graph's edge-laid Board.
      const box = boardBox(boardDef.aspect, { cx: boardBoxW / 2, cy: boardBoxH / 2, maxW: boardBoxW, maxH: boardBoxH })
      const pads = layoutPads(boardDef, box)
      const usedPadKeys = new Set<string>()
      if (usedByCode) usedByCode.forEach((_, idx) => { const pp = pads[idx]; if (pp) usedPadKeys.add(padKey(pp)) })
      subjects.push({
        key: 'board',
        kind: 'board',
        title: boardDef.name,
        x,
        y,
        w: boardBoxW,
        h: boardBoxH,
        mode: 'lifelike',
        pins: boardLifelikePins(pads),
        boardDef,
        box,
        pads,
        usedPadKeys,
        ledLit: false,
        codeUsed: usedByCode,
        hit: hitRegion('lifelike', x, y, boardBoxW, boardBoxH)
      })
    } else {
      // The MCU as a generic IC block (rectangle + labelled pin stubs).
      const lay = boardSchematicPins(boardDef)
      subjects.push({
        key: 'board',
        kind: 'board',
        title: boardDef.name,
        x,
        y,
        w: lay.w,
        h: lay.h,
        mode: 'schematic',
        pins: lay.placed,
        boardDef,
        codeUsed: usedByCode,
        hit: hitRegion('schematic', x, y, lay.w, lay.h)
      })
    }
  }
  // (px-per-mm is the fixed PX_PER_MM; the board box is computed up-front above.)
  // Board stacking (#166): a seated board has no position of its own — it's drawn
  // at its mount on the carrier — so carriers must be laid out FIRST. Keep each
  // part's ORIGINAL index so the default scatter positions don't shift. One level
  // of nesting is all that's supported (a carrier can't itself be seated).
  // Each placed carrier records its AABB (x/y/w/h) AND its un-rotated body (bw/bh),
  // subject origin (px/py) and rotation, so a point given in the carrier's own
  // un-rotated frame (a mount centre, an imprinted pin) can be transformed through
  // the carrier's rotation — the footprint then follows the carrier when it turns.
  type PlacedBody = { x: number; y: number; w: number; h: number; rot: 0 | 90 | 180 | 270; bw: number; bh: number; px: number; py: number }
  const placedBody = new Map<string, PlacedBody>()
  /** Canvas position of a normalised point in a carrier's UN-rotated frame. */
  const carrierPoint = (body: PlacedBody, nx: number, ny: number): { x: number; y: number } => {
    if (!body.rot) return { x: body.x + nx * body.w, y: body.y + ny * body.h }
    const r = rotatePoint(nx * body.bw, ny * body.bh, body.bw / 2, body.bh / 2, body.rot)
    return { x: body.px + r.x, y: body.py + r.y }
  }
  // The MCU board is a carrier too when its part declares mounts: a shield drops
  // onto an Arduino UNO the way a XIAO drops into its expansion base, and its
  // pins then join the board's by name. Only an unseated board (one level of
  // nesting) drawn as its real part has a body to seat on.
  const boardCarrierBody = subjects.find((s) => s.key === 'board')
  if (boardCarrierBody?.box && boardPart?.mounts?.length && !robot.boardMountedOn) {
    const { x, y, w, h } = boardCarrierBody
    placedBody.set('board', { x, y, w, h, rot: 0, bw: w, bh: h, px: x, py: y })
  }
  /** Everything a part could seat on: the placed parts, then the board. */
  const carriers: { id: string; def: PartDefinition | null }[] = [
    ...robot.parts.map((p) => ({ id: p.id, def: resolvePart(p.lib, p.part) })),
    ...(placedBody.has('board') && boardPart ? [{ id: 'board', def: boardPart }] : [])
  ]
  const carrierDef = (id: string): PartDefinition | null => carriers.find((c) => c.id === id)?.def ?? null
  const orderedParts = robot.parts
    .map((rp, i) => ({ rp, i }))
    .sort((a, b) => (a.rp.mountedOn ? 1 : 0) - (b.rp.mountedOn ? 1 : 0))
  /** Where a seated board's body centre sits: its mount's normalised point within
   *  the carrier's drawn body. Null when the carrier isn't placed or the mount is
   *  stale, in which case the board falls back to its own position. */
  const seatCentre = (rp: RobotPart): { x: number; y: number } | null => {
    if (!rp.mountedOn || !rp.mount) return null
    const body = placedBody.get(rp.mountedOn)
    if (!body) return null
    const mount = carrierDef(rp.mountedOn)?.mounts?.find((m) => m.id === rp.mount)
    if (!mount) return null
    return carrierPoint(body, mount.x, mount.y)
  }
  orderedParts.forEach(({ rp, i }) => {
    const def = resolvePart(rp.lib, rp.part)
    const x = rp.x ?? 420 + (i % 2) * 230
    const y = rp.y ?? 90 + Math.floor(i / 2) * 240
    if (!def) {
      // The part's library isn't installed — a placeholder box, nothing to wire.
      const w = 150
      const h = 60
      subjects.push({
        key: rp.id,
        kind: 'part',
        title: rp.label || rp.part,
        x,
        y,
        w,
        h,
        mode: renderMode,
        pins: [],
        missing: true,
        hit: hitRegion(renderMode, x, y, w, h)
      })
    } else if (renderMode === 'lifelike') {
      // The part drawn with its REAL Part-Editor appearance (image + accurate pins),
      // at a NATIVE reference size then uniformly scaled to its real dimensions so
      // pads, silk text and strokes shrink together (not just positions).
      const nativeBox = partBodyBox(def, { maxW: PART_NATIVE_W, maxH: PART_NATIVE_H })
      const dims = def.dimensions
      // Target on-canvas width: real width × the fixed px/mm — never clamped, so
      // the part is its true size relative to the board however large it is (a
      // chassis is simply big; pan/zoom to fit). Only the legacy dimension-less
      // footprint is bounded so a stray part can't be tiny/huge.
      const real = !!dims && dims.width > 0
      let k: number
      if (real) {
        k = (dims.width * pxPerMm) / nativeBox.w
      } else {
        const targetW = Math.max(PART_MIN_W, Math.min(PART_MAX_W, PART_BODY_W))
        // Scale from width, then also cap by height so a tall/narrow part can't
        // overflow the canvas (aspect is preserved either way).
        k = targetW / nativeBox.w
        if (nativeBox.h * k > PART_MAX_H) k = PART_MAX_H / nativeBox.h
      }
      // Scaled (pre-rotation) body size + its centre — the rotation pivot (#176).
      const bw = nativeBox.w * k
      const bh = nativeBox.h * k
      const rot = normRot(rp.rotation)
      const cx = bw / 2
      const cy = bh / 2
      // A 90/270° turn swaps the on-canvas footprint; the body stays centred.
      const aabb =
        rot === 90 || rot === 270
          ? { x: cx - bh / 2, y: cy - bw / 2, w: bh, h: bw }
          : { x: 0, y: 0, w: bw, h: bh }
      // Seated in a carrier? Put the body centre on the mount point instead of
      // wherever the part was last dropped, so it follows the carrier around.
      const seat = seatCentre(rp)
      const px = seat ? seat.x - (aabb.x + aabb.w / 2) : x
      const py = seat ? seat.y - (aabb.y + aabb.h / 2) : y
      placedBody.set(rp.id, { x: px + aabb.x, y: py + aabb.y, w: aabb.w, h: aabb.h, rot, bw, bh, px, py })
      subjects.push({
        key: rp.id,
        kind: 'part',
        title: rp.label || def.name || rp.id,
        x: px,
        y: py,
        w: aabb.w,
        h: aabb.h,
        mode: 'lifelike',
        seated: !!seat,
        // Anchors live in CANVAS coords: scale to the body, then rotate about its
        // centre so dots + wires stay attached to the rotated pads.
        pins: partLifelikePins(def, nativeBox).map((p) => ({
          ...p,
          anchors: p.anchors.map((a) => {
            const r = rotatePoint(a.x * k, a.y * k, cx, cy, rot)
            const n = rotateNormal(a.ox, a.oy, rot)
            return { x: r.x, y: r.y, ox: n.ox, oy: n.oy }
          })
        })),
        partDef: def,
        box: nativeBox,
        scale: k,
        rotation: rot,
        bodyDX: aabb.x,
        bodyDY: aabb.y,
        hit: hitRegion('lifelike', px + aabb.x, py + aabb.y, aabb.w, aabb.h)
      })
    } else {
      // The part drawn as its REAL schematic symbol.
      const lay = partSchematicPins(def)
      subjects.push({
        key: rp.id,
        kind: 'part',
        title: rp.label || def.name || rp.id,
        x,
        y,
        w: lay.w,
        h: lay.h,
        mode: 'schematic',
        pins: lay.placed,
        partDef: def,
        hit: hitRegion('schematic', x, y, lay.w, lay.h)
      })
    }
  })

  // Seat the MCU into its carrier's mount (#166): now that carrier bodies are laid
  // out, snap the board subject to the mount point and draw it ON TOP of the carrier
  // (the board is pushed first as the base, so a seated one must move above it).
  if (robot.boardMountedOn && robot.boardMount) {
    const bs = subjects.find((s) => s.key === 'board')
    const carrier = robot.parts.find((p) => p.id === robot.boardMountedOn)
    const cbody = placedBody.get(robot.boardMountedOn)
    const mount =
      carrier && resolvePart(carrier.lib, carrier.part)?.mounts?.find((m) => m.id === robot.boardMount)
    if (bs && cbody && mount) {
      // Rotate the board to match the footprint (#166) so its pads overlay the
      // imprinted pins — a footprint placed at 270° seats the board turned 270°,
      // not sitting square over a rotated socket. Mirrors how a placed part rotates.
      // Add the CARRIER's own rotation so the footprint (and the board) turn WITH the
      // carrier when it's rotated in the workspace.
      const R = normRot((mount.rotation ?? 0) + (carrier.rotation ?? 0))
      if (R && bs.box) {
        const bw0 = bs.box.w
        const bh0 = bs.box.h
        const cx = bw0 / 2
        const cy = bh0 / 2
        const aabb =
          R === 90 || R === 270
            ? { x: cx - bh0 / 2, y: cy - bw0 / 2, w: bh0, h: bw0 }
            : { x: 0, y: 0, w: bw0, h: bh0 }
        bs.pins = bs.pins.map((p) => ({
          ...p,
          anchors: p.anchors.map((a) => {
            const r = rotatePoint(a.x, a.y, cx, cy, R)
            const n = rotateNormal(a.ox, a.oy, R)
            return { x: r.x, y: r.y, ox: n.ox, oy: n.oy }
          })
        }))
        bs.rotation = R
        bs.bodyDX = aabb.x
        bs.bodyDY = aabb.y
        bs.w = aabb.w
        bs.h = aabb.h
      }
      const dx = bs.bodyDX ?? 0
      const dy = bs.bodyDY ?? 0
      // The mount centre in canvas coords, transformed through the carrier's rotation.
      const mp = carrierPoint(cbody, mount.x, mount.y)
      bs.x = mp.x - (dx + bs.w / 2)
      bs.y = mp.y - (dy + bs.h / 2)
      bs.seated = true
      bs.hit = hitRegion(bs.mode, bs.x + dx, bs.y + dy, bs.w, bs.h)
      const bi = subjects.indexOf(bs)
      subjects.splice(bi, 1)
      const ci = subjects.findIndex((s) => s.key === robot.boardMountedOn)
      subjects.splice(ci + 1, 0, bs)
    }
  }

  const subjByKey = new Map(subjects.map((s) => [s.key, s]))

  // Live box-drag override (commit-on-drop): paint the dragged subject at its
  // uncommitted position; only persist on pointer-up so we don't write per move.
  const liveDrag = dragRef.current
  if (liveDrag?.kind === 'box' && liveDrag.boxKey && liveDrag.liveX != null && liveDrag.liveY != null) {
    const s = subjByKey.get(liveDrag.boxKey)
    if (s) {
      const dx = liveDrag.liveX - s.x
      const dy = liveDrag.liveY - s.y
      s.x = liveDrag.liveX
      s.y = liveDrag.liveY
      s.hit = { ...s.hit, x: s.hit.x + dx, y: s.hit.y + dy }
      // Anything SEATED on the dragged carrier rides with it. A seated board has
      // no position of its own — it's laid out from the carrier's committed box —
      // so without this it stays behind until the drop writes the new position,
      // and a XIAO appears to fall out of its expansion base mid-drag.
      // One level of nesting is all seating supports, so no recursion.
      const riders: string[] = robot.parts
        .filter((p) => p.mountedOn === liveDrag.boxKey)
        .map((p) => p.id)
      if (robot.boardMountedOn === liveDrag.boxKey) riders.push('board')
      for (const key of riders) {
        const c = subjByKey.get(key)
        if (!c) continue
        c.x += dx
        c.y += dy
        c.hit = { ...c.hit, x: c.hit.x + dx, y: c.hit.y + dy }
      }
    }
  }

  // --- pin identity ---------------------------------------------------------
  // Endpoints are `"<key>.<pinName>#<index>"` — the flattened-header INDEX is
  // authoritative (pin names repeat; a Pico has eight pads all called GND).
  const endpointOf = (key: string, pinName: string, i: number): string => `${key}.${pinName}#${i}`
  const parseEndpoint = (ep: string): { key: string; index: number } => {
    const hash = ep.lastIndexOf('#')
    const index = hash >= 0 ? parseInt(ep.slice(hash + 1), 10) : -1
    const head = hash >= 0 ? ep.slice(0, hash) : ep
    const dot = head.indexOf('.')
    return { key: dot >= 0 ? head.slice(0, dot) : head, index }
  }
  const pinNet = (ep: string): RobotNet => {
    const { key, index } = parseEndpoint(ep)
    return subjByKey.get(key)?.pins[index]?.net ?? 'signal'
  }

  // Choose the anchor of a pin that best faces a target point (canvas coords).
  const anchorOf = (s: Subject, p: PlacedPin, towardX: number, towardY: number): Anchor & { cx: number; cy: number } => {
    let best = p.anchors[0]
    if (p.anchors.length > 1) {
      let bestScore = -Infinity
      for (const a of p.anchors) {
        const ax = s.x + a.x
        const ay = s.y + a.y
        const score = (towardX - ax) * a.ox + (towardY - ay) * a.oy
        if (score > bestScore) {
          bestScore = score
          best = a
        }
      }
    }
    return { ...best, cx: s.x + best.x, cy: s.y + best.y }
  }

  // --- coordinate helpers ---------------------------------------------------
  const toWorld = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return { x: 0, y: 0 }
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const local = pt.matrixTransform(ctm.inverse())
    return { x: (local.x - view.tx) / view.scale, y: (local.y - view.ty) / view.scale }
  }

  // --- drag a library part in from the Parts panel (#159) -------------------
  // While a part is dragged over the canvas we mark it (a dashed frame cues the
  // drop). On drop, resolve the part and hand it to `onDropPart` positioned so its
  // body centres under the cursor (x/y is the body's top-left).
  const [dropActive, setDropActive] = useState(false)
  const isPartDrag = (dt: DataTransfer): boolean => Array.from(dt.types).includes(PART_DRAG_MIME)

  const onCanvasDragOver = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!onDropPart || !isPartDrag(e.dataTransfer)) return
    e.preventDefault() // required for the drop to fire
    e.dataTransfer.dropEffect = 'copy'
    if (!dropActive) setDropActive(true)
  }

  const onCanvasDragLeave = (e: ReactDragEvent<HTMLDivElement>): void => {
    // Only clear when the pointer actually leaves the canvas, not when it crosses
    // between the canvas's own children.
    if (e.currentTarget === e.target) setDropActive(false)
  }

  const onCanvasDrop = (e: ReactDragEvent<HTMLDivElement>): void => {
    if (!onDropPart) return
    setDropActive(false)
    const payload = decodePartDrag(e.dataTransfer)
    if (!payload) return
    e.preventDefault()
    const def = resolvePart(payload.libraryId, payload.partId)
    if (!def) return
    const w = toWorld({ clientX: e.clientX, clientY: e.clientY })
    onDropPart(payload.libraryId, def, { x: w.x - PART_BODY_W / 2, y: w.y - PART_BODY_W / 2 })
  }

  /** Find the pin dot NEAREST a world point (within a screen-constant tolerance).
   *  The tolerance is divided by the zoom so the grab radius stays ~constant on
   *  screen, and we pick the closest dot so dense footprints don't mis-select by
   *  iteration order. */
  const dotAt = (wx: number, wy: number, tolPx: number = DOT_TOL): { endpoint: string } | null => {
    // tolPx is SCREEN pixels: divide out the zoom AND the svg's viewBox-fit
    // scale, so the grab radius doesn't shrink when the pane is narrow (#525).
    const ctmScale = svgRef.current?.getScreenCTM()?.a || 1
    const tol = tolPx / (view.scale * ctmScale)
    let bestEp: string | null = null
    let bestD = tol
    for (const s of subjects) {
      for (const p of s.pins) {
        for (const a of p.anchors) {
          const d = Math.hypot(wx - (s.x + a.x), wy - (s.y + a.y))
          if (d < bestD) {
            bestD = d
            bestEp = endpointOf(s.key, p.name, p.index)
          }
        }
      }
    }
    return bestEp ? { endpoint: bestEp } : null
  }

  // --- mutations ------------------------------------------------------------
  // Persist, recording which board the wiring is against (self-describing file).
  // Only stamp the board when the project has none yet, or it already matches the
  // shown board — NEVER silently rebind an existing project to a different board
  // (BoardGraph keeps the shown board in sync with robot.board, so a mismatch only
  // exists for the brief window before that effect runs).
  const persist = (next: RobotDefinition): void => {
    if (boardDef && (!next.board || next.board === boardDef.id)) {
      onChange({ ...next, board: boardDef.id })
    } else {
      onChange(next)
    }
  }

  /** When snap is on, nudge a proposed body origin so the subject's TOP-LEFT
   *  pin lands on the nearest 2.54 mm grid intersection (world 0 is a grid line,
   *  matching the drawn paper grid). No-op when snap is off / no pins. */
  const snapOrigin = (key: string, x: number, y: number): { x: number; y: number } => {
    if (!snapEnabled) return { x, y }
    const s = subjByKey.get(key)
    const step = GRID_PITCH_MM * pxPerMm
    if (!s || !(step > 0)) return { x, y }
    // The top-left pin anchor (smallest x + y, tie-broken by x), in subject-local
    // coords — pins live on `PlacedPin.anchors`.
    let tlx = Infinity
    let tly = Infinity
    let best = Infinity
    for (const p of s.pins) {
      for (const a of p.anchors) {
        const sum = a.x + a.y
        if (sum < best - 1e-6 || (Math.abs(sum - best) < 1e-6 && a.x < tlx)) {
          best = sum
          tlx = a.x
          tly = a.y
        }
      }
    }
    if (!Number.isFinite(best)) return { x, y }
    const pinX = x + tlx
    const pinY = y + tly
    return {
      x: x + (Math.round(pinX / step) * step - pinX),
      y: y + (Math.round(pinY / step) * step - pinY)
    }
  }

  /**
   * Does a carrier mount accept a dragged board (#166)? STRUCTURAL when the mount
   * has imprinted pins — the board's pin signature must match the socket's (so a
   * XIAO 2040/2350/compatible all seat) — else a legacy footprint-NAME match for
   * mounts authored before the imprint tooling. `sig`/`footprint` describe the
   * dragged board; `cpart` is the resolved carrier part.
   */
  const mountAccepts = (
    cpart: PartDefinition,
    m: { id: string; footprint: string; ref?: { lib: string; part: string } },
    sig: string,
    footprint: string | undefined
  ): boolean => {
    // A board that declares the SAME footprint name always fits: the tag is the
    // author saying "this is that socket", which covers a family member with a few
    // extra pins (an UNO R4 WiFi's OFF/GND/VRTC header) that changes its
    // structural signature without changing what it plugs into.
    if (footprint && m.footprint === footprint) return true
    // Prefer the SOURCE board the footprint was imprinted from (#166): comparing the
    // dragged board against it is rotation-INDEPENDENT — a footprint imprinted at 90°
    // still accepts the same (un-rotated) board, because the imprint's rotation is
    // only how it's drawn, not what fits. (The imprinted pins' own signature IS
    // orientation-specific, so it would reject a board unless drawn at the same angle.)
    if (m.ref) {
      const ref = resolvePart(m.ref.lib, m.ref.part)
      if (ref) return sig !== '' && signaturesMatch(partSignature(ref), sig)
    }
    // No installed source → the imprinted pins' signature, else a legacy name match.
    const msig = mountSignature(cpart, m.id)
    return !!msig && sig !== '' && signaturesMatch(msig, sig)
  }
  /**
   * A free carrier mount the dragged board could seat in: structurally compatible
   * (or legacy footprint-name compatible), unoccupied, and under the drop point.
   */
  const mountUnderFor = (
    dragged: PartDefinition | null | undefined,
    excludeKey: string,
    cx: number,
    cy: number
  ): { carrier: string; mount: string } | null => {
    const sig = dragged ? partSignature(dragged) : ''
    const footprint = dragged?.footprint
    if (!sig && !footprint) return null
    for (const carrier of carriers) {
      if (carrier.id === excludeKey) continue
      const body = placedBody.get(carrier.id)
      const cpart = carrier.def
      if (!body || !cpart?.mounts?.length) continue
      for (const m of cpart.mounts) {
        if (!mountAccepts(cpart, m, sig, footprint)) continue
        // One thing per socket — a mount taken by a placed part OR by the board
        // (which seats here too, #166) isn't a drop target.
        const takenByPart = robot.parts.some(
          (p) => p.id !== excludeKey && p.mountedOn === carrier.id && p.mount === m.id
        )
        const takenByBoard =
          excludeKey !== 'board' && robot.boardMountedOn === carrier.id && robot.boardMount === m.id
        if (takenByPart || takenByBoard) continue
        const mp = carrierPoint(body, m.x, m.y)
        const mx = mp.x
        const my = mp.y
        // Generous radius: you're aiming at a socket, not a pixel.
        if (Math.hypot(cx - mx, cy - my) <= Math.min(body.w, body.h) * 0.55) {
          return { carrier: carrier.id, mount: m.id }
        }
      }
    }
    return null
  }
  const mountUnder = (key: string, cx: number, cy: number): { carrier: string; mount: string } | null => {
    const rp = robot.parts.find((p) => p.id === key)
    return mountUnderFor(rp ? resolvePart(rp.lib, rp.part) : undefined, key, cx, cy)
  }

  const moveBox = (key: string, x: number, y: number): void => {
    const snapped = snapOrigin(key, x, y)
    x = snapped.x
    y = snapped.y
    if (key === 'board') {
      // The MCU seats into a compatible free carrier socket too (#166): from then
      // on it's drawn at the mount and moves with the carrier. Dropping it elsewhere
      // un-seats it (drag it off the carrier to take it back out).
      const bs = subjByKey.get('board')
      const seat = mountUnderFor(
        boardPart,
        'board',
        x + (bs?.bodyDX ?? 0) + (bs?.w ?? 0) / 2,
        y + (bs?.bodyDY ?? 0) + (bs?.h ?? 0) / 2
      )
      persist({
        ...robot,
        boardX: x,
        boardY: y,
        boardMountedOn: seat?.carrier,
        boardMount: seat?.mount
      })
      return
    }
    // Dropping a board onto a compatible free socket SEATS it — from then on its
    // position comes from the carrier. Dropping it anywhere else un-seats it, so
    // dragging a seated board off its carrier is how you take it back out.
    const s = subjByKey.get(key)
    const seat = mountUnder(key, x + (s?.bodyDX ?? 0) + (s?.w ?? 0) / 2, y + (s?.bodyDY ?? 0) + (s?.h ?? 0) / 2)
    persist({
      ...robot,
      parts: robot.parts.map((p) =>
        p.id === key
          ? seat
            ? { ...p, x, y, mountedOn: seat.carrier, mount: seat.mount }
            : { ...p, x, y, mountedOn: undefined, mount: undefined }
          : p
      )
    })
  }
  const addConnection = (from: string, to: string): void => {
    if (from === to) return
    const id = connectionId(from, to)
    if (robot.connections.some((c) => c.id === id || (c.from === to && c.to === from))) return
    const net: RobotNet =
      pinNet(from) === 'vcc' || pinNet(to) === 'vcc'
        ? 'vcc'
        : pinNet(from) === 'gnd' || pinNet(to) === 'gnd'
          ? 'gnd'
          : 'signal'
    const conn: RobotConnection = { id, from, to, net }
    // Index the palette by EXISTING signal wires only (vcc/gnd don't consume a
    // colour), so signal wires stay visually distinct.
    if (net === 'signal') {
      conn.color = signalColor(robot.connections.filter((c) => (c.net ?? 'signal') === 'signal').length)
    }
    persist({ ...robot, connections: [...robot.connections, conn] })
  }

  // --- Cables (#164/#165) ----------------------------------------------------
  // A part's connector pins are appended after its header pins (partLifelikePins /
  // netlist flattenPartPins). Resolve an endpoint to the CONNECTOR it belongs to,
  // so a connector→connector drag lays a whole lead at once — and so a lead that
  // doesn't fit can be refused with a reason instead of quietly wiring nonsense.
  type EndpointConn = { key: string; connIndex: number; conn: PartConnector; endpoints: string[] }
  const parseEp = (ep: string): { key: string; index: number } => {
    const hash = ep.lastIndexOf('#')
    const index = hash >= 0 ? parseInt(ep.slice(hash + 1), 10) : -1
    const head = hash >= 0 ? ep.slice(0, hash) : ep
    const dot = head.indexOf('.')
    return { key: dot >= 0 ? head.slice(0, dot) : head, index }
  }
  /** The connector contacts of a part def as [firstPinIndex, connector] pairs —
   *  connector contacts are numbered after the header pins. */
  /**
   * Every connector on a part — stored in `connectors[]` OR a housed group (#673)
   * — with the flat endpoint index of each of its contacts.
   *
   * Indices come from pin IDENTITY, not base+offset arithmetic: a housed group's
   * contacts are header pins, so their indices sit wherever those pins do rather
   * than in a contiguous block at the end.
   */
  const connectorRanges = (def: PartDefinition): { idx: number[]; conn: PartConnector }[] =>
    allConnectors(def).map((conn) => ({ conn, idx: connectorEndpointIndices(def, conn) }))
  const endpointConnector = (endpoint: string): EndpointConn | null => {
    const { key, index } = parseEp(endpoint)
    const def = subjByKey.get(key)?.partDef
    if (!def) return null
    const ranges = connectorRanges(def)
    for (let ci = 0; ci < ranges.length; ci++) {
      const { idx, conn } = ranges[ci]
      if (idx.includes(index)) {
        const endpoints = conn.pins.map((pin, pi) => endpointOf(key, pin.name, idx[pi]))
        return { key, connIndex: ci, conn, endpoints }
      }
    }
    return null
  }
  /**
   * Lay a cable between two connectors: one wire per joined contact, all sharing a
   * cable id so they colour, select and delete as a single lead.
   *
   * WHICH contacts join comes from `pairContacts`, never from the drag direction —
   * so a servo lead dragged on "backwards" still lands Signal→Signal, V+→V+,
   * GND→GND. A pair that doesn't fit is refused outright (the caller has already
   * shown the reason while dragging).
   */
  const makeCable = (a: EndpointConn, b: EndpointConn): void => {
    const fit = connectorFit(a.conn, b.conn)
    if (!fit.ok) return
    const cable = `cable-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const has = (id: string, f: string, t: string): boolean =>
      robot.connections.some((c) => c.id === id || (c.from === t && c.to === f))
    const added: RobotConnection[] = []
    for (const [ia, ib] of fit.pairs) {
      const from = a.endpoints[ia]
      const to = b.endpoints[ib]
      if (!from || !to || from === to) continue
      const id = connectionId(from, to)
      if (has(id, from, to)) continue
      const role = cableRole(a.conn.pins[ia])
      const net: RobotNet = role === 'gnd' ? 'gnd' : role === 'pwr' ? 'vcc' : 'signal'
      added.push({ id, from, to, net, cable })
    }
    if (added.length) persist({ ...robot, connections: [...robot.connections, ...added] })
  }

  /**
   * Every connector on the canvas as a droppable BODY — its centre (the mean of
   * its contacts) and a radius covering the housing. A Grove socket's contacts are
   * 2 mm apart, so requiring a hit on one exact contact makes cables fiddly to
   * land; the whole socket is the target instead.
   */
  /** `angle` is the socket's OWN facing (degrees), from its contact normals — it
   *  belongs to the part the connector is mounted on, not to whatever is wired to
   *  it (#647). */
  /** `w`/`h` are the housing's REAL footprint in canvas px — length along the
   *  contacts × depth across them — as opposed to `r`, which stays a generous
   *  drag target. */
  type ConnectorTarget = EndpointConn & {
    cx: number
    cy: number
    r: number
    angle: number
    w: number
    h: number
  }
  const connectorTargets: ConnectorTarget[] = []
  for (const s of subjects) {
    const def = s.partDef
    if (!def) continue
    connectorRanges(def).forEach(({ idx, conn }, ci) => {
      const pts: { x: number; y: number }[] = []
      const endpoints: string[] = []
      for (const p of s.pins) {
        const at = idx.indexOf(p.index)
        if (at < 0) continue
        endpoints[at] = endpointOf(s.key, p.name, p.index)
        for (const a of p.anchors) pts.push({ x: s.x + a.x, y: s.y + a.y })
      }
      if (pts.length < 2 || endpoints.length !== conn.pins.length) return
      // The HOUSING's centre — `conn.x/conn.y` put through the body's own
      // transform, which is exactly where `PartBody` draws the socket glyph, for
      // a `connectors[]` entry and a housed group alike (#772). This used to be
      // the mean of the CONTACT anchors, and those sit at the housing's front
      // edge, not at its middle: every plug (and every drop-target ring) on a
      // `connectors[]` socket was half a housing-depth adrift of the socket.
      //
      // The SCHEMATIC view has no body to place against, so it keeps the mean of
      // the terminals — there the "socket" is a group of stubs on a symbol, and
      // a board position would mean nothing.
      const centre = bodyPoint(s, conn.x, conn.y) ?? {
        x: pts.reduce((n, p) => n + p.x, 0) / pts.length,
        y: pts.reduce((n, p) => n + p.y, 0) / pts.length
      }
      const cx = centre.x
      const cy = centre.y
      // Pad the contact span so the target covers the housing, not just the pins.
      const r = Math.max(...pts.map((p) => Math.hypot(p.x - cx, p.y - cy))) * 1.6
      // The housing's real size, from the SAME function that draws the socket, so
      // a plug can't disagree with the thing it seats on — measured in the BODY's
      // frame and then scaled with the body, in that order (see
      // `seatedConnectorSize`).
      const mmW = def.dimensions?.width ?? 0
      const pxPerMm = s.box && mmW > 0 ? s.box.w / mmW : 0
      const size = seatedConnectorSize(conn, pxPerMm, s.scale ?? 1)
      connectorTargets.push({
        key: s.key,
        connIndex: ci,
        conn,
        endpoints,
        cx,
        cy,
        r,
        // One rule for every connector, stored or housed: the shell lies along
        // its contacts and the lead leaves one end (#697). Turned with the placed
        // part, exactly as the contact normals are.
        angle: housingPlugAngle(conn) + (s.rotation ?? 0),
        w: size.w,
        h: size.h
      })
    })
  }
  /**
   * The supply each placed part is sitting on, from the DC solve (#698) — it lights
   * a part's power LED.
   *
   * `undefined` means "nothing solved", which is NOT the same as 0 V: with no
   * source and no electrical models there is nothing to read, and a dark LED would
   * assert the part is unpowered on the strength of knowing nothing. Once a solve
   * HAS run, a part whose power pin reaches no node simply isn't connected to it —
   * that is a real 0 V, and the LED is right to go out.
   */
  const supplyByKey = new Map<string, number>()
  if (voltage?.ready) {
    for (const s2 of subjects) {
      if (s2.kind !== 'part') continue
      const pins = s2.pins.map((p) => ({ net: p.net, endpoint: endpointOf(s2.key, p.name, p.index) }))
      supplyByKey.set(s2.key, partSupplyVoltage(pins, voltage.byEndpoint) ?? 0)
    }
  }

  /** Every endpoint that sits in a connector, and which one — so a cabled wire can
   *  ask where its plug is rather than where its own contact points. */
  const targetByEndpoint = new Map<string, ConnectorTarget>()
  for (const t of connectorTargets) for (const ep of t.endpoints) if (ep) targetByEndpoint.set(ep, t)

  /** The connector body nearest a world point, if the point is inside it. */
  const connectorAt = (wx: number, wy: number): ConnectorTarget | null => {
    let best: ConnectorTarget | null = null
    let bestD = Infinity
    for (const t of connectorTargets) {
      const d = Math.hypot(wx - t.cx, wy - t.cy)
      if (d <= t.r && d < bestD) {
        bestD = d
        best = t
      }
    }
    return best
  }
  /** The real conductor colour of a cabled wire — a Grove lead's yellow/white/
   *  red/black, a servo lead's orange/red/brown — so a cable reads as one
   *  identifiable lead rather than four net-coloured wires. */
  const conductorColourFor = (c: RobotConnection): string | undefined => {
    if (!c.cable) return undefined
    const ec = endpointConnector(c.from) ?? endpointConnector(c.to)
    if (!ec) return undefined
    const contact = ec.endpoints.indexOf(c.from)
    const i = contact >= 0 ? contact : ec.endpoints.indexOf(c.to)
    return i < 0 ? undefined : conductorColour(ec.conn.kind, i)
  }

  const removeConnection = (id: string): void =>
    persist({ ...robot, connections: robot.connections.filter((c) => c.id !== id) })
  // Remove a wire — or, if it's part of a cable, all of that cable's wires at once.
  const removeWireOrCable = (id: string): void => {
    const cable = robot.connections.find((c) => c.id === id)?.cable
    persist({
      ...robot,
      connections: robot.connections.filter((c) => (cable ? c.cable !== cable : c.id !== id))
    })
  }
  // Re-attach a wire's grabbed end to a new pin: drop the OLD connection + add the
  // new one in ONE persist (separate remove+add would clobber via stale closures).
  const reconnectWire = (oldId: string, from: string, to: string): void => {
    if (from === to) return
    const id = connectionId(from, to)
    const rest = robot.connections.filter(
      (c) => c.id !== oldId && c.id !== id && !(c.from === to && c.to === from)
    )
    const net: RobotNet =
      pinNet(from) === 'vcc' || pinNet(to) === 'vcc'
        ? 'vcc'
        : pinNet(from) === 'gnd' || pinNet(to) === 'gnd'
          ? 'gnd'
          : 'signal'
    const conn: RobotConnection = { id, from, to, net }
    if (net === 'signal') {
      conn.color = signalColor(rest.filter((c) => (c.net ?? 'signal') === 'signal').length)
    }
    persist({ ...robot, connections: [...rest, conn] })
  }
  const setConnectionColor = (id: string, color: string): void =>
    persist({ ...robot, connections: robot.connections.map((c) => (c.id === id ? { ...c, color } : c)) })

  // --- pinned wire routing (#1173) ------------------------------------------
  /** Snap a pinned point to the 2.54 mm grid when snap-to-grid is on, so a wire
   *  routed down a channel lines up with the parts either side of it. */
  const snapPin = (x: number, y: number): RobotWaypoint => {
    const step = GRID_PITCH_MM * pxPerMm
    if (!snapEnabled || !(step > 0)) return { x, y }
    return { x: Math.round(x / step) * step, y: Math.round(y / step) * step }
  }
  /** Rewrite one wire's pin list (dropping the field entirely when it empties,
   *  so an unpinned wire's robot.yml entry is exactly what it always was). */
  const setWirePins = (id: string, pins: RobotWaypoint[]): void =>
    persist({
      ...robot,
      connections: robot.connections.map((c) => {
        if (c.id !== id) return c
        if (pins.length) return { ...c, waypoints: pins.map((p) => ({ x: p.x, y: p.y })) }
        // An unpinned wire carries NO `waypoints` key at all, so its robot.yml
        // entry goes back to being exactly what it was before it was ever pinned.
        const rest: RobotConnection = { ...c }
        delete rest.waypoints
        return rest
      })
    })
  /** Pin the wire at `(x, y)` — inserted into the leg the point is nearest, so
   *  the run keeps the shape it was dragged into. Returns where it landed. */
  const addWirePin = (id: string, x: number, y: number): number => {
    const c = robot.connections.find((w) => w.id === id)
    const e = c && wireEnds(c)
    if (!c || !e) return -1
    const pins = c.waypoints ?? []
    const at = pinInsertIndex(
      { x: e.ax, y: e.ay, ox: e.aox, oy: e.aoy },
      { x: e.bx, y: e.by, ox: e.box, oy: e.boy },
      pins,
      { x, y }
    )
    const next = [...pins]
    next.splice(at, 0, snapPin(x, y))
    setWirePins(id, next)
    return at
  }
  /** Move an existing pin to a new place on the canvas. */
  const moveWirePin = (id: string, index: number, x: number, y: number): void => {
    const pins = robot.connections.find((w) => w.id === id)?.waypoints
    if (!pins || !pins[index]) return
    setWirePins(
      id,
      pins.map((p, i) => (i === index ? snapPin(x, y) : p))
    )
  }
  /** Take a pin out again — a click on one un-pins it (the wire re-routes
   *  through whatever pins are left, or springs back to automatic with none). */
  const removeWirePin = (id: string, index: number): void => {
    const pins = robot.connections.find((w) => w.id === id)?.waypoints
    if (!pins || !pins[index]) return
    setWirePins(
      id,
      pins.filter((_, i) => i !== index)
    )
  }
  // Remove a placed part AND any wires that reference it (no dangling endpoints).
  const removePart = (key: string): void => {
    // Never the microcontroller. It has no entry in `parts`, so the parts filter
    // below is a no-op for it — but the CONNECTIONS filter is not, and would strip
    // every wire attached to the board. The MCU is changed with the picker.
    if (key === BOARD_KEY) return
    if (selectedKey === key) setSelectedKey(null) // drop a stale selection
    // The part's Build body is NOT deleted with it (#626: it may be jointed into
    // the robot by now — flag, don't auto-delete). Record the stranded link here,
    // at the only moment anything still remembers it (the reference lives on the
    // part being removed); the #717 sync reconcile offers keep / remove / re-add.
    // A LEGACY row (pre-#716, no urdfLink) records the name the link mint would
    // have used instead — the plan tolerates `_N` suffixes and drops entries
    // that match nothing, so a guess is safe and forgetting is not.
    const doomed = robot.parts.find((p) => p.id === key)
    const orphan =
      doomed &&
      (doomed.urdfLink ||
        linkBaseName(resolvePart(doomed.lib, doomed.part)?.name || doomed.part))
    const model = orphan
      ? {
          ...(robot.robot ?? {}),
          orphanedLinks: [...new Set([...(robot.robot?.orphanedLinks ?? []), orphan])]
        }
      : robot.robot
    persist({
      ...robot,
      ...(model ? { robot: model } : {}),
      parts: robot.parts.filter((p) => p.id !== key),
      connections: robot.connections.filter(
        (c) => parseEndpoint(c.from).key !== key && parseEndpoint(c.to).key !== key
      )
    })
  }

  // Rotate a placed part 90° clockwise (#176). Wires follow the rotated pins.
  const rotatePart = (key: string): void =>
    persist({
      ...robot,
      parts: robot.parts.map((p) => (p.id === key ? { ...p, rotation: normRot((p.rotation ?? 0) + 90) } : p))
    })

  // Rename a placed part — a display-only alias; the part's properties are untouched.
  const renamePart = (key: string, label: string): void =>
    persist({
      ...robot,
      parts: robot.parts.map((p) => (p.id === key ? { ...p, label: label.trim() || undefined } : p))
    })

  // Duplicate a placed part: a copy with a fresh unique id, offset a little so it
  // doesn't sit exactly on the original; the copy becomes the selection.
  const duplicatePart = (key: string): void => {
    const src = robot.parts.find((p) => p.id === key)
    if (!src) return
    const ids = new Set(['board', ...robot.parts.map((p) => p.id)])
    let id = src.part
    let n = 2
    while (ids.has(id)) id = `${src.part}${n++}`
    // Use the source's on-screen position (a never-moved part has no x/y of its own).
    const s = subjByKey.get(key)
    const copy: RobotPart = { ...src, id, x: (src.x ?? s?.x ?? 60) + 30, y: (src.y ?? s?.y ?? 90) + 30 }
    // The clone must NOT inherit the source's Build-body link (#716) — urdfLink
    // is a 1:1 part↔link identity, and an aliased copy would make a deletion (or
    // the #717 sync) target the ORIGINAL's 3-D body. The clone starts link-less;
    // the sync offers it a body of its own.
    delete copy.urdfLink
    persist({ ...robot, parts: [...robot.parts, copy] })
    setSelectedKey(id)
  }

  // Save the project/robot name + description into robot.yml (#179).
  const commitRobotMeta = (patch: { name?: string; description?: string }): void =>
    persist({
      ...robot,
      name: patch.name !== undefined ? patch.name.trim() || undefined : robot.name,
      description: patch.description !== undefined ? patch.description.trim() || undefined : robot.description
    })

  // --- pointer handlers -----------------------------------------------------
  // Live touch points (by pointerId, client coords) — a second finger turns the
  // gesture into a pinch-zoom (#525); pointer events fire per-finger so this map
  // is the only way to see both at once.
  const touchPtsRef = useRef(new Map<number, { x: number; y: number }>())

  /** Client → svg viewBox coordinates (view transform NOT applied — the pinch
   *  math needs the fixed frame that `view` maps world space into). */
  const toLocal = (p: { clientX: number; clientY: number }): { x: number; y: number } => {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return { x: 0, y: 0 }
    const pt = svg.createSVGPoint()
    pt.x = p.clientX
    pt.y = p.clientY
    const local = pt.matrixTransform(ctm.inverse())
    return { x: local.x, y: local.y }
  }

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>): void => {
    // Any pointer interaction (drag-pan, pinch, moving a part) takes the view
    // back under direct control — a glide still playing would fight it.
    cancelViewEase()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    // Any new gesture supersedes the last refusal notice (#771).
    if (refusal) setRefusal(null)
    // A net highlight (ERC "Show me") is dismissed by any click on the board — the
    // first click just clears it and does nothing else.
    if (highlight) {
      highlight.clear()
      return
    }
    const touch = e.pointerType === 'touch'
    if (touch) {
      touchPtsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      // A SECOND finger: whatever the first was doing becomes a pinch-zoom
      // (any in-flight box/wire drag is discarded — nothing has committed yet).
      if (touchPtsRef.current.size === 2) {
        const [a, b] = [...touchPtsRef.current.values()]
        const mid = { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }
        const l = toLocal(mid)
        dragRef.current = {
          kind: 'pinch',
          pinchDist: Math.hypot(a.x - b.x, a.y - b.y),
          pinchScale: view.scale,
          pinchWX: (l.x - view.tx) / view.scale,
          pinchWY: (l.y - view.ty) / view.scale
        }
        force((n) => n + 1)
        return
      }
    }
    const w = toWorld(e)
    // Fingers are far less precise than a mouse — grow the pin grab radius (#525).
    const dot = dotAt(w.x, w.y, touch ? TOUCH_DOT_TOL : DOT_TOL)
    // Meter open (#620): a pad tap reads its voltage instead of wiring; a tap on
    // empty space still pans (so you can reposition the board while probing).
    if (meterOpen && dot) {
      probePad(dot.endpoint)
      return
    }
    if (dot) {
      dragRef.current = { kind: 'wire', from: dot.endpoint, cx: w.x, cy: w.y }
      // Touch has no hover — surface the grabbed pin's chips like a mouse-over
      // would (persists after the tap; see the touch guard on pointerleave).
      if (touch) {
        const ep = parseEndpoint(dot.endpoint)
        setHover({ key: ep.key, pin: ep.index })
      }
      force((n) => n + 1)
      return
    }
    // A subject under the pointer? → drag it (topmost first).
    let hit = [...subjects].reverse().find((s) => w.x >= s.hit.x && w.x <= s.hit.x + s.hit.w && w.y >= s.hit.y && w.y <= s.hit.y + s.hit.h)
    // Alt/Option-drag on a seated part grabs the stack by its carrier: a shield
    // that covers its Arduino leaves nothing of the board itself to grab.
    if (hit && e.altKey) {
      const carrierKey =
        hit.key === 'board' ? robot.boardMountedOn : robot.parts.find((p) => p.id === hit?.key)?.mountedOn
      const carrierSubject = carrierKey ? subjects.find((s) => s.key === carrierKey) : undefined
      if (carrierSubject) hit = carrierSubject
    }
    if (hit) {
      // Tapping a part/board reveals its pin capability chips (#525) — the touch
      // analogue of hovering it.
      if (touch) setHover({ key: hit.key, pin: null })
      dragRef.current = { kind: 'box', boxKey: hit.key, startX: w.x, startY: w.y, ox: hit.x, oy: hit.y }
      return
    }
    // Empty space → pan.
    if (touch) setHover(null)
    dragRef.current = { kind: 'pan', panX: e.clientX, panY: e.clientY, panTX: view.tx, panTY: view.ty }
  }

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (e.pointerType === 'touch' && touchPtsRef.current.has(e.pointerId)) {
      touchPtsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const d = dragRef.current
    if (!d) return
    if (d.kind === 'pin') {
      // Routing a wire by hand (#1173): the pinned point follows the cursor, and
      // the wire is drawn through it live so you can see the route you're making.
      const w = toWorld(e)
      d.liveX = w.x
      d.liveY = w.y
      if (Math.hypot(w.x - (d.startX ?? w.x), w.y - (d.startY ?? w.y)) * view.scale > DRAG_DEADZONE_PX) d.moved = true
      force((n) => n + 1)
      return
    }
    if (d.kind === 'pinch') {
      if (touchPtsRef.current.size < 2) return
      const [a, b] = [...touchPtsRef.current.values()]
      const scale = clampScale(
        (d.pinchScale ?? 1) * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, d.pinchDist ?? 1))
      )
      // Keep the world point that started under the fingers' midpoint pinned to
      // the CURRENT midpoint — zoom about the pinch, and two-finger pan for free.
      const l = toLocal({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 })
      setView({ scale, tx: l.x - (d.pinchWX ?? 0) * scale, ty: l.y - (d.pinchWY ?? 0) * scale })
      return
    }
    if (d.kind === 'pan') {
      // Only count as a real pan past a small dead-zone, so a jittered click on
      // empty space still deselects rather than being treated as a pan.
      if (Math.hypot(e.clientX - (d.panX ?? 0), e.clientY - (d.panY ?? 0)) > DRAG_DEADZONE_PX) d.moved = true
      const ctm = svgRef.current?.getScreenCTM()
      const s = ctm && ctm.a ? ctm.a : 1
      setView((v) => ({
        ...v,
        tx: (d.panTX ?? 0) + (e.clientX - (d.panX ?? 0)) / s,
        ty: (d.panTY ?? 0) + (e.clientY - (d.panY ?? 0)) / s
      }))
      return
    }
    const w = toWorld(e)
    if (d.kind === 'box') {
      // Dead-zone: a sub-pixel jitter while clicking a part must not flip it to a
      // move (which would skip selection and dirty robot.yml with a no-op shift).
      if (!d.moved && Math.hypot(w.x - (d.startX ?? 0), w.y - (d.startY ?? 0)) * view.scale <= DRAG_DEADZONE_PX) return
      d.moved = true
      d.liveX = (d.ox ?? 0) + (w.x - (d.startX ?? 0))
      d.liveY = (d.oy ?? 0) + (w.y - (d.startY ?? 0))
      force((n) => n + 1)
      return
    }
    if (d.kind === 'wire') {
      d.cx = w.x
      d.cy = w.y
      force((n) => n + 1)
    }
  }

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (e.pointerType === 'touch') {
      touchPtsRef.current.delete(e.pointerId)
      // Lifting a finger out of a pinch: the gesture is over (the remaining
      // finger must not resume as a stray pan/drag from wherever it sits).
      if (dragRef.current?.kind === 'pinch') {
        if (touchPtsRef.current.size === 0) {
          dragRef.current = null
          force((n) => n + 1)
        }
        return
      }
    }
    const d = dragRef.current
    dragRef.current = null
    if (d?.kind === 'pin') {
      // Let go of a wire → it STAYS (#1173). Dragging the wire itself drops a new
      // pin where you released it; dragging an existing pin moves that one; and a
      // click with no drag on a pin takes it out again (the wire re-routes through
      // what's left). A click on the wire itself is just a select — done on
      // pointer-down — so nothing happens here.
      const act = pinDropAction(!!d.moved, d.pinIndex)
      if (d.boxKey && d.liveX != null && d.liveY != null && d.startX != null && d.startY != null) {
        let at = -1
        if (act === 'move' && d.pinIndex != null) {
          moveWirePin(d.boxKey, d.pinIndex, d.liveX, d.liveY)
          at = d.pinIndex
        } else if (act === 'add') {
          at = addWirePin(d.boxKey, d.liveX, d.liveY)
        } else if (act === 'remove' && d.pinIndex != null) {
          removeWirePin(d.boxKey, d.pinIndex)
        }
        // Settle: a short ring-down about the point it was pinned to, scaled from
        // (but much smaller than) the throw of the drag.
        if (at >= 0) {
          const ox = Math.max(-PIN_SETTLE_MAX, Math.min(PIN_SETTLE_MAX, (d.liveX - d.startX) * PIN_SETTLE_K))
          const oy = Math.max(-PIN_SETTLE_MAX, Math.min(PIN_SETTLE_MAX, (d.liveY - d.startY) * PIN_SETTLE_K))
          startWobble(d.boxKey, at, ox, oy)
        }
      }
      force((n) => n + 1)
      return
    }
    if (d?.kind === 'box' && d.moved && d.boxKey && d.liveX != null && d.liveY != null) {
      moveBox(d.boxKey, d.liveX, d.liveY)
      return
    }
    // A click (no drag) on a placed part OR the microcontroller selects it (#648 —
    // the MCU is a component like any other, so it highlights in the browser too);
    // a click on empty space clears the selection. Either way, end any rename.
    // Selecting the board deliberately does NOT open the part mini-toolbar (see
    // `selPart`) — there is nothing to rotate/rename/delete on it.
    if (d?.kind === 'box' && !d.moved) {
      const s = d.boxKey ? subjByKey.get(d.boxKey) : undefined
      const selectable = s?.kind === 'part' || s?.kind === 'board'
      const nextSel = renderMode === 'lifelike' && selectable ? (d.boxKey ?? null) : null
      setSelectedKey(nextSel)
      setSelectedWire(null) // a part click clears any wire selection
      setRenameText(null)
      // Focus the canvas so the Delete/Backspace shortcut targets THIS view (only
      // when a part is actually selected — don't steal focus on a clear-click).
      if (nextSel) rootRef.current?.focus()
      // A touch tap set `hover` while dragRef still suppressed the chips — make
      // sure the tap's end repaints even when the selection didn't change (#525).
      force((n) => n + 1)
      return
    }
    if (d?.kind === 'pan' && !d.moved) {
      setSelectedKey(null)
      setSelectedWire(null) // empty-space click clears the wire selection too
      setRenameText(null)
      force((n) => n + 1)
      return
    }
    if (d?.kind === 'wire' && d.from) {
      const w = toWorld(e)
      const target = dotAt(w.x, w.y, e.pointerType === 'touch' ? TOUCH_DOT_TOL : DOT_TOL)
      if (d.reconnectId) {
        // Re-attaching an existing wire's end: land it on a new pin, else DELETE it —
        // a disconnected end dropped on empty space removes the wire (a release back on
        // its own pin re-attaches it, so a plain grab-and-release is a no-op).
        if (target && target.endpoint !== d.from) reconnectWire(d.reconnectId, d.from, target.endpoint)
        else removeConnection(d.reconnectId)
      } else {
        // Dragging between two DIFFERENT connectors lays the whole cable as one
        // lead; otherwise it's a single pin-to-pin wire. A drag that STARTED on a
        // connector may also be dropped anywhere on the target SOCKET rather than
        // on one 2 mm contact — that's the snap.
        const ca = endpointConnector(d.from)
        const cb =
          (target ? endpointConnector(target.endpoint) : null) ??
          (ca ? connectorAt(w.x, w.y) : null)
        const differentConnector = ca && cb && !(ca.key === cb.key && ca.connIndex === cb.connIndex)
        if (differentConnector) {
          // A refused pairing lands as a MESSAGE rather than as nothing (#771).
          // The hover badge goes with the drag, so a release that quietly did
          // nothing read as a broken drag — the same thing a real bug looks like.
          const fit = connectorFit(ca.conn, cb.conn)
          if (fit.ok) {
            makeCable(ca, cb)
          } else if (fit.reason) {
            const at = connectorTargets.find(
              (x) => x.key === cb.key && x.connIndex === cb.connIndex
            )
            setRefusal({
              reason: fit.reason,
              cx: at?.cx ?? w.x,
              cy: at?.cy ?? w.y,
              r: at?.r ?? 24,
              seq: Date.now()
            })
          }
        } else if (target && target.endpoint !== d.from) {
          addConnection(d.from, target.endpoint)
        }
      }
      force((n) => n + 1)
    }
  }

  const onWheel = (e: WheelEvent<SVGSVGElement>): void => {
    cancelViewEase()
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    setView((v) => {
      const scale = clampScale(v.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1))
      if (!ctm || !svg) return { ...v, scale }
      const pt = svg.createSVGPoint()
      pt.x = e.clientX
      pt.y = e.clientY
      const local = pt.matrixTransform(ctm.inverse())
      const wx = (local.x - v.tx) / v.scale
      const wy = (local.y - v.ty) / v.scale
      return { scale, tx: local.x - wx * scale, ty: local.y - wy * scale }
    })
  }

  // Button zoom (− / +): zoom about the viewBox centre so the framed content stays
  // centred, mirroring the node-graph + Part Editor zoom controls.
  const zoomBy = (factor: number): void => {
    const v = viewRef.current
    const scale = clampScale(v.scale * factor)
    const cx = VIEW_W / 2
    const cy = VIEW_H / 2
    const wx = (cx - v.tx) / v.scale
    const wy = (cy - v.ty) / v.scale
    easeViewTo({ scale, tx: cx - wx * scale, ty: cy - wy * scale })
  }

  /** Jump to exactly 100%, keeping the viewport centre fixed. */
  const setZoom100 = (): void => {
    const v = viewRef.current
    const cx = VIEW_W / 2
    const cy = VIEW_H / 2
    const wx = (cx - v.tx) / v.scale
    const wy = (cy - v.ty) / v.scale
    easeViewTo({ scale: 1, tx: cx - wx, ty: cy - wy })
  }

  /** The clickable zoom readout toggles between 100% and fit-all. */
  const toggleZoom = (): void => {
    if (Math.abs(view.scale - 1) < 0.005) fitView(true)
    else setZoom100()
  }

  /** Frame a bounding box (viewBox coords) centred within the DRAWABLE area,
   *  padded. When the floating browser is open we inset the area's left edge by
   *  its footprint so the framed content sits to the RIGHT of the browser (never
   *  hidden under it). */
  const frameBounds = (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    animate = false
  ): void => {
    // Left inset ≈ the 14rem browser's share of the viewBox (it floats top-left).
    const insetL = browserOpen ? BROWSER_INSET : 0
    // Fit to what is visible across the whole STAGE, not to the viewBox — the SVG
    // letterboxes the viewBox whenever the pane's aspect differs from 1180:720.
    const a = stageViewArea(stageSize.w, stageSize.h)
    const next = fitTransform(
      { minX, minY, maxX, maxY },
      { areaX: a.x + insetL, areaW: a.w - insetL, areaY: a.y, areaH: a.h }
    )
    if (animate) easeViewTo(next)
    else {
      cancelViewEase()
      setView(next)
    }
  }

  /** Frame all subjects within the viewBox (a "fit" reset). */
  const fitView = (animate = false): void => {
    if (subjects.length === 0) {
      if (animate) easeViewTo({ tx: 0, ty: 0, scale: 1 })
      else {
        cancelViewEase()
        setView({ tx: 0, ty: 0, scale: 1 })
      }
      return
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const s of subjects) {
      // The DRAWN body, not `hit` — which is inflated upward to reserve room for a
      // title that is only drawn for the selected part now (#650). Fitting to it
      // padded every build with a strip of empty space along the top.
      minX = Math.min(minX, s.x)
      minY = Math.min(minY, s.y)
      maxX = Math.max(maxX, s.x + s.w)
      maxY = Math.max(maxY, s.y + s.h)
    }
    frameBounds(minX, minY, maxX, maxY, animate)
  }

  // The host's framed capture (see `captureRef`): the same fit → read →
  // restore the image export below does, for a host that serialises itself.
  if (captureRef) {
    captureRef.current = <T,>(fn: () => T): T => {
      const prev = { ...view }
      cancelViewEase()
      flushSync(() => fitView())
      try {
        return fn()
      } finally {
        flushSync(() => setView(prev))
      }
    }
  }

  /** Frame a single subject by key (zoom-to-fit one placed item), or everything
   *  when the key is null. Driven by the placed-items browser (BoardGraph). */
  const fitToKey = (key: string | null, animate = false): void => {
    if (!key) return fitView(animate)
    const s = subjects.find((sub) => sub.key === key)
    // The drawn body, for the same reason as `fitView`.
    if (s) frameBounds(s.x, s.y, s.x + s.w, s.y + s.h, animate)
  }

  /**
   * Clicking a row in the shared hierarchy: zoom to it AND select it, so the row
   * highlights, the canvas draws its selection ring, and a part gets its
   * mini-toolbar — exactly as clicking the thing on the canvas does. Zooming
   * without selecting left the browser unable to show what it had just navigated to.
   *
   * The Build workspace does the mirror image of this with `focusLink` (#718):
   * one row, one behaviour, zoom-fitting in whichever workspace you're in.
   *
   * Focus is deliberately NOT moved to the canvas here (a canvas click does move
   * it, to scope the Delete key). In focused Board mode an unpinned browser hides
   * on blur, so stealing focus would collapse the panel on every row click.
   */
  const selectFromBrowser = (key: string): void => {
    const s = subjects.find((sub) => sub.key === key)
    const selectable = s?.kind === 'part' || s?.kind === 'board'
    // The selection is shared, so it's recorded even for a row this canvas has
    // no subject for — switching to Build then lands on the right component.
    setSelectedKey(key)
    if (renderMode === 'lifelike' && selectable) {
      setSelectedWire(null)
      setRenameText(null)
    }
    fitToKey(key, true)
  }

  // Export the canvas as an image (#…): serialise the live SVG framed to its
  // content (full drawing at 1:1, independent of pan/zoom) and save it.
  const doExport = async (fmt: ExportFmt): Promise<void> => {
    setExportOpen(false)
    const out = await renderExport()
    if (!out) return
    // A PDF page can't be see-through: white behind a transparent drawing.
    exportSvgString(out.svg, fmt, out.width, out.height, out.base, out.clear ? '#ffffff' : undefined).catch((err) => {
      // Don't fail silently — a swallowed rejection here is exactly what made
      // PNG/PDF "do nothing" before. Surface it so the cause is visible.
      console.error(`Board export (${fmt}) failed:`, err)
    })
  }

  // "Send to kevsrobots…" (#1310): the same picture the SVG export saves.
  const doSendToKevsrobots = async (): Promise<void> => {
    setExportOpen(false)
    if (!onSendToKevsrobots) return
    const out = await renderExport().catch(() => null)
    onSendToKevsrobots(out?.svg ?? null)
  }

  // The drawing as a standalone SVG string, framed to its content.
  const renderExport = async (): Promise<{
    svg: string
    width: number
    height: number
    base: string
    clear: boolean
  } | null> => {
    const svg = svgRef.current
    if (!svg) return null
    // The webfont, inlined, BEFORE the fit/serialise/restore below — awaiting
    // between them would let the user see the fitted frame paint. Part labels
    // and pin names are laid out against Plus Jakarta Sans / IBM Plex Mono, and
    // an `<img>`-rendered SVG fetches nothing external, so without this every
    // label comes out in the fallback font and overruns its shape. See
    // `export-fonts.ts`.
    const fontCss = await inlineFontCss()
    // Always export the ZOOM-TO-FIT view so every item is included AND fully
    // backed by the grid/paper (which are view-derived). flushSync applies the
    // fit + restores the previous view WITHIN this call, so the serialise reads
    // the fit-state DOM while the user never sees the intermediate frame paint.
    const prev = { ...view }
    cancelViewEase()
    flushSync(() => fitView())
    // The sheet colour lives in CSS on the stage (blueprint blue / schematic
    // white / dark mat) — read the LIVE computed value so the export matches
    // exactly what's on screen, whatever the mode/theme.
    // A transparent mat exports no sheet and no grid: just the drawing.
    const clear = mat === 'transparent' && renderMode === 'lifelike'
    const background = clear ? undefined : stageBackground(svg)
    const res = serializeLiveSvg(svg, '.wc__content', {
      background,
      margin: 24,
      exclude: clear ? ['.wc__sel-ring', '.wc__warn', '.wc__grid-layer', '.wc__paper'] : ['.wc__sel-ring', '.wc__warn'],
      // Frame to the parts, not the full-canvas grid/paper — they just fill it.
      bboxExclude: ['.wc__grid-layer', '.wc__paper'],
      fontCss
    })
    flushSync(() => setView(prev))
    if (!res) return null
    const base =
      (robot.name?.trim() || 'board').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').toLowerCase() || 'board'
    // The part photos too: on the web build they are hashed build assets named
    // by URL, which the sandboxed `<img>` cannot fetch — the board would export
    // without its own picture. After the restore above, so this await is free.
    const svgStr = await inlineImageHrefs(res.svg)
    return { svg: svgStr, width: res.width, height: res.height, base, clear }
  }

  // The Share sheet's wiring picture (share-captures.ts), from the main canvas
  // only: the one that offers Send to kevsrobots.
  const renderExportRef = useRef(renderExport)
  renderExportRef.current = renderExport
  const offersSend = !!onSendToKevsrobots
  useEffect(() => {
    if (!offersSend) return
    return registerShareCapture('wiring', async () => (await renderExportRef.current().catch(() => null))?.svg ?? null)
  }, [offersSend])

  // A safe, lower-cased file stem from the project name (shared with image export).
  const fileBase = (): string =>
    (robot.name?.trim() || 'board').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').toLowerCase() ||
    'board'

  // Export a generated documentation table as Markdown (#142 BOM, #143 pinouts).
  // Driven by the Robot Definition File + the resolved library parts.
  const doExportMarkdown = (kind: 'bom' | 'pinouts'): void => {
    setExportOpen(false)
    const md =
      kind === 'bom'
        ? bomMarkdown(robot, resolvePart, { mcu: boardPart ?? null, mcuName: boardDef?.name })
        : pinoutMarkdown(robot, resolvePart, { mcuName: boardDef?.name })
    downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${fileBase()}-${kind}.md`)
  }

  // Close the export menu on an outside click.
  useEffect(() => {
    if (!exportOpen) return
    const onDown = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.wc__export')) setExportOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [exportOpen])

  // …and the background menu.
  useEffect(() => {
    if (!matOpen) return
    const onDown = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.wc__bg')) setMatOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMatOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [matOpen])

  // Auto fit-to-view when the CONTENT changes (view toggle, board change, a part
  // added/removed) — keyed on a signature that excludes positions/pan, so it
  // never yanks the view during a drag, pan or wire pull.
  // NOTE: `browserOpen` is deliberately NOT in this signature. Opening/closing
  // the floating browser must not re-fit (that made clicking the browser jump
  // the zoom); only a mode/board/part-set change auto-fits. Individual browser
  // rows still zoom-to-fit their component via `fitToKey`.
  const fitSig = `${renderMode}|${boardDef?.id ?? ''}|${subjects.map((s) => s.key).join(',')}`
  useEffect(() => {
    fitView()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSig])

  // --- schematic orthogonal routing -----------------------------------------
  // Route ALL wires together so they avoid components and nudge off each other —
  // orthogonal (sharp) in Schematic, the same routed path rounded into a "noodle"
  // in Breadboard. Memoised on a signature of subject positions + pin anchors +
  // the connection list, so it recomputes only when geometry actually moves (not
  // on pan or a wire pull).
  const routeSig =
    renderMode +
    '|' +
    subjects
      .map(
        (s) =>
          `${s.key}:${Math.round(s.x)}:${Math.round(s.y)}:${s.w}:${s.h}:` +
          s.pins.map((p) => `${p.index}@${Math.round(p.anchors[0].x)},${Math.round(p.anchors[0].y)}`).join('/')
      )
      .join(',') +
    '|' +
    robot.connections
      .map(
        (c) =>
          `${c.id}:${c.from}>${c.to}` +
          (c.waypoints?.length ? `@${c.waypoints.map((w) => `${Math.round(w.x)},${Math.round(w.y)}`).join(';')}` : '')
      )
      .join(',')
  const wireRoutes = useMemo<Map<string, { x: number; y: number }[]>>(() => {
    const isSchem = renderMode === 'schematic'
    // Breadboard wires are drawn as Bézier noodles straight from the pin anchors
    // (#182), so the orthogonal router is only needed for the Schematic view.
    if (!isSchem) return new Map()
    // Obstacles: every symbol box in Schematic; only the PART bodies in Breadboard
    // (the board's pads are inset inside its mat, so treating the board as an
    // obstacle would trap their stubs — wires still route around placed parts).
    const obstacles: RBox[] = subjects
      .filter((s) => isSchem || s.kind === 'part')
      // bodyDX/DY shift the box to the rotated body (non-zero only for a 90/270°
      // non-square part) so wire avoidance tracks what's actually drawn.
      .map((s) => ({ x: s.x + (s.bodyDX ?? 0), y: s.y + (s.bodyDY ?? 0), w: s.w, h: s.h }))
    const wires: RWire[] = []
    for (const c of robot.connections) {
      // A hand-pinned wire (#1173) is routed through its pins, not by A* — and it
      // is left out of the routing problem entirely so it doesn't push the wires
      // that ARE auto-routed onto other channels.
      if (c.waypoints?.length) continue
      const f = parseEndpoint(c.from)
      const t = parseEndpoint(c.to)
      const fs = subjByKey.get(f.key)
      const ts = subjByKey.get(t.key)
      const fp = fs?.pins[f.index]
      const tp = ts?.pins[t.index]
      if (!fs || !ts || !fp || !tp) continue
      const fa = fp.anchors[0]
      const ta = tp.anchors[0]
      wires.push({
        id: c.id,
        src: { x: fs.x + fa.x, y: fs.y + fa.y, side: sideFromNormal(fa.ox, fa.oy) },
        dst: { x: ts.x + ta.x, y: ts.y + ta.y, side: sideFromNormal(ta.ox, ta.oy) }
      })
    }
    return routeOrthogonal(obstacles, wires, { margin: isSchem ? 12 : 6, stub: SCHEMATIC_STUB })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSig])

  /**
   * Which way a CABLED wire leaves its end — the plug's boot, not its own contact.
   *
   * An ordinary wire is soldered to one pad, so it leaves along that pad's normal.
   * A cable's conductors do not: they all emerge from the one boot, which is why a
   * real lead reads as a single bundle. Taking the direction from the connector
   * gives every conductor the same exit, so they run parallel out of the shell.
   *
   * It matters most on a HOUSED GROUP, whose contacts are ordinary pins that each
   * work out their own facing: a servo trio's three disagreed (bottom, left,
   * bottom), so the conductors fanned apart, and the left-facing one tripped the
   * `vbow` U-turn guard below and bowed away on its own. Same rule as the shell
   * itself, so lead and boot cannot disagree (#697).
   *
   * `null` for anything that isn't a cabled connector endpoint — those keep the
   * pad normal.
   */
  const cableExit = (c: RobotConnection, endpoint: string): { ox: number; oy: number } | null => {
    if (!c.cable) return null
    const t = targetByEndpoint.get(endpoint)
    if (!t) return null
    const r = (t.angle * Math.PI) / 180
    return { ox: Math.cos(r), oy: Math.sin(r) }
  }

  // Resolve a connection's two endpoints in canvas coords + their outward normals.
  const wireEnds = (
    c: RobotConnection
  ): { ax: number; ay: number; aox: number; aoy: number; bx: number; by: number; box: number; boy: number } | null => {
    const f = parseEndpoint(c.from)
    const t = parseEndpoint(c.to)
    const fs = subjByKey.get(f.key)
    const ts = subjByKey.get(t.key)
    const fp = fs?.pins[f.index]
    const tp = ts?.pins[t.index]
    if (!fs || !ts || !fp || !tp) return null
    const fa = fp.anchors[0]
    const ta = tp.anchors[0]
    // A cabled wire leaves through its plug's boot; anything else off its own pad.
    const fe = cableExit(c, c.from) ?? fa
    const te = cableExit(c, c.to) ?? ta
    return { ax: fs.x + fa.x, ay: fs.y + fa.y, aox: fe.ox, aoy: fe.oy, bx: ts.x + ta.x, by: ts.y + ta.y, box: te.ox, boy: te.oy }
  }

  // --- wire path: orthogonal in Schematic, a Node-RED-style Bézier noodle in
  // Breadboard (#182) — control points pushed out along each pin's normal give
  // clearance off the pad and curve cleanly to a far-side pin; it reflows live as
  // either end's node moves (the anchors recompute each render). ----
  const wirePath = (
    c: RobotConnection,
    pins: readonly RobotWaypoint[] = c.waypoints ?? []
  ): { d: string; mx: number; my: number } | null => {
    // A PINNED wire (#1173) is routed by hand, in either view: the pins are the
    // route that was asked for, so neither the orthogonal auto-router nor the
    // cable detour below gets to move it.
    if (renderMode === 'schematic') {
      if (pins.length) {
        const pe = wireEnds(c)
        if (!pe) return null
        const pts = pinnedOrtho(
          { x: pe.ax, y: pe.ay, ox: pe.aox, oy: pe.aoy },
          { x: pe.bx, y: pe.by, ox: pe.box, oy: pe.boy },
          pins,
          SCHEMATIC_STUB
        )
        const mid = polylineMidpoint(pts)
        return { d: toSvgPath(pts), mx: mid.x, my: mid.y }
      }
      const pts = wireRoutes.get(c.id)
      if (!pts || pts.length < 2) return null
      const mid = pts[Math.floor(pts.length / 2)]
      return { d: toSvgPath(pts), mx: mid.x, my: mid.y }
    }
    const e = wireEnds(c)
    if (!e) return null
    if (pins.length) {
      return pinnedNoodle(
        { x: e.ax, y: e.ay, ox: e.aox, oy: e.aoy },
        { x: e.bx, y: e.by, ox: e.box, oy: e.boy },
        pins,
        WIRE_CLEARANCE
      )
    }
    const dx = e.bx - e.ax
    const dy = e.by - e.ay
    // Outward push along each pin's normal (clean exit off the pad), capped so
    // far-apart pins don't fling huge loops.
    const d = Math.min(160, Math.max(WIRE_CLEARANCE, Math.hypot(dx, dy) * 0.4))
    let c1x = e.ax + e.aox * d
    let c1y = e.ay + e.aoy * d
    let c2x = e.bx + e.box * d
    let c2y = e.by + e.boy * d
    // When a HORIZONTAL-facing pin points AWAY from the other end (e.g. two 5V
    // pins on opposite sides of their boards), a pure normal push makes the noodle
    // U-turn back over itself. Bias that end's control point VERTICALLY toward the
    // other pin so the wire routes up/over or down/under instead — clearer where it
    // starts and ends. (The toward-facing common case is unchanged.)
    const vbow = Math.max(70, Math.abs(dy) * 0.6)
    if (e.aox !== 0 && e.aox * dx < 0) {
      c1x = e.ax + e.aox * WIRE_CLEARANCE
      c1y += Math.sign(dy || 1) * vbow
    }
    if (e.box !== 0 && e.box * dx > 0) {
      c2x = e.bx + e.box * WIRE_CLEARANCE
      c2y -= Math.sign(dy || 1) * vbow
    }
    // A CABLED lead routes around the bodies rather than across them (#745):
    // its slack falls outside the boards, the way a real lead's does. Ordinary
    // pin-to-pin noodles keep the plain bezier — they're short hops between pads
    // on one board, where a detour would be noise.
    if (c.cable) {
      const obstacles = subjects.map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h }))
      const routed = cableRoute(
        { x: e.ax, y: e.ay, ox: e.aox, oy: e.aoy },
        { x: e.bx, y: e.by, ox: e.box, oy: e.boy },
        obstacles
      )
      return routed
    }
    const mx = (e.ax + e.bx) / 2
    const my = (e.ay + e.by) / 2
    return { d: `M ${e.ax} ${e.ay} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${e.bx} ${e.by}`, mx, my }
  }

  const drag = dragRef.current

  /**
   * Press on a wire — or on one of its pins (#1173).
   *
   * Either way it selects the wire and arms a pin drag; what the release does
   * depends on where it started and whether the pointer moved (see the `pin`
   * branch of `onPointerUp`). The hit-test is by distance rather than by which
   * element was under the pointer, so a pin can be grabbed on any wire — not
   * only the selected one whose handles are drawn.
   */
  const beginPinDrag = (c: RobotConnection, ev: ReactPointerEvent<Element>): void => {
    ;(ev.target as Element).setPointerCapture?.(ev.pointerId)
    setSelectedWire(c.id)
    setSelectedKey(null)
    setRenameText(null)
    rootRef.current?.focus()
    const w = toWorld(ev)
    const hit = pinHitIndex(c.waypoints ?? [], w, PIN_GRAB_R / Math.max(0.2, view.scale))
    dragRef.current = {
      kind: 'pin',
      boxKey: c.id,
      pinIndex: hit >= 0 ? hit : undefined,
      startX: w.x,
      startY: w.y,
      liveX: w.x,
      liveY: w.y
    }
    force((n) => n + 1)
  }

  /**
   * A wire's pins AS DRAWN — the saved list, plus whatever the pointer is doing
   * to it right now (#1173).
   *
   * While a pin is being dragged it shows at the cursor (snapped exactly as it
   * will land, so the preview is the result); while the wire ITSELF is being
   * dragged, the pin it is about to drop is previewed in the leg it will be
   * spliced into; and for a moment after the release the pin it landed on rings
   * down to rest.
   */
  const livePins = (c: RobotConnection): RobotWaypoint[] => {
    const pins: RobotWaypoint[] = (c.waypoints ?? []).map((p) => ({ x: p.x, y: p.y }))
    if (drag?.kind === 'pin' && drag.boxKey === c.id && drag.moved && drag.liveX != null && drag.liveY != null) {
      const live = snapPin(drag.liveX, drag.liveY)
      if (drag.pinIndex != null) {
        if (pins[drag.pinIndex]) pins[drag.pinIndex] = live
        return pins
      }
      const e = wireEnds(c)
      if (!e) return pins
      const at = pinInsertIndex(
        { x: e.ax, y: e.ay, ox: e.aox, oy: e.aoy },
        { x: e.bx, y: e.by, ox: e.box, oy: e.boy },
        pins,
        live
      )
      pins.splice(at, 0, live)
      return pins
    }
    const wob = wobbleRef.current
    const settling = wob && wob.wireId === c.id ? pins[wob.pinIndex] : undefined
    if (wob && settling) {
      const el = performance.now() - wob.start
      const damp = Math.exp(-el / 150)
      const osc = Math.cos(el / 42)
      pins[wob.pinIndex] = { x: settling.x + wob.ox * damp * osc, y: settling.y + wob.oy * damp * osc }
    }
    return pins
  }

  /**
   * Seated plugs: one shell per (cable, socket). A real lead ends in a housing
   * that covers the contacts, so drawing it hides the four-way fan-out into the
   * pads and makes a connected cable look plugged in rather than soldered on.
   * Each plug faces its mate, so the shell lines up with the lead leaving it.
   */
  const cablePlugs = (() => {
    const byKey = new Map(connectorTargets.map((t) => [`${t.key}|${t.connIndex}`, t]))
    const out: { t: ConnectorTarget; kind: PartConnector['kind']; angle: number }[] = []
    const seen = new Set<string>()
    for (const c of robot.connections) {
      if (!c.cable) continue
      const ends = [endpointConnector(c.from), endpointConnector(c.to)]
      if (!ends[0] || !ends[1]) continue
      ends.forEach((ec, i) => {
        const mate = ends[1 - i]
        if (!ec || !mate) return
        const k = `${ec.key}|${ec.connIndex}`
        if (seen.has(k)) return
        const t = byKey.get(k)
        const m = byKey.get(`${mate.key}|${mate.connIndex}`)
        if (!t || !m) return
        seen.add(k)
        // The plug's OWN facing (#647). It used to be `atan2` toward the mate, so
        // every header swung round to point at the other component and swung again
        // whenever that component moved — a plug is part of the socket it's pushed
        // into, so only the lead between them should move.
        out.push({ t, kind: ec.conn.kind, angle: t.angle })
      })
    }
    return out
  })()

  /** While a cable is being dragged off a connector: the socket under the cursor
   *  and whether the lead fits it. Drives the target rings, the seated preview and
   *  the "why not" badge. Null for an ordinary pin-to-pin wire drag. */
  const cableDrag = (() => {
    if (drag?.kind !== 'wire' || !drag.from || drag.reconnectId) return null
    if (drag.cx == null || drag.cy == null) return null
    const from = endpointConnector(drag.from)
    if (!from) return null
    const hit = connectorAt(drag.cx, drag.cy)
    const over = hit && !(hit.key === from.key && hit.connIndex === from.connIndex) ? hit : null
    return { from, over, fit: over ? connectorFit(from.conn, over.conn) : null }
  })()
  // Is the surface we are drawing ON dark? It decides which way round the ink
  // goes — most visibly, whether a ground wire is white or black.
  //
  // The SCHEMATIC view follows the skin: a white sheet in the light (skeuomorph)
  // theme, the dark mat in the dark theme. The BREADBOARD used to be hardcoded
  // dark, which was true until the mat became a choice — on the white mat a
  // ground wire would be drawn white on white and simply disappear.
  // (Attribute reads are current: both the theme and the mat reach this window
  // as a re-render.) `mat` wins when the host set one — it is drawing on a mat
  // of its own rather than the window's.
  const isDark =
    renderMode === 'schematic'
      ? document.documentElement.getAttribute('data-theme') === 'dark'
      : !['white', 'transparent'].includes(mat ?? document.documentElement.getAttribute('data-breadboard-bg') ?? '')

  // Selected part + the screen position of its mini-toolbar (#176). Only placed
  // parts in the breadboard view are selectable/rotatable.
  const selSubject = renderMode === 'lifelike' && selectedKey ? subjByKey.get(selectedKey) : undefined
  // The cable id of the selected wire (if any), so selecting / deleting acts on the
  // whole QWIIC cable — every wire sharing that id highlights + goes together.
  const selectedCable = selectedWire ? (robot.connections.find((c) => c.id === selectedWire)?.cable ?? null) : null
  const selPart = selSubject?.kind === 'part' ? selSubject : undefined
  // The ring hugs what the learner can SEE (the board's picture), not the drag
  // hit region — that carries a title band above the body.
  const selRing = selSubject?.hit ? selectionRect(selSubject) : null
  // Servo → joint binding (#): if the selected part is a servo, which board GPIO its
  // signal is wired to and the URDF joint it currently drives (via robot.yml's map).
  const selIsServo = !!selPart && isServoPart(selPart.partDef)
  const selServoGpio = selIsServo && selPart ? servoBoardGpio(selPart.key, robot.connections) : null
  const selServoJoint = selServoGpio ? boundJoint(robot.robot?.servoJointMap, selServoGpio) : null
  // The joints the picker offers: the URDF's joints, plus the current binding if
  // it's an ORPHAN (a saved joint the URDF no longer has), so a bound servo always
  // shows its joint — matching the URDF editor's servo list (avoids the "editor
  // shows base_joint, board shows nothing" disconnect).
  const selServoJointChoices =
    selServoJoint && !joints.includes(selServoJoint) ? [selServoJoint, ...joints] : joints
  const setServoJoint = (joint: string): void => {
    if (!selServoGpio) return
    onChange({
      ...robot,
      robot: {
        ...(robot.robot ?? {}),
        servoJointMap: bindServoJoint(robot.robot?.servoJointMap, selServoGpio, joint, jointLimits[joint])
      }
    })
  }
  const selToolbar = (() => {
    const svg = svgRef.current
    if (!selPart || !svg) return null
    const ctm = svg.getScreenCTM()
    if (!ctm) return null
    const stage = svg.closest('.wc__stage') as HTMLElement | null
    const rect = (stage ?? svg).getBoundingClientRect()
    const toScreen = (uy: number): DOMPoint => {
      const pt = svg.createSVGPoint()
      pt.x = view.tx + (selPart.hit.x + selPart.hit.w / 2) * view.scale
      pt.y = view.ty + uy * view.scale
      return pt.matrixTransform(ctm)
    }
    const top = toScreen(selPart.hit.y)
    const aboveTop = top.y - rect.top
    // Not enough room above (stage clips overflow) → flip the toolbar below the part.
    const below = aboveTop < 44
    const y = below ? toScreen(selPart.hit.y + selPart.hit.h).y - rect.top : aboveTop
    return { left: top.x - rect.left, top: y, below }
  })()

  // The placed content's world bounds (all subjects) — the grid/paper cover this
  // too, so an EXPORT (which frames to all parts) always fills to its edges even
  // for parts scrolled off-screen. Null when nothing is placed.
  const partsBounds: WorldRect | null = subjects.length
    ? subjects.reduce<WorldRect>(
        (b, s) => ({
          minX: Math.min(b.minX, s.hit.x),
          minY: Math.min(b.minY, s.hit.y),
          maxX: Math.max(b.maxX, s.hit.x + s.hit.w),
          maxY: Math.max(b.maxY, s.hit.y + s.hit.h)
        }),
        { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
      )
    : null

  // The first wire on a highlighted net (ERC "Show me") — carries the net-id label.
  const isHiWire = (c: RobotConnection): boolean =>
    !!highlight && (highlight.endpoints.has(c.from) || highlight.endpoints.has(c.to))
  const firstHiId = highlight ? robot.connections.find(isHiWire)?.id : undefined

  return (
    <div
      ref={rootRef}
      className={`wc wc--${renderMode}${dropActive ? ' wc--drop' : ''}`}
      tabIndex={-1}
      onDragOver={onDropPart ? onCanvasDragOver : undefined}
      onDragLeave={onDropPart ? onCanvasDragLeave : undefined}
      onDrop={onDropPart ? onCanvasDrop : undefined}
      onKeyDown={(e) => {
        // Escape closes the floating meter (#620).
        if (e.key === 'Escape' && meterOpen) {
          toggleMeter(false)
          return
        }
        // Delete / Backspace removes the selected part OR the selected wire (not
        // while typing). shouldDeleteSelectedPart just gates the key + typing guard.
        if (shouldDeleteSelectedPart(e.key, e.target as HTMLElement)) {
          if (selectedWire) {
            e.preventDefault()
            removeWireOrCable(selectedWire) // deletes the whole cable if it's cabled
            setSelectedWire(null)
          } else if (selectedKey && subjByKey.get(selectedKey)?.kind === 'part') {
            // PARTS only. The MCU became selectable in #648, and `removePart`
            // filters connections by endpoint key — so deleting "board" would
            // silently strip every wire attached to the microcontroller. The board
            // is changed with the picker, never with the Delete key.
            e.preventDefault()
            removePart(selectedKey)
          }
        }
      }}
    >
      <div className="wc__stage">
        {/* Floating multimeter (#620): the draggable DMM, shown while the meter
            toggle is on. Tapping a pad/wire feeds its voltage/current reading. */}
        {meterOpen && (
          <BoardMeter
            reading={meterReading}
            refV={voltage?.ref ?? 5}
            onClose={() => toggleMeter(false)}
            float={meterFloat}
          />
        )}
        <svg
          ref={svgRef}
          className="wc__svg"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
        >
          {/* The node-graph Board's gradients/filter (bg-pcb/bg-gold/bg-silver/bg-glow)
              must be in scope for the life-like board body to paint. */}
          {boardDef && renderMode === 'lifelike' && <BoardDefs def={boardDef} />}
          <g className="wc__content" transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
            {/* Paper + grid are the BREADBOARD's graph paper only — the schematic
                is a clean sheet with no grid. Both are world-space (pan/scale). */}
            {renderMode === 'lifelike' && (
              <>
                {/* Procedural paper mottle (blueprint mode only, via CSS). */}
                <WiringPaper view={view} stageW={stageSize.w} stageH={stageSize.h} content={partsBounds} />
                {/* Graph-paper grid at true 2.54 mm pitch, behind the parts. */}
                <WiringGrid
                  view={view}
                  pxPerMm={pxPerMm}
                  stageW={stageSize.w}
                  stageH={stageSize.h}
                  content={partsBounds}
                />
              </>
            )}
            {/* Subjects (the MCU + placed parts) FIRST — wires draw on top (#182). */}
            {subjects.map((s) => {
              const capsOn = renderMode === 'lifelike' && !dragRef.current && hover?.key === s.key
              return (
                <SubjectBody
                  key={s.key}
                  subject={s}
                  liveByPad={live?.byPad}
                  supplyV={supplyByKey.get(s.key)}
                  // #650: only the part you're looking at is named — selected, or
                  // hovered so you can identify one without committing to a click.
                  showTitle={selectedKey === s.key || hover?.key === s.key}
                  capsPins={capsOn ? 'all' : undefined}
                  capsHoverPin={capsOn && hover ? hover.pin : null}
                  onHoverPart={(on) =>
                    setHover((h) => (on ? { key: s.key, pin: null } : h?.key === s.key ? null : h))
                  }
                  onHoverPin={(idx) =>
                    setHover((h) =>
                      idx == null
                        ? h?.key === s.key
                          ? { key: s.key, pin: null }
                          : h
                        : { key: s.key, pin: idx }
                    )
                  }
                />
              )
            })}

            {/* Committed wires, ON TOP of the parts so a noodle to a far-side pin
                isn't hidden under the body (#182). Pins stay grabbable via the
                coordinate hit-test, not element order. */}
            {robot.connections.map((c) => {
              // SCHEMATIC buses (#217): an I²C/SPI wire draws as two short named
              // bus tags (»I2C0«) instead of a routed point-to-point noodle —
              // the standard notation, and far less chaotic to arrange.
              if (renderMode === 'schematic') {
                const f = parseEndpoint(c.from)
                const t = parseEndpoint(c.to)
                const fs = subjByKey.get(f.key)
                const ts = subjByKey.get(t.key)
                const fp = fs?.pins[f.index]
                const tp = ts?.pins[t.index]
                if (fs && ts && fp && tp) {
                  const bus = classifyBusWire(
                    { caps: fp.caps, buses: fp.buses, signals: fp.signals, gpio: fp.gpio },
                    { caps: tp.caps, buses: tp.buses, signals: tp.signals, gpio: tp.gpio }
                  )
                  if (bus) {
                    const a = anchorOf(fs, fp, ts.x, ts.y)
                    const b = anchorOf(ts, tp, fs.x, fs.y)
                    return (
                      <g key={c.id} className={`wc__bus wc__bus--${bus.kind}`}>
                        <BusTag anchor={a} label={bus.label} />
                        <BusTag anchor={b} label={bus.label} />
                      </g>
                    )
                  }
                }
              }
              const p = wirePath(c, livePins(c))
              if (!p) return null
              // While this wire's end is being re-attached, hide it — only the live
              // drag wire shows until it lands (or snaps back).
              if (drag?.reconnectId === c.id) return null
              // Node-voltage overlay (#604): colour the wire by its solved voltage
              // (both ends share a node) + badge the value at its midpoint.
              const v = voltage?.on ? voltage.byEndpoint.get(c.from) : undefined
              const isSel = selectedWire === c.id || (!!selectedCable && c.cable === selectedCable)
              // ERC "Show me" (#601): this net's wires glow yellow, the rest grey out.
              const isHi = isHiWire(c)
              const dimmed = !!highlight && !isHi
              return (
                // The ids ride along into the exported SVG, so a page showing the
                // picture can tell which wire is which (#1320).
                <g key={c.id} data-wire={c.id} data-from={c.from} data-to={c.to}>
                  {/* Wide, invisible hit path so the thin wire is easy to click to
                      SELECT it (#…). Selecting clears any part selection + focuses the
                      canvas so Delete/Backspace targets the wire. */}
                  <path
                    d={p.d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    style={{ pointerEvents: 'stroke', cursor: meterOpen ? 'crosshair' : 'grab' }}
                    onPointerDown={(e) => {
                      e.stopPropagation()
                      // Meter open (#620): a wire tap reads its current, no drag.
                      if (meterOpen) {
                        probeWire(c.id, c.from, c.to)
                        return
                      }
                      beginPinDrag(c, e)
                    }}
                  />
                  {/* Cable "jacket": a dark sleeve behind each cabled wire; the 4 run
                      tight so their sleeves merge into one bundle with 4 wires on top. */}
                  {c.cable && (
                    <path d={p.d} fill="none" stroke="#0b0d12" strokeWidth={9} opacity={0.55} strokeLinecap="round" className="wc__cable-sleeve" style={{ pointerEvents: 'none' }} />
                  )}
                  {isSel && (
                    <path d={p.d} fill="none" stroke="var(--accent, #e6ab30)" strokeWidth={7} opacity={0.5} className="wc__wire-sel" />
                  )}
                  {/* Highlight glow behind a "Show me" net's wires. */}
                  {isHi && <path d={p.d} fill="none" stroke="#ffe14d" strokeWidth={12} opacity={0.4} className="wc__wire-hi" />}
                  <path
                    d={p.d}
                    fill="none"
                    stroke={
                      isHi
                        ? '#ffe14d'
                        : dimmed
                          ? '#7b8494'
                          : v !== undefined
                            ? voltageColour(v, voltage!.ref)
                            : // A cabled wire wears its REAL conductor colour, so the
                              // four run as one identifiable lead. The voltage overlay
                              // still wins — that's a diagnostic, not decoration.
                              (conductorColourFor(c) ?? connectionColor(c, isDark))
                    }
                    strokeWidth={isHi ? 5 : isSel ? 3.6 : 3}
                    opacity={dimmed ? 0.16 : 1}
                    className="wc__wire"
                  />
                  {/* A pinned wire wears its pins (#1173) — small studs, so you can
                      see a route was placed by hand without selecting it first. The
                      grabbable handles come with the selection; these are inert. */}
                  {!isSel &&
                    (c.waypoints ?? []).map((w, i) => (
                      <circle
                        key={`stud${i}`}
                        cx={w.x}
                        cy={w.y}
                        r={2.4}
                        className="wc__wire-stud"
                        opacity={dimmed ? 0.16 : 0.75}
                        pointerEvents="none"
                      />
                    ))}
                  {/* Current-flow (#604): travelling white dashes − → +, faster +
                      thicker with more current, reversed for negative flow. */}
                  {voltage?.on &&
                    (() => {
                      const i = voltage.currentByWire.get(c.id)
                      if (i === undefined || Math.abs(i) < 1e-6) return null
                      const mag = Math.abs(i)
                      const dur = Math.max(0.35, Math.min(3, 0.5 / Math.max(0.02, mag * 5)))
                      return (
                        <path
                          d={p.d}
                          fill="none"
                          stroke="#fff"
                          strokeWidth={Math.min(4, 1.5 + mag * 2)}
                          strokeDasharray="1 9"
                          strokeLinecap="round"
                          className="wc__flow"
                          style={{ animationDuration: `${dur}s`, animationDirection: i < 0 ? 'reverse' : 'normal' }}
                        />
                      )
                    })()}
                  {/* Voltage label as a pill ON the wire, filled with the wire's OWN
                      voltage colour (#620) — so with many wires bunched together it's
                      unambiguous which reading belongs to which wire. */}
                  {v !== undefined &&
                    (() => {
                      const label = formatVoltage(v)
                      const w = label.length * 5.6 + 10
                      const h = 14
                      return (
                        <g className="wc__volt-tag">
                          <rect
                            x={p.mx - w / 2}
                            y={p.my - h / 2}
                            width={w}
                            height={h}
                            rx={h / 2}
                            ry={h / 2}
                            className="wc__volt-pill"
                            fill={voltageColour(v, voltage!.ref)}
                          />
                          <text x={p.mx} y={p.my} textAnchor="middle" dominantBaseline="central" className="wc__volt-badge">
                            {label}
                          </text>
                        </g>
                      )
                    })()}
                  {/* Net-id label on the highlighted net (#601) — the diagram has no
                      net names otherwise, so the ERC "Show me" pins one here. */}
                  {isHi &&
                    c.id === firstHiId &&
                    (() => {
                      const w = highlight!.label.length * 7.4 + 16
                      return (
                        <g className="wc__net-tag" pointerEvents="none">
                          <rect x={p.mx - w / 2} y={p.my - 11} width={w} height={22} rx={11} className="wc__net-tag-bg" />
                          <text x={p.mx} y={p.my} textAnchor="middle" dominantBaseline="central" className="wc__net-tag-txt">
                            {highlight!.label}
                          </text>
                        </g>
                      )
                    })()}
                </g>
              )
            })}

            {/* The live wire being dragged. */}
            {/* Dragging a board that plugs in: ring every empty compatible socket,
                and fill the one it would drop into. Without this a mount is
                invisible until you happen to let go in the right place. */}
            {drag?.kind === 'box' &&
              drag.moved &&
              drag.boxKey &&
              (() => {
                // The dragged board — a placed part, OR the MCU itself (#166): both
                // can plug into a compatible carrier socket.
                const draggedPart =
                  drag.boxKey === 'board'
                    ? boardPart
                    : (() => {
                        const dp = robot.parts.find((p) => p.id === drag.boxKey)
                        return dp ? resolvePart(dp.lib, dp.part) : null
                      })()
                const sig = draggedPart ? partSignature(draggedPart) : ''
                const footprint = draggedPart?.footprint
                if (!sig && !footprint) return null
                const s = subjByKey.get(drag.boxKey)
                const cx = (s?.x ?? 0) + (s?.bodyDX ?? 0) + (s?.w ?? 0) / 2
                const cy = (s?.y ?? 0) + (s?.bodyDY ?? 0) + (s?.h ?? 0) / 2
                const target = mountUnderFor(draggedPart, drag.boxKey, cx, cy)
                return (
                  <g style={{ pointerEvents: 'none' }} className="wc__mount-targets">
                    {carriers.flatMap((carrier) => {
                      if (carrier.id === drag.boxKey) return []
                      const body = placedBody.get(carrier.id)
                      const cpart = carrier.def
                      const mounts = cpart?.mounts ?? []
                      if (!body || !cpart) return []
                      return mounts
                        .filter((m) => mountAccepts(cpart, m, sig, footprint))
                        .filter(
                          (m) =>
                            !robot.parts.some(
                              (p) => p.id !== drag.boxKey && p.mountedOn === carrier.id && p.mount === m.id
                            )
                        )
                        .map((m) => {
                          const isOver = target?.carrier === carrier.id && target?.mount === m.id
                          const sw = isOver ? 3 : 1.5
                          const op = isOver ? 0.98 : 0.55
                          // The footprint's imprinted pins on the carrier body — draw
                          // the actual OUTLINE + pin dots so the socket reads as the
                          // real footprint, not an abstract circle.
                          const dp = (cpart.headers ?? [])
                            .flatMap((h) => h.pins)
                            .filter((pp) => pp.derived === m.id && pp.x !== undefined && pp.y !== undefined)
                          if (!dp.length) {
                            // Legacy pin-less mount → fall back to a socket ring.
                            const r = Math.min(body.w, body.h) * 0.5
                            const mp = carrierPoint(body, m.x, m.y)
                            const mx = mp.x
                            const my = mp.y
                            return (
                              <g key={`mt${carrier.id}${m.id}`}>
                                <circle cx={mx} cy={my} r={r} fill={isOver ? '#3ec46d' : 'none'} fillOpacity={isOver ? 0.16 : 0} stroke="#3ec46d" strokeWidth={sw} strokeDasharray={isOver ? undefined : '6 5'} opacity={op} />
                                <text x={mx} y={my - r - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill="#d8f5e3" stroke="#08301c" strokeWidth={3.5} style={{ paintOrder: 'stroke' }}>
                                  {m.label || m.footprint}
                                </text>
                              </g>
                            )
                          }
                          const pts = dp.map((pp) => carrierPoint(body, pp.x!, pp.y!))
                          const xs = pts.map((pt) => pt.x)
                          const ys = pts.map((pt) => pt.y)
                          const pad = 7
                          const x0 = Math.min(...xs) - pad
                          const y0 = Math.min(...ys) - pad
                          const x1 = Math.max(...xs) + pad
                          const y1 = Math.max(...ys) + pad
                          return (
                            <g key={`mt${carrier.id}${m.id}`}>
                              <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={6} fill={isOver ? '#3ec46d' : 'none'} fillOpacity={isOver ? 0.12 : 0} stroke="#3ec46d" strokeWidth={sw} strokeDasharray={isOver ? undefined : '6 5'} opacity={op} />
                              {pts.map((pt, pi) => (
                                <circle key={pi} cx={pt.x} cy={pt.y} r={4} fill={isOver ? '#3ec46d' : 'none'} fillOpacity={isOver ? 0.95 : 0} stroke="#3ec46d" strokeWidth={1.5} opacity={op} />
                              ))}
                              <text x={(x0 + x1) / 2} y={y0 - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill="#d8f5e3" stroke="#08301c" strokeWidth={3.5} style={{ paintOrder: 'stroke' }}>
                                {m.label || m.footprint}
                              </text>
                            </g>
                          )
                        })
                    })}
                  </g>
                )
              })()}

            {/* Seated plug shells, drawn over the wires so the lead's four
                conductors disappear into the housing the way they really do. */}
            {cablePlugs.map(({ t, kind, angle }, i) => {
              // The housing's real footprint (#697), turned into the two shapes a
              // plug is drawn from by ONE pure rule (#772). The frame is the
              // socket's own — origin at the housing centre, +x the way the lead
              // leaves — so the group just has to translate and turn, and the
              // plug can no longer be centred on anything but its socket.
              const { shell: body, boot } = cablePlugGeometry(t.w, t.h)
              // The lead's own housing colour (shared, so a plug can't drift
              // from the palette the way its SIZE once did) — a QWIIC lead is
              // white, Grove off-white, DuPont black.
              const { shell, edge } = cablePlugStyle(kind)
              return (
                <g key={`plug${i}`} transform={`translate(${t.cx} ${t.cy}) rotate(${angle})`} style={{ pointerEvents: 'none' }} className="wc__cable-plug">
                  <rect x={body.x} y={body.y} width={body.w} height={body.h} rx={body.rx} fill={shell} stroke={edge} strokeWidth={1} />
                  {/* Strain-relief boot on the side the lead leaves from. */}
                  <rect x={boot.x} y={boot.y} width={boot.w} height={boot.h} rx={boot.rx} fill={edge} opacity={0.85} />
                </g>
              )
            })}

            {/* Dragging a cable off a connector: ring every socket it COULD go in,
                and mark the one under the cursor as accepted or refused. A refused
                socket carries the reason, so a wrong port teaches instead of just
                failing. */}
            {cableDrag && (
              <g style={{ pointerEvents: 'none' }} className="wc__cable-targets">
                {connectorTargets.map((t, i) => {
                  const isSource = t.key === cableDrag.from.key && t.connIndex === cableDrag.from.connIndex
                  if (isSource) return null
                  const fits = connectorFit(cableDrag.from.conn, t.conn).ok
                  const isOver = cableDrag.over === t
                  if (!fits && !isOver) return null
                  return (
                    <circle
                      key={`ct${i}`}
                      cx={t.cx}
                      cy={t.cy}
                      r={t.r}
                      fill="none"
                      stroke={fits ? '#3ec46d' : '#e0483d'}
                      strokeWidth={isOver ? 3 : 1.5}
                      strokeDasharray={fits ? undefined : '4 3'}
                      opacity={isOver ? 0.95 : 0.4}
                    />
                  )
                })}
                {cableDrag.over && cableDrag.fit && !cableDrag.fit.ok && cableDrag.fit.reason && (
                  <g transform={`translate(${cableDrag.over.cx} ${cableDrag.over.cy - cableDrag.over.r - 10})`}>
                    <text
                      x={0}
                      y={0}
                      textAnchor="middle"
                      fontSize={11}
                      fontWeight={700}
                      fill="#ffd9d5"
                      stroke="#3a0f0c"
                      strokeWidth={3.5}
                      style={{ paintOrder: 'stroke' }}
                      className="wc__cable-why"
                    >
                      {cableDrag.fit.reason}
                    </text>
                  </g>
                )}
              </g>
            )}

            {/* A refused DROP, said again where the lead was let go (#771). The
                hover badge above vanishes with the drag, so without this a
                refusal and a drag that failed to land looked identical — and the
                user reasonably read the refusal as a broken drag. */}
            {refusal && !cableDrag && (
              <g key={refusal.seq} className="wc__refused" pointerEvents="none">
                <circle
                  cx={refusal.cx}
                  cy={refusal.cy}
                  r={refusal.r}
                  className="wc__refused-ring"
                  fill="none"
                  strokeDasharray="4 3"
                />
                <text
                  x={refusal.cx}
                  y={refusal.cy - refusal.r - 10}
                  textAnchor="middle"
                  className="wc__refused-why"
                  style={{ paintOrder: 'stroke' }}
                >
                  {refusal.reason}
                </text>
              </g>
            )}
            {drag?.kind === 'wire' && drag.from && (() => {
              const f = parseEndpoint(drag.from)
              const fs = subjByKey.get(f.key)
              const fp = fs?.pins[f.index]
              if (!fs || !fp) return null
              const a = anchorOf(fs, fp, drag.cx ?? fs.x, drag.cy ?? fs.y)
              // Snapped onto a socket that fits → the lead seats at the socket
              // centre and goes solid, so the "click" is visible before release.
              const seated = cableDrag?.over && cableDrag.fit?.ok ? cableDrag.over : null
              const cx = seated ? seated.cx : (drag.cx ?? a.cx)
              const cy = seated ? seated.cy : (drag.cy ?? a.cy)
              const dist = Math.max(WIRE_CLEARANCE, Math.hypot(cx - a.cx, cy - a.cy) * 0.4)
              return (
                <path
                  d={`M ${a.cx} ${a.cy} C ${a.cx + a.ox * dist} ${a.cy + a.oy * dist}, ${cx} ${cy}, ${cx} ${cy}`}
                  fill="none"
                  stroke={seated ? '#3ec46d' : '#4ea1ff'}
                  strokeWidth={seated ? 3 : 2}
                  strokeDasharray={seated ? undefined : '5 4'}
                />
              )
            })()}

            {/* Drag handles on the SELECTED wire's ends — grab one to detach that
                end and re-attach it to another pin (#…). Hidden mid-drag. */}
            {selectedWire &&
              !drag &&
              (() => {
                const c = robot.connections.find((x) => x.id === selectedWire)
                if (!c) return null
                const e = wireEnds(c)
                if (!e) return null
                const grab =
                  (fixedEndpoint: string) => (ev: ReactPointerEvent<SVGCircleElement>) => {
                    ev.stopPropagation()
                    ;(ev.target as Element).setPointerCapture?.(ev.pointerId)
                    const w = toWorld(ev)
                    dragRef.current = { kind: 'wire', from: fixedEndpoint, reconnectId: c.id, cx: w.x, cy: w.y }
                    setSelectedWire(null)
                    force((n) => n + 1)
                  }
                return (
                  <g>
                    <circle cx={e.ax} cy={e.ay} r={6} className="wc__wire-handle" onPointerDown={grab(c.to)} />
                    <circle cx={e.bx} cy={e.by} r={6} className="wc__wire-handle" onPointerDown={grab(c.from)} />
                    {/* The wire's PINS (#1173) — drag one to move it, click it to
                        take it out and let that stretch of wire find its own way. */}
                    {(c.waypoints ?? []).map((w, i) => (
                      <circle
                        key={`pin${i}`}
                        cx={w.x}
                        cy={w.y}
                        r={5.5}
                        className="wc__wire-pin"
                        onPointerDown={(ev) => {
                          ev.stopPropagation()
                          beginPinDrag(c, ev)
                        }}
                      >
                        <title>Pinned here — click to un-pin</title>
                      </circle>
                    ))}
                  </g>
                )
              })()}

            {/* Magic smoke (#618): the parts an ERC ERROR implicates are venting.
                Drawn last so it rises over the bodies and their wires, and inert to
                the pointer so you can still grab the part you've just cooked. */}
            {renderMode === 'lifelike' &&
              (smoking ?? []).map((site) => {
                const s = subjByKey.get(site.key)
                if (!s) return null
                // At the implicated PIN — that is where the short is. Falls back to
                // the body centre only when the issue named no pin.
                const a = site.index >= 0 ? s.pins[site.index]?.anchors[0] : undefined
                const x = a ? s.x + a.x : s.x + s.w / 2
                const y = a ? s.y + a.y : s.y + s.h * 0.35
                return <MagicSmoke key={`smoke${site.key}#${site.index}`} x={x} y={y} />
              })}

            {/* Wiring warnings (the host's pin checks): a triangle at each warned
                part's top-right corner, the messages in its tooltip. Kept the
                same size on screen whatever the zoom, and left out of exports. */}
            {partWarnings &&
              Object.entries(partWarnings).map(([key, warns]) => {
                const s = subjByKey.get(key)
                if (!s?.hit || !warns.length) return null
                const k = 1 / view.scale
                const danger = warns.some((w) => w.danger)
                return (
                  <g
                    key={`warn${key}`}
                    className={`wc__warn${danger ? ' is-danger' : ''}`}
                    transform={`translate(${s.hit.x + s.hit.w} ${s.hit.y}) scale(${k}) translate(-3 1)`}
                  >
                    <title>{warns.map((w) => w.message).join('\n')}</title>
                    <circle className="wc__warn-hit" cx={0} cy={0} r={11} />
                    <path className="wc__warn-tri" d="M0 -8.5 9 7.5H-9Z" />
                    <path className="wc__warn-mark" d="M0 -3v4.6" />
                    <circle className="wc__warn-dot" cx={0} cy={4.4} r={1.15} />
                  </g>
                )
              })}

            {/* Selection ring around the selected subject (#176) — the MCU as well
                as a part (#648), so the canvas agrees with the browser highlight. */}
            {selRing && (
              <rect
                className="wc__sel-ring"
                x={selRing.x}
                y={selRing.y}
                width={selRing.w}
                height={selRing.h}
                rx={6}
              />
            )}

            {/* Breadboard hover capability chips are drawn INSIDE each part's body
                (PartBody, via `capsPins`) so they use the same box-relative geometry
                as the pin labels and always clear them. See SubjectBody below. */}
          </g>
        </svg>

        {/* Mini-toolbar above the selected part (#176): rotate / rename / delete. */}
        {selPart && selToolbar && (
          <div
            className={`wc__parttb${selToolbar.below ? ' wc__parttb--below' : ''}`}
            // Centred on the part, but never hanging off the stage: a part near
            // an edge (most parts, on a phone) used to push Delete out of reach.
            // The toolbar's own half-width is measured once it has laid out.
            ref={(el) => el?.style.setProperty('--wc-tb-half', `${el.offsetWidth / 2}px`)}
            style={{
              left: `clamp(calc(var(--wc-tb-half, 0px) + 6px), ${selToolbar.left}px, calc(100% - var(--wc-tb-half, 0px) - 6px))`,
              top: `${selToolbar.top}px`
            }}
            role="toolbar"
            aria-label={`Edit ${selPart.title}`}
          >
            {renameText !== null ? (
              <input
                className="wc__parttb-input"
                autoFocus
                value={renameText}
                placeholder="Label…"
                aria-label="Part label"
                onChange={(e) => setRenameText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur() // commits via onBlur
                  } else if (e.key === 'Escape') {
                    renameCommitRef.current = false // cancel: the closing blur won't save
                    e.currentTarget.blur()
                  }
                }}
                onBlur={() => {
                  if (renameCommitRef.current && renameText !== null) renamePart(selPart.key, renameText)
                  renameCommitRef.current = true
                  setRenameText(null)
                }}
              />
            ) : (
              <>
                {/* Help — only when this part ships bundled mini-help (#207). Opens
                    the Board View help drawer focused on this part's article. */}
                {onShowHelp && (selPart.partDef?.helpText ?? '').trim() && (
                  <button
                    type="button"
                    className="wc__parttb-btn"
                    title="Help for this part"
                    aria-label="Part help"
                    onClick={() => onShowHelp(selPart.key)}
                  >
                    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                      <text
                        x={8}
                        y={8.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={14}
                        fontWeight={700}
                        fill="currentColor"
                      >
                        ?
                      </text>
                    </svg>
                  </button>
                )}
                {/* Servo → joint binding (#): pick the URDF joint this servo drives.
                    The signal must be wired to a GPIO first; joints come from the
                    3-D model. Writing the pin↔joint map lets live code move the model. */}
                {selIsServo &&
                  (selServoGpio == null ? (
                    <span className="wc__parttb-note" title="Wire this servo's signal pin to a microcontroller GPIO to bind it to a joint">
                      ⚡ wire signal
                    </span>
                  ) : selServoJointChoices.length === 0 ? (
                    <span className="wc__parttb-note" title="No joints yet — add them in the 3-D Robot View">
                      GP{selServoGpio} · no joints
                    </span>
                  ) : (
                    <label className="wc__parttb-joint" title={`GP${selServoGpio} drives this URDF joint`}>
                      <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <path
                          d="M6.5 9.5l3-3M5.5 10.5a2 2 0 0 1 0-2.8l1.4-1.4M10.5 5.5a2 2 0 0 1 0 2.8L9.1 9.7"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={1.3}
                          strokeLinecap="round"
                        />
                      </svg>
                      <select
                        className="wc__parttb-select"
                        value={selServoJoint ?? ''}
                        aria-label={`Joint driven by GP${selServoGpio}`}
                        onChange={(e) => setServoJoint(e.target.value)}
                      >
                        <option value="">GP{selServoGpio} → (none)</option>
                        {selServoJointChoices.map((j) => (
                          <option key={j} value={j}>
                            {j}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                <button type="button" className="wc__parttb-btn" title="Rotate 90°" aria-label="Rotate 90 degrees" onClick={() => rotatePart(selPart.key)}>
                  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M12 5V2L8 6l4 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7Z" fill="currentColor" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="wc__parttb-btn"
                  title="Rename (display label only)"
                  aria-label="Rename part"
                  onClick={() => setRenameText(robot.parts.find((p) => p.id === selPart.key)?.label ?? '')}
                >
                  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                    <path d="M11.1 2.6a1.4 1.4 0 0 1 2 2L5.6 12 3 13l1-2.6 7.1-7.8Z" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" />
                    <path d="M9.6 4.1l2.3 2.3" stroke="currentColor" strokeWidth={1.3} />
                  </svg>
                </button>
                <button
                  type="button"
                  className="wc__parttb-btn"
                  title="Duplicate part"
                  aria-label="Duplicate part"
                  onClick={() => duplicatePart(selPart.key)}
                >
                  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                    <rect x={5.5} y={5.5} width={7.5} height={8} rx={1.2} fill="none" stroke="currentColor" strokeWidth={1.3} />
                    <path d="M3 10.5V3.2A1.2 1.2 0 0 1 4.2 2H10" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="wc__parttb-btn wc__parttb-btn--danger"
                  title="Delete from breadboard"
                  aria-label="Delete part"
                  onClick={() => removePart(selPart.key)}
                >
                  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                    <path d="M3.5 4.5h9M6.5 4.5V3.2A1 1 0 0 1 7.5 2.2h1a1 1 0 0 1 1 1V4.5" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" />
                    <path d="M4.5 4.5 5 13a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.5-8.5" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            )}
          </div>
        )}

        <div className="wc__controls" role="toolbar" aria-label="Wiring view controls">
          <span className="wc__hint">
            {voltage?.on && !voltage.ready
              ? voltage.reason === 'no-ground'
                ? 'Node voltages: no ground — connect a battery/PSU − (or a GND rail) to a ground path.'
                : voltage.reason === 'singular' || voltage.reason === 'floating'
                  ? 'Node voltages: the circuit is floating — complete the loop from + back to −.'
                  : 'Node voltages: nothing to solve yet — add a powered source (battery / bench PSU) with an electrical model.'
              : selectedWire
                ? // #1173: the selected wire's own trick, said once, where the
                  // other canvas hints are said — nobody guesses a gesture.
                  'Drag this wire to pin it where you want it. Click a pin to un-pin it.'
                : 'Drag from a pin to another pin to wire them.'}
          </span>
          <div className="wc__zoom">
            {/* Undo / redo over the wiring document, when the host keeps a
                history of it (the Electronics view does). Cmd/Ctrl+Z and
                ⇧Cmd/Ctrl+Z do the same, from anywhere in the view. */}
            {history && (
              <>
                <button
                  type="button"
                  className="wc__zoom-btn"
                  onClick={history.undo}
                  disabled={!history.canUndo}
                  title={history.canUndo ? withKeys('Undo', modKeys('Z')) : 'Nothing to undo'}
                  aria-label="Undo"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                    <path d="M6 4L2.5 7 6 10M2.8 7h6.7a3.5 3.5 0 0 1 0 7H7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="wc__zoom-btn"
                  onClick={history.redo}
                  disabled={!history.canRedo}
                  title={history.canRedo ? withKeys('Redo', redoKeys()) : 'Nothing to redo'}
                  aria-label="Redo"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                    <path d="M10 4l3.5 3L10 10M13.2 7H6.5a3.5 3.5 0 0 0 0 7H9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <span className="wc__zoom-sep" aria-hidden="true" />
              </>
            )}
            <button
              type="button"
              className="wc__zoom-btn"
              onClick={() => zoomBy(1 / WC_ZOOM_STEP)}
              title="Zoom out"
              aria-label="Zoom out"
            >
              −
            </button>
            <button
              type="button"
              className="wc__zoom-pct wc__zoom-pct--btn"
              onClick={toggleZoom}
              title={Math.abs(view.scale - 1) < 0.005 ? 'Zoom to fit all items' : 'Zoom to 100%'}
              aria-label={`Zoom ${Math.round(view.scale * 100)} percent — click to toggle 100% / fit`}
            >
              {Math.round(view.scale * 100)}%
            </button>
            <button
              type="button"
              className="wc__zoom-btn"
              onClick={() => zoomBy(WC_ZOOM_STEP)}
              title="Zoom in"
              aria-label="Zoom in"
            >
              +
            </button>
            <span className="wc__zoom-sep" aria-hidden="true" />
            <button type="button" className="wc__zoom-btn" onClick={() => fitView(true)} title="Zoom to fit" aria-label="Zoom to fit">
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {/* Node-voltage overlay toggle (#604) — only when there's a solvable circuit. */}
            {voltage && (
              <>
                <span className="wc__zoom-sep" aria-hidden="true" />
                <button
                  type="button"
                  className={`wc__zoom-btn${voltage.on ? ' is-active' : ''}`}
                  onClick={voltage.toggle}
                  aria-pressed={voltage.on}
                  title={
                    voltage.on
                      ? 'Hide node voltages'
                      : voltage.ready
                        ? 'Show node voltages (Circuit Sim)'
                        : 'Node voltages — power + ground a circuit to see them'
                  }
                  aria-label="Toggle node-voltage overlay"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M13 2 4 14h6l-1 8 9-12h-6z" fill="currentColor" />
                  </svg>
                </button>
                {/* Multimeter (#620) — opens a floating DMM; tap a pad for its
                    voltage, a wire for its current (the clamp is folded in here). */}
                <button
                  type="button"
                  className={`wc__zoom-btn${meterOpen ? ' is-active' : ''}`}
                  onClick={() => toggleMeter(!meterOpen)}
                  aria-pressed={meterOpen}
                  title="Multimeter — tap a pad to read its voltage, or a wire to read its current"
                  aria-label="Multimeter"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M12 3v7m0 0 3.5 8.5A6 6 0 1 1 8.5 18.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            )}
            <span className="wc__zoom-sep" aria-hidden="true" />
            {/* Export image (PNG / SVG / PDF). */}
            <div className="wc__export">
              <button
                type="button"
                className="wc__zoom-btn"
                onClick={() => setExportOpen((o) => !o)}
                title="Export image (PNG / SVG / PDF)"
                aria-label="Export image"
                aria-haspopup="menu"
                aria-expanded={exportOpen}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {exportOpen && (
                <div className="wc__export-menu" role="menu" aria-label="Export format">
                  <button type="button" role="menuitem" className="wc__export-item" onClick={() => void doExport('png')}>
                    PNG image
                  </button>
                  <button type="button" role="menuitem" className="wc__export-item" onClick={() => void doExport('svg')}>
                    SVG image
                  </button>
                  <button type="button" role="menuitem" className="wc__export-item" onClick={() => void doExport('pdf')}>
                    PDF document
                  </button>
                  <span className="wc__export-sep" role="separator" />
                  <button type="button" role="menuitem" className="wc__export-item" onClick={() => doExportMarkdown('bom')}>
                    BOM (Markdown)
                  </button>
                  <button type="button" role="menuitem" className="wc__export-item" onClick={() => doExportMarkdown('pinouts')}>
                    Pinouts (Markdown)
                  </button>
                  {onSendToKevsrobots && (
                    <>
                      <span className="wc__export-sep" role="separator" />
                      <button type="button" role="menuitem" className="wc__export-item" onClick={() => void doSendToKevsrobots()}>
                        Send to kevsrobots…
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            {/* Snap-to-grid (magnet): align a dragged part's top-left pin to the
                nearest 2.54 mm grid intersection. Right of the export button. */}
            <button
              type="button"
              className={`wc__zoom-btn${snapEnabled ? ' is-on' : ''}`}
              onClick={toggleSnap}
              title="Snap to grid — align the top-left pin to the nearest grid intersection"
              aria-label="Snap to grid"
              aria-pressed={snapEnabled}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                {/* Horseshoe magnet: a U-body with two poles at the top. */}
                <path
                  d="M6 3v9a6 6 0 0 0 12 0V3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="butt"
                />
                <path d="M4.8 3h4.2v3.2H4.8zM15 3h4.2v3.2H15z" fill="currentColor" />
              </svg>
            </button>
            {/* Background picker (transparent / black / blue blueprint), when the
                host keeps the choice (the embed saves it with the wiring). */}
            {onMatChange && renderMode === 'lifelike' && (
              <div className="wc__bg wc__export">
                <button
                  type="button"
                  className="wc__zoom-btn"
                  onClick={() => setMatOpen((o) => !o)}
                  title={`Background: ${(WIRING_MAT_CHOICES.find((c) => c.mat === mat) ?? WIRING_MAT_CHOICES[1]).label}`}
                  aria-label="Background"
                  aria-haspopup="menu"
                  aria-expanded={matOpen}
                >
                  <span className="wc__bg-swatch" data-mat={mat ?? 'dark'} aria-hidden="true" />
                </button>
                {matOpen && (
                  <div className="wc__export-menu wc__bg-menu" role="menu" aria-label="Background">
                    <span className="wc__bg-title">Background</span>
                    {WIRING_MAT_CHOICES.map((c) => (
                      <button
                        key={c.mat}
                        type="button"
                        role="menuitemradio"
                        aria-checked={(mat ?? 'dark') === c.mat}
                        className="wc__export-item wc__bg-item"
                        onClick={() => {
                          setMatOpen(false)
                          if (c.mat !== (mat ?? 'dark')) onMatChange(c.mat)
                        }}
                      >
                        <span className="wc__bg-swatch" data-mat={c.mat} aria-hidden="true" />
                        {c.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Fusion-360-style floating browser: project name + description + the
            SHARED component hierarchy (#718), collapsible, over the canvas. */}
        <BoardBrowser
          name={robot.name ?? ''}
          description={robot.description ?? ''}
          onCommit={commitRobotMeta}
          projectMeta={projectMeta}
          hierarchy={hierarchy}
          coverage={massCoverageInfo}
          compOpen={compOpen}
          onCompOpenChange={setCompOpen}
          selectedKey={selectedKey}
          onRemovePart={removePart}
          onRenamePart={renamePart}
          warnings={partWarnings}
          open={browserOpen}
          onOpenChange={setBrowserOpen}
          onFocus={selectFromBrowser}
          pinned={focusedChrome ? browserPinned : undefined}
          onPin={focusedChrome ? setBrowserPinned : undefined}
        />

        {!boardDef && robot.parts.length === 0 && (
          <div className="wc__empty">
            <p>Nothing to wire yet.</p>
            <p className="wc__muted">{emptyHint ?? 'Pick a board above, then add parts from the library panel.'}</p>
          </div>
        )}
      </div>

      <div
        className="wc__bottom"
        ref={connRef}
        tabIndex={focusedChrome ? -1 : undefined}
        onBlur={(e) => {
          // Focused chrome: an UNPINNED expanded table collapses on focus loss.
          if (focusedChrome && connOpen && shouldAutoHide(connPinned, connRef.current, e.relatedTarget)) {
            setConnOpen(false)
          }
        }}
      >
        <ConnectionsTable
          connections={robot.connections}
          nets={nets}
          onHighlightNet={onHighlightNet}
          isDark={isDark}
          onRemove={removeWireOrCable}
          onColor={setConnectionColor}
          open={connOpen}
          onToggle={() => {
            const next = !connOpen
            setConnOpen(next)
            // Focus the region so an unpinned table can auto-collapse on blur.
            if (next && focusedChrome) requestAnimationFrame(() => connRef.current?.focus())
          }}
          pinned={focusedChrome ? connPinned : undefined}
          onPin={focusedChrome ? setConnPinned : undefined}
        />
      </div>
    </div>
  )
}

/**
 * Floating, collapsible project browser (Fusion-360-style) pinned to the left of
 * the canvas: the editable project name + description, then a "Components" tree
 * of the selected microcontroller + the placed parts. Replaces the old
 * bottom-dock header + parts list.
 */
function BoardBrowser({
  name,
  description,
  onCommit,
  projectMeta,
  hierarchy,
  coverage,
  compOpen,
  onCompOpenChange,
  selectedKey,
  onRemovePart,
  onRenamePart,
  warnings,
  open,
  onOpenChange,
  onFocus,
  pinned,
  onPin
}: {
  name: string
  description: string
  onCommit: (patch: { name?: string; description?: string }) => void
  /** Show the name/description header and the mass readout. */
  projectMeta: boolean
  /** The SHARED hierarchy (#718) — the same rows the Build workspace renders. */
  hierarchy: HierarchyNode[]
  /** How much of the robot is actually weighed (#719). */
  coverage: MassCoverage
  compOpen: boolean
  onCompOpenChange: (open: boolean) => void
  /** The shared selection key, mirrored as a highlighted row (#648/#718). */
  selectedKey?: string | null
  onRemovePart: (id: string) => void
  /** Give a placed part a new label (double-click its name in the tree). */
  onRenamePart: (id: string, label: string) => void
  warnings?: Record<string, RowWarning[]>
  /** Open state (lifted to WiringCanvas so the fit can inset for the browser). */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Select + zoom the canvas to fit a row (`'board'` or a part instance id). */
  onFocus: (key: string) => void
  /** Pin model (focused Board mode only) — matches the Build hierarchy: an
   *  unpinned panel auto-hides on blur; `undefined` disables pinning entirely. */
  pinned?: boolean
  onPin?: (v: boolean) => void
}): JSX.Element {
  const asideRef = useRef<HTMLElement | null>(null)
  const pinnable = onPin !== undefined

  if (!open) {
    return (
      <button
        type="button"
        className="wc__browser-tab"
        onClick={() => {
          onOpenChange(true)
          // Focus so an unpinned panel can auto-hide on blur (like the Build panel).
          if (pinnable) requestAnimationFrame(() => asideRef.current?.focus())
        }}
        title="Show project browser"
        aria-label="Show project browser"
      >
        ☰
      </button>
    )
  }

  return (
    <aside
      className={`wc__browser${pinnable && !pinned ? ' wc__browser--overlay' : ''}`}
      aria-label="Project browser"
      ref={asideRef}
      tabIndex={pinnable ? -1 : undefined}
      onBlur={(e) => {
        if (pinnable && shouldAutoHide(!!pinned, asideRef.current, e.relatedTarget)) {
          onOpenChange(false)
        }
      }}
    >
      <div className="wc__browser-head">
        {pinnable && (
          <button
            type="button"
            className={`wc__pin${pinned ? ' is-pinned' : ''}`}
            onClick={() => onPin?.(!pinned)}
            aria-pressed={pinned}
            title={pinned ? 'Unpin — hide the browser when it loses focus' : 'Pin the browser open'}
            aria-label={pinned ? 'Unpin the browser' : 'Pin the browser open'}
          >
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
              <path
                d="M9.5 1.5l5 5-2.2.6-2.5 2.5.4 3.1-1.8-.3-2.6-2.6L2 13.6 1.4 13l3.8-3.8L2.6 6.6l-.3-1.8 3.1.4L7.9 2.7z"
                fill={pinned ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <span className="wc__browser-title">Browser</span>
        <button
          type="button"
          className="wc__browser-collapse"
          onClick={() => onOpenChange(false)}
          title="Collapse browser"
          aria-label="Collapse browser"
        >
          ‹
        </button>
      </div>

      {projectMeta && <RobotHeader name={name} description={description} onCommit={onCommit} />}

      {/* The ONE hierarchy (#718) — the same component, the same rows, the same
          behaviours the Build workspace's dock shows. Build-only rows (joints,
          structural links) render here too, dimmed and inert. */}
      <div className="wc__tree">
        <HierarchyPanel
          nodes={hierarchy}
          workspace="electronics"
          selectedKey={selectedKey ?? null}
          onSelect={(node) => onFocus(node.key)}
          open={compOpen}
          onToggleOpen={() => onCompOpenChange(!compOpen)}
          onRemove={(node) => onRemovePart(node.key)}
          // Rename in place, as in Build: a placed part takes a new label. The
          // board shows the board's own name, and Build-only rows live in Build.
          onRename={(node, to) => onRenamePart(node.key, to)}
          renameText={(node) => (node.kind === 'part' ? node.label : null)}
          warnings={warnings}
          coverage={projectMeta ? coverage : null}
          emptyHint="No components yet — pick a board + add parts."
        />
      </div>
    </aside>
  )
}

/**
 * Inline-editable project/robot name + description, saved to robot.yml (#179).
 * Rendered at the top of the floating project browser. Ghost placeholder text
 * shows when empty; Enter (name) or blur saves and flashes a "Saved to robot.yml"
 * confirmation; Esc reverts.
 */
function RobotHeader({
  name,
  description,
  onCommit
}: {
  name: string
  description: string
  onCommit: (patch: { name?: string; description?: string }) => void
}): JSX.Element {
  const [nameDraft, setNameDraft] = useState(name)
  const [descDraft, setDescDraft] = useState(description)
  const [saved, setSaved] = useState(false)
  // Esc reverts: the closing blur fires synchronously, so flag it to skip the save.
  const revertRef = useRef(false)
  // Re-sync drafts when the robot loads / changes from elsewhere.
  useEffect(() => setNameDraft(name), [name])
  useEffect(() => setDescDraft(description), [description])
  // Auto-hide the "saved" flash.
  useEffect(() => {
    if (!saved) return
    const t = window.setTimeout(() => setSaved(false), 2200)
    return () => window.clearTimeout(t)
  }, [saved])

  const commitName = (): void => {
    if (revertRef.current) {
      revertRef.current = false
      return
    }
    if (nameDraft !== name) {
      onCommit({ name: nameDraft })
      setSaved(true)
    }
  }
  const commitDesc = (): void => {
    if (revertRef.current) {
      revertRef.current = false
      return
    }
    if (descDraft !== description) {
      onCommit({ description: descDraft })
      setSaved(true)
    }
  }
  // Cancel an edit: skip the commit the closing blur would trigger, restore the
  // draft, and don't let Esc bubble to the board window's global close handler.
  const cancel = (e: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, restore: () => void): void => {
    revertRef.current = true
    e.stopPropagation()
    restore()
    e.currentTarget.blur()
  }

  return (
    <div className="wc__project">
      <input
        className="wc__project-name"
        value={nameDraft}
        placeholder="Untitled project"
        aria-label="Project name"
        onChange={(e) => setNameDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') cancel(e, () => setNameDraft(name))
        }}
        onBlur={commitName}
      />
      <textarea
        className="wc__project-desc"
        value={descDraft}
        placeholder="Add a description…"
        aria-label="Project description"
        rows={2}
        onChange={(e) => setDescDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            e.currentTarget.blur()
          } else if (e.key === 'Escape') cancel(e, () => setDescDraft(description))
        }}
        onBlur={commitDesc}
      />
      <span className={`wc__project-saved${saved ? ' is-shown' : ''}`} aria-live="polite">
        {saved ? 'Saved to robot.yml ✓' : ''}
      </span>
    </div>
  )
}

/** The draggable hit region (canvas coords) — schematic uses the box; life-like
 *  adds a title band above the body. */
/**
 * Breathing room around a zoom-to-fit, in viewBox units, per side.
 *
 * Deliberately small. It was 60 — a tenth of the 720-unit height gone from each
 * of top and bottom — partly to keep each part's title in shot. Titles are hidden
 * unless a part is selected now (#650), so that allowance was buying nothing and
 * the fit just looked slack.
 */
export const FIT_PAD = 16

/** Zoom limits for a fit: don't blow one small part up absurdly, and don't shrink
 *  a huge build past the point of legibility (it scrolls instead). */
const FIT_MIN_SCALE = 0.35
const FIT_MAX_SCALE = 3

/**
 * The view transform that frames `b` inside the available area. Pure, so the
 * framing can be checked without a canvas — the interesting property being that
 * the content really does fill the area to within {@link FIT_PAD}.
 */
export function fitTransform(
  b: { minX: number; minY: number; maxX: number; maxY: number },
  area: { areaX: number; areaW: number; areaY?: number; areaH?: number; viewH?: number; pad?: number }
): { tx: number; ty: number; scale: number } {
  const pad = area.pad ?? FIT_PAD
  // The pad is a SCREEN margin, so it is taken off the available area rather than
  // added to the content before scaling. Added to the content it gets multiplied
  // by the zoom — a 24-unit pad becomes 72 at 3×, so the margin grew fastest on
  // exactly the small builds where the fit already looked slackest.
  const areaY = area.areaY ?? 0
  const areaH = area.areaH ?? area.viewH ?? VIEW_H
  const cw = Math.max(1, b.maxX - b.minX)
  const ch = Math.max(1, b.maxY - b.minY)
  const availW = Math.max(1, area.areaW - pad * 2)
  const availH = Math.max(1, areaH - pad * 2)
  const scale = Math.min(
    FIT_MAX_SCALE,
    Math.max(FIT_MIN_SCALE, Math.min(availW / cw, availH / ch))
  )
  return {
    tx: area.areaX + (area.areaW - (b.maxX + b.minX) * scale) / 2,
    ty: areaY + (areaH - (b.maxY + b.minY) * scale) / 2,
    scale
  }
}

/**
 * The viewBox-space rectangle actually visible across the WHOLE stage.
 *
 * The SVG is `preserveAspectRatio="xMidYMid meet"` on a fixed 1180×720 viewBox,
 * so whenever the pane's aspect differs from that the viewBox is letterboxed
 * inside the stage and centred. Fitting content to the viewBox therefore fills
 * only the letterboxed rectangle, leaving bands of unused screen that no amount
 * of reducing the pad could reclaim — the fit was tight against the wrong box.
 *
 * Falls back to the viewBox before the stage has been measured.
 */
export function stageViewArea(
  stageW: number,
  stageH: number
): { x: number; y: number; w: number; h: number } {
  const k = Math.min(stageW / VIEW_W, stageH / VIEW_H)
  if (!Number.isFinite(k) || k <= 0) return { x: 0, y: 0, w: VIEW_W, h: VIEW_H }
  const w = stageW / k
  const h = stageH / k
  // `meet` centres the viewBox, so the extra span appears equally on both sides.
  return { x: (VIEW_W - w) / 2, y: (VIEW_H - h) / 2, w, h }
}

/**
 * MAGIC SMOKE (#618) — the puff of smoke a part vents when an ERC **error**
 * implicates it. Purely decorative and pointer-inert: you must still be able to
 * grab the part you have just cooked.
 *
 * Three puffs on staggered delays so the plume is continuous rather than pulsing
 * as one blob, drifting slightly as it rises and fading out. The animation itself
 * lives in CSS so `prefers-reduced-motion` can stop it dead — a looping animation
 * over the work area is exactly what that setting exists for; the smoke then sits
 * as a static puff, still marking the spot.
 */
function MagicSmoke({ x, y }: { x: number; y: number }): JSX.Element {
  return (
    <g className="wc__smoke" transform={`translate(${x} ${y})`} style={{ pointerEvents: 'none' }} aria-hidden="true">
      {/* The ember at the base — the bit that is actually failing. Sits under the
          smoke so the plume rises out of a hot spot rather than out of nothing. */}
      <circle className="wc__smoke-flare" r={9} />
      <circle className="wc__smoke-ember" r={5} />
      {/* The INITIAL BLOW-OUT: a hard burst for the first second, because that is
          what letting the smoke out actually looks like. One-shot — these end
          invisible and stay that way, leaving the steady plume behind. Mounting is
          the trigger, so a NEW short bursts while existing ones keep smouldering. */}
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
        <circle key={`b${i}`} className={`wc__smoke-burst wc__smoke-burst--${i}`} r={9} />
      ))}
      {/* The steady plume, each puff with its OWN drift so it billows and spreads.
          They shared one keyframe once, which made the whole thing travel as a
          single diagonal streak rather than as smoke. */}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <circle key={i} className={`wc__smoke-puff wc__smoke-puff--${i}`} r={7} />
      ))}
    </g>
  )
}

function hitRegion(mode: WiringRenderMode, x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  if (mode === 'lifelike') return { x, y: y - 20, w, h: h + 20 }
  return { x, y, w, h }
}

/** Render one subject (MCU or part) in its own translated group. The body is the
 *  REAL renderer for its mode (Board / PartBody / McuSymbol / PartSchematicSymbol);
 *  the wiring canvas draws the connectable dots + combine labels on top. */
/**
 * A named schematic BUS TAG (#217): a short stub out of the pin plus a rounded
 * label (»I2C0«). Drawn at BOTH ends of a classified bus wire in place of the
 * routed noodle. Orientation follows the pin's outward normal.
 */
function BusTag({
  anchor,
  label
}: {
  anchor: { cx: number; cy: number; ox: number; oy: number }
  label: string
}): JSX.Element {
  const STUB = 12
  const ex = anchor.cx + anchor.ox * STUB
  const ey = anchor.cy + anchor.oy * STUB
  const w = 10 + label.length * 7.5
  const h = 16
  // The tag sits just past the stub end, pushed outward so it clears the pin.
  const tx = ex + anchor.ox * (w / 2) - w / 2
  const ty = ey + anchor.oy * (h / 2) - h / 2
  return (
    <g>
      <line className="wc__bus-stub" x1={anchor.cx} y1={anchor.cy} x2={ex} y2={ey} />
      <rect className="wc__bus-tag" x={tx} y={ty} width={w} height={h} rx={4} />
      <text
        className="wc__bus-text"
        x={tx + w / 2}
        y={ty + h / 2}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {label}
      </text>
    </g>
  )
}

function SubjectBody({
  subject: s,
  onHoverPin,
  onHoverPart,
  capsPins,
  capsHoverPin,
  liveByPad,
  supplyV,
  showTitle = true
}: {
  subject: Subject
  onHoverPin?: (index: number | null) => void
  /** Pointer entered (true) / left (false) the whole part body. */
  onHoverPart?: (hovering: boolean) => void
  /**
   * Draw the part's name above it (#650). Titles are hidden until a part is
   * selected or hovered: on a populated board they collide with the pin labels and
   * turn the canvas into noise, and the name is only wanted for the part you are
   * actually looking at.
   */
  showTitle?: boolean
  /** Which pins draw hover capability chips (forwarded to PartBody). */
  capsPins?: 'all' | ReadonlySet<number>
  capsHoverPin?: number | null
  /** LIVE device readings by board pad index (#…) — appended to each used pad's
   *  code-variable label so the Breadboard shows live values. */
  liveByPad?: Map<number, { text: string; asserted: boolean }>
  /** The solved supply this part is sitting on (#698) — lights its power LED.
   *  Absent ⇒ no solve, so the LED draws as it always has. */
  supplyV?: number
}): JSX.Element {
  // Centre the title over the VISIBLE body (shifted for a rotated non-square
  // part); 0 for everything else. (Delete is on the selected-part toolbar now.)
  const dx = s.bodyDX ?? 0
  const dy = s.bodyDY ?? 0 // visible (rotated) top, so the title sits above it (#180)
  const highlightIndices = s.codeUsed ? new Set(s.codeUsed.keys()) : undefined
  // Schematic draws no dots, so it needs no sizes.
  const dotR = useMemo(() => (s.mode === 'schematic' ? [] : dotRadii(s.pins.map((p) => p.anchors[0]))), [s.mode, s.pins])
  return (
    <g
      transform={`translate(${s.x} ${s.y})`}
      // Part-level hover (reveals the pin capability chips) on the OUTER group so
      // moving between the body and its pin dots — both DESCENDANTS — doesn't count
      // as leaving; `pointerleave` fires only when the pointer truly exits the part,
      // which clears the chips. (Handlers here don't stop pointerdown, so dragging
      // via the svg-level hit-test still works.)
      onPointerEnter={onHoverPart ? () => onHoverPart(true) : undefined}
      // Touch "leaves" the instant the finger lifts — keep the chips up so a tap
      // actually shows the pins (#525); tapping elsewhere clears them instead.
      onPointerLeave={onHoverPart ? (e) => e.pointerType !== 'touch' && onHoverPart(false) : undefined}
    >
      {/* Transparent fill over the whole body box so the part-level hover also
          registers over the margins around the drawn body (not just its shapes). */}
      {onHoverPart && s.mode !== 'schematic' && (
        <rect x={0} y={0} width={s.w} height={s.h} fill="transparent" />
      )}
      {/* --- The body --- */}
      {s.missing ? (
        <>
          <rect x={0} y={0} width={s.w} height={s.h} rx={6} className="wc__missing" />
          <text x={s.w / 2} y={s.h / 2 - 2} className="wc__missing-text">
            {s.title}
          </text>
          <text x={s.w / 2} y={s.h / 2 + 14} className="wc__missing-sub">
            part library not installed
          </text>
        </>
      ) : s.mode === 'schematic' ? (
        s.kind === 'board' && s.boardDef ? (
          <McuSymbol def={s.boardDef} highlightIndices={highlightIndices} />
        ) : s.partDef ? (
          <PartSchematicSymbol part={s.partDef} />
        ) : null
      ) : (
        <>
          {/* A part-backed board renders via its REAL part body (image + x/y pins),
              so an authored board looks exactly as drawn (#52/issue-1). Legacy
              built-in boards (no source part) fall back to the edge-laid Board. */}
          {s.partDef && s.box ? (
            (() => {
              const k = s.scale ?? 1
              const bw = s.box.w * k
              const bh = s.box.h * k
              const tf = `${s.rotation ? `rotate(${s.rotation} ${bw / 2} ${bh / 2}) ` : ''}${k !== 1 ? `scale(${k})` : ''}`.trim()
              // Tell PartBody the applied rotation/scale so it keeps text upright
              // and pin labels a consistent size (#180). For the MCU, draw the
              // boxed pin annotation (number box + label + code variable).
              // LIVE (#…): append the running board's per-pin reading to the code
              // variable at each used pad — e.g. `servo 3.30 V` — so the Breadboard
              // shows live device values, not just the node graph.
              const pinVars =
                s.kind === 'board' && s.codeUsed
                  ? new Map(
                      [...s.codeUsed].map(([i, u]) => {
                        const lv = liveByPad?.get(i)
                        return [i, { variable: lv ? `${u.label}  ${lv.text}` : u.label, color: u.color }]
                      })
                    )
                  : undefined
              const body = (
                <PartBody
                  part={s.partDef}
                  box={s.box}
                  rotation={s.rotation ?? 0}
                  bodyScale={k}
                  boxedPins
                  pinVariables={pinVars}
                  capsPins={capsPins}
                  capsHoverPin={capsHoverPin}
                  supplyV={supplyV}
                />
              )
              return tf ? <g transform={tf}>{body}</g> : body
            })()
          ) : s.kind === 'board' && s.boardDef && s.box && s.pads ? (
            <Board def={s.boardDef} box={s.box} pads={s.pads} usedPadKeys={s.usedPadKeys ?? new Set()} ledLit={!!s.ledLit} rotation={0} />
          ) : null}
          {showTitle &&
            (() => {
              // The title sat a flat 7px above the body, which is exactly where a
              // TOP-edge pin's label goes — so on a part with pins along its top
              // the two overlapped. Lift it clear of that band when there are
              // any, leaving it snug against the body when there aren't.
              const hasTopPins = s.pins.some(
                (p) => (p.anchors[0]?.y ?? Infinity) < Math.max(10, s.h * 0.12)
              )
              return (
                <text
                  x={dx + s.w / 2}
                  y={dy - (hasTopPins ? TITLE_GAP_OVER_LABELS : 7)}
                  textAnchor="middle"
                  className="wc__body-title"
                >
                  {s.title}
                </text>
              )
            })()}
        </>
      )}

      {/* --- Combine view: label each board pad the user's code uses. Only for the
          LEGACY edge-laid board; a part-backed MCU uses PartBody's boxed pin
          annotation (which already shows the variable). --- */}
      {s.kind === 'board' &&
        !s.partDef &&
        s.codeUsed &&
        s.pins.map((p) => {
          if (p.primary === false) return null
          const used = s.codeUsed?.get(p.index)
          if (!used) return null
          const a = p.anchors[0]
          const anchor = a.ox < -0.5 ? 'end' : a.ox > 0.5 ? 'start' : 'middle'
          return (
            <text key={`u${p.index}`} x={a.x + a.ox * 30} y={a.y + a.oy * 30 + 3} textAnchor={anchor} className="wc__code-label" style={{ fill: used.color }}>
              {used.label}
            </text>
          )
        })}

      {/* --- Connection dots. Breadboard shows one on every pad (the connect
          affordance). Schematic draws NONE — per convention a circle on a pin
          means inversion, and connections are just where a wire meets the stub end
          (pins stay grabbable via the hit-test). --- */}
      {s.mode !== 'schematic' &&
        s.pins.map((p, i) => {
          if (p.primary === false) return null
          const a = p.anchors[0]
          return (
            <circle
              key={p.index}
              cx={a.x}
              cy={a.y}
              r={dotR[i]}
              strokeWidth={dotR[i] * DOT_STROKE_SHARE}
              className={`wc__dot wc__dot--${p.net}`}
              onPointerEnter={onHoverPin ? () => onHoverPin(p.index) : undefined}
              onPointerLeave={onHoverPin ? (e) => e.pointerType !== 'touch' && onHoverPin(null) : undefined}
            />
          )
        })}

    </g>
  )
}

/** "dist1.SDA#3" → "dist1.SDA" — the #index is internal disambiguation only. */
function fmtEndpoint(ep: string): string {
  const hash = ep.lastIndexOf('#')
  return hash >= 0 ? ep.slice(0, hash) : ep
}

/** The connections/nets table beneath the canvas. Two tabs: the wires
 *  (Connections, default) and every net in the model (Nets, #601). */
function ConnectionsTable({
  connections,
  nets,
  onHighlightNet,
  isDark,
  onRemove,
  onColor,
  open,
  onToggle,
  pinned,
  onPin
}: {
  connections: RobotConnection[]
  nets?: NetRow[]
  onHighlightNet?: (id: string | null) => void
  isDark: boolean
  onRemove: (id: string) => void
  onColor: (id: string, color: string) => void
  /** Whether the table body is shown (collapsible — hides to just this header). */
  open: boolean
  onToggle: () => void
  /** Obsidian-style pin (focused Board mode): pinned = stays expanded; unpinned
   *  = auto-collapses when focus leaves the table. Omit to hide the pin. */
  pinned?: boolean
  onPin?: (v: boolean) => void
}): JSX.Element {
  // Opens on Connections; switching to Nets is opt-in (the wiring is the default view).
  const [tab, setTab] = useState<'connections' | 'nets'>('connections')
  const netCount = nets?.length ?? 0
  // endpoint → its net id, so a wire row's Net cell can jump to highlighting that net.
  const netOfEndpoint = useMemo(() => {
    const m = new Map<string, string>()
    for (const n of nets ?? []) for (const ep of n.members) m.set(ep, n.id)
    return m
  }, [nets])
  return (
    <div className="wc__table">
      <div className="wc__table-headrow">
        {onPin && open && (
          <button
            type="button"
            className={`wc__pin${pinned ? ' is-pinned' : ''}`}
            onClick={() => onPin(!pinned)}
            aria-pressed={pinned}
            title={pinned ? 'Unpin — collapse the table when it loses focus' : 'Pin the connections table open'}
            aria-label={pinned ? 'Unpin the connections table' : 'Pin the connections table open'}
          >
            <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
              <path
                d="M9.5 1.5l5 5-2.2.6-2.5 2.5.4 3.1-1.8-.3-2.6-2.6L2 13.6 1.4 13l3.8-3.8L2.6 6.6l-.3-1.8 3.1.4L7.9 2.7z"
                fill={pinned ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        {open ? (
          <div className="wc__table-tabs" role="tablist" aria-label="Connections and nets">
            <button
              type="button"
              className="wc__tree-caret wc__tree-caret--btn"
              onClick={onToggle}
              aria-label="Collapse"
              title="Collapse"
            >
              ▾
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'connections'}
              className={`wc__tab${tab === 'connections' ? ' is-active' : ''}`}
              onClick={() => setTab('connections')}
            >
              Connections <span className="wc__table-count">{connections.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'nets'}
              className={`wc__tab${tab === 'nets' ? ' is-active' : ''}`}
              onClick={() => setTab('nets')}
            >
              Nets <span className="wc__table-count">{netCount}</span>
            </button>
          </div>
        ) : (
          <button type="button" className="wc__table-head wc__table-head--toggle" onClick={onToggle} aria-expanded={open}>
            <span className="wc__tree-caret" aria-hidden="true">
              ▸
            </span>
            <span>Connections</span>
            <span className="wc__table-count">{connections.length}</span>
          </button>
        )}
      </div>
      {!open ? null : tab === 'connections' ? (
        connections.length === 0 ? (
          <p className="wc__muted wc__table-empty">No wires yet — drag between two pins to connect them.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>From</th>
                <th>To</th>
                <th>Net</th>
                <th>Colour</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {connections.map((c) => (
                <tr key={c.id}>
                  <td className="wc__mono">{fmtEndpoint(c.from)}</td>
                  <td className="wc__mono">{fmtEndpoint(c.to)}</td>
                  <td>
                    {(() => {
                      const nodeId = netOfEndpoint.get(c.from) ?? netOfEndpoint.get(c.to)
                      return nodeId && onHighlightNet ? (
                        <button
                          type="button"
                          className="wc__net-chip"
                          onClick={() => onHighlightNet(nodeId)}
                          title={`${c.net ?? 'signal'} net — click to highlight ${nodeId} on the board`}
                        >
                          {nodeId}
                        </button>
                      ) : (
                        (c.net ?? 'signal')
                      )
                    })()}
                  </td>
                  <td>
                    <input
                      type="color"
                      className="wc__swatch"
                      value={/^#[0-9a-f]{6}$/i.test(connectionColor(c, isDark)) ? connectionColor(c, isDark) : '#888888'}
                      onChange={(e) => onColor(c.id, e.target.value)}
                      title="Wire colour"
                    />
                  </td>
                  <td>
                    <button type="button" className="wc__del" onClick={() => onRemove(c.id)} title="Delete wire" aria-label="Delete wire">
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : netCount === 0 ? (
        <p className="wc__muted wc__table-empty">No nets yet — wire parts together and each electrically-joined group appears here.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Net</th>
              <th>Rail</th>
              <th>Voltage</th>
              <th>Pins</th>
              {onHighlightNet && <th />}
            </tr>
          </thead>
          <tbody>
            {nets!.map((n) => {
              const members = n.members.map(fmtEndpoint).join(', ')
              const rail = n.rail ?? (n.kind === 'ground' ? 'GND' : n.kind === 'power' ? 'PWR' : '—')
              return (
                <tr key={n.id}>
                  <td className="wc__mono">{n.id}</td>
                  <td className={`wc__net-rail wc__net-rail--${n.kind}`}>{rail}</td>
                  <td className="wc__mono">{n.voltage !== undefined ? formatVoltage(n.voltage) : '—'}</td>
                  <td className="wc__net-members" title={members}>
                    {members}
                  </td>
                  {onHighlightNet && (
                    <td>
                      <button
                        type="button"
                        className="wc__net-show"
                        onClick={() => onHighlightNet(n.id)}
                        title={`Highlight net ${n.id} on the board`}
                        aria-label={`Highlight net ${n.id}`}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" fill="none" stroke="currentColor" strokeWidth="2" />
                          <circle cx="12" cy="12" r="2.6" fill="currentColor" />
                        </svg>
                      </button>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
