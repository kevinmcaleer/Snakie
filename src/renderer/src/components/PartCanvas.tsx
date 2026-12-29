import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent
} from 'react'
import {
  DEFAULT_SHAPE_CORNER,
  DEFAULT_SHAPE_FILL,
  DEFAULT_SHAPE_STROKE,
  DEFAULT_SHAPE_STROKE_WIDTH,
  addComponentOnTop,
  captureStyle,
  collectUsedColors,
  derivePinPosition,
  dissolveGroup,
  groupMembers,
  housedGroupConnectors,
  faceImageLayer,
  pinLabelHidden,
  pruneEmptyGroups,
  servoSignalRotation,
  withFaceImageLayer,
  selectionGroupId,
  usedPinNames,
  type GroupComponentKind,
  groupRootId,
  groupTreeIds,
  translateShape,
  insertPolygonPoint,
  nearestCenter,
  nearestPolygonEdge,
  duplicateGroup,
  duplicateSelection,
  orderedItems,
  pasteStyle,
  pinShapeOf,
  resolvedPins,
  type GroupMemberRef,
  type PartStyleClipboard,
  type ResolvedPin,
  type StyleTarget,
  mirroredOnFace
} from './part-editor.util'
import {
  cornerRadiusFraction,
  holeDiameterMm,
  holeOfDiameter,
  itemHidden,
  itemLocked,
  itemSide,
  mirrorRotationX,
  mirrorX,
  padPassesThrough
} from '../../../shared/part'
import { translateMount, rotateMount, removeMountImprint } from '../../../shared/footprint-imprint'
import type {
  PartGroup,
  ComponentShape,
  ComponentShapeKind,
  MountingHole,
  PartDefinition,
  PartItemFlags,
  PartLabel,
  PartSide,
  PartPin,
  PartPinType,
  TextAlign
} from '../../../shared/part'
import { rulerLength, rulerTicks } from './part-ruler'
import { boxedPinLabel, capabilityChips, connectorContactLabels, housingDrawsShell, castellatedPad, componentLabelHome, connectorGlyph, connectorLabel, connectorSize, partLabelLayout, PlacedLabelText, octagonalPad, onboardLedGlyph, onboardLedLabel, partButtonGlyph, PART_BUTTON_SIZE, pinOutwardDir, pinThroughHoles, pinInnerRows, innerRowPartners, innerHeaderBands, innerLabelBox, InnerRowShade, OPPOSITE_EDGE, styledText } from './part-body'
import { pinLabelScales } from './pin-label-scale'
import './PartCanvas.css'

/**
 * PART CANVAS (#130) — a layered, interactive board editor.
 * =========================================================
 *
 * Layers, bottom → top (the user's mental model: "build up the board"):
 *
 *   1. PCB        — the board outline (rect / polygon) + the board IMAGE, which
 *                   sits on this layer and is CLIPPED to the outline.
 *   2. Holes      — mounting holes that CUT THROUGH the PCB + image (an SVG mask
 *                   punches them out), with a plating ring on top. You cannot
 *                   place a pin inside a hole.
 *   3. Pins       — free-placed pads (absolute x/y), coloured by role.
 *   4. Components — labelled rectangles (parts on the board) + text labels.
 *
 * Each layer can be toggled via the `visible` prop (the editor's Layers panel);
 * the footprint view is just the PCB image hidden. Pure free placement: every
 * object carries an absolute normalised position and is dragged directly.
 * `readOnly` renders the same scene non-interactively (the Parts panel detail).
 */

const VIEW_W = 460
const VIEW_H = 460
/** A new mounting hole: 2.5 mm across (M2.5). */
const NEW_HOLE = holeOfDiameter(2.5)
/** How far the board view zooms out / in (1 = the whole board fits). */
const clampZoom = (scale: number): number => Math.min(8, Math.max(0.4, scale))
const MAX_W = 300
const MAX_H = 340

/** Label the grid-mode modifier by platform: ⌘ on macOS, Ctrl elsewhere. Both
 *  are handled (`e.metaKey || e.ctrlKey`); this just shows the native key. */
const cmdOrCtrlLabel =
  typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent)
    ? '⌘'
    : 'Ctrl'

/** Pad fill by electrical role (kept close to the Board View's palette). */
const PAD_FILL: Record<PartPinType, string> = {
  io: '#d6a531',
  pwr: '#c0392b',
  gnd: '#3a3f44',
  other: '#8a8f96'
}

/** The toolbar / layer-add tools, in display order. `rect`/`circle`/`cpoly` add
 *  component shapes; `shape` edits the board outline polygon. */
/** ⧉ — the duplicate glyph the per-item mini-toolbars already use. */
const DUPE_ICON = (
  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2.5" y="2.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
  </svg>
)

export type CanvasTool =
  | 'select'
  | 'move'
  | 'shape'
  | 'pin'
  | 'servo-header'
  | 'hole'
  | 'mount'
  | 'button'
  | 'text'
  | 'rect'
  | 'circle'
  | 'cpoly'
  | 'erasebg'
  | 'crop'

/** Which layers are currently shown (driven by the Layers panel). */
export interface LayerVisibility {
  /** The PCB body (outline + fill) — separate from the photo so a board-less part
   *  (e.g. a motor) can hide it. */
  pcb: boolean
  image: boolean
  holes: boolean
  pins: boolean
  components: boolean
  /** Carrier footprint blocks (#166). */
  mounts: boolean
}

export const DEFAULT_LAYERS: LayerVisibility = {
  pcb: true,
  image: true,
  holes: true,
  pins: true,
  components: true,
  mounts: true
}

/** Per-layer edit lock (same keys as {@link LayerVisibility}). A locked layer is
 *  still drawn, but its items can't be selected, moved, resized, or created — so
 *  you can't accidentally nudge the background PCB while wiring pins. */
export type LayerLocks = LayerVisibility
export const DEFAULT_LOCKS: LayerLocks = {
  pcb: false,
  image: false,
  holes: false,
  pins: false,
  components: false,
  mounts: false
}

/** What is currently selected (drives the editor's contextual inspector). */
export type CanvasSelection =
  | { type: 'pin'; hi: number; pi: number }
  | { type: 'hole'; index: number }
  | { type: 'mount'; index: number }
  | { type: 'button'; index: number }
  | { type: 'led'; index: number }
  | { type: 'connector'; index: number }
  | { type: 'shape'; index: number }
  | { type: 'shape-vertex'; index: number; vi: number }
  | { type: 'label'; index: number }
  | { type: 'vertex'; index: number }
  | { type: 'image' }
  | null

export interface PartCanvasProps {
  part: PartDefinition
  /**
   * The guided editor is waiting for a point on the board (where a socket is,
   * the ends of a row of pins). When set, a press hands over the board
   * position (0..1 each way) instead of using the current tool. Return false
   * to let the tool have it after all.
   */
  onPickPoint?: (nx: number, ny: number) => boolean
  /** The guided steps: no keyboard hint bar, and a socket's contact names stay in
   *  the side list instead of piling up beside a 1mm-pitch socket. */
  guided?: boolean
  /** Per-layer visibility. Defaults to all visible. */
  visible?: LayerVisibility
  /** Per-layer edit lock. A locked layer can't be selected/moved/edited. */
  locked?: LayerLocks
  /** Which face to author (#636). Absent ⇒ front. */
  side?: PartSide
  /** The single item the user clicked in the LAYERS HIERARCHY. Drawn as its own
   *  marker on top of any group outline, purely to answer "which one is that?".
   *  It changes nothing about selection: a canvas click still picks up the whole
   *  group, and dragging still moves the group as one unit. */
  peek?: CanvasSelection
  /** Draw the pin-spacing grid behind the board. */
  showGrid?: boolean
  /** Editor only: millimetre rulers along the left and bottom edges of the board. */
  showRulers?: boolean
  /** Non-interactive render (the Parts panel detail). */
  readOnly?: boolean
  /**
   * Report the pin under the pointer, by index, or null on the way out (#934).
   *
   * OPT-IN, and the only thing that puts hit targets on the pads: authoring must
   * keep its clicks, so a canvas nobody asked for this on behaves exactly as it
   * did. Given alongside {@link hoverPin} it drives the reading views' pinout
   * readout — hover a pad, be told which pin it is in words.
   */
  onHoverPin?: (index: number | null) => void
  /** The pin to draw as focused — normally whatever {@link onHoverPin} last said. */
  hoverPin?: number | null
  /** Active tool (interactive only). */
  tool?: CanvasTool
  /** Current selection (interactive only). */
  selection?: CanvasSelection
  /** A request to select a whole group by id (from the Layers panel) — the
   *  `nonce` makes repeat selects of the same group re-fire the effect (#631). */
  groupSelect?: { id: string; nonce: number }
  /** A group was duplicated from the canvas toolbar — select the copy (#693). */
  onGroupDuplicated?: (gid: string) => void
  /** A request to delete the MULTI-selection (#667). The marquee's selection lives
   *  in here, not in the editor's single `selection`, so the editor's Delete key
   *  can't reach it — it asks instead. `nonce` re-fires for repeat presses. */
  deleteRequest?: { nonce: number }
  /** Snap placed/moved positions to the pin-spacing grid. */
  snap?: boolean
  /** Keep the image layer's width:height ratio fixed while resizing it. */
  lockAspect?: boolean
  /** The board image's NATIVE pixel aspect (w/h); used so a locked resize keeps
   *  the photo's true proportions rather than whatever it was stretched to. */
  imageNativeAspect?: number | null
  /** Mutate the part (interactive only). */
  onChange?: (next: PartDefinition) => void
  /** Selection changed. */
  onSelect?: (sel: CanvasSelection) => void
  /** Surface a transient message (e.g. "can't place a pin in a hole"). */
  onNotify?: (msg: string) => void
  /** Erase-background click: the pointer landed on the image at normalised board
   *  coords (nx, ny) while the `erasebg` tool is active. The editor maps it to an
   *  image pixel and flood-fills the background there. */
  onEraseImageAt?: (nx: number, ny: number) => void
  /** Erase-background brush: its radius as a fraction of the board's width. Above
   *  zero, a tap or drag with the `erasebg` tool rubs out a round stroke and
   *  reports it with {@link onEraseStroke} on release, in place of the click. */
  eraseRadius?: number
  /** The finished brush stroke, as normalised board points in drawing order. */
  onEraseStroke?: (points: { nx: number; ny: number }[]) => void
  /** Crop: a box was dragged over the image (normalised board coords, any corner
   *  order) while the `crop` tool is active. The editor keeps only that part. */
  onCropImage?: (sel: { x0: number; y0: number; x1: number; y1: number }) => void
  /** Toggle the pin-spacing grid (the zoom-overlay grid button). */
  onToggleGrid?: () => void
  /** Toggle snap-to-grid (the zoom-overlay snap button). */
  onToggleSnap?: () => void
  /** Bump this number to reset pan/zoom to the default (a "Fit" button). */
  resetSignal?: number
  /** Read-only views only: show the zoom −/+/fit overlay and let the reader
   *  pinch, Ctrl/⌘+scroll or drag to look closer (the part page board view). The
   *  editor always has these. */
  zoomable?: boolean
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

function boardAspect(part: PartDefinition): number {
  // Physical dimensions are the source of truth for the outline, so editing
  // width/height reshapes the PCB. `aspect` is only a fallback when there are no
  // dimensions (e.g. a hand-authored part).
  if (part.dimensions && part.dimensions.width > 0 && part.dimensions.height > 0) {
    return part.dimensions.width / part.dimensions.height
  }
  if (typeof part.aspect === 'number' && part.aspect > 0) return part.aspect
  return 0.6
}

/** The alignment/distribute modes the toolbar offers. */
type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'distX' | 'distY'

/**
 * Group / ungroup icon (#629): a rounded frame with four corner ticks (the classic
 * "selection group" glyph). The ungroup variant dashes the frame so it reads as
 * "break apart".
 */
function groupIcon(ungroup: boolean): JSX.Element {
  const tick = (x: number, y: number, dx: number, dy: number): JSX.Element => (
    <path
      key={`${x},${y}`}
      d={`M ${x + dx} ${y} L ${x} ${y} L ${x} ${y + dy}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
    />
  )
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <rect
        x={3}
        y={3}
        width={10}
        height={10}
        rx={1.4}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.2}
        opacity={0.5}
        strokeDasharray={ungroup ? '2 1.6' : undefined}
      />
      {tick(2, 2, 2.2, 2.2)}
      {tick(14, 2, -2.2, 2.2)}
      {tick(2, 14, 2.2, -2.2)}
      {tick(14, 14, -2.2, -2.2)}
    </svg>
  )
}

/**
 * A representative align/distribute icon (#170): a reference line on the alignment
 * side + three bars of different lengths snapped to it (à la objects-align-left),
 * so the icon reads as its function rather than a bare arrow.
 */
function alignIcon(mode: AlignMode): JSX.Element {
  const bar = (x: number, y: number, w: number, h: number): JSX.Element => (
    <rect key={`${x},${y}`} x={x} y={y} width={w} height={h} rx={0.6} fill="currentColor" />
  )
  const line = (x1: number, y1: number, x2: number, y2: number): JSX.Element => (
    <line key="ln" x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
  )
  const W = [9, 5.5, 11] // three different bar lengths
  const C = [3, 6.7, 10.4] // three cross-axis slots
  const T = 2.4 // bar thickness
  let content: JSX.Element[]
  switch (mode) {
    case 'left':
      content = [line(2.2, 2, 2.2, 14), ...W.map((w, i) => bar(3.4, C[i], w, T))]
      break
    case 'right':
      content = [line(13.8, 2, 13.8, 14), ...W.map((w, i) => bar(12.6 - w, C[i], w, T))]
      break
    case 'centerX':
      content = [line(8, 2, 8, 14), ...W.map((w, i) => bar(8 - w / 2, C[i], w, T))]
      break
    case 'top':
      content = [line(2, 2.2, 14, 2.2), ...W.map((w, i) => bar(C[i], 3.4, T, w))]
      break
    case 'bottom':
      content = [line(2, 13.8, 14, 13.8), ...W.map((w, i) => bar(C[i], 12.6 - w, T, w))]
      break
    case 'centerY':
      content = [line(2, 8, 14, 8), ...W.map((w, i) => bar(C[i], 8 - w / 2, T, w))]
      break
    case 'distX':
      content = [bar(2.2, 3, T, 10), bar(6.8, 3, T, 10), bar(11.4, 3, T, 10)]
      break
    default: // distY
      content = [bar(3, 2.2, 10, T), bar(3, 6.8, 10, T), bar(3, 11.4, 10, T)]
      break
  }
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {content}
    </svg>
  )
}

/** Fit a board of the given aspect centred within the SVG mat. */
function fitBox(aspect: number): Box {
  let w = MAX_W
  let h = w / aspect
  if (h > MAX_H) {
    h = MAX_H
    w = h * aspect
  }
  return { x: (VIEW_W - w) / 2, y: (VIEW_H - h) / 2, w, h }
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n))
}

/** Drag state while a pointer is down. */
interface Drag {
  kind:
    | 'move-obj'
    | 'move-group'
    | 'move-label'
    | 'pan'
    | 'resize-image'
    | 'resize-shape'
    | 'move-vertex'
    | 'move-shape-vertex'
    | 'create-array'
    | 'servo-strip'
    | 'marquee'
    | 'crop'
  sel: CanvasSelection
  corner?: number
  startNX: number
  startNY: number
  ox: number
  oy: number
  ow?: number
  oh?: number
  panX?: number
  panY?: number
  panTX?: number
  panTY?: number
  moved?: boolean
  /** When set, a dragged pin snaps to this anchor's 2.54mm array grid. */
  anchor?: { x: number; y: number }
  /** A modifier (shift/ctrl)-click on a pin: toggle its alignment-selection
   *  membership on a no-move release; a drag instead moves it (#170). */
  toggleSel?: boolean
  /** When the dragged pin belongs to a servo-header group, the offsets of every
   *  group pin from the dragged one — so the whole trio moves rigidly as a unit. */
  groupOffsets?: { hi: number; pi: number; dx: number; dy: number }[]
  /** A `move-group` drag: every member's offset from the pointer's start, so the
   *  whole group tree (pins + shapes + labels, recursive) moves rigidly (#630). */
  groupBundle?: {
    pins: { hi: number; pi: number; dx: number; dy: number }[]
    /** Per non-pin kind: each member's offset from the pointer's start (#665). */
    comps: { kind: GroupComponentKind; index: number; dx: number; dy: number }[]
  }
}

export function PartCanvas({
  part,
  visible: visibleProp,
  locked = DEFAULT_LOCKS,
  peek = null,
  side = 'front',
  showGrid = false,
  showRulers = false,
  readOnly = false,
  onHoverPin,
  hoverPin = null,
  tool = 'select',
  selection = null,
  groupSelect,
  deleteRequest,
  onGroupDuplicated,
  snap = false,
  lockAspect = false,
  imageNativeAspect = null,
  onChange,
  onSelect,
  onNotify,
  onEraseImageAt,
  eraseRadius = 0,
  onEraseStroke,
  onPickPoint,
  guided,
  onCropImage,
  onToggleGrid,
  onToggleSnap,
  resetSignal,
  zoomable = false
}: PartCanvasProps): JSX.Element {
  // When no explicit visibility is passed (the Parts Library read-only preview),
  // honour the part's own saved layer visibility so hidden layers (e.g. a traced
  // PCB image) stay hidden. The editor passes `visible` explicitly.
  const visible: LayerVisibility = visibleProp ?? { ...DEFAULT_LAYERS, ...(part.layerVisibility ?? {}) }
  const svgRef = useRef<SVGSVGElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  // A finger hides the pin it is dragging, so a magnifier above it shows the spot.
  const [loupe, setLoupe] = useState<{ x: number; y: number; hi: number; pi: number } | null>(null)
  // The eraser brush: the stroke being dragged (drawn as a preview and applied
  // once on release, so a drag is one edit and one Undo) and where the brush is.
  const eraseRef = useRef<{ nx: number; ny: number }[] | null>(null)
  const [eraseTrail, setEraseTrail] = useState<{ nx: number; ny: number }[] | null>(null)
  const [eraseAt, setEraseAt] = useState<{ nx: number; ny: number } | null>(null)
  const [view, setView] = useState({ tx: 0, ty: 0, scale: 1 })
  const viewRef = useRef(view)
  viewRef.current = view
  // The zoom buttons glide to their new view; pinch, scroll and drag stay
  // direct (and stop a glide that's under way).
  const animRef = useRef<number | null>(null)
  const stopGlide = (): void => {
    if (animRef.current != null) cancelAnimationFrame(animRef.current)
    animRef.current = null
  }
  useEffect(() => stopGlide, [])
  const animateView = (to: { tx: number; ty: number; scale: number }): void => {
    stopGlide()
    const from = viewRef.current
    const still =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still || typeof requestAnimationFrame !== 'function') return setView(to)
    // Glide the board point at the canvas centre and the scale (geometrically,
    // so each step feels the same size), rather than tx/ty, which would swing.
    const cx = VIEW_W / 2
    const cy = VIEW_H / 2
    const w0 = { x: (cx - from.tx) / from.scale, y: (cy - from.ty) / from.scale }
    const w1 = { x: (cx - to.tx) / to.scale, y: (cy - to.ty) / to.scale }
    const start = performance.now()
    const DURATION = 220
    const step = (now: number): void => {
      // A frame's timestamp can be from just before the click: never go backwards.
      const t = Math.min(1, Math.max(0, (now - start) / DURATION))
      const e = 1 - Math.pow(1 - t, 3) // ease out
      if (t >= 1) {
        animRef.current = null
        return setView(to)
      }
      const scale = from.scale * Math.pow(to.scale / from.scale, e)
      const wx = w0.x + (w1.x - w0.x) * e
      const wy = w0.y + (w1.y - w0.y) * e
      setView({ scale, tx: cx - wx * scale, ty: cy - wy * scale })
      animRef.current = requestAnimationFrame(step)
    }
    animRef.current = requestAnimationFrame(step)
  }
  // Ctrl/Cmd held = "grid mode": show the selected pin's 2.54mm row/column and let
  // a drag from it lay pins (anchor locked). Without it, a pin drag just moves it.
  const [gridKey, setGridKey] = useState(false)
  // Live preview of the pins a "drag from the selected pin" gesture will create.
  const [createPreview, setCreatePreview] = useState<{ axis: 'x' | 'y'; dir: number; n: number } | null>(null)
  // Live count while dragging out a servo-header strip (start pad + how many).
  const [stripPreview, setStripPreview] = useState<{ x: number; y: number; n: number } | null>(null)
  // Multi-select of pins (marquee / shift-click) for the alignment toolbar.
  const [selectedPins, setSelectedPins] = useState<{ hi: number; pi: number }[]>([])
  // Multi-select of components (shapes + labels) — same marquee / shift-click
  // gesture, same alignment toolbar.
  const [selComponents, setSelComponents] = useState<{ type: GroupComponentKind; index: number }[]>([])
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  // The box being dragged with the crop tool (normalised board coords).
  const [cropBox, setCropBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  // Smart alignment guides (#169): green center-lines shown while dragging a pin /
  // hole that lines up with another's centre. Normalised x (vertical line) / y.
  const [guides, setGuides] = useState<{ x?: number; y?: number } | null>(null)
  // The selected-component toolbar's border dropdown (width + colour).
  const [borderMenuOpen, setBorderMenuOpen] = useState(false)
  const [fillMenuOpen, setFillMenuOpen] = useState(false)
  const [textMenuOpen, setTextMenuOpen] = useState(false)
  // The selected mounting hole's size (diameter) dropdown.
  const [holeMenuOpen, setHoleMenuOpen] = useState(false)
  // Which footprint block the pointer is hovering (#166) — reveals its pin labels so
  // the user can read the board's orientation (which pad is D0 / 5V / GND…).
  const [hoverMount, setHoverMount] = useState<string | null>(null)
  // Per-type "style clipboard" (copy style / paste style). State (not a ref) so a
  // copy re-renders the toolbars and enables their "Paste style" button. Persists
  // across selections + part switches within a session.
  const [styleClip, setStyleClip] = useState<PartStyleClipboard | null>(null)
  // Index of the shape whose caption is being edited inline (double-click), or null.
  const [editLabelIdx, setEditLabelIdx] = useState<number | null>(null)
  const rawId = useId()
  const uid = rawId.replace(/:/g, '') // colons are awkward in funcIRI refs
  const clipId = `pcb-clip-${uid}`
  const maskId = `pcb-holes-${uid}`

  useEffect(() => {
    if (resetSignal === undefined) return
    if (animRef.current != null) cancelAnimationFrame(animRef.current)
    animRef.current = null
    setView({ tx: 0, ty: 0, scale: 1 })
  }, [resetSignal])

  const box = fitBox(boardAspect(part))
  const pins = resolvedPins(part)
  const holes = part.mountingHoles ?? []
  const mounts = part.mounts ?? []
  const buttons = part.buttons ?? []
  const onboardLeds = part.onboardLeds ?? []
  const connectors = part.connectors ?? []
  const features = part.features ?? [] // legacy chips (read-only; migrated on edit)
  const shapes = part.shapes ?? []
  const labels = part.labels ?? []
  const spacing = part.pinSpacing && part.pinSpacing > 0 ? part.pinSpacing : 2.54
  const interactive = !readOnly && !!onChange
  // Pan/zoom is live in the editor, and in a read-only view that asks for it.
  const viewable = interactive || zoomable
  const zoomed = view.scale > 1.001

  // Track Ctrl/Cmd so the alignment grid shows only WHILE it's held (grid mode).
  useEffect(() => {
    if (!interactive) return
    const sync = (e: KeyboardEvent): void => setGridKey(e.ctrlKey || e.metaKey)
    const clear = (): void => setGridKey(false)
    window.addEventListener('keydown', sync)
    window.addEventListener('keyup', sync)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', sync)
      window.removeEventListener('keyup', sync)
      window.removeEventListener('blur', clear)
    }
  }, [interactive])

  // The layer of the face being edited (#687). This drives the drawn <image>, the
  // resize handles and the image hit-test alike, so it must follow `side` — it
  // used to be the FRONT's unconditionally, which drew the rear photo inside the
  // front's box (hence its aspect) and edited the front's placement.
  const layer = faceImageLayer(part, side ?? 'front')
  /** The image data of the face being edited — what there is to interact with. */
  const faceImageData = side === 'rear' ? part.rear?.imageData : part.imageData
  // Colours already used in this part, for the quick-pick swatch grids on every
  // colour well (fill / border / label). Deduped, in first-seen order.
  const usedColors = collectUsedColors(part)

  // --- geometry helpers -----------------------------------------------------
  const px = (nx: number): number => box.x + nx * box.w
  const py = (ny: number): number => box.y + ny * box.h
  // Board px-per-mm (from real dimensions) so physical parts like JST/QWIIC
  // connectors draw life-size; 0 when the part has no mm dimensions (legacy size).
  const connPxPerMm = part.dimensions && part.dimensions.width > 0 ? box.w / part.dimensions.width : 0
  // The fixed pad size was tuned for a comfortable pin pitch. On a dense/large
  // board pins render tighter than that, so the pads + their drill holes overlap.
  // `pinScale` shrinks them when the pitch is tight, and is 1 at a comfortable
  // pitch so normal boards are unchanged (#…). PIN_PITCH_REF ≈ the gap (px) a
  // full-size pad wants. (The LABELS are sized separately, by `labelScales` below.)
  const PIN_PITCH_REF = 21
  // The nominal pitch (mm-pitch × px-per-mm) OVERESTIMATES the real room: pins are
  // often packed tighter than the nominal pinSpacing (e.g. the Servo 2040's 3-pin
  // servo clusters render ~9px apart, under the nominal 2.54mm ≈ 12px), so drive
  // the scale off the ACTUAL tightest centre-to-centre gap between rendered pins.
  const nominalPitchPx = connPxPerMm > 0 ? spacing * connPxPerMm : 0
  let minPinGapPx = Infinity
  for (let i = 0; i < pins.length; i++) {
    for (let j = i + 1; j < pins.length; j++) {
      const d = Math.hypot((pins[i].x - pins[j].x) * box.w, (pins[i].y - pins[j].y) * box.h)
      if (d > 0.5 && d < minPinGapPx) minPinGapPx = d
    }
  }
  const pitchPx = Number.isFinite(minPinGapPx)
    ? nominalPitchPx > 0
      ? Math.min(minPinGapPx, nominalPitchPx)
      : minPinGapPx
    : nominalPitchPx
  const pinScale = pitchPx > 0 ? Math.max(0.25, Math.min(1, pitchPx / PIN_PITCH_REF)) : 1
  /** A hole's drawn (and collision) radius in viewBox units. */
  const holeR = (diameter: number): number =>
    part.dimensions && part.dimensions.width > 0
      ? Math.max(3, (diameter / part.dimensions.width) * box.w)
      : 6

  // --- coordinate helpers ---------------------------------------------------
  const toWorld = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const svg = svgRef.current
    if (!svg) return { x: 0, y: 0 }
    const ctm = svg.getScreenCTM()
    if (!ctm) return { x: 0, y: 0 }
    const pt = svg.createSVGPoint()
    pt.x = e.clientX
    pt.y = e.clientY
    const local = pt.matrixTransform(ctm.inverse())
    return { x: (local.x - view.tx) / view.scale, y: (local.y - view.ty) / view.scale }
  }
  const toNorm = (e: { clientX: number; clientY: number }): { nx: number; ny: number } => {
    const w = toWorld(e)
    return { nx: (w.x - box.x) / box.w, ny: (w.y - box.y) / box.h }
  }
  /**
   * Number of pin-pitch cells along an axis — the SINGLE source of truth shared
   * by both the snap lattice and the drawn grid (so snapped objects land on the
   * lines). Derived from the physical size / pin spacing, with a sensible
   * fallback when the part has no dimensions, and clamped so it never explodes.
   */
  const gridSteps = (axis: 'x' | 'y'): number => {
    const sizeMm = axis === 'x' ? part.dimensions?.width : part.dimensions?.height
    const n = sizeMm && sizeMm > 0 ? Math.round(sizeMm / spacing) : axis === 'x' ? 8 : 16
    return Math.min(axis === 'x' ? 60 : 80, Math.max(2, n))
  }
  const snapVal = (v: number, axis: 'x' | 'y'): number => {
    if (!snap) return clamp01(v)
    const steps = gridSteps(axis)
    return clamp01(Math.round(v * steps) / steps)
  }
  const snapX = (v: number): number => snapVal(v, 'x')
  const snapY = (v: number): number => snapVal(v, 'y')

  // --- ghost pin array (#…): a 2.54mm grid centred on the selected pin --------
  const ARRAY_REACH = 4 // ghost pins shown in each direction
  const stepNX = 1 / gridSteps('x') // one pin-pitch in normalised x
  const stepNY = 1 / gridSteps('y') // one pin-pitch in normalised y
  /** The selected pin — the ghost array's anchor — if exactly one pin is selected. */
  const selPin = selection?.type === 'pin' ? pins.find((p) => p.hi === selection.hi && p.pi === selection.pi) ?? null : null
  /** Snap a value to the anchor's array grid (anchor ± k·step). */
  const snapToAnchor = (v: number, anchor: number, step: number): number => clamp01(anchor + Math.round((v - anchor) / step) * step)

  /** Distance between two normalised points, in viewBox units. */
  const dist = (ax: number, ay: number, bx: number, by: number): number =>
    Math.hypot((ax - bx) * box.w, (ay - by) * box.h)

  /** True if a normalised point lands inside (or just on) a mounting hole. */
  const inHole = (nx: number, ny: number): boolean =>
    holes.some((h) => dist(nx, ny, h.x, h.y) < holeR(h.diameter) + 7)
  /** True if a normalised point (with a hole of radius `r`) would touch a pin. */
  const onPin = (nx: number, ny: number, r: number): boolean =>
    pins.some((p) => dist(nx, ny, p.x, p.y) < r + 6)

  // --- smart alignment guides (#169) ----------------------------------------
  /** Snap distance (viewBox px) for a dragged centre to line up with another's. */
  const ALIGN_PX = 6
  /**
   * While dragging a pin/hole, snap its centre to another pin/hole's centre line
   * (x and/or y) when within {@link ALIGN_PX}, returning the (possibly snapped)
   * point + which guide lines to draw. `off` (Ctrl/Cmd held) bypasses alignment
   * and just applies the normal grid snap.
   */
  const alignDrag = (
    nx: number,
    ny: number,
    kind: 'pin' | 'hole' | 'button',
    exclude: { hi?: number; pi?: number; index?: number },
    off: boolean
  ): { x: number; y: number; gx?: number; gy?: number } => {
    if (off) return { x: snapX(nx), y: snapY(ny) }
    const centres =
      kind === 'pin'
        ? pins.filter((p) => !(p.hi === exclude.hi && p.pi === exclude.pi)).map((p) => ({ x: p.x, y: p.y }))
        : kind === 'hole'
          ? holes.filter((_, i) => i !== exclude.index).map((h) => ({ x: h.x, y: h.y }))
          : buttons.filter((_, i) => i !== exclude.index).map((b) => ({ x: b.x, y: b.y }))
    const gx = nearestCenter(centres.map((c) => c.x), nx, box.w, ALIGN_PX)
    const gy = nearestCenter(centres.map((c) => c.y), ny, box.h, ALIGN_PX)
    return { x: gx ?? snapX(nx), y: gy ?? snapY(ny), gx: gx ?? undefined, gy: gy ?? undefined }
  }

  // --- mutation helpers -----------------------------------------------------
  const commit = (next: PartDefinition): void => onChange?.(next)

  const movePinTo = (hi: number, pi: number, nx: number, ny: number, anchor?: { x: number; y: number }, presnapped = false): void => {
    // With an anchor (another pin is selected), lock to its 2.54mm array grid;
    // `presnapped` (alignment-guide drag) means the caller already chose x/y, so
    // don't re-snap; otherwise snap to the global grid. Test the stored point.
    const sx = anchor ? snapToAnchor(nx, anchor.x, stepNX) : presnapped ? nx : snapX(nx)
    const sy = anchor ? snapToAnchor(ny, anchor.y, stepNY) : presnapped ? ny : snapY(ny)
    if (inHole(sx, sy)) return
    commit({
      ...part,
      headers: part.headers.map((h, i) =>
        i === hi ? { ...h, pins: h.pins.map((p, j) => (j === pi ? { ...p, x: sx, y: sy } : p)) } : h
      )
    })
  }
  const moveHoleTo = (index: number, nx: number, ny: number, presnapped = false): void => {
    const sx = presnapped ? nx : snapX(nx)
    const sy = presnapped ? ny : snapY(ny)
    // The reverse invariant: a hole can't be dragged onto a pin.
    if (onPin(sx, sy, holeR(holes[index]?.diameter ?? NEW_HOLE.diameter))) return
    commit({ ...part, mountingHoles: holes.map((h, i) => (i === index ? { ...h, x: sx, y: sy } : h)) })
  }
  /** A mount's footprint-block box in NORMALISED coords — the bounding box of its
   *  imprinted (derived) pins, padded. Null when it has no imprinted pins yet. */
  const mountBoxN = (mountId: string): { x0: number; y0: number; x1: number; y1: number } | null => {
    const xs: number[] = []
    const ys: number[] = []
    for (const h of part.headers ?? [])
      for (const p of h.pins)
        if (p.derived === mountId && p.x !== undefined && p.y !== undefined) {
          xs.push(p.x)
          ys.push(p.y)
        }
    if (!xs.length) return null
    const pad = 0.025
    return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad }
  }

  /** Move a carrier mount (#166) — its footprint block + all its imprinted pins
   *  shift rigidly, so dragging the block keeps the pins under it. */
  const moveMountTo = (index: number, nx: number, ny: number, presnapped = false): void => {
    const m = mounts[index]
    if (!m) return
    const sx = presnapped ? nx : snapX(nx)
    const sy = presnapped ? ny : snapY(ny)
    commit(translateMount(part, m.id, sx - m.x, sy - m.y))
  }
  /** Move an on-board button (#130) — buttons may sit anywhere, incl. over pins. */
  const moveButtonTo = (index: number, nx: number, ny: number, presnapped = false): void => {
    const sx = presnapped ? nx : snapX(nx)
    const sy = presnapped ? ny : snapY(ny)
    commit({ ...part, buttons: buttons.map((b, i) => (i === index ? { ...b, x: sx, y: sy } : b)) })
  }
  /** Move an onboard LED (anywhere on the board; snapped to the grid). */
  const moveLedTo = (index: number, nx: number, ny: number): void => {
    commit({
      ...part,
      onboardLeds: onboardLeds.map((l, i) => (i === index ? { ...l, x: snapX(nx), y: snapY(ny) } : l))
    })
  }
  /** Move a connector (anywhere on the board; snapped to the grid). */
  const moveConnectorTo = (index: number, nx: number, ny: number): void => {
    commit({
      ...part,
      connectors: connectors.map((c, i) => (i === index ? { ...c, x: snapX(nx), y: snapY(ny) } : c))
    })
  }
  /** Set a pin's manual label offset (a fraction of the board box); undefined near
   *  zero so a label dragged back home reverts to the default. */
  const setLabelOffset = (hi: number, pi: number, x: number, y: number): void => {
    const off = Math.abs(x) < 0.004 && Math.abs(y) < 0.004 ? undefined : { x, y }
    commit({
      ...part,
      headers: part.headers.map((h, i) =>
        i === hi ? { ...h, pins: h.pins.map((p, j) => (j === pi ? { ...p, labelOffset: off } : p)) } : h
      )
    })
  }
  /** Begin dragging a pin's label annotation (manual placement). The label element
   *  is the drag target; the svg's pointermove/up drive it via `move-label`. */
  const startLabelDrag = (e: ReactPointerEvent, rp: ResolvedPin): void => {
    if (!interactive || locked.pins) return
    e.stopPropagation()
    svgRef.current?.setPointerCapture?.(e.pointerId)
    const { nx, ny } = toNorm(e)
    const lo = rp.pin.labelOffset ?? { x: 0, y: 0 }
    dragRef.current = {
      kind: 'move-label',
      sel: { type: 'pin', hi: rp.hi, pi: rp.pi },
      startNX: nx,
      startNY: ny,
      ox: lo.x,
      oy: lo.y
    }
    onSelect?.({ type: 'pin', hi: rp.hi, pi: rp.pi })
  }
  /** Set an onboard-LED / connector label's manual offset (a fraction of the board
   *  box); undefined near zero so a label dragged home reverts to the default. */
  const setCompLabelOffset = (
    target: { type: 'led' | 'connector'; index: number },
    x: number,
    y: number
  ): void => {
    const off = Math.abs(x) < 0.004 && Math.abs(y) < 0.004 ? undefined : { x, y }
    if (target.type === 'led') {
      commit({
        ...part,
        onboardLeds: (part.onboardLeds ?? []).map((l, i) =>
          i === target.index ? { ...l, labelOffset: off } : l
        )
      })
    } else {
      commit({
        ...part,
        connectors: (part.connectors ?? []).map((c, i) =>
          i === target.index ? { ...c, labelOffset: off } : c
        )
      })
    }
  }
  /** Begin dragging an LED/connector silk label to a hand-placed spot. */
  const startCompLabelDrag = (
    e: ReactPointerEvent,
    sel: { type: 'led' | 'connector'; index: number },
    curOffset?: { x: number; y: number }
  ): void => {
    if (!interactive || locked.components) return
    e.stopPropagation()
    svgRef.current?.setPointerCapture?.(e.pointerId)
    const { nx, ny } = toNorm(e)
    const lo = curOffset ?? { x: 0, y: 0 }
    dragRef.current = { kind: 'move-label', sel, startNX: nx, startNY: ny, ox: lo.x, oy: lo.y }
    onSelect?.(sel)
  }
  const moveShapeTo = (index: number, nx: number, ny: number, presnapped = false): void => {
    const sx = presnapped ? nx : snapX(nx)
    const sy = presnapped ? ny : snapY(ny)
    commit({
      ...part,
      shapes: shapes.map((s, i) => {
        if (i !== index) return s
        // Polygons are drawn from `points`, so translate every vertex by the
        // delta too (otherwise dragging the body would be a no-op).
        if (s.kind === 'polygon' && s.points?.length) {
          const ddx = sx - s.x
          const ddy = sy - s.y
          return { ...s, x: sx, y: sy, points: s.points.map((p) => ({ x: clamp01(p.x + ddx), y: clamp01(p.y + ddy) })) }
        }
        return { ...s, x: sx, y: sy }
      })
    })
  }
  // Resize a rect / circle shape (#175). Rect: new box; circle: new radius.
  const resizeRectShape = (index: number, x: number, y: number, w: number, h: number): void =>
    commit({ ...part, shapes: shapes.map((s, i) => (i === index ? { ...s, x, y, w, h } : s)) })
  const resizeCircleShape = (index: number, r: number): void =>
    commit({ ...part, shapes: shapes.map((s, i) => (i === index ? { ...s, r } : s)) })

  /** Candidate snap lines (pins, holes + other shapes' edges/centres) for the
   *  dynamic guides while resizing a shape (#175). */
  const shapeSnapLines = (excludeIndex: number): { xs: number[]; ys: number[] } => {
    const xs: number[] = []
    const ys: number[] = []
    for (const p of pins) {
      xs.push(p.x)
      ys.push(p.y)
    }
    for (const h of holes) {
      xs.push(h.x)
      ys.push(h.y)
    }
    shapes.forEach((s, i) => {
      if (i === excludeIndex) return
      if (s.kind === 'rect') {
        xs.push(s.x, s.x + (s.w ?? 0))
        ys.push(s.y, s.y + (s.h ?? 0))
      } else if (s.kind === 'circle') {
        xs.push(s.x)
        ys.push(s.y)
      }
    })
    return { xs, ys }
  }

  const moveShapeVertexTo = (index: number, vi: number, nx: number, ny: number): void => {
    commit({
      ...part,
      shapes: shapes.map((s, i) =>
        i === index ? { ...s, points: (s.points ?? []).map((p, j) => (j === vi ? { x: clamp01(nx), y: clamp01(ny) } : p)) } : s
      )
    })
  }
  const moveLabelTo = (index: number, nx: number, ny: number, presnapped = false): void => {
    const sx = presnapped ? nx : snapX(nx)
    const sy = presnapped ? ny : snapY(ny)
    commit({ ...part, labels: labels.map((l, i) => (i === index ? { ...l, x: sx, y: sy } : l)) })
  }
  const moveVertexTo = (index: number, nx: number, ny: number): void => {
    commit({ ...part, polygon: (part.polygon ?? []).map((p, i) => (i === index ? { x: clamp01(nx), y: clamp01(ny) } : p)) })
  }
  /** Click-to-delete a board-polygon vertex (a polygon needs ≥ 3 points). */
  const deleteVertex = (index: number): void => {
    const poly = part.polygon ?? []
    if (poly.length <= 3) {
      onNotify?.('A polygon needs at least 3 points.')
      return
    }
    commit({ ...part, polygon: poly.filter((_, i) => i !== index) })
    onSelect?.(null)
  }
  /** Click-to-delete a component-polygon vertex (keeps ≥ 3 points). */
  const deleteShapeVertex = (index: number, vi: number): void => {
    const pts = shapes[index]?.points ?? []
    if (pts.length <= 3) {
      onNotify?.('A polygon needs at least 3 points.')
      return
    }
    commit({ ...part, shapes: shapes.map((s, i) => (i === index ? { ...s, points: pts.filter((_, j) => j !== vi) } : s)) })
    onSelect?.({ type: 'shape', index })
  }
  /** Insert a vertex into a component polygon after edge `edgeI` (click-on-edge). */
  const insertShapeVertex = (index: number, edgeI: number, nx: number, ny: number): void => {
    const pts = shapes[index]?.points ?? []
    const next = insertPolygonPoint(pts, edgeI, clamp01(nx), clamp01(ny))
    commit({ ...part, shapes: shapes.map((s, i) => (i === index ? { ...s, points: next } : s)) })
    onSelect?.({ type: 'shape-vertex', index, vi: edgeI + 1 })
  }
  /** Insert a vertex into the board outline after edge `edgeI` (click-on-edge). */
  const insertVertexAt = (edgeI: number, nx: number, ny: number): void => {
    const poly = part.polygon ?? []
    const next = insertPolygonPoint(poly, edgeI, clamp01(nx), clamp01(ny))
    commit({ ...part, polygon: next, shape: { kind: 'polygon' } })
    onSelect?.({ type: 'vertex', index: edgeI + 1 })
  }
  // Move/resize the layer of the face ON SCREEN (#687). These used to write
  // `part.imageLayer` unconditionally while the canvas RENDERED `faceLayer`, so
  // dragging the rear photo moved the front one — invisibly, until you flipped.
  const moveImage = (nx: number, ny: number): void =>
    commit({ ...part, ...withFaceImageLayer(part, side ?? 'front', { x: nx, y: ny }) })
  const resizeImage = (x: number, y: number, w: number, h: number): void =>
    commit({ ...part, ...withFaceImageLayer(part, side ?? 'front', { x, y, w, h }) })

  const addPin = (nx: number, ny: number): void => {
    const sx = snapX(nx)
    const sy = snapY(ny)
    if (inHole(sx, sy)) {
      onNotify?.(
        visible.holes
          ? "Can't place a pin in a mounting hole."
          : 'A hidden mounting hole is there — toggle the Holes layer to see it.'
      )
      return
    }
    const n = pins.length
    // The guided steps make sensors and modules as often as boards, and a sensor's
    // SCL is not "GPIO 2": only the full editor numbers new pins as GPIOs.
    const newPin = onFace({
      name: `P${n}`,
      type: 'io' as const,
      ...(guided ? {} : { gpio: n }),
      capabilities: ['digital' as const],
      x: sx,
      y: sy
    })
    const headers = part.headers.length ? part.headers : [{ edge: 'left' as const, pins: [] }]
    commit({ ...part, headers: headers.map((h, i) => (i === 0 ? { ...h, pins: [...h.pins, newPin] } : h)) })
    onSelect?.({ type: 'pin', hi: 0, pi: headers[0].pins.length })
  }
  /** Add several pins at once (the ghost-array "drag to create" gesture). */
  const addPinsArray = (positions: { x: number; y: number }[]): void => {
    const valid = positions.filter((p) => !inHole(p.x, p.y))
    if (!valid.length) return
    const n0 = pins.length
    const newPins = valid.map((p, i) => ({
      name: `P${n0 + i}`,
      type: 'io' as const,
      ...(guided ? {} : { gpio: n0 + i }),
      capabilities: ['digital' as const],
      x: p.x,
      y: p.y
    }))
    const headers = part.headers.length ? part.headers : [{ edge: 'left' as const, pins: [] }]
    commit({ ...part, headers: headers.map((h, i) => (i === 0 ? { ...h, pins: [...h.pins, ...newPins] } : h)) })
  }

  /** One servo/DuPont header trio at (sx, sy): a vertical Signal / V+ / GND stack at
   *  the 2.54mm pitch, octagonal pads, the V+/GND rows power/ground + label-hidden,
   *  all sharing `gid` so they move + delete as one unit. */
  // NB: no `rotation` on the signal pin. An explicit rotation is a deliberate
  // "aim the label this way" override (the pin inspector's rotate control sets
  // it), and `pinOutwardDir` honours it over everything else — so presetting one
  // here pinned every servo label to the top of the board no matter where the
  // header sat. Left absent, the label follows the NEAREST EDGE, and the rotate
  // control still aims it by hand when that's wanted.
  /** One servo/DuPont header as a real 3-way CONNECTOR: Signal / V+ / GND at the
   *  2.54 mm pitch, standing vertical (rotation 90) so it reads as the familiar
   *  three-pin column. Contacts are ordinary pins, coloured by role. */
  /** One servo/DuPont header: a vertical Signal / V+ / GND trio of ordinary pins
   *  at the 2.54 mm pitch, octagonal pads, sharing `gid` — plus a housing on that
   *  group, which is what a lead plugs into. */
  const servoTrio = (sx: number, sy: number, gid: string, idx: number): PartPin[] => [
    // The trio runs vertically, so its label reads to the nearer TOP/BOTTOM edge
    // — never sideways, which on a row of sixteen stacks them all on one edge
    // across each other (#689).
    onFace({
      name: `S${idx}`,
      type: 'io',
      capabilities: ['digital', 'pwm'],
      signals: { pwm: 'A' },
      shape: 'octagonal',
      rotation: servoSignalRotation(clamp01(sy + stepNY)),
      group: gid,
      x: sx,
      y: sy
    }),
    { name: `V${idx}`, type: 'pwr', shape: 'octagonal', group: gid, x: sx, y: clamp01(sy + stepNY) },
    { name: `G${idx}`, type: 'gnd', shape: 'octagonal', group: gid, x: sx, y: clamp01(sy + 2 * stepNY) }
  ]

  /**
   * Drop `n` servo headers in a row starting at (nx, ny), one pin pitch apart
   * along x (n = 1 for a plain click; more for a drag-strip).
   *
   * Each header is a trio of ORDINARY PINS in a group that carries a `dupont`
   * housing (#673). That is the shape that gives both halves at once: the pins are
   * selectable, editable and appear in the layers hierarchy as a group like any
   * other, AND the housing means a servo lead plugs into all three in one drag.
   *
   * #669 briefly made these stored connectors instead, which bought the cabling at
   * the cost of the pins — contacts nested in `connectors[]` can't be selected or
   * fully edited (#677). Housing-on-group needs no such trade.
   */
  const addServoHeaders = (nx: number, ny: number, n = 1): void => {
    const sx = snapX(nx)
    const sy = snapY(ny)
    if (inHole(sx, sy)) {
      onNotify?.("Can't place a servo header on a mounting hole.")
      return
    }
    // Continue the numbering already on the board so channels stay S1..Sn rather
    // than restarting and colliding with pins that are already there.
    const used = usedPinNames(part)
    const trios: PartPin[] = []
    const groups: PartGroup[] = [...(part.groups ?? [])]
    let idx = 0
    for (let k = 0; k < Math.max(1, n); k++) {
      do idx += 1
      while (used.has(`S${idx}`) && idx < 1000)
      used.add(`S${idx}`)
      const gid = `servo-${idx}`
      const x = clamp01(sx + k * stepNX)
      trios.push(...servoTrio(x, sy, gid, idx))
      groups.push({
        id: gid,
        name: `Servo ${idx}`,
        // Centred on the trio; standing on end, because the pads run in a column.
        housing: { kind: 'dupont', x, y: clamp01(sy + stepNY), rotation: 90 }
      })
    }
    const headers = part.headers.length ? part.headers : [{ edge: 'left' as const, pins: [] }]
    const firstPi = headers[0].pins.length
    commit({
      ...part,
      headers: headers.map((h, i) => (i === 0 ? { ...h, pins: [...h.pins, ...trios] } : h)),
      groups
    })
    onSelect?.({ type: 'pin', hi: 0, pi: firstPi }) // the first signal pad
  }

  /** Move every pin of a group rigidly: the dragged pin snaps to (baseX, baseY) and
   *  the rest follow by their captured offsets — so a servo header stays intact. */
  const moveGroupTo = (offsets: { hi: number; pi: number; dx: number; dy: number }[], baseX: number, baseY: number): void => {
    commit({
      ...part,
      headers: part.headers.map((h, hi) => ({
        ...h,
        pins: h.pins.map((p, pi) => {
          const o = offsets.find((off) => off.hi === hi && off.pi === pi)
          return o ? { ...p, x: clamp01(baseX + o.dx), y: clamp01(baseY + o.dy) } : p
        })
      }))
    })
  }

  /** Move a whole group tree (pins + shapes + labels) rigidly, each member placed
   *  at `base + its captured offset`. One commit so undo treats it as one move. */
  /** Reposition the members of one point-positioned kind from their captured
   *  offsets. Shapes are excluded — they translate their polygon points too. */
  const movePoints = <T extends { x: number; y: number }>(
    list: T[],
    bundle: NonNullable<Drag['groupBundle']>,
    kind: GroupComponentKind,
    baseX: number,
    baseY: number
  ): T[] =>
    list.map((it, i) => {
      const o = bundle.comps.find((c) => c.kind === kind && c.index === i)
      return o ? { ...it, x: clamp01(baseX + o.dx), y: clamp01(baseY + o.dy) } : it
    })

  const moveGroupBundleTo = (bundle: NonNullable<Drag['groupBundle']>, baseX: number, baseY: number): void => {
    commit({
      ...part,
      headers: part.headers.map((h, hi) => ({
        ...h,
        pins: h.pins.map((p, pi) => {
          const o = bundle.pins.find((off) => off.hi === hi && off.pi === pi)
          return o ? { ...p, x: clamp01(baseX + o.dx), y: clamp01(baseY + o.dy) } : p
        })
      })),
      // A shape carries its polygon points, so it translates rather than being
      // repositioned; every other kind is point-positioned and just takes x/y.
      shapes: shapes.map((s, i) => {
        const o = bundle.comps.find((c) => c.kind === 'shape' && c.index === i)
        return o ? translateShape(s, baseX + o.dx - s.x, baseY + o.dy - s.y) : s
      }),
      labels: movePoints(labels, bundle, 'label', baseX, baseY),
      connectors: movePoints(connectors, bundle, 'connector', baseX, baseY),
      onboardLeds: movePoints(onboardLeds, bundle, 'led', baseX, baseY),
      buttons: movePoints(buttons, bundle, 'button', baseX, baseY),
      mountingHoles: movePoints(holes, bundle, 'hole', baseX, baseY)
    })
  }

  // --- multi-select + alignment (#…) ----------------------------------------
  const pinKey = (hi: number, pi: number): string => `${hi}-${pi}`
  const toggleSelectedPin = (hi: number, pi: number): void =>
    setSelectedPins((cur) =>
      cur.some((s) => s.hi === hi && s.pi === pi) ? cur.filter((s) => !(s.hi === hi && s.pi === pi)) : [...cur, { hi, pi }]
    )

  const selectedResolved = (): { hi: number; pi: number; x: number; y: number }[] =>
    selectedPins
      .map((s) => {
        const rp = pins.find((p) => p.hi === s.hi && p.pi === s.pi)
        return rp ? { hi: s.hi, pi: s.pi, x: rp.x, y: rp.y } : null
      })
      .filter((v): v is { hi: number; pi: number; x: number; y: number } => v !== null)

  // The alignment toolbar aligns a UNION of selected pins + components. Each is
  // resolved to a normalised centre (cx, cy); pins/labels move to absolute
  // targets, shapes translate by the delta (so polygon points come along too).
  // Every groupable kind (#676). A shape translates (it carries polygon points);
  // everything else is point-positioned and takes x/y directly.
  type AlignRef =
    | { kind: 'pin'; hi: number; pi: number }
    | { kind: GroupComponentKind; index: number }

  /** Geometric centre of a shape/label in normalised coords. */
  const componentCenter = (
    type: GroupComponentKind,
    index: number
  ): { cx: number; cy: number } | null => {
    if (type === 'label') {
      const l = labels[index]
      return l ? { cx: l.x, cy: l.y } : null
    }
    // Connectors, LEDs, buttons and holes are all point-positioned: their x/y IS
    // the centre, so no bounding-box maths is needed for any of them (#665).
    if (type === 'connector') {
      const c = connectors[index]
      return c ? { cx: c.x, cy: c.y } : null
    }
    if (type === 'led') {
      const l = onboardLeds[index]
      return l ? { cx: l.x, cy: l.y } : null
    }
    if (type === 'button') {
      const b = buttons[index]
      return b ? { cx: b.x, cy: b.y } : null
    }
    if (type === 'hole') {
      const h = holes[index]
      return h ? { cx: h.x, cy: h.y } : null
    }
    const s = shapes[index]
    if (!s) return null
    if (s.kind === 'circle') return { cx: s.x, cy: s.y }
    if (s.kind === 'polygon' && s.points?.length) {
      const xs = s.points.map((p) => p.x)
      const ys = s.points.map((p) => p.y)
      return { cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 }
    }
    return { cx: s.x + (s.w ?? 0.2) / 2, cy: s.y + (s.h ?? 0.15) / 2 }
  }

  /** Smart-alignment for a dragged component (#169, extended from pins/holes):
   *  snap the component's CENTRE to the nearest other item's centre (pins, holes
   *  and the OTHER components), returning the chosen centre + the guide lines to
   *  draw. `off` (Ctrl/Cmd) disables alignment but keeps the grid snap. */
  const alignComponentDrag = (
    cx: number,
    cy: number,
    exclude: { kind: 'shape' | 'label'; index: number },
    off: boolean
  ): { cx: number; cy: number; gx?: number; gy?: number } => {
    if (off) return { cx: snapX(cx), cy: snapY(cy) }
    const centres: { x: number; y: number }[] = []
    pins.forEach((p) => centres.push({ x: p.x, y: p.y }))
    holes.forEach((h) => centres.push({ x: h.x, y: h.y }))
    shapes.forEach((_, i) => {
      if (exclude.kind === 'shape' && i === exclude.index) return
      const c = componentCenter('shape', i)
      if (c) centres.push({ x: c.cx, y: c.cy })
    })
    labels.forEach((_, i) => {
      if (exclude.kind === 'label' && i === exclude.index) return
      const c = componentCenter('label', i)
      if (c) centres.push({ x: c.cx, y: c.cy })
    })
    const gx = nearestCenter(centres.map((c) => c.x), cx, box.w, ALIGN_PX)
    const gy = nearestCenter(centres.map((c) => c.y), cy, box.h, ALIGN_PX)
    return { cx: gx ?? snapX(cx), cy: gy ?? snapY(cy), gx: gx ?? undefined, gy: gy ?? undefined }
  }

  /** All selected items (pins + components) resolved to a centre + a ref. */
  const allAlignItems = (): { ref: AlignRef; cx: number; cy: number }[] => {
    const out: { ref: AlignRef; cx: number; cy: number }[] = []
    for (const s of selectedPins) {
      const rp = pins.find((p) => p.hi === s.hi && p.pi === s.pi)
      if (rp) out.push({ ref: { kind: 'pin', hi: s.hi, pi: s.pi }, cx: rp.x, cy: rp.y })
    }
    for (const c of selComponents) {
      const ctr = componentCenter(c.type, c.index)
      if (ctr) out.push({ ref: { kind: c.type, index: c.index }, cx: ctr.cx, cy: ctr.cy })
    }
    return out
  }

  /** The `group` id of an align ref (undefined = loose). */
  const groupOfRef = (ref: AlignRef): string | undefined =>
    selectionGroupId(part, ref.kind === 'pin' ? { type: 'pin', hi: ref.hi, pi: ref.pi } : { type: ref.kind, index: ref.index })

  /** Partition the selection into ALIGNMENT UNITS: each grouped item's whole group
   *  (by root) is ONE rigid unit — aligned/distributed by its bounding-box centre,
   *  with every member moved by the same delta — so a group aligns as a whole
   *  rather than its members scattering. A loose item is its own unit (#…). */
  type AlignUnit = { cx: number; cy: number; members: { ref: AlignRef; cx: number; cy: number }[] }
  const alignUnits = (): AlignUnit[] => {
    const byRoot = new Map<string, { ref: AlignRef; cx: number; cy: number }[]>()
    const units: AlignUnit[] = []
    for (const it of allAlignItems()) {
      const g = groupOfRef(it.ref)
      const root = g ? groupRootId(part.groups, g) : undefined
      if (root) {
        const arr = byRoot.get(root) ?? []
        arr.push(it)
        byRoot.set(root, arr)
      } else {
        units.push({ cx: it.cx, cy: it.cy, members: [it] })
      }
    }
    for (const members of byRoot.values()) {
      const xs = members.map((m) => m.cx)
      const ys = members.map((m) => m.cy)
      units.push({
        cx: (Math.min(...xs) + Math.max(...xs)) / 2,
        cy: (Math.min(...ys) + Math.max(...ys)) / 2,
        members
      })
    }
    return units
  }

  /** Translate a shape (incl. polygon points) by a normalised delta. */
  /** Apply per-item axis targets: pins/labels set absolute, shapes translate. */
  const commitAlignment = (targets: { ref: AlignRef; tcx?: number; tcy?: number }[]): void => {
    const pinSet = new Map<string, { x?: number; y?: number }>()
    /** Point-positioned kinds: kind -> index -> new centre. */
    const moves = new Map<GroupComponentKind, Map<number, { x?: number; y?: number }>>()
    const shapeDelta = new Map<number, { dx: number; dy: number }>()
    for (const t of targets) {
      if (t.ref.kind === 'pin') {
        pinSet.set(pinKey(t.ref.hi, t.ref.pi), { x: t.tcx, y: t.tcy })
      } else if (t.ref.kind === 'shape') {
        // A shape owns polygon points, so it TRANSLATES rather than being moved.
        const c = componentCenter('shape', t.ref.index)
        shapeDelta.set(t.ref.index, {
          dx: t.tcx !== undefined ? t.tcx - (c?.cx ?? 0) : 0,
          dy: t.tcy !== undefined ? t.tcy - (c?.cy ?? 0) : 0
        })
      } else {
        const m = moves.get(t.ref.kind) ?? new Map()
        m.set(t.ref.index, { x: t.tcx, y: t.tcy })
        moves.set(t.ref.kind, m)
      }
    }
    const place = <T extends { x: number; y: number }>(list: T[], kind: GroupComponentKind): T[] => {
      const m = moves.get(kind)
      if (!m) return list
      return list.map((it, i) => {
        const u = m.get(i)
        return u
          ? { ...it, ...(u.x !== undefined ? { x: clamp01(u.x) } : {}), ...(u.y !== undefined ? { y: clamp01(u.y) } : {}) }
          : it
      })
    }
    commit({
      ...part,
      headers: part.headers.map((h, hi) => ({
        ...h,
        pins: h.pins.map((p, pi) => {
          const u = pinSet.get(pinKey(hi, pi))
          return u ? { ...p, ...(u.x !== undefined ? { x: u.x } : {}), ...(u.y !== undefined ? { y: u.y } : {}) } : p
        })
      })),
      shapes: shapes.map((s, i) => {
        const d = shapeDelta.get(i)
        return d ? translateShape(s, d.dx, d.dy) : s
      }),
      labels: place(labels, 'label'),
      connectors: place(connectors, 'connector'),
      onboardLeds: place(onboardLeds, 'led'),
      buttons: place(buttons, 'button'),
      mountingHoles: place(holes, 'hole')
    })
  }

  const alignSelected = (mode: 'left' | 'right' | 'top' | 'bottom' | 'centerX' | 'centerY'): void => {
    const units = alignUnits()
    if (units.length < 2) return
    const horiz = mode === 'left' || mode === 'right' || mode === 'centerX'
    const vals = units.map((u) => (horiz ? u.cx : u.cy))
    const min = Math.min(...vals)
    const max = Math.max(...vals)
    // left/top → min edge, right/bottom → max edge, centerX/centerY → midpoint.
    const target = mode === 'left' || mode === 'top' ? min : mode === 'right' || mode === 'bottom' ? max : (min + max) / 2
    const targets: { ref: AlignRef; tcx?: number; tcy?: number }[] = []
    for (const u of units) {
      // Move the whole unit by one delta so a group keeps its internal layout.
      const delta = target - (horiz ? u.cx : u.cy)
      for (const m of u.members) {
        targets.push(horiz ? { ref: m.ref, tcx: m.cx + delta } : { ref: m.ref, tcy: m.cy + delta })
      }
    }
    commitAlignment(targets)
  }

  const distributeSelected = (axis: 'x' | 'y'): void => {
    const units = alignUnits()
    if (units.length < 3) return // ≥3 units to space evenly (2 are already "distributed")
    const sorted = [...units].sort((a, b) => (axis === 'x' ? a.cx - b.cx : a.cy - b.cy))
    const min = axis === 'x' ? sorted[0].cx : sorted[0].cy
    const max = axis === 'x' ? sorted[sorted.length - 1].cx : sorted[sorted.length - 1].cy
    const step = (max - min) / (sorted.length - 1)
    const targets: { ref: AlignRef; tcx?: number; tcy?: number }[] = []
    sorted.forEach((u, i) => {
      const delta = min + i * step - (axis === 'x' ? u.cx : u.cy)
      for (const m of u.members) {
        targets.push(axis === 'x' ? { ref: m.ref, tcx: m.cx + delta } : { ref: m.ref, tcy: m.cy + delta })
      }
    })
    commitAlignment(targets)
  }

  /** Total items in the multi-selection, and how many rigid UNITS they form (a
   *  group counts once) — the unit count gates align (≥2) + distribute (≥3). */
  const alignCount = selectedPins.length + selComponents.length
  const alignUnitCount = alignUnits().length

  // ── Grouping (#629) ──────────────────────────────────────────────────────
  // Membership is by a `group` id stored on each item (pin/shape/label); the
  // optional `groups` registry on the part records nesting (`parent`) + names,
  // so a group survives re-ordering (ids, not indices).

  const mkGroupId = (): string => `grp-${Math.random().toString(36).slice(2, 9)}`

  /** The `group` id of each currently-selected item (undefined = loose). */
  const selectionGroupIds = (): (string | undefined)[] => {
    const out: (string | undefined)[] = []
    for (const s of selectedPins) out.push(part.headers[s.hi]?.pins[s.pi]?.group)
    for (const c of selComponents)
      out.push(c.type === 'shape' ? shapes[c.index]?.group : labels[c.index]?.group)
    return out
  }

  /** If every selected item belongs to one common top-level group, that group's
   *  root id — else null. Compares ROOTS so a nested supergroup (its members carry
   *  different immediate group ids, e.g. two servo trios) still counts as one. */
  const selectionGroup = (): string | null => {
    const roots = selectionGroupIds().map((g) => (g ? groupRootId(part.groups, g) : undefined))
    if (!roots.length || !roots[0]) return null
    return roots.every((r) => r === roots[0]) ? (roots[0] as string) : null
  }

  /** Group the current multi-selection: loose items join a new group; any item
   *  that already belongs to a group nests that group's whole tree inside it. */
  const groupSelection = (): void => {
    if (alignCount < 2) return
    const gid = mkGroupId()
    const nestRoots = new Set<string>()
    const noteExisting = (g: string | undefined): void => {
      if (!g) return
      const root = groupRootId(part.groups, g)
      if (root && root !== gid) nestRoots.add(root)
    }
    const pinSel = (hi: number, pi: number): boolean =>
      selectedPins.some((s) => s.hi === hi && s.pi === pi)
    const compSel = (type: 'shape' | 'label', index: number): boolean =>
      selComponents.some((c) => c.type === type && c.index === index)

    const nextHeaders = part.headers.map((h, hi) => ({
      ...h,
      pins: h.pins.map((p, pi) => {
        if (!pinSel(hi, pi)) return p
        if (p.group) {
          noteExisting(p.group)
          return p
        }
        return { ...p, group: gid }
      })
    }))
    const nextShapes = shapes.map((s, i) => {
      if (!compSel('shape', i)) return s
      if (s.group) {
        noteExisting(s.group)
        return s
      }
      return { ...s, group: gid }
    })
    const nextLabels = labels.map((l, i) => {
      if (!compSel('label', i)) return l
      if (l.group) {
        noteExisting(l.group)
        return l
      }
      return { ...l, group: gid }
    })
    // Nest each existing group's root under the new group. A servo-header trio
    // carries a bare `group` id with NO registry entry, so register it here too —
    // otherwise re-parenting a non-existent entry silently does nothing (#…).
    const registry = [...(part.groups ?? [])]
    const idxById = new Map(registry.map((g, i) => [g.id, i]))
    for (const root of nestRoots) {
      const at = idxById.get(root)
      if (at !== undefined) registry[at] = { ...registry[at], parent: gid }
      else registry.push({ id: root, parent: gid })
    }
    registry.push({ id: gid })
    commit({ ...part, headers: nextHeaders, shapes: nextShapes, labels: nextLabels, groups: registry })
  }

  /** Dissolve a group by one level: its members (and any sub-groups) are
   *  re-parented to the group's own parent (loose when it was top-level). */
  const ungroupSelection = (gid: string): void => commit(dissolveGroup(part, gid))

  // ── Group transforms (#630) ──────────────────────────────────────────────
  // "Selecting a group" resolves to its whole member tree (recursive through
  // nested sub-groups) so move / rotate / delete act on every member.

  /** Select every member of the tree rooted at the clicked item's group, and
   *  report the clicked item as the primary selection (for the property panel +
   *  the keyboard Delete). Returns the members so the caller can set up a drag. */
  const selectWholeGroup = (rootGid: string, primary: CanvasSelection): GroupMemberRef[] => {
    const ids = groupTreeIds(part.groups, rootGid)
    const members = groupMembers(part, ids)
    setSelectedPins(members.filter((m): m is Extract<GroupMemberRef, { kind: 'pin' }> => m.kind === 'pin').map((m) => ({ hi: m.hi, pi: m.pi })))
    setSelComponents(
      members
        .filter((m): m is Extract<GroupMemberRef, { kind: 'shape' | 'label' }> => m.kind !== 'pin')
        .map((m) => ({ type: m.kind, index: m.index }))
    )
    onSelect?.(primary)
    return members
  }

  /** Rotate a whole group tree 90° CW about its combined centre — pins rotate
   *  like the servo-header trio (position + own rotation), shapes/labels rotate
   *  their positions (+ a shape's own rotation) about the same centre (#630). */
  const rotateMembers = (members: GroupMemberRef[]): void => {
    const W = part.dimensions?.width || 1
    const H = part.dimensions?.height || 1
    // Gather each member's physical centre (px in mm-ish part frame) to find the
    // pivot, then rotate every point about it. (dx,dy) → (−dy, dx) is 90° CW.
    const pts: { m: GroupMemberRef; cx: number; cy: number }[] = []
    for (const m of members) {
      if (m.kind === 'pin') {
        const p = part.headers[m.hi]?.pins[m.pi]
        if (p?.x == null || p?.y == null) continue
        pts.push({ m, cx: p.x * W, cy: p.y * H })
      } else {
        const c = componentCenter(m.kind, m.index)
        if (c) pts.push({ m, cx: c.cx * W, cy: c.cy * H })
      }
    }
    if (!pts.length) return
    const cx = pts.reduce((a, p) => a + p.cx, 0) / pts.length
    const cy = pts.reduce((a, p) => a + p.cy, 0) / pts.length
    const rotedCentre = (px0: number, py0: number): { x: number; y: number } => {
      const dx = px0 - cx
      const dy = py0 - cy
      return { x: clamp01((cx - dy) / W), y: clamp01((cy + dx) / H) }
    }
    const pinUpd = new Map<string, { x: number; y: number; rotation: number }>()
    const shapeUpd = new Map<number, { x: number; y: number; rotation: number }>()
    /** Point-positioned kinds: kind -> index -> new position (+ own rotation). */
    const pointUpds = new Map<GroupComponentKind, Map<number, { x: number; y: number; rotation?: number }>>()
    const pointUpd = (k: GroupComponentKind): Map<number, { x: number; y: number; rotation?: number }> => {
      const m = pointUpds.get(k) ?? new Map()
      pointUpds.set(k, m)
      return m
    }
    for (const { m, cx: mcx, cy: mcy } of pts) {
      const r = rotedCentre(mcx, mcy)
      if (m.kind === 'pin') {
        const p = part.headers[m.hi].pins[m.pi]
        const dir = pinOutwardDir(p.rotation, p.x!, p.y!)
        const rot = p.rotation ?? { right: 0, bottom: 90, left: 180, top: 270 }[dir]
        pinUpd.set(`${m.hi}:${m.pi}`, { x: r.x, y: r.y, rotation: (rot + 90) % 360 })
      } else if (m.kind === 'shape') {
        // A shape stores a corner/reference x/y; keep the centre-mapped delta so
        // its body follows, and turn its own rotation a quarter.
        const s = shapes[m.index]
        const ctr = componentCenter('shape', m.index)
        const offX = ctr ? ctr.cx - s.x : 0
        const offY = ctr ? ctr.cy - s.y : 0
        shapeUpd.set(m.index, { x: r.x - offX, y: r.y - offY, rotation: ((s.rotation ?? 0) + 90) % 360 })
      } else if (m.kind === 'connector') {
        // A connector carries its OWN body rotation, which turns its contacts and
        // silk together — compose with it rather than overwrite it, the same way
        // a pin's rotation is turned rather than replaced.
        const c = connectors[m.index]
        pointUpd('connector').set(m.index, { x: r.x, y: r.y, rotation: ((c.rotation ?? 0) + 90) % 360 })
      } else if (m.kind === 'led') {
        pointUpd('led').set(m.index, { x: r.x, y: r.y })
      } else if (m.kind === 'button') {
        pointUpd('button').set(m.index, { x: r.x, y: r.y })
      } else if (m.kind === 'hole') {
        pointUpd('hole').set(m.index, { x: r.x, y: r.y })
      } else {
        pointUpd('label').set(m.index, { x: r.x, y: r.y })
      }
    }
    const turn = <T extends { x: number; y: number }>(list: T[], kind: GroupComponentKind): T[] => {
      const m = pointUpds.get(kind)
      if (!m) return list
      return list.map((it, i) => {
        const u = m.get(i)
        return u ? { ...it, x: u.x, y: u.y, ...(u.rotation !== undefined ? { rotation: u.rotation } : {}) } : it
      })
    }
    commit({
      ...part,
      headers: part.headers.map((h, hi) => ({
        ...h,
        pins: h.pins.map((p, pi) => {
          const u = pinUpd.get(`${hi}:${pi}`)
          return u ? { ...p, x: u.x, y: u.y, rotation: u.rotation } : p
        })
      })),
      shapes: shapes.map((s, i) => {
        const u = shapeUpd.get(i)
        return u ? { ...s, x: u.x, y: u.y, rotation: u.rotation } : s
      }),
      labels: turn(labels, 'label'),
      connectors: turn(connectors, 'connector'),
      onboardLeds: turn(onboardLeds, 'led'),
      buttons: turn(buttons, 'button'),
      mountingHoles: turn(holes, 'hole')
    })
  }

  /** The current multi-selection as group-member refs (pins + shapes + labels). */
  const selectionMembers = (): GroupMemberRef[] => [
    ...selectedPins.map((s): GroupMemberRef => ({ kind: 'pin', hi: s.hi, pi: s.pi })),
    ...selComponents.map((c): GroupMemberRef => ({ kind: c.type, index: c.index }))
  ]

  /** Rotate every selected item 90° about the selection's combined centre. Works
   *  for a formal group (its members are all selected) or a loose multi-select. */
  const rotateSelection = (): void => rotateMembers(selectionMembers())

  /** Duplicate the selected group — members, housing and all (#693), then select
   *  the copy so a second press makes a third rather than another of the first. */
  const duplicateSelectedGroup = (gid: string): void => {
    const res = duplicateGroup(part, gid)
    if (!res) return
    commit({ ...part, ...res.part })
    onGroupDuplicated?.(res.gid)
  }

  /** Delete every selected item; drop any group registry entry left unreferenced. */
  const deleteSelectionItems = (): void => {
    const pinSel = new Set(selectedPins.map((s) => `${s.hi}:${s.pi}`))
    const shapeSel = new Set(selComponents.filter((c) => c.type === 'shape').map((c) => c.index))
    const labelSel = new Set(selComponents.filter((c) => c.type === 'label').map((c) => c.index))
    if (!pinSel.size && !shapeSel.size && !labelSel.size) return
    const nextHeaders = part.headers
      .map((h, hi) => ({ ...h, pins: h.pins.filter((_, pi) => !pinSel.has(`${hi}:${pi}`)) }))
      .filter((h) => h.pins.length > 0)
    const nextShapes = shapes.filter((_, i) => !shapeSel.has(i))
    const nextLabels = labels.filter((_, i) => !labelSel.has(i))
    // Drop any group left with nothing in it. Was a local scan of pins, shapes
    // and labels only — the same narrow list that kept biting elsewhere (#690).
    const next = { ...part, headers: nextHeaders, shapes: nextShapes, labels: nextLabels }
    commit({ ...next, groups: pruneEmptyGroups(next) })
    setSelectedPins([])
    setSelComponents([])
    onSelect?.(null)
  }

  // A Layers-panel "select group" request (#631): resolve the group's tree and
  // select every member. The `nonce` lets re-selecting the same group re-fire.
  useEffect(() => {
    if (!groupSelect) return
    const root = groupRootId(part.groups, groupSelect.id)
    const first = groupMembers(part, groupTreeIds(part.groups, root))[0]
    if (!first) return
    // `first` may now be any groupable kind, and CanvasSelection names them the
    // same way GroupMemberRef does — so the mapping is direct rather than a
    // three-way ladder that silently fell through to 'label' (#665).
    const primary: CanvasSelection =
      first.kind === 'pin'
        ? { type: 'pin', hi: first.hi, pi: first.pi }
        : { type: first.kind, index: first.index }
    selectWholeGroup(root, primary)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupSelect?.nonce])

  /**
   * Delete every item in the multi-selection (#667).
   *
   * Locked items are skipped, matching the single-item Delete: locking is worth
   * little if a rubber band still removes what you froze.
   */
  const deleteMultiSelection = (): void => {
    if (!selectedPins.length && !selComponents.length) return
    const pinKeys = new Set(selectedPins.map((s) => `${s.hi}:${s.pi}`))
    const idx = (kind: GroupComponentKind): Set<number> =>
      new Set(selComponents.filter((c) => c.type === kind).map((c) => c.index))
    const drop = <T extends Partial<PartItemFlags>>(list: T[] | undefined, kind: GroupComponentKind): T[] => {
      const gone = idx(kind)
      return (list ?? []).filter((it, i) => !gone.has(i) || itemLocked(part.groups, it))
    }
    commit({
      ...part,
      headers: part.headers
        .map((h, hi) => ({
          ...h,
          pins: h.pins.filter((p, pi) => !pinKeys.has(`${hi}:${pi}`) || itemLocked(part.groups, p))
        }))
        .filter((h) => h.pins.length > 0),
      shapes: drop(shapes, 'shape'),
      labels: drop(labels, 'label'),
      connectors: drop(connectors, 'connector'),
      onboardLeds: drop(onboardLeds, 'led'),
      buttons: drop(buttons, 'button'),
      mountingHoles: drop(holes, 'hole'),
      // No group is left listing nothing once its last member goes (#690).
      groups: pruneEmptyGroups({
        ...part,
        headers: part.headers.map((h, hi) => ({
          ...h,
          pins: h.pins.filter((p, pi) => !pinKeys.has(`${hi}:${pi}`) || itemLocked(part.groups, p))
        })),
        shapes: drop(shapes, 'shape'),
        labels: drop(labels, 'label'),
        connectors: drop(connectors, 'connector'),
        onboardLeds: drop(onboardLeds, 'led'),
        buttons: drop(buttons, 'button'),
        mountingHoles: drop(holes, 'hole')
      })
    })
    setSelectedPins([])
    setSelComponents([])
    onSelect?.(null)
  }

  useEffect(() => {
    if (!deleteRequest) return
    deleteMultiSelection()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteRequest?.nonce])

  /** Container-pixel position of the selection's TOP-CENTRE, so the align toolbar
   *  floats above the whole selection (not over its lowest pin — which would cover
   *  the rest of a vertical header trio, #…). Null when it can't be resolved. */
  const alignAnchorPx = (): { left: number; top: number } | null => {
    const svg = svgRef.current
    if (!svg) return null
    const centres: { cx: number; cy: number }[] = []
    for (const s of selectedPins) {
      const rp = pins.find((p) => p.hi === s.hi && p.pi === s.pi)
      if (rp) centres.push({ cx: rp.x, cy: rp.y })
    }
    for (const c of selComponents) {
      const ctr = componentCenter(c.type, c.index)
      if (ctr) centres.push(ctr)
    }
    const ctm = svg.getScreenCTM()
    if (!centres.length || !ctm) return null
    const minY = Math.min(...centres.map((c) => c.cy))
    const midX = (Math.min(...centres.map((c) => c.cx)) + Math.max(...centres.map((c) => c.cx))) / 2
    const pt = svg.createSVGPoint()
    pt.x = view.tx + px(midX) * view.scale
    pt.y = view.ty + py(minY) * view.scale
    const s = pt.matrixTransform(ctm)
    // The toolbar is absolutely positioned inside .pcv__wrap, so measure relative to
    // that container — not the SVG, which is flex-centred and may be letterboxed.
    const base = (svg.closest('.pcv__wrap') as HTMLElement | null) ?? svg
    const rect = base.getBoundingClientRect()
    return { left: s.x - rect.left, top: s.y - rect.top }
  }

  /** Toggle a component's membership in the alignment multi-selection. */
  const toggleSelectedComponent = (type: 'shape' | 'label', index: number): void =>
    setSelComponents((cur) =>
      cur.some((s) => s.type === type && s.index === index)
        ? cur.filter((s) => !(s.type === type && s.index === index))
        : [...cur, { type, index }]
    )
  // --- selected-component toolbar (#…): duplicate / delete / fill / border -----
  /** Patch a shape's style/geometry. */
  const updateShape = (index: number, patch: Partial<ComponentShape>): void =>
    commit({ ...part, shapes: shapes.map((s, i) => (i === index ? { ...s, ...patch } : s)) })

  /**
   * Duplicate the selected item (offset a little) and select the copy.
   *
   * The logic itself lives in {@link duplicateSelection} so the mini-toolbar's ⧉
   * buttons and the Ctrl/Cmd+D shortcut (#661) can't drift apart.
   */
  const duplicateSel = (sel: CanvasSelection): void => {
    const res = duplicateSelection(part, sel)
    if (!res) return
    commit(res.part)
    onSelect?.(res.selection)
  }

  /** Delete the selected shape/label. */
  const deleteComponent = (sel: CanvasSelection): void => {
    if (sel?.type === 'shape') commit({ ...part, shapes: shapes.filter((_, i) => i !== sel.index) })
    else if (sel?.type === 'label') commit({ ...part, labels: labels.filter((_, i) => i !== sel.index) })
    else if (sel?.type === 'connector') commit({ ...part, connectors: connectors.filter((_, i) => i !== sel.index) })
    onSelect?.(null)
  }

  // --- mounting-hole toolbar (#…): duplicate / size / delete -----------------
  /** Patch a mounting hole's geometry (mirrors {@link updateShape}). */
  const updateHole = (index: number, patch: Partial<MountingHole>): void =>
    commit({ ...part, mountingHoles: holes.map((h, i) => (i === index ? { ...h, ...patch } : h)) })

  /** Delete a mounting hole. */
  const deleteHole = (index: number): void => {
    commit({ ...part, mountingHoles: holes.filter((_, i) => i !== index) })
    onSelect?.(null)
  }

  // --- copy style / paste style (per-type style clipboard) ------------------
  /** Flatten a selection to a {@link StyleTarget} (or null for non-styleable). */
  const selToStyleTarget = (sel: CanvasSelection): StyleTarget | null => {
    if (sel?.type === 'shape') return { kind: 'shape', index: sel.index }
    if (sel?.type === 'label') return { kind: 'label', index: sel.index }
    if (sel?.type === 'pin') return { kind: 'pin', hi: sel.hi, pi: sel.pi }
    if (sel?.type === 'hole') return { kind: 'hole', index: sel.index }
    return null
  }
  /** Copy the selected element's style onto the clipboard. */
  const copyStyleFrom = (sel: CanvasSelection): void => {
    const t = selToStyleTarget(sel)
    if (!t) return
    const c = captureStyle(part, t)
    if (c) setStyleClip(c)
  }
  /** Apply the clipboard style to the selected element (same kind only; no-op otherwise). */
  const pasteStyleTo = (sel: CanvasSelection): void => {
    const t = selToStyleTarget(sel)
    if (!t || !styleClip) return
    commit(pasteStyle(part, t, styleClip))
  }

  /** Rotate the selected shape/label by +90° (about its own centre). */
  const rotateComponent = (sel: CanvasSelection): void => {
    const next = (r: number | undefined): number | undefined => (((r ?? 0) + 90) % 360) || undefined
    if (sel?.type === 'shape') {
      const s = shapes[sel.index]
      if (!s) return
      updateShape(sel.index, { rotation: next(s.rotation) })
    } else if (sel?.type === 'label') {
      const l = labels[sel.index]
      if (!l) return
      commit({ ...part, labels: labels.map((x, i) => (i === sel.index ? { ...x, rotation: next(x.rotation) } : x)) })
    } else if (sel?.type === 'connector') {
      const c = connectors[sel.index]
      if (!c) return
      commit({ ...part, connectors: connectors.map((x, i) => (i === sel.index ? { ...x, rotation: next(x.rotation) } : x)) })
    }
  }

  /** Rotate the selected pin by +90° — turns the silk label and, on castellated
   *  pads, the outward half-hole. Mirrors the pin inspector's Rotation control:
   *  an absent rotation first resolves to the pin's nearest-border direction, so
   *  the first click turns from what's drawn rather than from 0°. */
  /** Rotate a whole pin group (e.g. a servo-header trio) 90° about its centre — each
   *  pin's position turns about the group's PHYSICAL centre (aspect-correct, so a
   *  vertical trio becomes a horizontal one) and its own rotation advances 90°, so
   *  the unit rotates rigidly (#628). */
  const rotatePinGroup = (grp: string): void => {
    const W = part.dimensions?.width || 1
    const H = part.dimensions?.height || 1
    const members: { hi: number; pi: number; x: number; y: number; rot: number }[] = []
    part.headers.forEach((h, hi) =>
      h.pins.forEach((p, pi) => {
        if (p.group === grp && p.x != null && p.y != null) {
          const dir = pinOutwardDir(p.rotation, p.x, p.y)
          const rot = p.rotation ?? { right: 0, bottom: 90, left: 180, top: 270 }[dir]
          members.push({ hi, pi, x: p.x, y: p.y, rot })
        }
      })
    )
    if (members.length === 0) return
    let cx = 0
    let cy = 0
    for (const m of members) {
      cx += m.x * W
      cy += m.y * H
    }
    cx /= members.length
    cy /= members.length
    const upd = new Map<string, { x: number; y: number; rotation: number }>()
    for (const m of members) {
      const dx = m.x * W - cx
      const dy = m.y * H - cy
      // 90° clockwise in the y-down part frame: (dx,dy) → (−dy, dx).
      upd.set(`${m.hi}:${m.pi}`, {
        x: clamp01((cx - dy) / W),
        y: clamp01((cy + dx) / H),
        rotation: (m.rot + 90) % 360
      })
    }
    commit({
      ...part,
      headers: part.headers.map((h, hi) => ({
        ...h,
        pins: h.pins.map((p, pi) => {
          const u = upd.get(`${hi}:${pi}`)
          return u ? { ...p, x: u.x, y: u.y, rotation: u.rotation } : p
        })
      }))
    })
  }
  const rotatePin = (sel: CanvasSelection): void => {
    if (sel?.type !== 'pin') return
    // A grouped pin (servo-header trio) rotates the WHOLE group as a unit (#628).
    const grp = part.headers[sel.hi]?.pins[sel.pi]?.group
    if (grp) return rotatePinGroup(grp)
    const rp = pins.find((p) => p.hi === sel.hi && p.pi === sel.pi)
    const src = part.headers[sel.hi]?.pins[sel.pi]
    if (!rp || !src) return
    const dir = pinOutwardDir(src.rotation, rp.x, rp.y)
    const rot = src.rotation ?? { right: 0, bottom: 90, left: 180, top: 270 }[dir]
    const nextRot = (rot + 90) % 360
    commit({
      ...part,
      headers: part.headers.map((h, i) =>
        i === sel.hi
          ? { ...h, pins: h.pins.map((p, j) => (j === sel.pi ? { ...p, rotation: nextRot } : p)) }
          : h
      )
    })
  }

  // The group of the primary-selected pin (a servo-header trio), so the WHOLE group
  // highlights when any of its pins is selected (#628).
  const selPinGroup =
    selection?.type === 'pin' ? part.headers[selection.hi]?.pins[selection.pi]?.group : undefined

  // When the multi-selection is one coherent group, draw a single OUTLINE around
  // the whole group instead of ringing each member (#…). The box is the members'
  // centre bounds; a pixel margin is added at draw time to clear the pads.
  const selectedGroupId = selectionGroup()
  /** Where the peeked item sits, in normalised coords. Null when nothing is
   *  peeked or the item has since gone. */
  const peekPoint = ((): { x: number; y: number } | null => {
    if (!peek) return null
    // Never mark something that isn't drawn. The marker points AT an item, so on
    // a hidden layer it becomes a circle floating over nothing — which reads as
    // "adding that did something strange" rather than "that layer is off".
    const layer: keyof LayerVisibility =
      peek.type === 'pin' ? 'pins' : peek.type === 'hole' ? 'holes' : 'components'
    if (visible[layer] === false) return null
    if (peek.type === 'pin') {
      const rp = pins.find((p) => p.hi === peek.hi && p.pi === peek.pi)
      return rp ? { x: rp.x, y: rp.y } : null
    }
    const at = (o?: { x: number; y: number }): { x: number; y: number } | null => (o ? { x: o.x, y: o.y } : null)
    switch (peek.type) {
      case 'hole':
        return at(holes[peek.index])
      case 'button':
        return at(buttons[peek.index])
      case 'led':
        return at(onboardLeds[peek.index])
      case 'connector':
        return at(connectors[peek.index])
      case 'label':
        return at(labels[peek.index])
      case 'shape':
      case 'shape-vertex': {
        const sh = shapes[peek.index]
        if (!sh) return null
        // Rects carry w/h; circles carry r; polygons carry points. Centre on
        // whichever it is so the marker lands ON the shape, not at its corner.
        if (sh.kind === 'polygon' && sh.points?.length) {
          const xs = sh.points.map((q) => q.x)
          const ys = sh.points.map((q) => q.y)
          return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
        }
        return { x: sh.x + (sh.w ?? 0) / 2, y: sh.y + (sh.h ?? 0) / 2 }
      }
      default:
        return null
    }
  })()

  const groupOutline = ((): { minX: number; minY: number; maxX: number; maxY: number } | null => {
    if (!selectedGroupId) return null
    const xs: number[] = []
    const ys: number[] = []
    for (const s of selectedPins) {
      const rp = pins.find((p) => p.hi === s.hi && p.pi === s.pi)
      if (rp) {
        xs.push(rp.x)
        ys.push(rp.y)
      }
    }
    for (const c of selComponents) {
      const ctr = componentCenter(c.type, c.index)
      if (ctr) {
        xs.push(ctr.cx)
        ys.push(ctr.cy)
      }
    }
    if (!xs.length) return null
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
  })()

  // --- text/label styling (the mini-toolbar "A" dropdown) -------------------
  interface LabelStyle {
    fontSize: number
    color: string
    bold: boolean
    italic: boolean
    underline: boolean
    align: TextAlign
    wrap: boolean
    canWrap: boolean
  }
  /** Read the effective label style of the selected shape/label (or null). */
  const labelStyle = (sel: CanvasSelection): LabelStyle | null => {
    if (sel?.type === 'shape') {
      const s = shapes[sel.index]
      if (!s) return null
      return {
        fontSize: s.labelFontSize ?? 10,
        color: s.labelColor ?? '#cfd6dd',
        bold: !!s.labelBold,
        italic: !!s.labelItalic,
        underline: !!s.labelUnderline,
        align: s.labelAlign ?? 'center',
        wrap: !!s.labelWrap,
        canWrap: true
      }
    }
    if (sel?.type === 'label') {
      const l = labels[sel.index]
      if (!l) return null
      return {
        fontSize: l.fontSize ?? 12,
        color: l.color ?? '#e9edf1',
        bold: !!l.bold,
        italic: !!l.italic,
        underline: !!l.underline,
        align: l.align ?? 'center',
        wrap: false,
        canWrap: false
      }
    }
    return null
  }
  /** Patch the label style of the selected shape/label (only the given keys). */
  const setLabelStyle = (
    sel: CanvasSelection,
    patch: Partial<{ fontSize: number; color: string; bold: boolean; italic: boolean; underline: boolean; align: TextAlign; wrap: boolean }>
  ): void => {
    if (sel?.type === 'shape') {
      const m: Partial<ComponentShape> = {}
      if ('fontSize' in patch) m.labelFontSize = patch.fontSize
      if ('color' in patch) m.labelColor = patch.color
      if ('bold' in patch) m.labelBold = patch.bold
      if ('italic' in patch) m.labelItalic = patch.italic
      if ('underline' in patch) m.labelUnderline = patch.underline
      if ('align' in patch) m.labelAlign = patch.align
      if ('wrap' in patch) m.labelWrap = patch.wrap
      updateShape(sel.index, m)
    } else if (sel?.type === 'label') {
      const m: Partial<PartLabel> = {}
      if ('fontSize' in patch) m.fontSize = patch.fontSize
      if ('color' in patch) m.color = patch.color
      if ('bold' in patch) m.bold = patch.bold
      if ('italic' in patch) m.italic = patch.italic
      if ('underline' in patch) m.underline = patch.underline
      if ('align' in patch) m.align = patch.align
      commit({ ...part, labels: labels.map((l, i) => (i === sel.index ? { ...l, ...m } : l)) })
    }
  }

  /** A quick-pick grid of the part's used colours for a mini-toolbar colour well;
   *  `onPick` applies the chosen colour. Null when there are none yet. */
  const ctbSwatches = (onPick: (c: string) => void): JSX.Element | null =>
    usedColors.length > 0 ? (
      <div className="pcv__ctb-swatches" role="group" aria-label="Colours used in this part">
        {usedColors.map((col) => (
          <button
            key={col}
            type="button"
            className="pcv__ctb-swatch"
            style={{ background: col }}
            title={col}
            aria-label={`Use ${col}`}
            onClick={() => onPick(col)}
          />
        ))}
      </div>
    ) : null

  /** Normalised top-centre of a shape/label, for floating its toolbar above it. */
  const componentTopCenter = (sel: CanvasSelection): { nx: number; ny: number } | null => {
    if (sel?.type === 'shape') {
      const s = shapes[sel.index]
      if (!s) return null
      if (s.kind === 'circle') return { nx: s.x, ny: s.y - ((s.r ?? 0.08) * box.w) / box.h }
      if (s.kind === 'polygon' && s.points?.length) {
        const xs = s.points.map((p) => p.x)
        const ys = s.points.map((p) => p.y)
        return { nx: (Math.min(...xs) + Math.max(...xs)) / 2, ny: Math.min(...ys) }
      }
      return { nx: s.x + (s.w ?? 0.2) / 2, ny: s.y }
    }
    if (sel?.type === 'label') {
      const l = labels[sel.index]
      return l ? { nx: l.x, ny: l.y } : null
    }
    if (sel?.type === 'hole') {
      const h = holes[sel.index]
      return h ? { nx: side === 'rear' ? mirrorX(h.x) : h.x, ny: h.y - holeR(h.diameter) / box.h } : null
    }
    if (sel?.type === 'pin') {
      const rp = pins.find((p) => p.hi === sel.hi && p.pi === sel.pi)
      return rp ? { nx: itemSide(rp.pin) === (side ?? 'front') ? rp.x : mirrorX(rp.x), ny: rp.y - 6 / box.h } : null
    }
    if (sel?.type === 'connector') {
      const c = connectors[sel.index]
      if (!c) return null
      const { h } = connectorSize(c, connPxPerMm)
      return { nx: c.x, ny: c.y - h / 2 / box.h }
    }
    if (sel?.type === 'mount') {
      const m = mounts[sel.index]
      if (!m) return null
      const bb = mountBoxN(m.id)
      return bb ? { nx: (bb.x0 + bb.x1) / 2, ny: bb.y0 } : { nx: m.x, ny: m.y }
    }
    return null
  }

  /** Container-pixel position of the selected component's top-centre. */
  const componentAnchorPx = (sel: CanvasSelection): { left: number; top: number } | null => {
    const c = componentTopCenter(sel)
    const svg = svgRef.current
    if (!c || !svg) return null
    const ctm = svg.getScreenCTM()
    if (!ctm) return null
    const pt = svg.createSVGPoint()
    pt.x = view.tx + px(c.nx) * view.scale
    pt.y = view.ty + py(c.ny) * view.scale
    const s = pt.matrixTransform(ctm)
    const base = (svg.closest('.pcv__wrap') as HTMLElement | null) ?? svg
    const rect = base.getBoundingClientRect()
    return { left: s.x - rect.left, top: s.y - rect.top }
  }

  // Close the border dropdown on an outside click, or when the selection changes.
  useEffect(() => {
    if (!borderMenuOpen) return
    const onDown = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.pcv__ctb-border')) setBorderMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [borderMenuOpen])
  // Same for the fill dropdown (native picker + used-colour swatch grid).
  useEffect(() => {
    if (!fillMenuOpen) return
    const onDown = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.pcv__ctb-fill')) setFillMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [fillMenuOpen])
  // Same for the text (A) dropdown — label size/colour/style controls.
  useEffect(() => {
    if (!textMenuOpen) return
    const onDown = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.pcv__ctb-text')) setTextMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [textMenuOpen])
  // Same for the mounting-hole size dropdown.
  useEffect(() => {
    if (!holeMenuOpen) return
    const onDown = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.pcv__ctb-size')) setHoleMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [holeMenuOpen])
  useEffect(() => {
    setBorderMenuOpen(false)
    setFillMenuOpen(false)
    setTextMenuOpen(false)
    setHoleMenuOpen(false)
  }, [selection])
  // Leave inline text-edit when the selection moves off the edited shape.
  useEffect(() => {
    if (editLabelIdx !== null && !(selection?.type === 'shape' && selection.index === editLabelIdx)) {
      setEditLabelIdx(null)
    }
  }, [selection, editLabelIdx])
  // Drop any multi-selection when switching to a different part (stale indices).
  useEffect(() => {
    setSelectedPins([])
    setSelComponents([])
  }, [part.id])

  const addHole = (nx: number, ny: number): void => {
    // Stored as seen from the front, so a hole placed on the back goes where it
    // was tapped rather than at the mirror image of it.
    const sx = side === 'rear' ? mirrorX(snapX(nx)) : snapX(nx)
    const sy = snapY(ny)
    if (onPin(sx, sy, holeR(NEW_HOLE.diameter))) {
      onNotify?.("Can't place a mounting hole on a pin.")
      return
    }
    const next = [...holes, { x: sx, y: sy, ...NEW_HOLE }]
    commit({ ...part, mountingHoles: next })
    onSelect?.({ type: 'hole', index: next.length - 1 })
  }

  /** Add an on-board push-button at the clicked point (#130). */
  const addButton = (nx: number, ny: number): void => {
    const next = [...buttons, onFace({ label: 'BTN', x: snapX(nx), y: snapY(ny) })]
    commit({ ...part, buttons: next })
    onSelect?.({ type: 'button', index: next.length - 1 })
  }
  const addShape = (kind: ComponentShapeKind, nx: number, ny: number): void => {
    const base = onFace({
      kind,
      label: '',
      fill: DEFAULT_SHAPE_FILL,
      stroke: DEFAULT_SHAPE_STROKE,
      strokeWidth: DEFAULT_SHAPE_STROKE_WIDTH
    })
    let shape: ComponentShape
    if (kind === 'circle') {
      shape = { ...base, x: clamp01(nx), y: clamp01(ny), r: 0.08 }
    } else if (kind === 'polygon') {
      const cx = clamp01(nx)
      const cy = clamp01(ny)
      shape = {
        ...base,
        x: cx,
        y: cy,
        points: [
          { x: clamp01(cx), y: clamp01(cy - 0.08) },
          { x: clamp01(cx + 0.09), y: clamp01(cy + 0.06) },
          { x: clamp01(cx - 0.09), y: clamp01(cy + 0.06) }
        ]
      }
    } else {
      shape = { ...base, x: clamp01(nx - 0.1), y: clamp01(ny - 0.07), w: 0.2, h: 0.14 }
    }
    // addComponentOnTop renormalises z so the new shape lands strictly on top.
    const nextPart = addComponentOnTop(part, 'shape', shape)
    commit(nextPart)
    onSelect?.({ type: 'shape', index: (nextPart.shapes?.length ?? 1) - 1 })
  }
  const addLabel = (nx: number, ny: number): void => {
    const nextPart = addComponentOnTop(part, 'label', { text: 'Label', x: clamp01(nx), y: clamp01(ny), fontSize: 12 })
    commit(nextPart)
    onSelect?.({ type: 'label', index: (nextPart.labels?.length ?? 1) - 1 })
  }
  const addVertex = (nx: number, ny: number): void => {
    const poly = part.polygon ?? [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 }
    ]
    commit({ ...part, polygon: [...poly, { x: clamp01(nx), y: clamp01(ny) }], shape: { kind: 'polygon' } })
  }

  // --- hit testing (topmost VISIBLE selectable object) ----------------------
  const HIT = 14
  // Edge-click-to-insert uses a thinner band than the vertex grab so a click in
  // the interior of a SMALL polygon still moves the body instead of inserting.
  const EDGE_HIT = 7
  /** Rotation pivot (normalised) of a shape — MUST match the render transform's
   *  centre: rect = geometric centre, polygon = vertex centroid (mean), circle =
   *  centre. (Distinct from the alignment `componentCenter`, which uses bbox-mid.) */
  const shapeRotationCenterN = (s: ComponentShape): { cx: number; cy: number } => {
    if (s.kind === 'circle') return { cx: s.x, cy: s.y }
    if (s.kind === 'polygon' && s.points?.length) {
      const n = s.points.length
      return { cx: s.points.reduce((a, p) => a + p.x, 0) / n, cy: s.points.reduce((a, p) => a + p.y, 0) / n }
    }
    return { cx: s.x + (s.w ?? 0.2) / 2, cy: s.y + (s.h ?? 0.15) / 2 }
  }
  /** Un-rotate a normalised point into a shape's local (pre-rotation) frame so a
   *  visibly-rotated rect/polygon hit-tests against its real footprint. Inverts the
   *  render's `rotate(rot pivot)` in PIXEL space (the board box isn't square, so a
   *  90° pixel rotation isn't a clean normalised one). No-op for circles / 0°. */
  const localShapePoint = (s: ComponentShape, nx: number, ny: number): { nx: number; ny: number } => {
    const rot = s.rotation ?? 0
    if (!rot || s.kind === 'circle') return { nx, ny }
    const c = shapeRotationCenterN(s)
    const cxPx = px(c.cx)
    const cyPx = py(c.cy)
    const rad = (-rot * Math.PI) / 180
    const co = Math.cos(rad)
    const si = Math.sin(rad)
    const dxp = px(nx) - cxPx
    const dyp = py(ny) - cyPx
    return { nx: (cxPx + dxp * co - dyp * si - box.x) / box.w, ny: (cyPx + dxp * si + dyp * co - box.y) / box.h }
  }
  /** True if a normalised point is inside a component shape (rotation-aware). */
  const inShape = (s: ComponentShape, nx: number, ny: number): boolean => {
    const lp = localShapePoint(s, nx, ny)
    const lx = lp.nx
    const ly = lp.ny
    if (s.kind === 'rect') return lx >= s.x && lx <= s.x + (s.w ?? 0) && ly >= s.y && ly <= s.y + (s.h ?? 0)
    if (s.kind === 'circle') return dist(lx, ly, s.x, s.y) <= (s.r ?? 0) * box.w + 2
    // polygon: ray-cast point-in-polygon over the points (normalised)
    const pts = s.points ?? []
    let inside = false
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i]
      const b = pts[j]
      if (a.y > ly !== b.y > ly && lx < ((b.x - a.x) * (ly - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
    return inside
  }
  /** Can this item be picked up? A hidden item isn't drawn, and a locked one is
   *  deliberately immovable — either way a click must fall THROUGH it to whatever
   *  is underneath, rather than selecting something invisible or unmovable.
   *  Resolves the group ancestry, so hiding or locking a group protects every
   *  item inside it. */
  const pickable = (item: PartItemFlags): boolean =>
    !itemHidden(part.groups, item) && !itemLocked(part.groups, item) && itemSide(item) === side

  /** Should this item draw? Resolves the group ancestry, so hiding a group hides
   *  everything inside it. Editor-canvas only — `hidden` is an authoring aid, so
   *  the Board View and mini board still draw the part in full. */
  const shown = (item: PartItemFlags): boolean => !itemHidden(part.groups, item)

  // Face (#636). `faces` keeps items belonging to the side on show; `mx` mirrors
  // a normalised x on the rear, for the things shared between the two faces.
  const rear = side === 'rear'
  const faces = (item: PartItemFlags): boolean => itemSide(item) === side
  /** Where a pad sits on the face being drawn, and whether it's there at all. A
   *  through pad is one pad seen from either side, so it appears on both — mirrored
   *  on the far one. A surface pad belongs to its own face only. */
  const padOnFace = (pin: PartPin, nx: number): { show: boolean; x: number } =>
    itemSide(pin) === side
      ? { show: true, x: nx }
      : { show: padPassesThrough(pin.shape), x: mirrorX(nx) }
  const mx = (nx: number): number => (rear ? mirrorX(nx) : nx)
  // How big each edge's pin annotations are drawn (#778) — the SAME rule the board
  // view uses, so a part reads at one size wherever it is drawn. An annotation is
  // anchored to the board edge its pin faces, so it only competes with the other
  // labels on that edge; sizing it off every pin on the board shrank a Tiny 2350's
  // castellations because its QWIIC contacts sit 1.2mm apart. Pins that draw no
  // annotation (a hidden label, or a pad that isn't on the face being shown) are
  // left out — nothing of theirs can be collided with.
  // Inner rows of two-row headers (#1436) are labelled inward, over the board.
  // On a read-only view they show while the pointer is over the header; the
  // editor shows them all the time, since that is where they get checked.
  const innerRow = pinInnerRows(
    pins.map((rp) => ({ x: rp.x, y: rp.y, rotation: rp.pin.rotation, hidden: pinLabelHidden(part, rp.pin) }))
  )
  const innerPartner = innerRowPartners(pins, innerRow)
  const innerZone = interactive ? null : `pc${uid}`
  const labelScales = pinLabelScales({
    pins: pins.flatMap((rp, idx) => {
      if (pinLabelHidden(part, rp.pin) || innerRow[idx]) return []
      const f = padOnFace(rp.pin, rp.x)
      if (!f.show) return []
      const rot = f.x === rp.x ? rp.pin.rotation : mirrorRotationX(rp.pin.rotation)
      const edge = pinOutwardDir(rot, f.x, rp.y)
      return [{ edge, along: edge === 'left' || edge === 'right' ? py(rp.y) : px(f.x) }]
    }),
    nominalPitchPx
  })
  // Where every label goes: pins first, then connectors, LEDs and buttons. The
  // same layout the board views use, so what you see here is what they'll show.
  const labelLayout = partLabelLayout({
    part,
    box,
    side,
    pins,
    innerRow,
    labelScales,
    padSize: 12 * pinScale,
    innerAlways: interactive,
    drawn: shown,
    showPins: visible.pins
  })
  /** A component's label. One with no clear place still shows while its component
   *  is selected, at the default spot, so it can be dragged somewhere better. */
  const componentName = (
    key: 'conn' | 'led' | 'btn',
    i: number,
    item: { labelHidden?: boolean; labelRotation?: number },
    text: string,
    sel: boolean
  ): JSX.Element | null => {
    if (item.labelHidden || !text) return null
    const { home } = componentLabelHome(part, box, key, i)
    const placed = labelLayout.names.get(`${key}${i}`) ?? (sel ? { ...home, text } : null)
    if (!placed) return null
    const target = key === 'conn' ? 'connector' : key
    const draggable = interactive && !locked.components && target !== 'btn'
    // A label that was moved out of the way is picked up from where it is.
    const from = { x: (placed.x - home.x) / box.w, y: (placed.y - home.y) / box.h }
    return (
      <g
        key={`${key}${i}-name`}
        className={draggable ? 'pcv__pinlabel--drag' : undefined}
        style={draggable ? undefined : { pointerEvents: 'none' }}
        onPointerDown={draggable ? (e) => startCompLabelDrag(e, { type: target, index: i }, from) : undefined}
      >
        <PlacedLabelText placed={placed} rotation={item.labelRotation} selected={sel} />
      </g>
    )
  }
  const faceImage = rear ? part.rear?.imageData : part.imageData
  /** Stamp the face onto a newly-created item. Without this you'd place a pad
   *  while looking at the back and watch it disappear onto the front. */
  const onFace = <T,>(item: T): T => (rear ? { ...item, side: 'rear' as const } : item)
  const faceLayer = layer // same thing: the face being edited (#687)

  const hitTest = (nx: number, ny: number): CanvasSelection => {
    // Hit-test in REVERSE PAINT ORDER — the top-most drawn item wins the click.
    // The SVG paints connectors → LEDs → buttons ON TOP of shapes/labels, which
    // sit on top of pins → holes → image. Testing shapes first (the old order)
    // let a shape UNDERNEATH an LED steal the click; test the free-placed
    // component glyphs before shapes so clicking an LED selects the LED.
    // A locked layer is skipped entirely — its items can't be picked up.
    if (visible.components && !locked.components) {
      // Walk the unified item z-order top-most FIRST, so a click always selects
      // what's visually on top (an LED reordered above a shape wins, and vice
      // versa) — the render paints this same order.
      const items = orderedItems(part)
      for (let k = items.length - 1; k >= 0; k--) {
        const it = items[k]
        if (it.kind === 'connector') {
          if (!pickable(connectors[it.index])) continue
          if (dist(nx, ny, connectors[it.index].x, connectors[it.index].y) < HIT) return { type: 'connector', index: it.index }
        } else if (it.kind === 'led') {
          if (!pickable(onboardLeds[it.index])) continue
          if (dist(nx, ny, onboardLeds[it.index].x, onboardLeds[it.index].y) < HIT) return { type: 'led', index: it.index }
        } else if (it.kind === 'button') {
          if (!pickable(buttons[it.index])) continue
          if (dist(nx, ny, buttons[it.index].x, buttons[it.index].y) < HIT) return { type: 'button', index: it.index }
        } else if (it.kind === 'label') {
          if (!pickable(labels[it.index])) continue
          if (dist(nx, ny, labels[it.index].x, labels[it.index].y) < HIT * 1.4) return { type: 'label', index: it.index }
        } else if (pickable(shapes[it.index]) && inShape(shapes[it.index], nx, ny)) {
          return { type: 'shape', index: it.index }
        }
      }
    }
    if (visible.pins && !locked.pins) {
      // Pick the NEAREST pin within HIT — not the first match. On a dense board
      // (Servo 2040 renders ~9px pitch) HIT (14px) overlaps several pins, so
      // returning the first in reverse order grabbed the neighbour to the RIGHT
      // instead of the pad actually under the cursor.
      let best = -1
      let bestD = HIT
      for (let i = 0; i < pins.length; i++) {
        // `pickable` already covers hidden/locked; the face test is separate
        // because a through pad is selectable from EITHER side, at its mirrored x.
        const f = padOnFace(pins[i].pin, pins[i].x)
        if (!f.show || itemHidden(part.groups, pins[i].pin) || itemLocked(part.groups, pins[i].pin)) continue
        const d = dist(nx, ny, f.x, pins[i].y)
        if (d < bestD) {
          bestD = d
          best = i
        }
      }
      if (best >= 0) return { type: 'pin', hi: pins[best].hi, pi: pins[best].pi }
    }
    if (visible.holes && !locked.holes)
      for (let i = holes.length - 1; i >= 0; i--)
        if (dist(nx, ny, mx(holes[i].x), holes[i].y) < HIT) return { type: 'hole', index: i }
    // Carrier mounts (#166) — grab anywhere inside the footprint block (its pins are
    // locked, so they fall through to here), else a radius around a pin-less mount.
    if (visible.mounts && !locked.mounts)
    for (let i = mounts.length - 1; i >= 0; i--) {
      const bb = mountBoxN(mounts[i].id)
      if (bb) {
        if (nx >= bb.x0 && nx <= bb.x1 && ny >= bb.y0 && ny <= bb.y1) return { type: 'mount', index: i }
      } else if (dist(nx, ny, mounts[i].x, mounts[i].y) < HIT * 1.6) {
        return { type: 'mount', index: i }
      }
    }
    if (visible.image && !locked.image && faceImage && nx >= faceLayer.x && nx <= faceLayer.x + faceLayer.w && ny >= faceLayer.y && ny <= faceLayer.y + faceLayer.h)
      return { type: 'image' }
    return null
  }

  // --- pointer handlers -----------------------------------------------------
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (!interactive) {
      if (zoomable) readerPointerDown(e)
      return
    }
    if (e.pointerType === 'touch') {
      // Two fingers zoom and pan the editor too; whatever one finger began is dropped.
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const pair = touchPair()
      if (pair) {
        stopGlide()
        const mid = toLocal(pair.midX, pair.midY)
        dragRef.current = null
        eraseRef.current = null
        setEraseTrail(null)
        setEraseAt(null)
        setLoupe(null)
        setCreatePreview(null)
        setGuides(null)
        pinchRef.current = mid && pair.dist > 0 ? { dist: pair.dist, mid, view } : null
        ;(e.target as Element).setPointerCapture?.(e.pointerId)
        return
      }
    }
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    const { nx, ny } = toNorm(e)

    if (tool === 'move') {
      stopGlide()
      dragRef.current = { kind: 'pan', sel: null, startNX: nx, startNY: ny, ox: 0, oy: 0, panX: e.clientX, panY: e.clientY, panTX: view.tx, panTY: view.ty }
      return
    }
    // Erase-background: clicking on the image flood-fills the backdrop there.
    if (tool === 'erasebg') {
      if (locked.image || !faceImageData) return
      const inX = nx >= layer.x && nx <= layer.x + layer.w
      const inY = ny >= layer.y && ny <= layer.y + layer.h
      if (eraseRadius > 0 && onEraseStroke) {
        // The brush may start just off the photo, to round off an edge or corner.
        eraseRef.current = [{ nx, ny }]
        setEraseTrail([{ nx, ny }])
        setEraseAt({ nx, ny })
      } else if (inX && inY) onEraseImageAt?.(nx, ny)
      else onNotify?.('Click on the image to erase its background there.')
      return
    }
    // Crop: drag a box over the photo; the part outside it is cut away on release.
    if (tool === 'crop') {
      if (locked.image || !faceImageData) return
      dragRef.current = { kind: 'crop', sel: null, startNX: nx, startNY: ny, ox: nx, oy: ny }
      setCropBox({ x0: nx, y0: ny, x1: nx, y1: ny })
      return
    }
    if (onPickPoint && onPickPoint(clamp01(nx), clamp01(ny))) return
    // Creation tools no-op on a locked layer.
    if (tool === 'pin') return locked.pins ? undefined : addPin(nx, ny)
    if (tool === 'servo-header') {
      // Down starts a strip drag: a plain click places one header, dragging right
      // lays a row of N at the pin pitch (committed on release).
      if (locked.pins) return
      const sx = snapX(nx)
      const sy = snapY(ny)
      dragRef.current = { kind: 'servo-strip', sel: null, startNX: sx, startNY: sy, ox: sx, oy: sy }
      setStripPreview({ x: sx, y: sy, n: 1 })
      return
    }
    if (tool === 'hole') return locked.holes ? undefined : addHole(nx, ny)
    if (tool === 'button') return locked.components ? undefined : addButton(nx, ny)
    if (tool === 'rect') return locked.components ? undefined : addShape('rect', nx, ny)
    if (tool === 'circle') return locked.components ? undefined : addShape('circle', nx, ny)
    if (tool === 'cpoly') return locked.components ? undefined : addShape('polygon', nx, ny)
    if (tool === 'text') return locked.components ? undefined : addLabel(nx, ny)
    if (tool === 'shape') {
      if (locked.image) return
      const poly = part.polygon ?? []
      for (let i = poly.length - 1; i >= 0; i--) {
        if (dist(nx, ny, poly[i].x, poly[i].y) < HIT) {
          onSelect?.({ type: 'vertex', index: i })
          dragRef.current = { kind: 'move-vertex', sel: { type: 'vertex', index: i }, startNX: nx, startNY: ny, ox: poly[i].x, oy: poly[i].y }
          return
        }
      }
      // Click ON an edge inserts a vertex there; clicking elsewhere appends one.
      const ne = poly.length >= 2 ? nearestPolygonEdge(poly, nx, ny, box.w, box.h) : { index: -1, dist: Infinity }
      if (ne.index >= 0 && ne.dist < EDGE_HIT) insertVertexAt(ne.index, nx, ny)
      else addVertex(nx, ny)
      return
    }

    // select tool — a selected polygon shape's vertex handles first
    if ((selection?.type === 'shape' || selection?.type === 'shape-vertex') && visible.components && !locked.components) {
      const si = selection.index
      const poly = shapes[si]
      // Vertex grab / edge-insert work in un-rotated coords, so they're disabled
      // while the polygon is rotated (un-rotate it to edit its geometry).
      if (poly?.kind === 'polygon' && !poly.rotation) {
        const pts = poly.points ?? []
        // A vertex click takes priority (drag = move, no-move click = delete)…
        for (let v = pts.length - 1; v >= 0; v--) {
          if (dist(nx, ny, pts[v].x, pts[v].y) < HIT) {
            onSelect?.({ type: 'shape-vertex', index: si, vi: v })
            dragRef.current = { kind: 'move-shape-vertex', sel: { type: 'shape-vertex', index: si, vi: v }, startNX: nx, startNY: ny, ox: pts[v].x, oy: pts[v].y }
            return
          }
        }
        // …else a click ON an edge (within the thin EDGE_HIT band, so the body
        // stays draggable) inserts a new vertex there. No drag, so the no-move-
        // delete in onPointerUp can't immediately undo it.
        const ne = nearestPolygonEdge(pts, nx, ny, box.w, box.h)
        if (ne.index >= 0 && ne.dist < EDGE_HIT) {
          insertShapeVertex(si, ne.index, nx, ny)
          return
        }
      }
    }

    // select tool — image resize handles (when the image is selected)
    if (selection?.type === 'image' && visible.image && !locked.image && faceImageData) {
      const corners = [
        [layer.x, layer.y],
        [layer.x + layer.w, layer.y],
        [layer.x + layer.w, layer.y + layer.h],
        [layer.x, layer.y + layer.h]
      ]
      for (let c = 0; c < 4; c++) {
        if (dist(nx, ny, corners[c][0], corners[c][1]) < HIT) {
          dragRef.current = { kind: 'resize-image', sel: { type: 'image' }, corner: c, startNX: nx, startNY: ny, ox: layer.x, oy: layer.y, ow: layer.w, oh: layer.h }
          return
        }
      }
    }

    // select tool — shape resize handles (when a rect/circle shape is selected).
    // Rect handles work in un-rotated coords, so they're off while rotated.
    if (selection?.type === 'shape' && !locked.components) {
      const s = shapes[selection.index]
      if (s?.kind === 'rect' && !s.rotation) {
        const w = s.w ?? 0.2 // match the render-time fallbacks so handles are grabbable
        const h = s.h ?? 0.15
        // 0 TL, 1 TR, 2 BR, 3 BL, 4 T, 5 R, 6 B, 7 L
        const handles: [number, number][] = [
          [s.x, s.y],
          [s.x + w, s.y],
          [s.x + w, s.y + h],
          [s.x, s.y + h],
          [s.x + w / 2, s.y],
          [s.x + w, s.y + h / 2],
          [s.x + w / 2, s.y + h],
          [s.x, s.y + h / 2]
        ]
        for (let c = 0; c < handles.length; c++) {
          if (dist(nx, ny, handles[c][0], handles[c][1]) < HIT) {
            dragRef.current = { kind: 'resize-shape', sel: selection, corner: c, startNX: nx, startNY: ny, ox: s.x, oy: s.y, ow: w, oh: h }
            return
          }
        }
      } else if (s?.kind === 'circle') {
        const r = s.r ?? 0.08
        const ry = (r * box.w) / box.h // circle radius as a normalised-y offset
        const handles: [number, number][] = [
          [s.x + r, s.y],
          [s.x - r, s.y],
          [s.x, s.y + ry],
          [s.x, s.y - ry]
        ]
        for (const [hx, hy] of handles) {
          if (dist(nx, ny, hx, hy) < HIT) {
            dragRef.current = { kind: 'resize-shape', sel: selection, startNX: nx, startNY: ny, ox: s.x, oy: s.y }
            return
          }
        }
      }
    }

    const hit = hitTest(nx, ny)

    // Multi-select (#170): SHIFT-click a pin/shape/label adds/removes it from the
    // alignment group on a no-move RELEASE; a drag instead moves it. The toggle
    // fires in onPointerUp.
    const modSelect = e.shiftKey
    // Ctrl/Cmd = "grid mode": the selected pin's 2.54mm grid drives placement
    // (lay a row/column / snap to it). Without it a pin drag just free-moves (#…).
    const gridMod = e.ctrlKey || e.metaKey
    if (hit?.type === 'pin' && modSelect) {
      const rp = pins.find((p) => p.hi === hit.hi && p.pi === hit.pi)
      dragRef.current = { kind: 'move-obj', sel: hit, startNX: nx, startNY: ny, ox: rp?.x ?? nx, oy: rp?.y ?? ny, toggleSel: true }
      return
    }
    if ((hit?.type === 'shape' || hit?.type === 'label') && modSelect && !locked.components) {
      const ox = hit.type === 'shape' ? (shapes[hit.index]?.x ?? nx) : (labels[hit.index]?.x ?? nx)
      const oy = hit.type === 'shape' ? (shapes[hit.index]?.y ?? ny) : (labels[hit.index]?.y ?? ny)
      dragRef.current = { kind: 'move-obj', sel: hit, startNX: nx, startNY: ny, ox, oy, toggleSel: true }
      return
    }
    // Any plain (non-modifier) interaction clears an existing multi-selection.
    if (!modSelect && selectedPins.length) setSelectedPins([])
    if (!modSelect && selComponents.length) setSelComponents([])

    // Grid-mode gestures (Ctrl/Cmd held, a pin is selected = the array anchor):
    if (hit?.type === 'pin' && selPin && gridMod) {
      if (hit.hi === selPin.hi && hit.pi === selPin.pi) {
        // Ctrl-drag FROM the anchor pin → lay down a row/column of new pins; the
        // anchor stays put.
        dragRef.current = { kind: 'create-array', sel: hit, startNX: nx, startNY: ny, ox: selPin.x, oy: selPin.y, anchor: { x: selPin.x, y: selPin.y } }
        return
      }
      // Ctrl-drag a DIFFERENT pin → snap it to the anchor's grid.
      const rp = pins.find((p) => p.hi === hit.hi && p.pi === hit.pi)
      dragRef.current = { kind: 'move-obj', sel: hit, startNX: nx, startNY: ny, ox: rp?.x ?? nx, oy: rp?.y ?? ny, anchor: { x: selPin.x, y: selPin.y } }
      return
    }

    onSelect?.(hit)
    if (!hit) {
      // Empty canvas (select tool) → rubber-band marquee to select pins +
      // components. Skipped only when BOTH layers are locked (nothing to gather).
      if (!locked.pins || !locked.components) {
        dragRef.current = { kind: 'marquee', sel: null, startNX: nx, startNY: ny, ox: nx, oy: ny }
        setMarquee({ x0: nx, y0: ny, x1: nx, y1: ny })
      }
      return
    }
    // Dragging an item that is part of the CURRENT multi-selection moves the whole
    // selection (#691). Without this, selecting a group and then dragging one of
    // its highlighted members moved only that member — the selection looked like
    // a unit and behaved like a pile.
    const inSelection =
      (hit.type === 'pin' && selectedPins.some((s) => s.hi === hit.hi && s.pi === hit.pi)) ||
      (hit.type !== 'pin' &&
        'index' in hit &&
        selComponents.some((c) => c.type === (hit.type as GroupComponentKind) && c.index === hit.index))
    if (inSelection && selectedPins.length + selComponents.length > 1 && !gridMod) {
      const bundle: NonNullable<Drag['groupBundle']> = { pins: [], comps: [] }
      for (const sp of selectedPins) {
        const p = part.headers[sp.hi]?.pins[sp.pi]
        if (p?.x != null && p?.y != null) bundle.pins.push({ hi: sp.hi, pi: sp.pi, dx: p.x - nx, dy: p.y - ny })
      }
      for (const c of selComponents) {
        const ctr = componentCenter(c.type, c.index)
        if (ctr) bundle.comps.push({ kind: c.type, index: c.index, dx: ctr.cx - nx, dy: ctr.cy - ny })
      }
      if (bundle.pins.length + bundle.comps.length > 1) {
        dragRef.current = { kind: 'move-group', sel: hit, startNX: nx, startNY: ny, ox: nx, oy: ny, groupBundle: bundle }
        return
      }
    }
    // Grouped item (#630): a plain click selects the WHOLE group tree and drags
    // it as a rigid unit. A servo-header trio (pins only) keeps its grid-snapping
    // via the pin path below; a general group (any shape/label) free-moves.
    // Must read `group` from EVERY groupable kind (#665): when this only knew
    // pins/shapes/labels, clicking a grouped connector, LED, button or hole
    // picked up nothing, so the group neither selected nor dragged as a unit.
    const hitGroup =
      hit.type === 'pin'
        ? part.headers[hit.hi]?.pins[hit.pi]?.group
        : hit.type === 'shape'
          ? shapes[hit.index]?.group
          : hit.type === 'label'
            ? labels[hit.index]?.group
            : hit.type === 'connector'
              ? connectors[hit.index]?.group
              : hit.type === 'led'
                ? onboardLeds[hit.index]?.group
                : hit.type === 'button'
                  ? buttons[hit.index]?.group
                  : hit.type === 'hole'
                    ? holes[hit.index]?.group
                    : undefined
    if (hitGroup && !gridMod) {
      const root = groupRootId(part.groups, hitGroup)
      const members = selectWholeGroup(root, hit)
      if (members.some((m) => m.kind !== 'pin')) {
        const bundle: NonNullable<Drag['groupBundle']> = { pins: [], comps: [] }
        for (const m of members) {
          if (m.kind === 'pin') {
            const p = part.headers[m.hi]?.pins[m.pi]
            if (p?.x != null && p?.y != null) bundle.pins.push({ hi: m.hi, pi: m.pi, dx: p.x - nx, dy: p.y - ny })
          } else {
            const ctr = componentCenter(m.kind, m.index)
            if (ctr) bundle.comps.push({ kind: m.kind, index: m.index, dx: ctr.cx - nx, dy: ctr.cy - ny })
          }
        }
        dragRef.current = { kind: 'move-group', sel: hit, startNX: nx, startNY: ny, ox: nx, oy: ny, groupBundle: bundle }
        return
      }
      // pins-only group → fall through to the pin groupOffsets path (snapping).
    }

    let ox = 0
    let oy = 0
    let groupOffsets: { hi: number; pi: number; dx: number; dy: number }[] | undefined
    if (hit.type === 'pin') {
      const rp = pins.find((p) => p.hi === hit.hi && p.pi === hit.pi)
      ox = rp?.x ?? nx
      oy = rp?.y ?? ny
      // Grouped pin (servo header) → capture the whole trio's offsets so the group
      // moves rigidly with the dragged pad.
      const grp = part.headers[hit.hi]?.pins[hit.pi]?.group
      if (grp) {
        groupOffsets = []
        part.headers.forEach((h, hi) =>
          h.pins.forEach((p, pi) => {
            if (p.group === grp && p.x !== undefined && p.y !== undefined) {
              groupOffsets!.push({ hi, pi, dx: p.x - ox, dy: p.y - oy })
            }
          })
        )
      }
    } else if (hit.type === 'hole') {
      ox = holes[hit.index]?.x ?? nx
      oy = holes[hit.index]?.y ?? ny
    } else if (hit.type === 'mount') {
      ox = mounts[hit.index]?.x ?? nx
      oy = mounts[hit.index]?.y ?? ny
    } else if (hit.type === 'button') {
      ox = buttons[hit.index]?.x ?? nx
      oy = buttons[hit.index]?.y ?? ny
    } else if (hit.type === 'led') {
      ox = onboardLeds[hit.index]?.x ?? nx
      oy = onboardLeds[hit.index]?.y ?? ny
    } else if (hit.type === 'connector') {
      ox = connectors[hit.index]?.x ?? nx
      oy = connectors[hit.index]?.y ?? ny
    } else if (hit.type === 'shape') {
      ox = shapes[hit.index]?.x ?? nx
      oy = shapes[hit.index]?.y ?? ny
    } else if (hit.type === 'label') {
      ox = labels[hit.index]?.x ?? nx
      oy = labels[hit.index]?.y ?? ny
    } else if (hit.type === 'image') {
      ox = layer.x
      oy = layer.y
    }
    dragRef.current = { kind: 'move-obj', sel: hit, startNX: nx, startNY: ny, ox, oy, groupOffsets }
  }

  const viewBoxScale = (): number => {
    const ctm = svgRef.current?.getScreenCTM()
    return ctm && ctm.a ? ctm.a : 1
  }

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if ((interactive || zoomable) && readerPointerMove(e)) return
    const d = dragRef.current
    if (interactive && tool === 'erasebg' && eraseRadius > 0) {
      const at = toNorm(e)
      setEraseAt(at)
      const stroke = eraseRef.current
      if (stroke) {
        const last = stroke[stroke.length - 1]
        // A new point only once the brush has moved a third of its radius.
        if (Math.hypot(at.nx - last.nx, (at.ny - last.ny) * (box.h / box.w)) > eraseRadius / 3) {
          stroke.push(at)
          setEraseTrail([...stroke])
        }
        return
      }
    }
    if (d?.kind === 'pan') {
      const s = viewBoxScale()
      setView((v) => ({ ...v, tx: (d.panTX ?? 0) + (e.clientX - (d.panX ?? 0)) / s, ty: (d.panTY ?? 0) + (e.clientY - (d.panY ?? 0)) / s }))
      return
    }
    if (!d || !interactive) {
      // No drag → track which footprint block the pointer is over, to show its labels.
      if (interactive && mounts.length && visible.mounts) {
        const { nx, ny } = toNorm(e)
        let hit: string | null = null
        for (let i = mounts.length - 1; i >= 0; i--) {
          const bb = mountBoxN(mounts[i].id)
          if (bb && nx >= bb.x0 && nx <= bb.x1 && ny >= bb.y0 && ny <= bb.y1) {
            hit = mounts[i].id
            break
          }
        }
        if (hit !== hoverMount) setHoverMount(hit)
      } else if (hoverMount) setHoverMount(null)
      return
    }
    const { nx, ny } = toNorm(e)
    // A hole, or a through pad seen from its far side, is drawn mirrored: its
    // stored x runs the other way, so the drag has to as well or it goes backwards.
    const flipped = d.kind === 'move-obj' && mirroredOnFace(part, d.sel, side ?? 'front')
    const dx = (flipped ? -1 : 1) * (nx - d.startNX)
    const dy = ny - d.startNY
    // Only count a real drag (so a click on a vertex stays a click → delete).
    if (Math.abs(dx) > 0.004 || Math.abs(dy) > 0.004) d.moved = true
    if (d.kind === 'move-label' && d.sel?.type === 'pin') {
      // Move the pin's label annotation by the drag delta (fraction of the box).
      setLabelOffset(d.sel.hi, d.sel.pi, d.ox + dx, d.oy + dy)
      return
    }
    if (d.kind === 'move-label' && (d.sel?.type === 'led' || d.sel?.type === 'connector')) {
      // Move the component's silk label by the drag delta (fraction of the box).
      setCompLabelOffset(d.sel, d.ox + dx, d.oy + dy)
      return
    }
    if (d.kind === 'servo-strip') {
      // Drag right/left from the start pad to set how many headers the strip lays.
      const n = Math.max(1, Math.min(64, Math.round(Math.abs(nx - d.startNX) / stepNX) + 1))
      setStripPreview({ x: d.startNX, y: d.startNY, n })
      return
    }
    if (d.kind === 'marquee') {
      setMarquee({ x0: d.startNX, y0: d.startNY, x1: nx, y1: ny })
      return
    }
    if (d.kind === 'crop') {
      setCropBox({ x0: d.startNX, y0: d.startNY, x1: nx, y1: ny })
      return
    }
    if (d.kind === 'create-array' && d.anchor) {
      // Lay pins along the dominant drag axis at array positions (preview only;
      // committed on pointer-up).
      const ax = nx - d.anchor.x
      const ay = ny - d.anchor.y
      const horiz = Math.abs(ax) >= Math.abs(ay)
      const step = horiz ? stepNX : stepNY
      const delta = horiz ? ax : ay
      const n = Math.min(ARRAY_REACH, Math.max(0, Math.round(Math.abs(delta) / step)))
      setCreatePreview(n > 0 ? { axis: horiz ? 'x' : 'y', dir: delta >= 0 ? 1 : -1, n } : null)
      return
    }
    if (d.kind === 'resize-image' && d.ow !== undefined && d.oh !== undefined) {
      let x = d.ox
      let y = d.oy
      let w = d.ow
      let h = d.oh
      const right = d.ox + d.ow
      const bottom = d.oy + d.oh
      if (lockAspect && d.oh > 0) {
        // Keep the image's NATIVE pixel aspect (so it's never distorted): size the
        // layer box so (w·boxW)/(h·boxH) === native. Falls back to the current
        // on-screen ratio if the native aspect isn't known yet.
        const native =
          imageNativeAspect && imageNativeAspect > 0 ? imageNativeAspect : (d.ow * box.w) / (d.oh * box.h)
        const grow = d.corner === 0 || d.corner === 3 ? -dx : dx
        w = Math.max(0.06, d.ow + grow)
        h = (w * box.w) / (native * box.h)
        x = d.corner === 0 || d.corner === 3 ? right - w : d.ox
        y = d.corner === 0 || d.corner === 1 ? bottom - h : d.oy
      } else if (d.corner === 0) {
        x = d.ox + dx
        y = d.oy + dy
        w = right - x
        h = bottom - y
      } else if (d.corner === 1) {
        y = d.oy + dy
        w = d.ow + dx
        h = bottom - y
      } else if (d.corner === 2) {
        w = d.ow + dx
        h = d.oh + dy
      } else if (d.corner === 3) {
        x = d.ox + dx
        w = right - x
        h = d.oh + dy
      }
      if (w > 0.05 && h > 0.05) resizeImage(x, y, w, h)
      return
    }
    if (d.kind === 'resize-shape' && d.sel?.type === 'shape') {
      const s = shapes[d.sel.index]
      if (!s) return
      const off = e.ctrlKey || e.metaKey // hold Ctrl/Cmd to resize freely (no snap)
      if (s.kind === 'circle') {
        // Radius = the pointer's distance from the (fixed) centre, in board-width
        // fractions; any of the four handles drags it.
        const r = Math.max(0.02, Math.hypot((nx - s.x) * box.w, (ny - s.y) * box.h) / box.w)
        resizeCircleShape(d.sel.index, r)
        setGuides(null)
        return
      }
      // Rect: move only the edges the grabbed handle owns; snap them to nearby
      // pins / holes / other shapes' edges (dynamic guides), Ctrl/Cmd = free.
      const c = d.corner ?? 2
      const leftMoves = c === 0 || c === 3 || c === 7
      const rightMoves = c === 1 || c === 2 || c === 5
      const topMoves = c === 0 || c === 1 || c === 4
      const bottomMoves = c === 2 || c === 3 || c === 6
      let x0 = d.ox
      let y0 = d.oy
      let x1 = d.ox + (d.ow ?? 0)
      let y1 = d.oy + (d.oh ?? 0)
      if (leftMoves) x0 = d.ox + dx
      if (rightMoves) x1 = d.ox + (d.ow ?? 0) + dx
      if (topMoves) y0 = d.oy + dy
      if (bottomMoves) y1 = d.oy + (d.oh ?? 0) + dy
      let gx: number | undefined
      let gy: number | undefined
      if (!off) {
        const cand = shapeSnapLines(d.sel.index)
        if (leftMoves) {
          const sx = nearestCenter(cand.xs, x0, box.w, ALIGN_PX)
          if (sx != null) ((x0 = sx), (gx = sx))
        } else if (rightMoves) {
          const sx = nearestCenter(cand.xs, x1, box.w, ALIGN_PX)
          if (sx != null) ((x1 = sx), (gx = sx))
        }
        if (topMoves) {
          const sy = nearestCenter(cand.ys, y0, box.h, ALIGN_PX)
          if (sy != null) ((y0 = sy), (gy = sy))
        } else if (bottomMoves) {
          const sy = nearestCenter(cand.ys, y1, box.h, ALIGN_PX)
          if (sy != null) ((y1 = sy), (gy = sy))
        }
      }
      // Clamp BOTH edges to the board before measuring, so dragging one edge off
      // the top/left can't shift the opposite (anchored) edge.
      const cx0 = clamp01(x0)
      const cx1 = clamp01(x1)
      const cy0 = clamp01(y0)
      const cy1 = clamp01(y1)
      const x = Math.min(cx0, cx1)
      const y = Math.min(cy0, cy1)
      const w = Math.abs(cx1 - cx0)
      const h = Math.abs(cy1 - cy0)
      if (w > 0.02 && h > 0.02) {
        resizeRectShape(d.sel.index, x, y, w, h)
        setGuides(gx !== undefined || gy !== undefined ? { x: gx, y: gy } : null)
      }
      return
    }
    if (d.kind === 'move-vertex' && d.sel?.type === 'vertex') {
      moveVertexTo(d.sel.index, d.ox + dx, d.oy + dy)
      return
    }
    if (d.kind === 'move-shape-vertex' && d.sel?.type === 'shape-vertex') {
      moveShapeVertexTo(d.sel.index, d.sel.vi, d.ox + dx, d.oy + dy)
      return
    }
    if (d.kind === 'move-group' && d.groupBundle) {
      // Rigid move of the whole group — base = the current pointer position. Shift
      // axis-locks it to the dominant direction, with a rail guide along that axis.
      let bx = nx
      let by = ny
      let rail: { x?: number; y?: number } | null = null
      if (e.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          by = d.startNY
          rail = { y: d.startNY }
        } else {
          bx = d.startNX
          rail = { x: d.startNX }
        }
      }
      moveGroupBundleTo(d.groupBundle, bx, by)
      setGuides(rail)
      return
    }
    if (d.kind === 'move-obj' && d.sel?.type === 'pin' && e.pointerType === 'touch' && d.moved) {
      const r = wrapRef.current?.getBoundingClientRect()
      if (r) setLoupe({ x: e.clientX - r.left, y: e.clientY - r.top, hi: d.sel.hi, pi: d.sel.pi })
    }
    if (d.kind === 'move-obj' && d.sel) {
      // Shift = axis-lock: constrain the drag to its dominant direction (locking the
      // other coordinate to its start) and show a rail guide along that axis. Covers
      // single items + servo-header trios (groupOffsets); the ghost-array drag keeps
      // its own 2.54mm lock. (Ctrl/Cmd still gives free, un-snapped movement.)
      if (e.shiftKey && !d.anchor) {
        const horiz = Math.abs(dx) >= Math.abs(dy)
        const lx = horiz ? d.ox + dx : d.ox
        const ly = horiz ? d.oy : d.oy + dy
        const s = d.sel
        if (s.type === 'pin' && d.groupOffsets) moveGroupTo(d.groupOffsets, lx, ly)
        else if (s.type === 'pin') movePinTo(s.hi, s.pi, lx, ly, undefined, true)
        else if (s.type === 'hole') moveHoleTo(s.index, lx, ly, true)
        else if (s.type === 'mount') moveMountTo(s.index, lx, ly, true)
        else if (s.type === 'button') moveButtonTo(s.index, lx, ly, true)
        else if (s.type === 'led') moveLedTo(s.index, lx, ly)
        else if (s.type === 'connector') moveConnectorTo(s.index, lx, ly)
        else if (s.type === 'shape') moveShapeTo(s.index, lx, ly, true)
        else if (s.type === 'label') moveLabelTo(s.index, lx, ly, true)
        else if (s.type === 'image') moveImage(lx, ly)
        setGuides(horiz ? { y: d.oy } : { x: d.ox })
        return
      }
      const x = d.ox + dx
      const y = d.oy + dy
      // Ctrl/Cmd = completely free movement — no alignment guides / snapping.
      const noSnap = e.ctrlKey || e.metaKey
      if (d.sel.type === 'pin' && d.groupOffsets) {
        // Servo-header group: snap the dragged pad, move the whole trio rigidly.
        moveGroupTo(d.groupOffsets, noSnap ? x : snapX(x), noSnap ? y : snapY(y))
        setGuides(null)
      } else if (d.sel.type === 'pin' && d.anchor) {
        // Ghost-array drag keeps its 2.54mm lock; no alignment guides.
        movePinTo(d.sel.hi, d.sel.pi, x, y, d.anchor)
        setGuides(null)
      } else if (d.sel.type === 'pin') {
        const a = alignDrag(x, y, 'pin', { hi: d.sel.hi, pi: d.sel.pi }, noSnap)
        setGuides(a.gx !== undefined || a.gy !== undefined ? { x: a.gx, y: a.gy } : null)
        movePinTo(d.sel.hi, d.sel.pi, a.x, a.y, undefined, true)
      } else if (d.sel.type === 'hole') {
        const a = alignDrag(x, y, 'hole', { index: d.sel.index }, noSnap)
        setGuides(a.gx !== undefined || a.gy !== undefined ? { x: a.gx, y: a.gy } : null)
        moveHoleTo(d.sel.index, a.x, a.y, true)
      } else if (d.sel.type === 'mount') {
        moveMountTo(d.sel.index, x, y, noSnap)
      } else if (d.sel.type === 'button') {
        const a = alignDrag(x, y, 'button', { index: d.sel.index }, noSnap)
        setGuides(a.gx !== undefined || a.gy !== undefined ? { x: a.gx, y: a.gy } : null)
        moveButtonTo(d.sel.index, a.x, a.y, true)
      } else if (d.sel.type === 'led') {
        moveLedTo(d.sel.index, x, y)
      } else if (d.sel.type === 'connector') {
        moveConnectorTo(d.sel.index, x, y)
      } else if (d.sel.type === 'shape') {
        // Smart-align the shape's CENTRE (the stored x/y is a corner for rects /
        // a reference for polygons), then convert the snapped centre back.
        const s = shapes[d.sel.index]
        const ctr = componentCenter('shape', d.sel.index)
        const offX = ctr && s ? ctr.cx - s.x : 0
        const offY = ctr && s ? ctr.cy - s.y : 0
        const a = alignComponentDrag(x + offX, y + offY, { kind: 'shape', index: d.sel.index }, noSnap)
        setGuides(a.gx !== undefined || a.gy !== undefined ? { x: a.gx, y: a.gy } : null)
        moveShapeTo(d.sel.index, a.cx - offX, a.cy - offY, true)
      } else if (d.sel.type === 'label') {
        const a = alignComponentDrag(x, y, { kind: 'label', index: d.sel.index }, noSnap)
        setGuides(a.gx !== undefined || a.gy !== undefined ? { x: a.gx, y: a.gy } : null)
        moveLabelTo(d.sel.index, a.cx, a.cy, true)
      } else if (d.sel.type === 'image') moveImage(x, y)
    }
  }

  const onPointerUp = (e?: ReactPointerEvent<SVGSVGElement>): void => {
    if (e) {
      touchesRef.current.delete(e.pointerId)
      if (touchesRef.current.size < 2) pinchRef.current = null
    }
    const stroke = eraseRef.current
    if (stroke) {
      eraseRef.current = null
      setEraseTrail(null)
      if (e?.pointerType === 'touch') setEraseAt(null)
      if (e?.type !== 'pointercancel') onEraseStroke?.(stroke)
    }
    const d = dragRef.current
    dragRef.current = null
    setLoupe(null)
    const preview = createPreview
    setCreatePreview(null)
    const strip = stripPreview
    setStripPreview(null)
    setGuides(null) // drop any alignment guides
    if (!d || !interactive) return

    // Servo-header strip → place N headers in a row (N=1 for a plain click).
    if (d.kind === 'servo-strip') {
      addServoHeaders(d.startNX, d.startNY, strip?.n ?? 1)
      return
    }

    // Crop → hand the dragged box to the editor (it clips it to the photo).
    if (d.kind === 'crop') {
      const c = cropBox
      setCropBox(null)
      if (!c) return
      // A click, or a sliver, isn't a crop: say how it works rather than wiping the photo.
      const tooSmall = Math.abs(c.x1 - c.x0) * box.w < 6 || Math.abs(c.y1 - c.y0) * box.h < 6
      if (tooSmall) onNotify?.('Drag a box over the part of the photo you want to keep.')
      else onCropImage?.(c)
      return
    }

    // Marquee → select the pins + components whose centre is inside the box.
    if (d.kind === 'marquee') {
      const m = marquee
      setMarquee(null)
      if (m) {
        const minX = Math.min(m.x0, m.x1)
        const maxX = Math.max(m.x0, m.x1)
        const minY = Math.min(m.y0, m.y1)
        const maxY = Math.max(m.y0, m.y1)
        const within = (x: number, y: number): boolean => x >= minX && x <= maxX && y >= minY && y <= maxY
        // A layer contributes to the marquee only when it's both visible AND
        // unlocked (matching every other hit-test path; a hidden layer's items
        // shouldn't be rubber-band-selectable).
        const pinsPickable = visible.pins && !locked.pins
        const compsPickable = visible.components && !locked.components
        const inside = pinsPickable
          ? pins.filter((p) => within(p.x, p.y)).map((p) => ({ hi: p.hi, pi: p.pi }))
          : []
        const insideComps: { type: GroupComponentKind; index: number }[] = []
        if (compsPickable) {
          shapes.forEach((_, i) => {
            const c = componentCenter('shape', i)
            if (c && within(c.cx, c.cy)) insideComps.push({ type: 'shape', index: i })
          })
          labels.forEach((_, i) => {
            const c = componentCenter('label', i)
            if (c && within(c.cx, c.cy)) insideComps.push({ type: 'label', index: i })
          })
        }
        // Expand any gathered member to its WHOLE group tree, so a marquee that
        // touches part of a group selects the whole group, not the loose items
        // inside it (recursive through nesting). Locked layers still contribute
        // nothing.
        const roots = new Set<string>()
        const noteRoot = (g: string | undefined): void => {
          if (g) roots.add(groupRootId(part.groups, g))
        }
        inside.forEach((s) => noteRoot(part.headers[s.hi]?.pins[s.pi]?.group))
        insideComps.forEach((c) =>
          noteRoot(c.type === 'shape' ? shapes[c.index]?.group : labels[c.index]?.group)
        )
        if (roots.size) {
          const ids = new Set<string>()
          roots.forEach((r) => groupTreeIds(part.groups, r).forEach((id) => ids.add(id)))
          const havePins = new Set(inside.map((s) => `${s.hi}:${s.pi}`))
          const haveComps = new Set(insideComps.map((c) => `${c.type}:${c.index}`))
          for (const mem of groupMembers(part, ids)) {
            if (mem.kind === 'pin' && pinsPickable) {
              const k = `${mem.hi}:${mem.pi}`
              if (!havePins.has(k)) {
                havePins.add(k)
                inside.push({ hi: mem.hi, pi: mem.pi })
              }
            } else if (mem.kind !== 'pin' && compsPickable) {
              const k = `${mem.kind}:${mem.index}`
              if (!haveComps.has(k)) {
                haveComps.add(k)
                insideComps.push({ type: mem.kind, index: mem.index })
              }
            }
          }
        }
        setSelectedPins(inside)
        setSelComponents(insideComps)
        if (inside.length || insideComps.length) onSelect?.(null)
      }
      return
    }

    // Commit the ghost-array "drag to create" gesture.
    if (d.kind === 'create-array' && d.anchor && preview && preview.n > 0) {
      const positions: { x: number; y: number }[] = []
      for (let k = 1; k <= preview.n; k++) {
        const x = preview.axis === 'x' ? d.anchor.x + preview.dir * k * stepNX : d.anchor.x
        const y = preview.axis === 'y' ? d.anchor.y + preview.dir * k * stepNY : d.anchor.y
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) positions.push({ x, y })
      }
      addPinsArray(positions)
      return
    }
    if (d.moved) return
    // A no-move modifier-click toggles the pin's alignment-selection membership.
    if (d.kind === 'move-obj' && d.toggleSel && d.sel?.type === 'pin') {
      toggleSelectedPin(d.sel.hi, d.sel.pi)
      onSelect?.(null)
      return
    }
    // …same for a shape / label (component multi-select).
    if (d.kind === 'move-obj' && d.toggleSel && (d.sel?.type === 'shape' || d.sel?.type === 'label')) {
      toggleSelectedComponent(d.sel.type, d.sel.index)
      onSelect?.(null)
      return
    }
    // A no-move click on a pin (while another was the anchor) re-anchors to it.
    if (d.kind === 'move-obj' && d.anchor && d.sel?.type === 'pin') {
      onSelect?.(d.sel)
      return
    }
    // A click (no drag) on a polygon vertex deletes it.
    if (d.kind === 'move-vertex' && d.sel?.type === 'vertex') deleteVertex(d.sel.index)
    else if (d.kind === 'move-shape-vertex' && d.sel?.type === 'shape-vertex') deleteShapeVertex(d.sel.index, d.sel.vi)
  }

  // Double-click a shape → edit its caption inline (an overlay textarea).
  const onDoubleClick = (e: { clientX: number; clientY: number }): void => {
    if (!interactive || locked.components) return
    const { nx, ny } = toNorm(e)
    const hit = hitTest(nx, ny)
    if (hit?.type === 'shape') {
      onSelect?.(hit)
      setEditLabelIdx(hit.index)
    }
  }

  /** Container-pixel rect for the inline caption editor over a shape. */
  const labelEditRect = (idx: number): { left: number; top: number; width: number; height: number } | null => {
    const s = shapes[idx]
    const svg = svgRef.current
    if (!s || !svg) return null
    const ctm = svg.getScreenCTM()
    if (!ctm) return null
    // Normalised bounding box of the shape.
    let bx = s.x
    let by = s.y
    let bw = s.w ?? 0.2
    let bh = s.h ?? 0.15
    if (s.kind === 'circle') {
      const r = s.r ?? 0.08
      bx = s.x - r
      by = s.y - (r * box.w) / box.h
      bw = 2 * r
      bh = 2 * ((r * box.w) / box.h)
    } else if (s.kind === 'polygon' && s.points?.length) {
      const xs = s.points.map((p) => p.x)
      const ys = s.points.map((p) => p.y)
      bx = Math.min(...xs)
      by = Math.min(...ys)
      bw = Math.max(...xs) - bx
      bh = Math.max(...ys) - by
    }
    const base = (svg.closest('.pcv__wrap') as HTMLElement | null) ?? svg
    const rect = base.getBoundingClientRect()
    const toPx = (nx: number, ny: number): { x: number; y: number } => {
      const pt = svg.createSVGPoint()
      pt.x = view.tx + px(nx) * view.scale
      pt.y = view.ty + py(ny) * view.scale
      const p = pt.matrixTransform(ctm)
      return { x: p.x - rect.left, y: p.y - rect.top }
    }
    const tl = toPx(bx, by)
    const br = toPx(bx + bw, by + bh)
    return {
      left: tl.x,
      top: tl.y,
      width: Math.max(48, br.x - tl.x),
      height: Math.max(24, br.y - tl.y)
    }
  }

  /** A screen point in the SVG's own (viewBox) coordinates. */
  const toLocal = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM()
    if (!svg || !ctm) return null
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    return pt.matrixTransform(ctm.inverse())
  }
  /** Zoom to `scale`, keeping the board point under `at` (viewBox coords) still. */
  const zoomAbout = (
    v: { tx: number; ty: number; scale: number },
    nextScale: number,
    at: { x: number; y: number }
  ): { tx: number; ty: number; scale: number } => {
    const scale = clampZoom(nextScale)
    const wx = (at.x - v.tx) / v.scale
    const wy = (at.y - v.ty) / v.scale
    return { scale, tx: at.x - wx * scale, ty: at.y - wy * scale }
  }

  // Wheel / trackpad. A native, non-passive listener: React's onWheel is passive,
  // so Ctrl+wheel (and a trackpad pinch, which the OS reports as Ctrl+wheel)
  // would ALSO zoom the whole page around the canvas.
  const wheelRef = useRef<(e: globalThis.WheelEvent) => void>(() => {})
  wheelRef.current = (e) => {
    if (!viewable) return
    stopGlide()
    if (!e.ctrlKey && !e.metaKey) {
      // A plain two-finger drag / wheel scroll PANS the canvas, like the pan tool.
      // On a read-only page it only does that once you've zoomed in, so scrolling
      // past the board at its normal size still scrolls the page.
      if (!interactive && !zoomed) return
      e.preventDefault()
      const s = viewBoxScale()
      setView((v) => ({ ...v, tx: v.tx - e.deltaX / s, ty: v.ty - e.deltaY / s }))
      return
    }
    e.preventDefault()
    const at = toLocal(e.clientX, e.clientY)
    // Trackpad pinches send many small deltas; a mouse wheel sends big notches.
    const factor = Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) * 0.004)
    setView((v) => (at ? zoomAbout(v, v.scale * factor, at) : { ...v, scale: clampZoom(v.scale * factor) }))
  }
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const handler = (e: globalThis.WheelEvent): void => wheelRef.current(e)
    svg.addEventListener('wheel', handler, { passive: false })
    return () => svg.removeEventListener('wheel', handler)
  }, [])

  // Reader gestures on a read-only, zoomable view: drag to pan (a finger only once
  // zoomed in), two fingers to pinch.
  const touchesRef = useRef(new Map<number, { x: number; y: number }>())
  const pinchRef = useRef<{ dist: number; mid: { x: number; y: number }; view: { tx: number; ty: number; scale: number } } | null>(null)
  const touchPair = (): { dist: number; midX: number; midY: number } | null => {
    const pts = [...touchesRef.current.values()]
    if (pts.length < 2) return null
    const [a, b] = pts
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2 }
  }
  const readerPointerDown = (e: ReactPointerEvent<SVGSVGElement>): void => {
    stopGlide()
    if (e.pointerType === 'touch') {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const pair = touchPair()
      if (pair) {
        const mid = toLocal(pair.midX, pair.midY)
        dragRef.current = null
        pinchRef.current = mid && pair.dist > 0 ? { dist: pair.dist, mid, view } : null
        ;(e.target as Element).setPointerCapture?.(e.pointerId)
        return
      }
      if (!zoomed) return // one finger on an unzoomed board: just read the pins
    } else if (e.button !== 0) return
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    dragRef.current = { kind: 'pan', sel: null, startNX: 0, startNY: 0, ox: 0, oy: 0, panX: e.clientX, panY: e.clientY, panTX: view.tx, panTY: view.ty }
  }
  /** True when the move was a reader gesture (and has been handled). */
  const readerPointerMove = (e: ReactPointerEvent<SVGSVGElement>): boolean => {
    if (e.pointerType === 'touch' && touchesRef.current.has(e.pointerId)) {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const p = pinchRef.current
      const pair = touchPair()
      if (p && pair) {
        const mid = toLocal(pair.midX, pair.midY) ?? p.mid
        const z = zoomAbout(p.view, p.view.scale * (pair.dist / p.dist), p.mid)
        // …and follow the fingers' midpoint as it moves (two-finger pan).
        setView({ ...z, tx: z.tx + mid.x - p.mid.x, ty: z.ty + mid.y - p.mid.y })
        return true
      }
    }
    return false
  }

  /** Zoom by a factor about the canvas centre (the zoom buttons). */
  const zoomBy = (factor: number): void => {
    const v = viewRef.current
    const scale = clampZoom(v.scale * factor)
    const cx = VIEW_W / 2
    const cy = VIEW_H / 2
    const wx = (cx - v.tx) / v.scale
    const wy = (cy - v.ty) / v.scale
    animateView({ scale, tx: cx - wx * scale, ty: cy - wy * scale })
  }

  // --- board outline path ---------------------------------------------------
  const usePolygon = part.shape?.kind === 'polygon' && (part.polygon?.length ?? 0) >= 3
  // Honour an explicit 0 (square corners); only fall back when truly unset.
  // mm wins over the fraction when the part knows its size (#739).
  const cornerFrac = cornerRadiusFraction(part.shape, part.dimensions)
  const cornerR = cornerFrac != null ? cornerFrac * Math.min(box.w, box.h) : 8
  const polyPoints = (part.polygon ?? []).map((p) => `${px(p.x)},${py(p.y)}`).join(' ')

  /** The board outline as a shape element, with the given paint props. */
  const shapeEl = (props: Record<string, unknown>): JSX.Element =>
    usePolygon ? (
      <polygon points={polyPoints} {...props} />
    ) : (
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={cornerR} {...props} />
    )

  const cutHoles = visible.holes && holes.length > 0
  // Pin/castellation through-holes to cut through the PCB + image + copper (#171).
  const pinHoleList = visible.pins
    ? pins.flatMap((rp) => pinThroughHoles(pinShapeOf(rp.pin), px(rp.x), py(rp.y), 12 * pinScale, rp.x, rp.pin.rotation))
    : []
  const hasCuts = cutHoles || pinHoleList.length > 0

  // The pin-pitch grid (visible lines at the current `spacing`, default 2.54mm).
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

  // Millimetre rulers along the left and bottom edges of the board, like the
  // edges of a drawing board: they make a wrong board size obvious at a glance,
  // and everything drawn to scale (sockets, pin pitch) depends on that size.
  // Sizes are divided by the zoom so the ruler stays the same size on screen.
  let rulers: JSX.Element | null = null
  if (interactive && showRulers && part.dimensions && part.dimensions.width > 0 && part.dimensions.height > 0) {
    const k = 1 / (view.scale * viewBoxScale())
    const gap = 5 * k
    const band = 16 * k
    const font = 10.5 * k
    const wMm = part.dimensions.width
    const hMm = part.dimensions.height
    const xs = rulerTicks(wMm, box.w / wMm / k)
    const ys = rulerTicks(hMm, box.h / hMm / k)
    // The rulers sit on the left and bottom edges unless that edge is busier with
    // pin and socket labels than the one opposite, in which case they move across
    // so the numbers and the labels don't sit on top of each other.
    const busy = { left: 0, right: 0, top: 0, bottom: 0 }
    const nearest = (x: number, y: number): keyof typeof busy => {
      const d: [keyof typeof busy, number][] = [['left', x], ['right', 1 - x], ['top', y], ['bottom', 1 - y]]
      return d.reduce((a, b) => (b[1] < a[1] ? b : a))[0]
    }
    for (const rp of pins) {
      const f = padOnFace(rp.pin, rp.x)
      if (f.show && shown(rp.pin)) busy[nearest(f.x, rp.y)]++
    }
    for (const c of connectors) if (faces(c) && shown(c)) busy[nearest(c.x, c.y)]++
    const atTop = busy.bottom > busy.top
    const atRight = busy.left > busy.right
    const hy = atTop ? box.y - gap - band : box.y + box.h + gap // top of the horizontal band
    const hEdge = atTop ? hy + band : hy // the side of it that faces the board
    const hDir = atTop ? -1 : 1
    const hText = atTop ? hy + font : hy + band - 2.5 * k
    const vx = atRight ? box.x + box.w + gap : box.x - gap - band // left of the vertical band
    const vEdge = atRight ? vx : vx + band
    const vDir = atRight ? 1 : -1
    const vText = atRight ? vx + band - font : vx + 2.5 * k // top of the rotated text
    const endGap = 58 * k // a number this close to the end would touch the total
    rulers = (
      <g className="pcv__ruler" aria-hidden="true" style={{ pointerEvents: 'none' }}>
        <rect className="pcv__ruler-band" x={box.x} y={hy} width={box.w} height={band} rx={2 * k} />
        <rect className="pcv__ruler-band" x={vx} y={box.y} width={band} height={box.h} rx={2 * k} />
        {xs.map((t) => {
          const x = box.x + (t.mm / wMm) * box.w
          return (
            <g key={`rx${t.mm}`}>
              <line
                className="pcv__ruler-tick"
                x1={x}
                y1={hEdge}
                x2={x}
                y2={hEdge + hDir * (t.major ? 6 : 3) * k}
                strokeWidth={k}
              />
              {t.major && t.mm > 0 && box.x + box.w - x > endGap && (
                <text className="pcv__ruler-num" x={x} y={hText} fontSize={font} textAnchor="middle">
                  {t.mm}
                </text>
              )}
            </g>
          )
        })}
        {ys.map((t) => {
          const y = box.y + (t.mm / hMm) * box.h
          return (
            <g key={`ry${t.mm}`}>
              <line
                className="pcv__ruler-tick"
                x1={vEdge}
                y1={y}
                x2={vEdge + vDir * (t.major ? 6 : 3) * k}
                y2={y}
                strokeWidth={k}
              />
              {t.major && t.mm > 0 && box.y + box.h - y > endGap && (
                <text
                  className="pcv__ruler-num"
                  x={vText}
                  y={y}
                  fontSize={font}
                  textAnchor="middle"
                  transform={`rotate(-90 ${vText} ${y})`}
                  dominantBaseline="hanging"
                >
                  {t.mm}
                </text>
              )}
            </g>
          )
        })}
        <text className="pcv__ruler-total" x={box.x + box.w} y={hText} fontSize={font} textAnchor="end">
          {rulerLength(wMm)}
        </text>
        <text
          className="pcv__ruler-total"
          x={vText}
          y={box.y + box.h}
          fontSize={font}
          textAnchor="start"
          transform={`rotate(-90 ${vText} ${box.y + box.h})`}
          dominantBaseline="hanging"
        >
          {rulerLength(hMm)}
        </text>
      </g>
    )
  }

  // --- mini-toolbar icons (shared across the shape/label/pin/hole toolbars) ---
  const dupIcon = (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x={5.5} y={5.5} width={7.5} height={8} rx={1.2} fill="none" stroke="currentColor" strokeWidth={1.3} />
      <path d="M3 10.5V3.2A1.2 1.2 0 0 1 4.2 2H10" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" />
    </svg>
  )
  const delIcon = (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3.5 4.5h9M6.5 4.5V3.2A1 1 0 0 1 7.5 2.2h1a1 1 0 0 1 1 1V4.5" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" />
      <path d="M4.5 4.5 5 13a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.5-8.5" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
  // Copy style = a brush (picks up a style); paste = a brush dabbing onto a bar.
  const copyStyleIcon = (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M10.6 2.4 13.6 5.4 7.5 11.5 4.5 8.5z" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" />
      <path d="M4.5 8.5 2.6 13.4 7.5 11.5" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" />
    </svg>
  )
  const pasteStyleIcon = (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M10.6 1.9 14.1 5.4 9 10.5 5.5 7z" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round" />
      <path d="M2.5 13.5h7" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
    </svg>
  )
  // Diameter (⌀): a circle with its diameter chord.
  const diaIcon = (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx={8} cy={8} r={5} fill="none" stroke="currentColor" strokeWidth={1.3} />
      <path d="M4.5 11.5 11.5 4.5" stroke="currentColor" strokeWidth={1.1} />
    </svg>
  )
  // Rotate 90°: a circular arrow (shared by the component + pin toolbars).
  const rotateIcon = (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M12.5 6.5A5 5 0 1 0 13 9" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" />
      <path d="M12.8 3v3.6H9.2" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )

  /** The "Copy style" + "Paste style" buttons for a mini-toolbar. Paste is
   *  disabled unless the clipboard holds a style of the SAME `kind`. */
  const styleClipButtons = (sel: CanvasSelection, kind: PartStyleClipboard['kind']): JSX.Element => (
    <>
      <button type="button" className="pcv__ctb-btn" title="Copy style" aria-label="Copy style" onClick={() => copyStyleFrom(sel)}>
        {copyStyleIcon}
      </button>
      <button
        type="button"
        className="pcv__ctb-btn"
        title="Paste style"
        aria-label="Paste style"
        disabled={!styleClip || styleClip.kind !== kind}
        onClick={() => pasteStyleTo(sel)}
      >
        {pasteStyleIcon}
      </button>
    </>
  )

  const svg = (
    <svg
      ref={svgRef}
      className={`pcv__svg${interactive ? ' pcv__svg--interactive' : ''}${zoomable && !interactive ? ' pcv__svg--zoomable' : ''}${zoomed ? ' is-zoomed' : ''} pcv__tool-${tool}`}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      width="100%"
      height="100%"
      role="img"
      aria-label={`Board view of ${part.name}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        if (hoverMount) setHoverMount(null)
        if (eraseAt && !eraseRef.current) setEraseAt(null)
      }}
      onDoubleClick={onDoubleClick}
    >
      <defs>
        {/* Clip the image to the board outline (image sits ON the PCB). */}
        <clipPath id={clipId}>{shapeEl({})}</clipPath>
        {/* Punch mounting holes + pin/castellation through-holes through the PCB +
            image (and the copper pads). The white field is a generous rect — not
            the board outline — so masking a castellation pad that straddles the
            edge doesn't clip its outer half (#171). */}
        {hasCuts && (
          <mask id={maskId}>
            <rect x={box.x - 40} y={box.y - 40} width={box.w + 80} height={box.h + 80} fill="white" />
            {cutHoles &&
              holes.map((h, i) =>
                shown(h) ? (
                  <circle key={`mh${i}`} cx={px(mx(h.x))} cy={py(h.y)} r={holeR(h.diameter)} fill="black" />
                ) : null
              )}
            {pinHoleList.map((h, i) => (
              <circle key={`ph${i}`} cx={h.cx} cy={h.cy} r={h.r} fill="black" />
            ))}
          </mask>
        )}
      </defs>

      <g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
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

        {rulers}

        {/* The pin-pitch grid, on top of the image so you can align to it. */}
        {showGrid && (
          <g aria-hidden="true" clipPath={`url(#${clipId})`} style={{ pointerEvents: 'none' }}>
            {gridLines}
          </g>
        )}

        {/* Layer 2: hole selection ring only — a hole is a bare cutout (the mask
            punches it out); a ring shows ONLY when it's selected, so it stays
            grabbable in the editor without a border in normal use. */}
        {visible.holes &&
          holes.map((h, i) =>
            shown(h) && isSel({ type: 'hole', index: i }) ? (
              <circle key={`h${i}`} cx={px(mx(h.x))} cy={py(h.y)} r={holeR(h.diameter)} fill="none" stroke="#fff" strokeWidth={3} />
            ) : null
          )}

        {/* Carrier mounts (#166): the footprint BLOCK — a dashed-green outline around
            its imprinted pins (which draw as normal locked pins below) + its label.
            Selected → solid, tinted fill. A pin-less mount falls back to a marker. */}
        {visible.mounts &&
          mounts.map((m, i) => {
          const bb = mountBoxN(m.id)
          const sel = isSel({ type: 'mount', index: i })
          const x0 = bb ? px(bb.x0) : px(m.x) - 20
          const y0 = bb ? py(bb.y0) : py(m.y) - 20
          const x1 = bb ? px(bb.x1) : px(m.x) + 20
          const y1 = bb ? py(bb.y1) : py(m.y) + 20
          return (
            <g key={`mnt${i}`} style={{ pointerEvents: 'none' }}>
              <rect
                x={x0}
                y={y0}
                width={x1 - x0}
                height={y1 - y0}
                rx={8}
                fill={sel ? '#3ec46d' : 'none'}
                fillOpacity={sel ? 0.1 : 0}
                stroke="#3ec46d"
                strokeWidth={sel ? 2.5 : 1.5}
                strokeDasharray={sel ? undefined : '7 5'}
                opacity={sel ? 0.95 : 0.6}
              />
              <text
                x={(x0 + x1) / 2}
                y={y0 - 6}
                textAnchor="middle"
                fontSize={12}
                fontWeight={700}
                fill="#146c3f"
                stroke="#ffffff"
                strokeWidth={3.5}
                style={{ paintOrder: 'stroke' }}
              >
                {m.label || m.footprint || m.id}
              </text>
              {/* Hover / select the footprint → reveal its pin names, so the board's
                  orientation (which pad is D0 / 5V / GND…) is legible. Labels sit just
                  outside the block, following its layout: pins in vertical COLUMNS get
                  labels left/right; pins in horizontal ROWS get them above/below — so a
                  rotated footprint keeps its labels off the pads, not on top of them. */}
              {(hoverMount === m.id || sel) &&
                (() => {
                  const dp = (part.headers ?? [])
                    .flatMap((h) => h.pins)
                    .filter((pp) => pp.derived === m.id && pp.x !== undefined && pp.y !== undefined)
                  // Distinct grid levels per axis IN PIXELS (aspect-correct, so it
                  // matches what's on screen): more columns than rows ⇒ the block reads
                  // as horizontal rows. 6px separates adjacent pads without splitting one.
                  const levels = (vals: number[]): number => {
                    let n = 0
                    let prev = -Infinity
                    for (const v of [...vals].sort((a, b) => a - b)) {
                      if (v - prev > 6) n++
                      prev = v
                    }
                    return n
                  }
                  const horizontal = levels(dp.map((pp) => px(pp.x!))) > levels(dp.map((pp) => py(pp.y!)))
                  const cxp = px(m.x)
                  const cyp = py(m.y)
                  return dp.map((pp, pi) => {
                    const gx = px(pp.x!)
                    const gy = py(pp.y!)
                    const common = {
                      fontSize: 9,
                      fontWeight: 700,
                      fill: '#0b3a22',
                      stroke: '#ffffff',
                      strokeWidth: 2.4,
                      style: { paintOrder: 'stroke' as const }
                    }
                    if (horizontal) {
                      const above = gy <= cyp
                      return (
                        <text key={`ml${i}-${pi}`} {...common} x={gx} y={gy + (above ? -7 : 14)} textAnchor="middle">
                          {pp.name}
                        </text>
                      )
                    }
                    const onLeft = gx <= cxp
                    return (
                      <text
                        key={`ml${i}-${pi}`}
                        {...common}
                        x={gx + (onLeft ? -7 : 7)}
                        y={gy + 3}
                        textAnchor={onLeft ? 'end' : 'start'}
                      >
                        {pp.name}
                      </text>
                    )
                  })
                })()}
            </g>
          )
        })}

        {/* Housed-group shells (#678) — behind the pins, so a QWIIC/Grove/JST/
            terminal's pads sit inside their housing. A servo header draws none:
            its pins ARE the connector. */}
        {visible.components &&
          housedGroupConnectors(part).map(({ gid, conn }) =>
            housingDrawsShell(conn.kind) ? (
              <g
                key={`hg${gid}`}
                transform={conn.rotation ? `rotate(${conn.rotation} ${px(conn.x)} ${py(conn.y)})` : undefined}
                style={{ pointerEvents: 'none' }}
              >
                {connectorGlyph(px(conn.x), py(conn.y), conn, false, connPxPerMm, true)}
              </g>
            ) : null
          )}

        {visible.pins && innerZone && (
          <InnerRowShade
            bands={innerHeaderBands(
              innerRow.flatMap((edge, i) => {
                if (!edge) return []
                const f = padOnFace(pins[i].pin, pins[i].x)
                return f.show ? [{ edge, x: px(f.x), y: py(pins[i].y), name: pins[i].pin.label || pins[i].pin.name }] : []
              }),
              box
            )}
            zoneKey={innerZone}
            uid={uid}
          />
        )}
        {/* Layer 3: pins (square / round / castellated / header) */}
        {visible.pins &&
          pins.map((rp: ResolvedPin, i) => {
            const face = padOnFace(rp.pin, rp.x)
            if (!shown(rp.pin) || !face.show) return null
            // Seen from the far side, a through pad is mirrored — so its FACING
            // mirrors too (#688). Without this a castellation kept its half-hole
            // on the original edge and pointed back into the board.
            rp =
              face.x === rp.x
                ? rp
                : { ...rp, x: face.x, pin: { ...rp.pin, rotation: mirrorRotationX(rp.pin.rotation) } }
            const fill = PAD_FILL[rp.pin.type] ?? PAD_FILL.other
            // A selected group shows a single outline (below) instead of ringing
            // each member — so suppress the per-pin ring when a group is selected.
            const sel =
              !selectedGroupId &&
              (isSel({ type: 'pin', hi: rp.hi, pi: rp.pi }) ||
                (!!selPinGroup && rp.pin.group === selPinGroup) ||
                selectedPins.some((s) => s.hi === rp.hi && s.pi === rp.pi))
            const shape = pinShapeOf(rp.pin)
            // Pad shrinks with the pitch so dense boards don't overlap (#…), EXCEPT
            // octagonal servo/DuPont header pads, which draw at a fixed physical
            // 2.4mm — big and close like the real thing.
            const size =
              shape === 'octagonal' && connPxPerMm > 0 ? 2.4 * connPxPerMm : 12 * pinScale
            const cx = px(rp.x)
            const cy = py(rp.y)
            const stroke = sel ? '#fff' : '#0008'
            const sw = sel ? 3 : 1
            const pinLabel = rp.pin.label || rp.pin.name
            // Show the GP## GPIO next to the pin when the silk label differs from
            // it (so the actual GPIO is always visible in the editor).
            const gpioVar =
              // A label that already names it ("GPIO23", "GPIO8 (CE0)") doesn't
              // need it twice — "GPIO23GP23" just made the label harder to read.
              rp.pin.type === 'io' && rp.pin.gpio != null && !new RegExp(`^GP(IO)?${rp.pin.gpio}\\b`, 'i').test(pinLabel)
                ? `GP${rp.pin.gpio}`
                : undefined
            let pad: JSX.Element
            if (shape === 'round') {
              pad = <circle cx={cx} cy={cy} r={size / 2} fill={fill} stroke={stroke} strokeWidth={sw} />
            } else if (shape === 'castellated') {
              pad = castellatedPad(cx, cy, size, rp.x, rp.pin.type === 'gnd', stroke, sw, rp.pin.rotation)
            } else if (shape === 'header') {
              // A through-hole header pad: copper annular ring with the drill hole.
              pad = (
                <>
                  <circle cx={cx} cy={cy} r={size / 2} fill="#c79a4e" stroke={stroke} strokeWidth={sw} />
                  <circle cx={cx} cy={cy} r={Math.max(0.8, size / 2 - 3.5 * pinScale)} fill="var(--bc-mat, #0c0f12)" />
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
              // Surface-mount: solid copper, no drill. Slightly taller than wide so
              // it reads as a pad rather than a square through-hole one.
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
                  <circle cx={cx} cy={cy} r={2.3 * pinScale} fill="var(--bc-mat, #0c0f12)" />
                </>
              )
            }
            const lo = rp.pin.labelOffset
            const dragTf = lo ? `translate(${lo.x * box.w} ${lo.y * box.h})` : undefined
            // Shrink the number-box + label when THIS edge's labels are tight —
            // pivoted at the BOARD EDGE the annotation is anchored to (via
            // boxedPinLabel), NOT the pin. A pin set in from the edge (e.g. the Servo
            // 2040's headers at y≈0.17) keeps its label out in the margin instead of
            // being dragged inward over the image. Any hand-placed drag offset stays
            // unscaled (#…).
            const innerEdge = innerRow[i]
            const inward = innerEdge ? OPPOSITE_EDGE[innerEdge] : null
            const lbox = inward ? innerLabelBox(box, inward, cx, cy, size * 0.9) : box
            const bdir = inward ?? pinOutwardDir(rp.pin.rotation, rp.x, rp.y)
            const labelScale = labelScales[innerEdge ?? bdir]
            const epx = bdir === 'left' ? lbox.x : bdir === 'right' ? lbox.x + lbox.w : cx
            const epy = bdir === 'top' ? lbox.y : bdir === 'bottom' ? lbox.y + lbox.h : cy
            const scaleTf = labelScale !== 1 ? `translate(${epx} ${epy}) scale(${labelScale}) translate(${-epx} ${-epy})` : undefined
            const labelTf = [scaleTf, dragTf].filter(Boolean).join(' ') || undefined
            const labelDraggable = interactive && !locked.pins
            return (
              <g key={`p${i}`} data-inner-zone={innerZone && (innerEdge || innerPartner.has(i)) ? innerZone : undefined}>
                {/* Mask the pad (not its label) so the through-hole shows the real
                    background, not a painted dot (#171). */}
                {hasCuts ? <g mask={`url(#${maskId})`}>{pad}</g> : pad}
                {/* The focused pad, ringed (#934). Drawn OVER the pad and under
                    the hit area so the ring never eats its own pointer events. */}
                {onHoverPin && hoverPin === i && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={size * 0.95}
                    className="pcv__pin-focus"
                    fill="none"
                    pointerEvents="none"
                  />
                )}
                {/* The hit target. Generous on purpose — a 2.54 mm pad drawn small
                    enough to fit a 40-pin board on screen is a hard thing to land
                    a pointer on, and this is a READING gesture, not a precise one.
                    Touch gets no leave event, so it is left to the next enter. */}
                {onHoverPin && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={Math.max(size * 1.15, 5)}
                    fill="transparent"
                    onPointerEnter={() => onHoverPin(i)}
                    onPointerLeave={(e) => e.pointerType !== 'touch' && onHoverPin(null)}
                  />
                )}
                {/* The pin's label annotation (number box + label + chips) — a single
                    group so it can be DRAGGED to a hand-placed spot (#…), stored as
                    `labelOffset` and applied here as a translate. `labelHidden` pins
                    (a servo header's V+/GND rows) draw the pad only — no annotation. */}
                {!pinLabelHidden(part, rp.pin) && (
                <g
                  transform={labelTf}
                  data-inner-show={innerZone && innerEdge ? innerZone : undefined}
                  className={labelDraggable ? 'pcv__pinlabel--drag' : undefined}
                  onPointerDown={labelDraggable ? (e) => startLabelDrag(e, rp) : undefined}
                >
                  {/* Boxed annotation: a grey board-pin-number box at the edge then
                      the label — the same style as the breadboard / mini board view. */}
                  {boxedPinLabel(
                    lbox,
                    cx,
                    cy,
                    bdir,
                    String(rp.pin.number ?? rp.pin.gpio ?? ''),
                    pinLabel,
                    gpioVar,
                    'currentColor'
                  )}
                  {/* Persistent capability chips next to the label (#…): PWM, ADC,
                      SPI, I2C, UART, in that order — refined to the pin's signal
                      (SDA/SCL, SCK, …) — clearing past the GP## label. */}
                  {capabilityChips(
                    lbox,
                    cx,
                    cy,
                    bdir,
                    pinLabel,
                    rp.pin.capabilities,
                    rp.pin.signals,
                    gpioVar,
                    rp.pin.buses
                  )}
                </g>
                )}
              </g>
            )
          })}

        {/* Ghost pin array (#…): a faint 2.54mm grid centred on the selected pin —
            shown only WHILE Ctrl/Cmd is held (grid mode), so a plain drag just
            moves the pin. A drag from the anchor then lays a row/column. */}
        {interactive && selPin && gridKey && visible.pins && !locked.pins && (
          <g className="pcv__ghosts" aria-hidden="true" style={{ pointerEvents: 'none' }}>
            {([1, 2, 3, 4] as const).flatMap((k) => {
              const opacity = 0.34 * (1 - (k - 1) * 0.2) // fades out further from centre
              const spots = [
                { x: selPin.x + k * stepNX, y: selPin.y },
                { x: selPin.x - k * stepNX, y: selPin.y },
                { x: selPin.x, y: selPin.y + k * stepNY },
                { x: selPin.x, y: selPin.y - k * stepNY }
              ]
              return spots
                .filter((s) => s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1)
                .map((s, j) => (
                  <circle key={`g${k}-${j}`} cx={px(s.x)} cy={py(s.y)} r={5} fill="#d6a531" opacity={opacity} />
                ))
            })}
          </g>
        )}

        {/* Live preview of a servo-header STRIP being dragged out: a faint S/V/G
            column per header + a count badge. */}
        {interactive && stripPreview && (
          <g className="pcv__strip-preview" aria-hidden="true" style={{ pointerEvents: 'none' }}>
            {Array.from({ length: stripPreview.n }, (_, k) => {
              const x = clamp01(stripPreview.x + k * stepNX)
              const r = connPxPerMm > 0 ? 1.2 * connPxPerMm : 5
              return [0, 1, 2].map((row) => {
                const y = clamp01(stripPreview.y + row * stepNY)
                return (
                  <circle
                    key={`sp${k}-${row}`}
                    cx={px(x)}
                    cy={py(y)}
                    r={r}
                    fill={row === 0 ? '#d6a531' : row === 1 ? '#c0392b' : '#3a3f44'}
                    stroke="#fff"
                    strokeWidth={0.8}
                    opacity={0.7}
                  />
                )
              })
            })}
            <text
              x={px(clamp01(stripPreview.x + (stripPreview.n - 1) * stepNX)) + 10}
              y={py(stripPreview.y) - 6}
              className="pcv__strip-count"
              fill="#fff"
              fontSize={11}
              fontWeight={700}
            >
              ×{stripPreview.n}
            </text>
          </g>
        )}

        {/* Live preview of the pins a "drag from the selected pin" will create. */}
        {interactive && selPin && createPreview && (
          <g className="pcv__create-preview" aria-hidden="true" style={{ pointerEvents: 'none' }}>
            {Array.from({ length: createPreview.n }, (_, i) => i + 1).map((k) => {
              const x = createPreview.axis === 'x' ? selPin.x + createPreview.dir * k * stepNX : selPin.x
              const y = createPreview.axis === 'y' ? selPin.y + createPreview.dir * k * stepNY : selPin.y
              if (x < 0 || x > 1 || y < 0 || y > 1) return null
              return <circle key={`cp${k}`} cx={px(x)} cy={py(y)} r={6} fill="#d6a531" stroke="#fff" strokeWidth={1.2} opacity={0.85} />
            })}
          </g>
        )}

        {/* Multi-select: rings on the selected pins + the rubber-band box. */}
        {interactive &&
          selectedPins.length > 0 &&
          selectedResolved().map((s) => (
            <circle key={`sel-${s.hi}-${s.pi}`} cx={px(s.x)} cy={py(s.y)} r={9} className="pcv__sel-ring" />
          ))}
        {/* …and a bbox ring on each multi-selected component. */}
        {interactive &&
          selComponents.map((c) => {
            if (c.type === 'label') {
              const l = labels[c.index]
              if (!l) return null
              return <circle key={`selc-l${c.index}`} cx={px(l.x)} cy={py(l.y)} r={11} className="pcv__sel-ring" />
            }
            const s = shapes[c.index]
            if (!s) return null
            let x: number
            let y: number
            let w: number
            let h: number
            if (s.kind === 'circle') {
              const r = (s.r ?? 0.08) * box.w
              x = px(s.x) - r
              y = py(s.y) - r
              w = r * 2
              h = r * 2
            } else if (s.kind === 'polygon' && s.points?.length) {
              const xs = s.points.map((p) => px(p.x))
              const ys = s.points.map((p) => py(p.y))
              x = Math.min(...xs)
              y = Math.min(...ys)
              w = Math.max(...xs) - x
              h = Math.max(...ys) - y
            } else {
              x = px(s.x)
              y = py(s.y)
              w = (s.w ?? 0.2) * box.w
              h = (s.h ?? 0.15) * box.h
            }
            const rot = s.rotation ?? 0
            const piv = shapeRotationCenterN(s)
            return (
              <rect
                key={`selc-s${c.index}`}
                x={x - 3}
                y={y - 3}
                width={w + 6}
                height={h + 6}
                rx={3}
                className="pcv__sel-ring"
                transform={rot ? `rotate(${rot} ${px(piv.cx)} ${py(piv.cy)})` : undefined}
              />
            )
          })}
        {interactive && cropBox && (
          <g className="pcv__crop" style={{ pointerEvents: 'none' }}>
            {/* Shade what will be cut away, so the kept part reads at a glance. */}
            <path
              className="pcv__crop-shade"
              fillRule="evenodd"
              d={(() => {
                const ox = px(layer.x)
                const oy = py(layer.y)
                const ow = layer.w * box.w
                const oh = layer.h * box.h
                const kx = px(Math.min(cropBox.x0, cropBox.x1))
                const ky = py(Math.min(cropBox.y0, cropBox.y1))
                const kw = Math.abs(cropBox.x1 - cropBox.x0) * box.w
                const kh = Math.abs(cropBox.y1 - cropBox.y0) * box.h
                return `M${ox} ${oy}h${ow}v${oh}h${-ow}z M${kx} ${ky}h${kw}v${kh}h${-kw}z`
              })()}
            />
            <rect
              x={px(Math.min(cropBox.x0, cropBox.x1))}
              y={py(Math.min(cropBox.y0, cropBox.y1))}
              width={Math.abs(cropBox.x1 - cropBox.x0) * box.w}
              height={Math.abs(cropBox.y1 - cropBox.y0) * box.h}
              className="pcv__crop-box"
            />
          </g>
        )}
        {interactive && marquee && (
          <rect
            x={px(Math.min(marquee.x0, marquee.x1))}
            y={py(Math.min(marquee.y0, marquee.y1))}
            width={Math.abs(marquee.x1 - marquee.x0) * box.w}
            height={Math.abs(marquee.y1 - marquee.y0) * box.h}
            className="pcv__marquee"
          />
        )}

        {/* Smart alignment guides (#169): green centre-lines while dragging. */}
        {interactive && guides && (
          <g className="pcv__guides" style={{ pointerEvents: 'none' }}>
            {guides.x !== undefined && (
              <line x1={px(guides.x)} y1={box.y} x2={px(guides.x)} y2={box.y + box.h} className="pcv__guide" />
            )}
            {guides.y !== undefined && (
              <line x1={box.x} y1={py(guides.y)} x2={box.x + box.w} y2={py(guides.y)} className="pcv__guide" />
            )}
          </g>
        )}

        {/* A single outline around the selected group (instead of ringing each
            member). Padded a few px to clear the pads. */}
        {interactive && groupOutline && (
          <rect
            className="pcv__group-outline"
            x={px(groupOutline.minX) - 11}
            y={py(groupOutline.minY) - 11}
            width={px(groupOutline.maxX) - px(groupOutline.minX) + 22}
            height={py(groupOutline.maxY) - py(groupOutline.minY) + 22}
            rx={7}
            style={{ pointerEvents: 'none' }}
          />
        )}

        {/* The item picked in the layers hierarchy. Sits OVER the group outline,
            so selecting a member of a group shows both: the group that a canvas
            click would grab, and which member you actually pointed at. */}
        {interactive && peekPoint && (
          <g className="pcv__peek" style={{ pointerEvents: 'none' }}>
            <circle className="pcv__peek-halo" cx={px(peekPoint.x)} cy={py(peekPoint.y)} r={16} />
            <circle className="pcv__peek-ring" cx={px(peekPoint.x)} cy={py(peekPoint.y)} r={9} />
          </g>
        )}

        {/* Layer 4a: legacy feature chips (read-only; migrated to shapes on edit) */}
        {visible.components &&
          features.map((f, i) => (
            <g key={`f${i}`} style={{ pointerEvents: 'none' }}>
              <rect x={px(f.x)} y={py(f.y)} width={f.w * box.w} height={f.h * box.h} rx={3} fill="#1c2227" stroke="#0006" />
              <text x={px(f.x) + (f.w * box.w) / 2} y={py(f.y) + (f.h * box.h) / 2} className="pcv__feat-label">
                {f.label}
              </text>
            </g>
          ))}

        {/* Layer 4b/4c: shapes + text labels, drawn in one unified z-order so they
            can be stacked (top of the Components list = highest z = drawn last). */}
        {visible.components &&
          orderedItems(part).map((c) => {
            // A hidden item — or anything inside a hidden group — doesn't draw.
            const src =
              c.kind === 'button'
                ? buttons[c.index]
                : c.kind === 'led'
                  ? onboardLeds[c.index]
                  : c.kind === 'connector'
                    ? connectors[c.index]
                    : c.kind === 'label'
                      ? labels[c.index]
                      : shapes[c.index]
            if (src && (!shown(src) || !faces(src))) return null
            if (c.kind === 'button') {
              const i = c.index
              const b = buttons[i]
              const cx = px(b.x)
              const cy = py(b.y)
              return (
                <g key={`btn${i}`}>
                  {partButtonGlyph(cx, cy, PART_BUTTON_SIZE, isSel({ type: 'button', index: i }))}
                </g>
              )
            }
            if (c.kind === 'led') {
              const i = c.index
              const led = onboardLeds[i]
              const cx = px(led.x)
              const cy = py(led.y)
              const sel = isSel({ type: 'led', index: i })
              return (
                <g key={`led${i}`}>
                  {onboardLedGlyph(cx, cy, led, sel, connPxPerMm)}
                </g>
              )
            }
            if (c.kind === 'connector') {
              const i = c.index
              const conn = connectors[i]
              const cx = px(conn.x)
              const cy = py(conn.y)
              const sel = isSel({ type: 'connector', index: i })
              return (
                <g key={`conn${i}`}>
                  {/* Only the HOUSING turns. Contact labels are rendered outside
                      this transform, through the shared pin-label path, at
                      positions that already account for the rotation (#672). */}
                  {!guided && connectorContactLabels(part, conn, box, `c${i}`, labelLayout.contacts[i])}
                  <g transform={conn.rotation ? `rotate(${conn.rotation} ${cx} ${cy})` : undefined}>
                  {connectorGlyph(cx, cy, conn, sel, connPxPerMm)}
                  </g>
                </g>
              )
            }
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
                    transform: l.rotation ? `rotate(${l.rotation} ${px(l.x)} ${py(l.y)})` : undefined
                  })}
                </g>
              )
            }
            const i = c.index
            const s = shapes[i]
            // Suppressed while a group is selected — the group outline stands in.
            const sel = !selectedGroupId && (isSel({ type: 'shape', index: i }) || selection?.type === 'shape-vertex')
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
                    fill: s.labelColor ?? '#cfd6dd'
                  })}
              </g>
            )
          })}

        {/* Layer 5: the component names, over every glyph so none is cut off. */}
        {visible.components && (
          <g className="pcv__names">
            {connectors.map((c, i) => shown(c) && faces(c) ? componentName('conn', i, c, connectorLabel(c), isSel({ type: 'connector', index: i })) : null)}
            {onboardLeds.map((l, i) => shown(l) && faces(l) ? componentName('led', i, l, onboardLedLabel(l), isSel({ type: 'led', index: i })) : null)}
            {buttons.map((b, i) => shown(b) && faces(b) ? componentName('btn', i, b, b.label, isSel({ type: 'button', index: i })) : null)}
          </g>
        )}

        {/* Buttons / LEDs / connectors now interleave with shapes+labels in the
            single z-ordered loop above (#130). */}

        {/* Selection chrome: image box + handles */}
        {interactive && selection?.type === 'image' && visible.image && !locked.image && faceImageData && (
          <g>
            <rect x={px(layer.x)} y={py(layer.y)} width={layer.w * box.w} height={layer.h * box.h} fill="none" stroke="#4ea1ff" strokeDasharray="4 3" strokeWidth={1.5} />
            {[
              [layer.x, layer.y],
              [layer.x + layer.w, layer.y],
              [layer.x + layer.w, layer.y + layer.h],
              [layer.x, layer.y + layer.h]
            ].map(([hx, hy], c) => (
              <rect key={c} x={px(hx) - 5} y={py(hy) - 5} width={10} height={10} fill="#4ea1ff" stroke="#fff" />
            ))}
          </g>
        )}

        {/* Resize handles for a selected rect / circle shape (#175). */}
        {interactive &&
          !locked.components &&
          selection?.type === 'shape' &&
          shapes[selection.index] &&
          (() => {
            const s = shapes[selection.index]
            let pts: [number, number][] = []
            if (s.kind === 'rect' && !s.rotation) {
              const w = s.w ?? 0.2
              const h = s.h ?? 0.15
              pts = [
                [s.x, s.y],
                [s.x + w, s.y],
                [s.x + w, s.y + h],
                [s.x, s.y + h],
                [s.x + w / 2, s.y],
                [s.x + w, s.y + h / 2],
                [s.x + w / 2, s.y + h],
                [s.x, s.y + h / 2]
              ]
            } else if (s.kind === 'circle') {
              const r = s.r ?? 0.08
              const ry = (r * box.w) / box.h
              pts = [
                [s.x + r, s.y],
                [s.x - r, s.y],
                [s.x, s.y + ry],
                [s.x, s.y - ry]
              ]
            }
            return (
              <g>
                {pts.map(([hx, hy], c) => (
                  <rect key={c} x={px(hx) - 5} y={py(hy) - 5} width={10} height={10} fill="#4ea1ff" stroke="#fff" />
                ))}
              </g>
            )
          })()}

        {/* Board polygon vertex handles (shape tool) */}
        {interactive &&
          tool === 'shape' &&
          !locked.image &&
          usePolygon &&
          (part.polygon ?? []).map((p, i) => (
            <rect key={`v${i}`} x={px(p.x) - 5} y={py(p.y) - 5} width={10} height={10} fill={isSel({ type: 'vertex', index: i }) ? '#fff' : '#4ea1ff'} stroke="#0008" />
          ))}

        {/* Component-polygon vertex handles (a polygon shape is selected; hidden
            while rotated — its vertices are edited in the un-rotated frame). */}
        {interactive &&
          !locked.components &&
          (selection?.type === 'shape' || selection?.type === 'shape-vertex') &&
          shapes[selection.index]?.kind === 'polygon' &&
          !shapes[selection.index]?.rotation &&
          (shapes[selection.index].points ?? []).map((p, vi) => (
            <rect
              key={`sv${vi}`}
              x={px(p.x) - 5}
              y={py(p.y) - 5}
              width={10}
              height={10}
              fill={isSel({ type: 'shape-vertex', index: selection.index, vi }) ? '#fff' : '#4ea1ff'}
              stroke="#0008"
            />
          ))}
        {/* The eraser brush: where it is, and the stroke being dragged. */}
        {interactive && tool === 'erasebg' && eraseRadius > 0 && (eraseAt || eraseTrail) && (
          <g className="pcv__erase" aria-hidden="true" style={{ pointerEvents: 'none' }}>
            {(eraseTrail ?? []).map((q, i) => (
              <circle key={`et${i}`} className="pcv__erase-trail" cx={px(q.nx)} cy={py(q.ny)} r={eraseRadius * box.w} />
            ))}
            {eraseAt && (
              <circle
                className="pcv__erase-brush"
                cx={px(eraseAt.nx)}
                cy={py(eraseAt.ny)}
                r={eraseRadius * box.w}
                strokeWidth={1.5 / view.scale}
              />
            )}
          </g>
        )}
      </g>
    </svg>
  )

  // The magnifier: the photo around the dragged pin at 2.5x, above the finger.
  const loupePin = loupe ? part.headers[loupe.hi]?.pins[loupe.pi] : undefined
  const loupeEl = (() => {
    if (!loupe || !loupePin || loupePin.x === undefined || loupePin.y === undefined) return null
    const SIZE = 112
    const span = SIZE / (viewBoxScale() * view.scale * 2.5)
    const cx = px(mx(loupePin.x))
    const cy = py(loupePin.y)
    const top = loupe.y - SIZE - 28 < 4 ? loupe.y + 36 : loupe.y - SIZE - 28
    const left = Math.max(4, Math.min((wrapRef.current?.clientWidth ?? SIZE) - SIZE - 4, loupe.x - SIZE / 2))
    return (
      <div className="pcv__loupe" style={{ left, top, width: SIZE, height: SIZE }} aria-hidden="true">
        <svg viewBox={`${cx - span / 2} ${cy - span / 2} ${span} ${span}`} width={SIZE} height={SIZE}>
          <rect x={cx - span} y={cy - span} width={span * 2} height={span * 2} fill={part.pcbColor || '#0f5a2e'} />
          {visible.image && faceImage && (
            <image
              href={faceImage}
              x={px(layer.x)}
              y={py(layer.y)}
              width={layer.w * box.w}
              height={layer.h * box.h}
              preserveAspectRatio="none"
            />
          )}
          <circle cx={cx} cy={cy} r={span * 0.09} className="pcv__loupe-ring" strokeWidth={span * 0.02} />
          <path
            d={`M${cx - span * 0.2} ${cy}H${cx - span * 0.09}M${cx + span * 0.09} ${cy}H${cx + span * 0.2}M${cx} ${cy - span * 0.2}V${cy - span * 0.09}M${cx} ${cy + span * 0.09}V${cy + span * 0.2}`}
            className="pcv__loupe-ring"
            strokeWidth={span * 0.02}
          />
        </svg>
      </div>
    )
  })()

  return (
    <div className="pcv__wrap" ref={wrapRef}>
      {svg}
      {loupeEl}
      {/* Inline caption editor — a textarea over the shape (double-click). Enter
          inserts a new line; Esc / blur commits and closes. */}
      {interactive &&
        editLabelIdx !== null &&
        (() => {
          const idx = editLabelIdx
          const s = shapes[idx]
          if (!s) return null
          const r = labelEditRect(idx)
          if (!r) return null
          return (
            <textarea
              className="pcv__label-edit"
              autoFocus
              style={{ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }}
              value={s.label ?? ''}
              placeholder="Text…"
              onChange={(e) => updateShape(idx, { label: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setEditLabelIdx(null)
                }
              }}
              onBlur={() => setEditLabelIdx(null)}
              onPointerDown={(e) => e.stopPropagation()}
            />
          )
        })()}
      {/* Alignment toolbar — floats above the LAST selected item (≥2 pins and/or
          components selected). */}
      {interactive &&
        alignCount >= 2 &&
        (() => {
          const anchor = alignAnchorPx()
          const style = anchor
            ? { left: `${anchor.left}px`, top: `${anchor.top}px`, transform: 'translate(-50%, calc(-100% - 14px))' }
            : undefined
          const selGroup = selectionGroup()
          return (
            <div className="pcv__align" role="toolbar" aria-label="Align selection" style={style}>
              <span className="pcv__align-count">{alignCount}</span>
              <button type="button" className="pcv__align-btn" onClick={() => alignSelected('left')} title="Align left edges" disabled={alignUnitCount < 2}>
                {alignIcon('left')}
              </button>
              <button type="button" className="pcv__align-btn" onClick={() => alignSelected('centerX')} title="Align horizontal centres" disabled={alignUnitCount < 2}>
                {alignIcon('centerX')}
              </button>
              <button type="button" className="pcv__align-btn" onClick={() => alignSelected('right')} title="Align right edges" disabled={alignUnitCount < 2}>
                {alignIcon('right')}
              </button>
              <span className="pcv__align-sep" />
              <button type="button" className="pcv__align-btn" onClick={() => alignSelected('top')} title="Align top edges" disabled={alignUnitCount < 2}>
                {alignIcon('top')}
              </button>
              <button type="button" className="pcv__align-btn" onClick={() => alignSelected('centerY')} title="Align vertical centres" disabled={alignUnitCount < 2}>
                {alignIcon('centerY')}
              </button>
              <button type="button" className="pcv__align-btn" onClick={() => alignSelected('bottom')} title="Align bottom edges" disabled={alignUnitCount < 2}>
                {alignIcon('bottom')}
              </button>
              <span className="pcv__align-sep" />
              <button type="button" className="pcv__align-btn" onClick={() => distributeSelected('x')} title="Distribute horizontally" disabled={alignUnitCount < 3}>
                {alignIcon('distX')}
              </button>
              <button type="button" className="pcv__align-btn" onClick={() => distributeSelected('y')} title="Distribute vertically" disabled={alignUnitCount < 3}>
                {alignIcon('distY')}
              </button>
              <span className="pcv__align-sep" />
              <button
                type="button"
                className="pcv__align-btn"
                onClick={groupSelection}
                title={selGroup ? 'Group again (nest)' : 'Group selection'}
              >
                {groupIcon(false)}
              </button>
              {selGroup && (
                <button
                  type="button"
                  className="pcv__align-btn"
                  onClick={() => ungroupSelection(selGroup)}
                  title="Ungroup"
                >
                  {groupIcon(true)}
                </button>
              )}
              <span className="pcv__align-sep" />
              {/* Duplicate. The other mini-toolbars have had one per item all
                  along; a selected GROUP had none, so the one thing you most want
                  to copy — a finished servo header — was the one thing you
                  couldn't (#693). */}
              {selGroup && (
                <button
                  type="button"
                  className="pcv__align-btn"
                  onClick={() => duplicateSelectedGroup(selGroup)}
                  title="Duplicate group"
                  aria-label="Duplicate group"
                >
                  {DUPE_ICON}
                </button>
              )}
              <button
                type="button"
                className="pcv__align-btn"
                onClick={rotateSelection}
                title={selGroup ? 'Rotate group 90°' : 'Rotate selection 90°'}
                aria-label="Rotate selection 90 degrees"
              >
                {rotateIcon}
              </button>
              <button
                type="button"
                className="pcv__align-btn pcv__align-btn--danger"
                onClick={deleteSelectionItems}
                title={selGroup ? 'Delete group' : 'Delete selection'}
                aria-label="Delete selection"
              >
                {delIcon}
              </button>
            </div>
          )
        })()}

      {/* Selected-component toolbar — floats above a single selected shape / label
          (hidden while a multi-selection is active; the align toolbar shows then). */}
      {interactive &&
        !locked.components &&
        alignCount === 0 &&
        (selection?.type === 'shape' || selection?.type === 'label') &&
        (() => {
          const sel = selection
          if (sel?.type !== 'shape' && sel?.type !== 'label') return null
          const anchor = componentAnchorPx(sel)
          const style = anchor
            ? { left: `${anchor.left}px`, top: `${anchor.top}px`, transform: 'translate(-50%, calc(-100% - 14px))' }
            : undefined
          const shape = sel.type === 'shape' ? shapes[sel.index] : null
          return (
            <div className="pcv__ctb" role="toolbar" aria-label="Edit component" style={style}>
              <button type="button" className="pcv__ctb-btn" title="Duplicate" aria-label="Duplicate component" onClick={() => duplicateSel(sel)}>
                {dupIcon}
              </button>
              <button type="button" className="pcv__ctb-btn" title="Rotate 90°" aria-label="Rotate component 90 degrees" onClick={() => rotateComponent(sel)}>
                {rotateIcon}
              </button>
              {/* Text (A) dropdown — label size / colour / B-I-U / align / wrap, for
                  both shape captions and free labels. */}
              {(() => {
                const ls = labelStyle(sel)
                if (!ls) return null
                const tbtn = (
                  active: boolean,
                  label: JSX.Element | string,
                  title: string,
                  on: () => void,
                  st?: CSSProperties
                ): JSX.Element => (
                  <button
                    type="button"
                    className={`pcv__ctb-tbtn${active ? ' is-active' : ''}`}
                    title={title}
                    aria-pressed={active}
                    onClick={on}
                    style={st}
                  >
                    {label}
                  </button>
                )
                // Text-alignment icons (rows of lines anchored left / centred / right).
                const alignIco = (a: 'left' | 'center' | 'right'): JSX.Element => {
                  const lines =
                    a === 'left'
                      ? ['M2 4h12', 'M2 8h7', 'M2 12h10']
                      : a === 'right'
                        ? ['M2 4h12', 'M7 8h7', 'M4 12h10']
                        : ['M2 4h12', 'M4.5 8h7', 'M3 12h10']
                  return (
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                      <g stroke="currentColor" strokeWidth={1.4} strokeLinecap="round">
                        {lines.map((d, k) => (
                          <path key={k} d={d} />
                        ))}
                      </g>
                    </svg>
                  )
                }
                return (
                  <div className="pcv__ctb-text">
                    <button
                      type="button"
                      className="pcv__ctb-btn"
                      title="Text style"
                      aria-label="Text style"
                      aria-haspopup="menu"
                      aria-expanded={textMenuOpen}
                      onClick={() => {
                        setFillMenuOpen(false)
                        setBorderMenuOpen(false)
                        setTextMenuOpen((o) => !o)
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <path d="M3.5 13 8 3l4.5 10M5.4 9.4h5.2" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    {textMenuOpen && (
                      <div className="pcv__ctb-menu" role="menu" aria-label="Text style">
                        <div className="pcv__ctb-row">
                          <span>Size</span>
                          <input
                            type="range"
                            min={4}
                            max={48}
                            step={1}
                            value={ls.fontSize}
                            onChange={(e) => setLabelStyle(sel, { fontSize: Number(e.target.value) })}
                            aria-label="Label font size"
                          />
                          <input
                            type="number"
                            min={4}
                            max={48}
                            step={1}
                            className="pcv__ctb-num"
                            value={ls.fontSize}
                            onChange={(e) => setLabelStyle(sel, { fontSize: Math.max(1, Number(e.target.value) || 0) })}
                            aria-label="Label font size value"
                          />
                        </div>
                        <div className="pcv__ctb-row">
                          <span>Colour</span>
                          <input
                            type="color"
                            value={/^#[0-9a-f]{6}$/i.test(ls.color) ? ls.color : '#cfd6dd'}
                            onChange={(e) => setLabelStyle(sel, { color: e.target.value })}
                            aria-label="Label text colour"
                          />
                        </div>
                        {ctbSwatches((col) => setLabelStyle(sel, { color: col }))}
                        <div className="pcv__ctb-row pcv__ctb-tbtns">
                          {tbtn(ls.bold, 'B', 'Bold', () => setLabelStyle(sel, { bold: !ls.bold }), { fontWeight: 700 })}
                          {tbtn(ls.italic, 'I', 'Italic', () => setLabelStyle(sel, { italic: !ls.italic }), { fontStyle: 'italic' })}
                          {tbtn(ls.underline, 'U', 'Underline', () => setLabelStyle(sel, { underline: !ls.underline }), { textDecoration: 'underline' })}
                        </div>
                        {/* Alignment (+ wrap) kept together on their own row. */}
                        <div className="pcv__ctb-row pcv__ctb-tbtns">
                          {tbtn(ls.align === 'left', alignIco('left'), 'Align left', () => setLabelStyle(sel, { align: 'left' }))}
                          {tbtn(ls.align === 'center', alignIco('center'), 'Align centre', () => setLabelStyle(sel, { align: 'center' }))}
                          {tbtn(ls.align === 'right', alignIco('right'), 'Align right', () => setLabelStyle(sel, { align: 'right' }))}
                          {ls.canWrap && (
                            <>
                              <span className="pcv__ctb-tsep" />
                              {tbtn(ls.wrap, '↵', 'Wrap text to the shape', () => setLabelStyle(sel, { wrap: !ls.wrap }))}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })()}
              {shape && (
                <>
                  <div className="pcv__ctb-fill">
                    <button
                      type="button"
                      className="pcv__ctb-well"
                      title="Fill colour"
                      aria-label="Fill colour"
                      aria-haspopup="menu"
                      aria-expanded={fillMenuOpen}
                      style={{ background: shape.fill ?? DEFAULT_SHAPE_FILL }}
                      onClick={() => {
                        setBorderMenuOpen(false)
                        setFillMenuOpen((o) => !o)
                      }}
                    />
                    {fillMenuOpen && (
                      <div className="pcv__ctb-menu" role="menu" aria-label="Fill">
                        <div className="pcv__ctb-row">
                          <span>Fill</span>
                          <input
                            type="color"
                            value={shape.fill ?? DEFAULT_SHAPE_FILL}
                            onChange={(e) => updateShape(sel.index, { fill: e.target.value })}
                            aria-label="Fill colour"
                          />
                        </div>
                        {ctbSwatches((col) => updateShape(sel.index, { fill: col }))}
                      </div>
                    )}
                  </div>
                  <div className="pcv__ctb-border">
                    <button
                      type="button"
                      className="pcv__ctb-btn"
                      title="Border"
                      aria-label="Border"
                      aria-haspopup="menu"
                      aria-expanded={borderMenuOpen}
                      onClick={() => {
                        setFillMenuOpen(false)
                        setBorderMenuOpen((o) => !o)
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <rect x={2.5} y={2.5} width={11} height={11} rx={1.5} fill="none" stroke="currentColor" strokeWidth={2} />
                      </svg>
                    </button>
                    {borderMenuOpen && (
                      <div className="pcv__ctb-menu" role="menu" aria-label="Border">
                        <div className="pcv__ctb-row">
                          <span>Width</span>
                          <input
                            type="range"
                            min={0}
                            max={8}
                            step={0.5}
                            value={shape.strokeWidth ?? DEFAULT_SHAPE_STROKE_WIDTH}
                            onChange={(e) => updateShape(sel.index, { strokeWidth: Number(e.target.value) })}
                            aria-label="Border width"
                          />
                          <input
                            type="number"
                            min={0}
                            max={8}
                            step={0.5}
                            className="pcv__ctb-num"
                            value={shape.strokeWidth ?? DEFAULT_SHAPE_STROKE_WIDTH}
                            onChange={(e) => updateShape(sel.index, { strokeWidth: Math.max(0, Number(e.target.value) || 0) })}
                            aria-label="Border width value"
                          />
                        </div>
                        <div className="pcv__ctb-row">
                          <span>Colour</span>
                          <input
                            type="color"
                            value={shape.stroke ?? DEFAULT_SHAPE_STROKE}
                            onChange={(e) => updateShape(sel.index, { stroke: e.target.value })}
                            aria-label="Border colour"
                          />
                        </div>
                        {ctbSwatches((col) => updateShape(sel.index, { stroke: col }))}
                        {shape.kind === 'rect' && (
                          <div className="pcv__ctb-row">
                            <span>Corner</span>
                            <input
                              type="range"
                              min={0}
                              max={40}
                              step={1}
                              value={shape.cornerRadius ?? DEFAULT_SHAPE_CORNER}
                              onChange={(e) => updateShape(sel.index, { cornerRadius: Number(e.target.value) })}
                              aria-label="Corner radius"
                            />
                            <input
                              type="number"
                              min={0}
                              max={40}
                              step={1}
                              className="pcv__ctb-num"
                              value={shape.cornerRadius ?? DEFAULT_SHAPE_CORNER}
                              onChange={(e) =>
                                updateShape(sel.index, { cornerRadius: Math.max(0, Number(e.target.value) || 0) })
                              }
                              aria-label="Corner radius value"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
              {styleClipButtons(sel, sel.type)}
              <button type="button" className="pcv__ctb-btn pcv__ctb-btn--danger" title="Delete" aria-label="Delete component" onClick={() => deleteComponent(sel)}>
                {delIcon}
              </button>
            </div>
          )
        })()}

      {/* Selected-pin toolbar — duplicate + copy/paste style (single pin only). */}
      {interactive &&
        !locked.pins &&
        alignCount === 0 &&
        selection?.type === 'pin' &&
        (() => {
          const sel = selection
          const rp = pins.find((p) => p.hi === sel.hi && p.pi === sel.pi)
          if (!rp) return null
          const anchor = componentAnchorPx(sel)
          const style = anchor
            ? { left: `${anchor.left}px`, top: `${anchor.top}px`, transform: 'translate(-50%, calc(-100% - 14px))' }
            : undefined
          return (
            <div className="pcv__ctb" role="toolbar" aria-label="Edit pin" style={style}>
              <button type="button" className="pcv__ctb-btn" title="Duplicate" aria-label="Duplicate pin" onClick={() => duplicateSel(sel)}>
                {dupIcon}
              </button>
              <button type="button" className="pcv__ctb-btn" title="Rotate 90° (turns the label; the half-hole on castellated pads)" aria-label="Rotate pin 90 degrees" onClick={() => rotatePin(sel)}>
                {rotateIcon}
              </button>
              {styleClipButtons(sel, 'pin')}
            </div>
          )
        })()}

      {/* Selected-mounting-hole toolbar — duplicate / size / copy-paste style /
          delete (single hole only). */}
      {interactive &&
        !locked.holes &&
        alignCount === 0 &&
        selection?.type === 'hole' &&
        (() => {
          const sel = selection
          const hole = holes[sel.index]
          if (!hole) return null
          const anchor = componentAnchorPx(sel)
          const style = anchor
            ? { left: `${anchor.left}px`, top: `${anchor.top}px`, transform: 'translate(-50%, calc(-100% - 14px))' }
            : undefined
          return (
            <div className="pcv__ctb" role="toolbar" aria-label="Edit mounting hole" style={style}>
              <button type="button" className="pcv__ctb-btn" title="Duplicate" aria-label="Duplicate hole" onClick={() => duplicateSel(sel)}>
                {dupIcon}
              </button>
              <div className="pcv__ctb-size">
                <button
                  type="button"
                  className="pcv__ctb-btn"
                  title="Size (diameter)"
                  aria-label="Hole size"
                  aria-haspopup="menu"
                  aria-expanded={holeMenuOpen}
                  onClick={() => {
                    setFillMenuOpen(false)
                    setBorderMenuOpen(false)
                    setTextMenuOpen(false)
                    setHoleMenuOpen((o) => !o)
                  }}
                >
                  {diaIcon}
                </button>
                {holeMenuOpen && (
                  <div className="pcv__ctb-menu" role="menu" aria-label="Hole size">
                    <div className="pcv__ctb-row">
                      <span>⌀ mm</span>
                      <input
                        type="range"
                        min={0.5}
                        max={10}
                        step={0.1}
                        value={holeDiameterMm(hole)}
                        onChange={(e) => updateHole(sel.index, holeOfDiameter(Number(e.target.value)))}
                        aria-label="Hole diameter"
                      />
                      <input
                        type="number"
                        min={0.5}
                        max={10}
                        step={0.1}
                        className="pcv__ctb-num"
                        value={holeDiameterMm(hole)}
                        onChange={(e) => updateHole(sel.index, holeOfDiameter(Math.max(0.1, Number(e.target.value) || 0)))}
                        aria-label="Hole diameter value"
                      />
                    </div>
                  </div>
                )}
              </div>
              {styleClipButtons(sel, 'hole')}
              <button type="button" className="pcv__ctb-btn pcv__ctb-btn--danger" title="Delete" aria-label="Delete hole" onClick={() => deleteHole(sel.index)}>
                {delIcon}
              </button>
            </div>
          )
        })()}

      {/* Connector toolbar — rotate + delete for a selected QWIIC / JST connector. */}
      {interactive &&
        !locked.components &&
        alignCount === 0 &&
        selection?.type === 'connector' &&
        (() => {
          const sel = selection
          const conn = connectors[sel.index]
          if (!conn) return null
          const anchor = componentAnchorPx(sel)
          const style = anchor
            ? { left: `${anchor.left}px`, top: `${anchor.top}px`, transform: 'translate(-50%, calc(-100% - 14px))' }
            : undefined
          return (
            <div className="pcv__ctb" role="toolbar" aria-label="Edit connector" style={style}>
              <button type="button" className="pcv__ctb-btn" title="Duplicate" aria-label="Duplicate connector" onClick={() => duplicateSel(sel)}>
                {dupIcon}
              </button>
              <button type="button" className="pcv__ctb-btn" title="Rotate 90°" aria-label="Rotate connector 90 degrees" onClick={() => rotateComponent(sel)}>
                {rotateIcon}
              </button>
              <button type="button" className="pcv__ctb-btn pcv__ctb-btn--danger" title="Delete" aria-label="Delete connector" onClick={() => deleteComponent(sel)}>
                {delIcon}
              </button>
            </div>
          )
        })()}
      {/* Footprint toolbar — rename + rotate + delete for a selected carrier mount (#166). */}
      {interactive &&
        !locked.mounts &&
        alignCount === 0 &&
        selection?.type === 'mount' &&
        (() => {
          const sel = selection
          const m = mounts[sel.index]
          if (!m) return null
          const anchor = componentAnchorPx(sel)
          const style = anchor
            ? { left: `${anchor.left}px`, top: `${anchor.top}px`, transform: 'translate(-50%, calc(-100% - 14px))' }
            : undefined
          return (
            <div className="pcv__ctb" role="toolbar" aria-label="Edit footprint" style={style}>
              <input
                className="pcv__ctb-input"
                type="text"
                value={m.label ?? ''}
                placeholder="Label"
                aria-label="Footprint label"
                onChange={(e) =>
                  commit({
                    ...part,
                    mounts: mounts.map((mm, i) =>
                      i === sel.index ? { ...mm, label: e.target.value || undefined } : mm
                    )
                  })
                }
              />
              <button type="button" className="pcv__ctb-btn" title="Rotate 90°" aria-label="Rotate footprint 90 degrees" onClick={() => commit(rotateMount(part, m.id, 90))}>
                {rotateIcon}
              </button>
              <button
                type="button"
                className="pcv__ctb-btn pcv__ctb-btn--danger"
                title="Delete"
                aria-label="Delete footprint"
                onClick={() => {
                  commit(removeMountImprint(part, m.id))
                  onSelect?.(null)
                }}
              >
                {delIcon}
              </button>
            </div>
          )
        })()}
      {/* Contextual hint: tell the user Ctrl unlocks the alignment grid. Shown
          only while a single pin is selected (the gesture it describes). It
          highlights while Ctrl/Cmd is actually held (grid mode live). */}
      {interactive && selPin && !guided && (
        <div className={`pcv__hint${gridKey ? ' is-active' : ''}`} role="status">
          {gridKey ? (
            <>
              <kbd className="pcv__hint-key">{cmdOrCtrlLabel}</kbd>
              <span>Grid — drag from the pin to lay a row / column</span>
            </>
          ) : (
            <>
              <span>Drag to move ·</span>
              <kbd className="pcv__hint-key">{cmdOrCtrlLabel}</kbd>
              <span>grid ·</span>
              <kbd className="pcv__hint-key">Shift</kbd>
              <span>free</span>
            </>
          )}
        </div>
      )}
      {viewable && (
        <div className="pcv__zoom" aria-label="View controls">
          {interactive && onToggleGrid && (
            <button
              type="button"
              className={`pcv__zoom-btn${showGrid ? ' is-active' : ''}`}
              onClick={onToggleGrid}
              title={`${showGrid ? 'Hide' : 'Show'} the ${spacing}mm grid`}
              aria-label="Toggle grid"
              aria-pressed={showGrid}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <g fill="none" stroke="currentColor" strokeWidth="1.2">
                  <path d="M1.5 6h13M1.5 10h13M6 1.5v13M10 1.5v13" />
                </g>
              </svg>
            </button>
          )}
          {interactive && onToggleSnap && (
            <button
              type="button"
              className={`pcv__zoom-btn${snap ? ' is-active' : ''}`}
              onClick={onToggleSnap}
              title={`Snap to the grid: ${snap ? 'on' : 'off'}`}
              aria-label="Toggle snap to grid"
              aria-pressed={snap}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M4 2v6a4 4 0 0 0 8 0V2h-2.5v6a1.5 1.5 0 0 1-3 0V2z" fill="currentColor" />
              </svg>
            </button>
          )}
          {interactive && (onToggleGrid || onToggleSnap) && <span className="pcv__zoom-sep" />}
          <button type="button" className="pcv__zoom-btn" onClick={() => zoomBy(1 / 1.2)} title="Zoom out" aria-label="Zoom out">
            −
          </button>
          <span className="pcv__zoom-pct">{Math.round(view.scale * 100)}%</span>
          <button type="button" className="pcv__zoom-btn" onClick={() => zoomBy(1.2)} title="Zoom in" aria-label="Zoom in">
            +
          </button>
          <button
            type="button"
            className="pcv__zoom-btn"
            onClick={() => animateView({ tx: 0, ty: 0, scale: 1 })}
            title="Zoom to fit"
            aria-label="Zoom to fit"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}

export { derivePinPosition }
