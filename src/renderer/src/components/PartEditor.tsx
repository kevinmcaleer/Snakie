import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { useHistory } from './use-history'
import { PartSchematicView } from './PartSchematicView'
import { partMeshRef } from './part-details'
import { meshImportScale } from './robot-assembly'
import { placeholderBoxSpec } from './robot-part-mesh'
import { useBasicBoard } from '../hooks/useBasicBoard'
import {
  BLOCK_HEIGHT_MAX_MM,
  BLOCK_HEIGHT_MIN_MM,
  PCB_THICKNESS_MAX_MM,
  PCB_THICKNESS_MIN_MM,
  PCB_THICKNESS_MM,
  basicModelKind,
  boardThicknessMm,
  hasBasicBoard,
  ownMesh,
  type PartBasicModel
} from '../../../shared/basic-model'
import { inferMeshUnits } from '../../../shared/part-mesh-file'
import { sortByName } from '../../../shared/sort-by-name'
import {
  CENTRE_ANCHOR,
  MESH_NUDGE_STEPS_MM,
  OFFSET_AXIS_INDEX,
  describeAnchor,
  formatMeshOffset,
  nudgeMeshOffset,
  setMeshOffsetAxis,
  snapOffsetFor,
  type MeshAnchor,
  type MeshAnchorAxis,
  type MeshOffset
} from '../../../shared/mesh-offset'
import {
  formatMeshRotation,
  rotateMesh,
  setMeshRotationAxis,
  type MeshAxis,
  type MeshRotation
} from '../../../shared/mesh-rotation'
import { SwatchPicker } from './SwatchPicker'
import { FootprintField } from './FootprintField'
import { collectFootprints, type FootprintInfo } from '../../../shared/footprints'
import {
  applyImprint,
  removeMountImprint,
  translateMount,
  type MountPlacement
} from '../../../shared/footprint-imprint'
import {
  PartCanvas,
  DEFAULT_LAYERS,
  DEFAULT_LOCKS,
  type CanvasSelection,
  type CanvasTool,
  type LayerVisibility,
  type LayerLocks
} from './PartCanvas'
import { connectorDefaultName, pinOutwardDir } from './part-body'
import {
  hasI2cInterface,
  hexAddr,
  isReservedI2cAddress,
  knownDevicesFor,
  parseI2cAddress,
  partsClaimingAddress
} from './i2c-known-devices'
import { eraseStroke, floodFillTransparent, removeBackgroundFromEdges, type RGBAImage } from './image-bg-remove'
import {
  cropFromSelection,
  cropPixels,
  fitBoxToBoard,
  opaqueBounds,
  type NormSelection
} from './image-crop'
import { rotateImage90 } from './image-rotate'
import { opposite, rotateBreaksMesh, rotatePart, type RotateDir } from './part-rotate'
import { bumpPatch } from '../../../shared/part-registry'
import {
  allConnectors,
  CAPABILITIES,
  CAPABILITY_LABEL,
  COMPONENT_SHAPES,
  COMPONENT_SHAPE_LABEL,
  PACKAGES,
  PART_EDGES,
  PIN_SHAPES,
  PIN_SHAPE_LABEL,
  PIN_TYPES,
  PIN_TYPE_LABEL,
  addTags,
  blankPart,
  collectUsedColors,
  dissolveGroup,
  connectorsToHousedGroups,
  duplicateGroup,
  duplicateSelection,
  pruneEmptyGroups,
  faceImageData as faceImageDataOf,
  faceImageLayer,
  itemGroupOf,
  withFaceImageLayer,
  selectionGroupId,
  resizeContacts,
  terminalPins,
  groupRootId,
  groupTreeIds,
  translateShape,
  normalisePart,
  orderedItems,
  partLayerTree,
  withGroupFlag,
  withGroupHousing,
  withGroupName,
  withItemFlag,
  applyItemOrder,
  nextItemZ,
  type OrderedItem,
  pinNames,
  pinShapeOf,
  resolvedPins,
  sanitisePartId,
  validatePart,
  withPinPositions,
  withShapesFromFeatures,
  type HierItem,
  type LayerBucket,
  saveLibraryFor,
  saveTargets,
  type ResolvedPin,
  type LayerNode,
  addRail,
  renameRail,
  removeRail,
  toggleRailPin,
  railHolding,
  driverInstallMethod,
  driverModuleId,
  driverRowWarnings,
  driverTargetSpec,
  moduleDriverRow,
  moveDriver,
  removeDriver,
  updateDriver,
  mirroredOnFace
} from './part-editor.util'
import { MODULES, moduleById } from '../../../shared/modules-catalog'
import {
  GROVE_VARIANTS,
  JST_FAMILIES,
  PART_CONNECTOR_KINDS,
  TERMINAL_MAX,
  TERMINAL_MIN,
  coerceGroveVariant,
  coerceJstFamily,
  holeDiameterMm,
  holeOfDiameter,
  itemLocked
} from '../../../shared/part'
import type {
  ConnectorVariant,
  JstFamily,
  ComponentShape,
  ComponentShapeKind,
  DriverFile,
  ElectricalModel,
  GroveVariant,
  ImageLayer,
  MountingHole,
  OnboardLed,
  PartButton,
  PartConnector,
  PartConnectorKind,
  PartItemFlags,
  PartSide,
  PartDefinition,
  PartElectrical,
  PartLibraryWithParts,
  PartMount,
  PartHeader,
  PartLabel,
  PartLibrary,
  PartPin,
  PartPinBuses,
  PartPinCapability,
  PartPinShape,
  PartShape,
  PartPinSignals,
  PartPinType,
  TextAlign,
  PartRail
} from '../../../shared/part'
import type { PartsWriteResult } from '../../../preload/index.d'
import { Markdown } from './Markdown'
import { LockIcon, UnlockIcon, TrashIcon } from './ui-icons'
import {
  CoachHint,
  PartStartSheet,
  PinCard,
  PinNamesPanel,
  type GuideItem,
  type StartPart
} from './PartGuide'
import { isPlaceholderPinName, partCompleteness } from '../../../shared/part-completeness'
import { SuggestDetail } from './PartContribute'
import { IS_WEB } from '../lib/env'
import { PhotoCropper } from './PhotoCropper'
import { FULL_CROP, cropPixelRect, isFullCrop, recropPoint, type CropRect } from './photo-crop'
import { useAiAccess } from '../lib/ai-access'
import { photoForAi } from '../lib/ai-image'
import { useChatProviders } from '../hooks/useChatProviders'
import { draftSummary, parsePartDraft, partDraftPrompt } from '../../../shared/part-ai'
import { MODEL_ITEM } from './part-contribute'
import {
  applyPinRole,
  boardSizeForPins,
  headersFromPins,
  parsePinNames,
  renamePinWithGuess,
  type PinRowPlacement
} from '../../../shared/pin-guess'
import type { ProductPageResult } from '../../../shared/product-page-fetch'
import { registerPaletteSource } from '../lib/command-palette'
import { PartShare } from './PartShare'
import { modKeys, redoKeys, withKeys } from '../lib/command-title'
import {
  PinList,
  PinLookPicker,
  SocketPicker,
  StepAction,
  StepHead,
  WIZARD_STEPS,
  WIZARD_STEP_LABEL,
  WizardPanel,
  firstOpenStep,
  guessRowCount,
  rowOfPins,
  sharedPinLook,
  socketName,
  type RowPoint,
  type WizardStep
} from './PartWizard'
import './PartEditor.css'

/** The 3-D view (#741) — lazy, so three.js and the STL/DAE parsers only load for
 *  the people who open the tab. */
const PartMeshStage = lazy(() =>
  import('./PartMeshStage').then((m) => ({ default: m.PartMeshStage }))
)
type MeshMeasurement = import('./PartMeshStage').MeshMeasurement

/** Per-capability bus/channel + signal controls shown when the capability is
 *  ticked: i2c/spi/uart carry a bus number + a signal, adc a channel number, pwm
 *  an A/B channel. */
const PIN_CAP_CONFIG: {
  cap: PartPinCapability
  label: string
  /** Show a numeric bus/channel field, keyed into {@link PartPinBuses}. */
  bus?: 'bus' | 'channel'
  /** Show a signal dropdown with these values, keyed into {@link PartPinSignals}. */
  signals?: string[]
}[] = [
  { cap: 'pwm', label: 'PWM', signals: ['A', 'B'] },
  { cap: 'adc', label: 'ADC', bus: 'channel' },
  { cap: 'spi', label: 'SPI', bus: 'bus', signals: ['RX', 'CSn', 'SCK', 'TX'] },
  { cap: 'i2c', label: 'I2C', bus: 'bus', signals: ['SDA', 'SCL'] },
  { cap: 'uart', label: 'UART', bus: 'bus', signals: ['TX', 'RX'] }
]

/** Default contacts for a new connector. QWIIC / STEMMA QT is a 4-pin JST-SH I2C
 *  socket in the order GND · 3V3 · SDA · SCL (SDA/SCL preset as i2c pins so you
 *  just assign their GP## + bus); a generic JST starts as four editable io pins. */
const QWIIC_PINS: PartPin[] = [
  { name: 'GND', type: 'gnd' },
  { name: '3V3', type: 'pwr' },
  { name: 'SDA', type: 'io', capabilities: ['i2c'], signals: { i2c: 'SDA' } },
  { name: 'SCL', type: 'io', capabilities: ['i2c'], signals: { i2c: 'SCL' } }
]
const JST_PINS: PartPin[] = [
  { name: 'PIN1', type: 'io' },
  { name: 'PIN2', type: 'io' },
  { name: 'PIN3', type: 'io' },
  { name: 'PIN4', type: 'io' }
]
/** Grove is ONE 4-pin housing wired four different ways. Contact order is the
 *  Grove standard and never varies — signal 1 · signal 2 · VCC · GND, which is
 *  the yellow · white · red · black of every Grove cable. Getting the order right
 *  here is what lets a cable be seated the correct way round later. */
/**
 * Standard LED package sizes, in millimetres (#130).
 *
 * An LED is a real component with a handful of real sizes, so this is a pick
 * list rather than a number box. Through-hole first — 5 mm is THE indicator LED
 * and the default for a new one — then the surface-mount packages, named by the
 * imperial code that is actually printed in a BOM ("0603"), because that is what
 * you are reading off when you author a board from a photo.
 *
 * Without a size an LED falls back to a legacy fixed on-screen size, which on a
 * 20 mm Grove module drew a 5 mm LED far too small.
 */
const LED_SIZES: { mm: number; label: string }[] = [
  { mm: 1.0, label: '0402 — 1.0 mm' },
  { mm: 1.6, label: '0603 — 1.6 mm' },
  { mm: 2.0, label: '0805 — 2.0 mm' },
  { mm: 3.0, label: '3 mm' },
  { mm: 3.2, label: '1206 — 3.2 mm' },
  // One entry, not two: a 5050 NeoPixel really is 5.0 mm square, the same as a
  // 5 mm through-hole LED. Splitting them needed a fake 5.05 to keep the option
  // values distinct, which would have written a dimension no part actually has.
  { mm: 5.0, label: '5 mm — T1¾ / 5050' },
  { mm: 8.0, label: '8 mm' },
  { mm: 10.0, label: '10 mm' }
]

/** The size a NEW LED of each kind gets. A plain indicator is the classic 5 mm
 *  through-hole part; a NeoPixel is a 5050; a power light is nearly always a
 *  little surface-mount 0603. */
const DEFAULT_LED_MM: Record<OnboardLed['kind'], number> = {
  single: 5,
  rgb: 5,
  neopixel: 5,
  power: 1.6
}

const GROVE_PINS: Record<GroveVariant, PartPin[]> = {
  i2c: [
    { name: 'SCL', type: 'io', capabilities: ['i2c'], signals: { i2c: 'SCL' } },
    { name: 'SDA', type: 'io', capabilities: ['i2c'], signals: { i2c: 'SDA' } },
    { name: 'VCC', type: 'pwr' },
    { name: 'GND', type: 'gnd' }
  ],
  uart: [
    { name: 'RX', type: 'io', capabilities: ['uart'], signals: { uart: 'RX' } },
    { name: 'TX', type: 'io', capabilities: ['uart'], signals: { uart: 'TX' } },
    { name: 'VCC', type: 'pwr' },
    { name: 'GND', type: 'gnd' }
  ],
  digital: [
    { name: 'D0', type: 'io', capabilities: ['digital'] },
    { name: 'D1', type: 'io', capabilities: ['digital'] },
    { name: 'VCC', type: 'pwr' },
    { name: 'GND', type: 'gnd' }
  ],
  analog: [
    { name: 'A0', type: 'io', capabilities: ['adc'] },
    { name: 'A1', type: 'io', capabilities: ['adc'] },
    { name: 'VCC', type: 'pwr' },
    { name: 'GND', type: 'gnd' }
  ]
}
/** A 3-way servo / DuPont header block in the orientation the lead expects:
 *  contact 1 = Signal, then V+, then GND — the orange · red · brown of a servo
 *  lead. Plugging one on backwards is the classic beginner mistake, so the order
 *  is fixed here and the housing draws a pin-1 marker. */
const SERVO_PINS: PartPin[] = [
  { name: 'SIG', type: 'io', capabilities: ['pwm'] },
  { name: 'V+', type: 'pwr' },
  { name: 'GND', type: 'gnd' }
]
/** Inspector heading + picker labels per connector kind. */
/** How long the coin-spin takes, ms. Mirrored in PartEditor.css — the side swaps
 *  at the half-way point so the board is edge-on when its content changes. */
const FLIP_MS = 420

const CONN_KIND_TITLE: Record<PartConnectorKind, string> = {
  qwiic: 'QWIIC / STEMMA QT',
  jst: 'JST connector',
  grove: 'Grove port',
  dupont: 'Servo / DuPont header',
  terminal: 'Screw terminal block'
}
const CONN_KIND_LABEL: Record<PartConnectorKind, string> = {
  qwiic: 'QWIIC',
  jst: 'JST',
  grove: 'Grove',
  dupont: 'Servo / DuPont',
  terminal: 'Screw terminal'
}
const JST_FAMILY_LABEL: Record<JstFamily, string> = {
  sur: 'SUR — 0.80 mm',
  sh: 'SH — 1.00 mm',
  gh: 'GH — 1.25 mm',
  zh: 'ZH — 1.50 mm',
  ph: 'PH — 2.00 mm',
  xh: 'XH — 2.50 mm',
  vh: 'VH — 3.96 mm'
}
const GROVE_VARIANT_LABEL: Record<GroveVariant, string> = {
  i2c: 'I²C',
  uart: 'UART',
  digital: 'Digital',
  analog: 'Analog'
}
/** Deep-clone connector prefill pins so connectors don't share nested refs. */
const cloneConnPins = (pins: PartPin[]): PartPin[] =>
  pins.map((p) => ({
    ...p,
    capabilities: p.capabilities ? [...p.capabilities] : undefined,
    signals: p.signals ? { ...p.signals } : undefined
  }))
/** The standard contacts for a connector kind — Grove's four wirings, a 3-way
 *  servo block, QWIIC's I2C four, or four blank JST pins. Used both when adding a
 *  connector and by the inspector's "Standard contacts" reset. */
const standardConnPins = (kind: PartConnectorKind, variant?: ConnectorVariant): PartPin[] =>
  cloneConnPins(
    kind === 'grove'
      ? GROVE_PINS[coerceGroveVariant(variant) ?? 'i2c']
      : kind === 'dupont'
        ? SERVO_PINS
        : kind === 'jst'
          ? JST_PINS
          : kind === 'terminal'
            ? terminalPins(TERMINAL_MIN)
            : QWIIC_PINS
  )

/**
 * PART EDITOR (#130, layered-canvas redesign)
 * ===========================================
 *
 * A visual editor that authors a {@link PartDefinition} — the EXACT data the
 * Parts Library stores as `parts.yml`. Two views:
 *
 *  - **Breadboard** — an interactive, **layered canvas** ({@link PartCanvas}):
 *    a board shape (rect / polygon) → the board image on its own movable,
 *    resizable layer → free-placed pins, mounting holes and labels on top. A
 *    toolbar (select / pan / shape / pin / hole / text) drives placement; a
 *    contextual inspector edits the selected object. A **Life-like / Footprint**
 *    toggle just shows/hides the image layer (the footprint mirrors the
 *    life-like, minus the photo).
 *  - **Schematic** — a line-drawing symbol + the pad ↔ pin table.
 *
 * The on-disk YAML is the round-trippable source of truth (see
 * `part-editor.util.ts`). Hosted as a full-screen overlay in the main window.
 */

export interface PartEditorProps {
  /** Library the part is saved into (defaults to the local "my-parts"). */
  libraryId: string
  /** The part to edit, or null for a brand-new blank part. */
  initial: PartDefinition | null
  /** Treat `initial` as a brand-NEW part (a pre-seeded starter, e.g. "+ board"),
   *  so the id-collision guard stays armed even though `initial` carries an id. */
  isNew?: boolean
  /** Other parts in the same library (for the id-collision warning). */
  existingParts: PartDefinition[]
  /** All installed libraries (for the target-library selector). */
  libraries: PartLibrary[]
  /** Close the editor (back to the app). */
  onClose: () => void
  /** Called after a successful save so the panel can refresh + re-select. */
  onSaved: (libraryId: string, partId: string) => void
}

interface Status {
  kind: 'ok' | 'error' | 'info'
  text: string
  /** An action the notice offers (e.g. "Reload from disk" on a refused save,
   *  #750). A status carrying one stays up until it is used or replaced. */
  action?: { label: string; run: () => void }
}

/** Inline pixel-ish toolbar icons (currentColor, crisp). */
/** "Tap" on a touch screen, "Click" with a mouse. */
const tapWord =
  typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches ? 'Tap' : 'Click'

const ICON: Record<string, JSX.Element> = {
  pin: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="2" fill="currentColor" />
    </svg>
  ),
  row: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="2.5" cy="8" r="1.8" fill="currentColor" />
      <circle cx="8" cy="8" r="1.8" fill="currentColor" />
      <circle cx="13.5" cy="8" r="1.8" fill="currentColor" />
    </svg>
  ),
  socket: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="1.5" y="4" width="13" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5 7v3M8 7v3M11 7v3" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  ),
  select: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M3 2l9 4.5-3.6 1.1L7 12z" fill="currentColor" />
    </svg>
  ),
  pan: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M8 1.5v13M1.5 8h13" />
        <path d="M8 1.5l-2 2M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2" />
      </g>
    </svg>
  ),
  rotateRight: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M13 6A5.5 5.5 0 1 0 13 10" />
        <path d="M13 2v4h-4" strokeLinejoin="round" />
      </g>
    </svg>
  ),
  rotateLeft: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M3 6A5.5 5.5 0 1 1 3 10" />
        <path d="M3 2v4h4" strokeLinejoin="round" />
      </g>
    </svg>
  ),
  fit: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3" />
      </g>
    </svg>
  ),
  text: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M3 3h10v2.2h-1.1V4.2H8.6v7.6H10V13H6v-1.2h1.4V4.2H4.1v1H3z" fill="currentColor" />
    </svg>
  ),
  shapes: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.4">
        <rect x="1.5" y="6.5" width="6" height="6" />
        <circle cx="11" cy="5" r="3.2" />
      </g>
    </svg>
  ),
  hole: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.4">
        <circle cx="8" cy="8" r="6" />
        <circle cx="8" cy="8" r="2.2" />
      </g>
    </svg>
  ),
  button: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.4">
        <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
        <circle cx="8" cy="8" r="3" />
      </g>
    </svg>
  ),
  mount: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.3">
        <rect x="1.8" y="1.8" width="12.4" height="12.4" rx="2" strokeDasharray="2.4 1.8" />
        <rect x="5" y="5" width="6" height="6" rx="1" />
      </g>
    </svg>
  ),
  undo: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M5 4L2 7l3 3" />
        <path d="M2 7h7.5A3.5 3.5 0 0 1 13 10.5v0A3.5 3.5 0 0 1 9.5 14H6" />
      </g>
    </svg>
  ),
  redo: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M11 4l3 3-3 3" />
        <path d="M14 7H6.5A3.5 3.5 0 0 0 3 10.5v0A3.5 3.5 0 0 0 6.5 14H10" />
      </g>
    </svg>
  )
}

/** Tool ids for each component shape kind the Shapes menu adds. */
const SHAPE_TOOL: Record<ComponentShapeKind, CanvasTool> = {
  rect: 'rect',
  circle: 'circle',
  polygon: 'cpoly'
}

/** A small dropdown in the toolbar that arms a component-shape add tool. */
function ShapesMenu({
  tool,
  setTool
}: {
  tool: CanvasTool
  setTool: (t: CanvasTool) => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const active = tool === 'rect' || tool === 'circle' || tool === 'cpoly'
  return (
    <div className="pe__menu">
      <button
        type="button"
        className={`pe__iconbtn${active ? ' is-active' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title="Add a component shape"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {ICON.shapes}
        <span className="pe__caret">▾</span>
      </button>
      {open && (
        <>
          <button
            type="button"
            className="pe__menu-backdrop"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setOpen(false)}
          />
          <ul className="pe__menu-list" role="menu">
            {COMPONENT_SHAPES.map((k) => (
              <li key={k} role="none">
                <button
                  type="button"
                  role="menuitem"
                  className={`pe__menu-item${tool === SHAPE_TOOL[k] ? ' is-active' : ''}`}
                  onClick={() => {
                    setTool(SHAPE_TOOL[k])
                    setOpen(false)
                  }}
                >
                  {COMPONENT_SHAPE_LABEL[k]}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

/** Which lockable layer a selection belongs to (so a locked layer's items can't be
 *  selected/deleted/edited from the panel either, matching the canvas lock). */
function selectionLockKey(sel: CanvasSelection): keyof LayerLocks | null {
  if (!sel) return null
  switch (sel.type) {
    case 'pin':
      return 'pins'
    case 'hole':
      return 'holes'
    case 'button':
    case 'led':
    case 'connector':
    case 'shape':
    case 'shape-vertex':
    case 'label':
      return 'components'
    case 'vertex':
    case 'image':
      return 'image'
    default:
      return null
  }
}

/**
 * Flatten an imported image to SDR sRGB. iPhone photos are frequently **HDR** —
 * Display P3 with a PQ transfer + gain map — and Snakie's board UI is SDR, so the
 * HDR encoding renders flat / desaturated (washed out) next to a plain-sRGB image.
 * Drawing to a default (sRGB, SDR) canvas tone-maps the HDR down and gamut-maps
 * P3 → sRGB, giving a standard image that looks the same everywhere. PNGs stay PNG
 * (crisp edges / transparency); everything else re-encodes as JPEG (small). Returns
 * the original untouched on any failure — an import must never be blocked.
 */
function flattenImportedImage(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx || canvas.width === 0 || canvas.height === 0) return resolve(dataUrl)
      ctx.drawImage(img, 0, 0)
      try {
        const png = /^data:image\/png/i.test(dataUrl)
        resolve(png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92))
      } catch {
        resolve(dataUrl) // tainted canvas etc. — keep the original bytes
      }
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

export function PartEditor({
  libraryId,
  initial,
  isNew = false,
  existingParts,
  libraries,
  onClose,
  onSaved
}: PartEditorProps): JSX.Element {
  // Seed with every pin given an absolute x/y and legacy feature chips migrated
  // into editable component shapes (see withPinPositions / withShapesFromFeatures).
  // The transformed starting part (legacy features migrated to shapes, pin
  // positions resolved) — computed once and used to seed BOTH the editable state
  // and the last-saved baseline, so a no-edit save of a part with legacy
  // `features` doesn't spuriously bump its version (#172).
  const initialSeedRef = useRef<PartDefinition | null>(null)
  if (!initialSeedRef.current) {
    // A brand-new part starts EMPTY behind the start sheet: no made-up name or
    // pins, so the steps never show progress nobody made.
    initialSeedRef.current = withShapesFromFeatures(
      withPinPositions(initial ?? { ...blankPart(), name: '', headers: [] })
    )
  }
  // The editable part lives in an undo/redo history (#187). EVERY edit routes
  // through `setPart` (incl. `patch` and the canvas's drag commits), so wrapping
  // this one value gives Ctrl+Z over all operations. `set` coalesces a drag's
  // many commits into one undo step; `resetHistory` clears it when a new part is
  // loaded (you can't undo across part loads).
  const {
    state: part,
    set: setPart,
    undo: undoHistory,
    redo: redoHistory,
    reset: resetHistory,
    canUndo,
    canRedo
  } = useHistory<PartDefinition>(initialSeedRef.current as PartDefinition)
  const [libId, setLibId] = useState<string>(() => saveLibraryFor(libraryId))
  // Where parts land on disk, so "My Parts" is a place rather than an abstraction
  // (#633). Empty on the web, which has no filesystem — the hint is then hidden.
  const [partsFolder, setPartsFolder] = useState('')
  useEffect(() => {
    window.api.parts
      .partsFolder?.()
      .then((p) => setPartsFolder(p ?? ''))
      .catch(() => setPartsFolder(''))
  }, [])
  const targets = useMemo(
    () => saveTargets(libraries, libId, import.meta.env.DEV),
    [libraries, libId]
  )
  const saveHint = partsFolder
    ? `Saved into ${partsFolder} — click the path to open it`
    : 'The parts library this part is saved into'
  // A NEW part (incl. a pre-seeded starter) has no "opened" id, so the collision
  // guard treats its id as fresh and warns before overwriting an existing part.
  const [openedId, setOpenedId] = useState<string | null>(isNew ? null : (initial?.id ?? null))
  // The library the part was opened/last-saved from — so the collision guard only
  // stays silent when saving back to the SAME library with the same id.
  const [openedLibId, setOpenedLibId] = useState<string>(libraryId)
  const [propRows, setPropRows] = useState<[string, string][]>(() =>
    Object.entries(initial?.properties ?? {})
  )
  const [view, setView] = useState<'breadboard' | 'schematic' | 'model'>('breadboard')
  const [locked, setLocked] = useState<LayerLocks>(DEFAULT_LOCKS)
  const [showGrid, setShowGrid] = useState(false)
  const [lockImageAspect, setLockImageAspect] = useState(true)
  // The board image's native pixel aspect (w/h), read off the loaded image so a
  // locked resize keeps its true proportions. Null until known / no image.
  const [imageNativeAspect, setImageNativeAspect] = useState<number | null>(null)
  const [snap, setSnap] = useState(false)
  // Background-removal tolerance (Euclidean RGB distance) + the pristine image so
  // "Reset image" can undo every erase back to what was loaded this session. The
  // photo's placement is kept with it, since a crop or a zoom-to-fit moves it, and
  // so is the face it belongs to: resetting must put back THAT face's photo.
  const [bgTol, setBgTol] = useState(32)
  /** The eraser brush's radius as a fraction of the board's width; 0 = a tap only
   *  clears the patch of matching colour under it. */
  const [eraseRadius, setEraseRadius] = useState(0)
  const [imageOriginal, setImageOriginal] = useState<
    { side: PartSide; data: string; layer: ImageLayer } | undefined
  >(undefined)
  // Crop then knock out the background in one go (the usual reason to crop is a
  // product shot on white), on by default.
  const [cropRemovesBg, setCropRemovesBg] = useState(true)
  const [tool, setTool] = useState<CanvasTool>('select')
  // Which face of the board is shown (#636), and the coin-spin that plays while
  // it changes. `flipping` is transient: it drives the animation class only, and
  // the side swaps HALF WAY through so the board is edge-on at the moment the
  // content changes — which is what sells it as one object turning over.
  const [side, setSide] = useState<PartSide>('front')
  const [flipping, setFlipping] = useState(false)
  const flipTimers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => flipTimers.current.forEach(clearTimeout), [])
  const flipBoard = (): void => {
    if (flipping) return
    setFlipping(true)
    flipTimers.current.push(
      setTimeout(() => setSide((v) => (v === 'front' ? 'rear' : 'front')), FLIP_MS / 2),
      setTimeout(() => setFlipping(false), FLIP_MS)
    )
  }
  // The Part Editor is the authoring context, so the flip is ALWAYS available —
  // you need it to put the first thing on a back that doesn't exist yet. The
  // read-only library preview is the place that hides it for a single-sided part,
  // via `partHasRear`.

  const [selection, setSelection] = useState<CanvasSelection>(null)
  // The row the user clicked in the layers hierarchy. Purely a "which one is
  // that?" marker on the canvas — selection semantics are untouched, so a canvas
  // click still grabs the whole group and dragging still moves it as one unit.
  // Cleared by any canvas-originated selection, since you're then pointing at the
  // thing directly and the marker would just be stale.
  const [peek, setPeek] = useState<CanvasSelection>(null)
  /** Select from the LAYERS PANEL: also marks the row on the canvas. */
  const selectFromPanel = (sel: CanvasSelection): void => {
    setSelection(sel)
    setPeek(sel)
  }
  // A "select this whole group" request from the Layers panel → the canvas selects
  // every member (#631). The bumping nonce lets re-selecting the same group re-fire.
  const [groupSelect, setGroupSelect] = useState<{ id: string; nonce: number } | null>(null)
  /** Ask the canvas to delete its MULTI-selection (#667) — the marquee's selection
   *  lives in PartCanvas, so Delete here can't reach it directly. */
  const [deleteRequest, setDeleteRequest] = useState<{ nonce: number } | null>(null)
  const selectGroup = (id: string): void => {
    // Selecting the GROUP clears any individual member marker — the answer to
    // "which one?" is now "all of them".
    setPeek(null)
    setGroupSelect((g) => ({ id, nonce: (g?.nonce ?? 0) + 1 }))
  }
  const [fitSignal, setFitSignal] = useState(0)
  const [status, setStatus] = useState<Status | null>(null)
  // Auto-dismiss the status notification (e.g. "Saved …") so it doesn't linger
  // forever; errors hang around a bit longer than confirmations. Each new status
  // resets the timer via the effect cleanup.
  useEffect(() => {
    if (!status || status.action) return
    const t = setTimeout(() => setStatus(null), status.kind === 'error' ? 8000 : 4000)
    return () => clearTimeout(t)
  }, [status])
  const [detailsOpen, setDetailsOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // The content + version of the last save (or the opened part), so a save can
  // auto-bump the PATCH version when the part's content actually changed (#172).
  // Keyed by the canonical part minus its own version (version changes shouldn't
  // count as a content change, and a manual version edit is respected).
  const partContentKey = (p: PartDefinition): string =>
    JSON.stringify({ ...normalisePart(p), version: undefined })
  const lastSavedRef = useRef<{ content: string; version?: string }>({
    content: partContentKey(initialSeedRef.current as PartDefinition),
    version: (initialSeedRef.current as PartDefinition).version
  })
  // The stamp of the `parts.yml` this part was read from (#750) — the main
  // process refuses a save whose stamp no longer matches the file on disk, so an
  // edit made outside the app can't be silently reverted by the editor. Held in
  // a ref (not in `part`) because it is file identity, not part content: it must
  // survive every edit and undo, and MUST be refreshed from each save's result
  // or the next save would look stale to itself. `undefined` for a new part.
  const sourceHashRef = useRef<string | undefined>(initial?.sourceHash)

  const fileId = useMemo(() => sanitisePartId(part.id), [part.id])
  const names = useMemo(() => pinNames(part), [part])

  // Read the image's native pixel aspect whenever the image changes (upload or a
  // re-opened part), so "lock aspect" can use the photo's true proportions.
  // The face's OWN photo (#687). Reading the front's while editing the rear is
  // what made "lock aspect" reshape the rear to the front picture's proportions.
  // Derived OUTSIDE the effect so it depends on the photo itself rather than the
  // whole part — otherwise every keystroke re-decodes the image.
  const measuredFace = side === 'rear' ? part.rear?.imageData : part.imageData
  useEffect(() => {
    const data = measuredFace
    if (!data) {
      setImageNativeAspect(null)
      return
    }
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      setImageNativeAspect(
        img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : null
      )
    }
    img.onerror = () => !cancelled && setImageNativeAspect(null)
    img.src = data
    return () => {
      cancelled = true
    }
  }, [measuredFace])

  // Snapshot the pristine image the first time one is present (a re-opened part
  // or a fresh upload), so background erasing has an original to reset to. Once
  // captured it isn't overwritten by erases (which also patch `imageData`).
  useEffect(() => {
    if (part.imageData && imageOriginal === undefined)
      setImageOriginal({
        side: 'front',
        data: part.imageData,
        layer: faceImageLayer(part, 'front')
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part.imageData, imageOriginal])

  /** The board outline aspect (w/h) — dimensions first, like the canvas. */
  const boardAspectOf = (p: PartDefinition): number =>
    p.dimensions && p.dimensions.width > 0 && p.dimensions.height > 0
      ? p.dimensions.width / p.dimensions.height
      : typeof p.aspect === 'number' && p.aspect > 0
        ? p.aspect
        : 0.6

  const patch = (p: Partial<PartDefinition>): void => setPart((d) => ({ ...d, ...p }))
  /**
   * Turn the whole board a quarter turn (#749) — pads, holes, connectors,
   * components, labels, outline and both photos. The pixels are turned first so
   * the geometry and the picture land in the SAME undo step; doing it the other
   * way round left an undo that put the board back but not the photo.
   */
  const rotateBoard = async (dir: RotateDir): Promise<void> => {
    const frontSrc = part.imageData
    // The rear photo is stored in the rear view's own space, so it turns the
    // other way — exactly as its image layer does.
    const rearSrc = part.rear?.imageData
    const [front, rear] = await Promise.all([
      frontSrc ? rotateImage90(frontSrc, dir) : Promise.resolve(null),
      rearSrc ? rotateImage90(rearSrc, opposite(dir)) : Promise.resolve(null)
    ])
    setPart((d) => {
      const next = rotatePart(d, dir)
      if (front) next.imageData = front
      if (rear) next.rear = { ...(next.rear ?? {}), imageData: rear }
      return next
    })
    setStatus({
      kind: 'info',
      text: rotateBreaksMesh(part)
        ? `Rotated ${dir === 'cw' ? 'right' : 'left'}. The 3-D model can't be turned with it, so the mesh no longer matches the outline.`
        : `Rotated ${dir === 'cw' ? 'right' : 'left'}.`
    })
  }

  // Layer visibility is PERSISTED on the part, so the Parts Library preview and
  // the Board View respect what the author hid (e.g. a traced PCB image stays
  // hidden while its bytes are kept for later). Toggling patches the part.
  const visible: LayerVisibility = { ...DEFAULT_LAYERS, ...(part.layerVisibility ?? {}) }
  const setVisible: React.Dispatch<React.SetStateAction<LayerVisibility>> = (action) => {
    const next =
      typeof action === 'function'
        ? (action as (v: LayerVisibility) => LayerVisibility)(visible)
        : action
    patch({ layerVisibility: next })
  }

  // --- property rows (editable, blank-key rows survive while typing) --------
  const setProps = (rows: [string, string][]): void => {
    setPropRows(rows)
    const properties: Record<string, string> = {}
    for (const [k, v] of rows) if (k.trim()) properties[k] = v
    patch({ properties })
  }

  // --- image upload ---------------------------------------------------------
  const onPickImage = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        // Flatten HDR (iPhone Display-P3/PQ) photos to SDR sRGB so they don't render
        // washed out in the SDR board UI; already-SDR images pass through unchanged.
        const flat = await flattenImportedImage(reader.result)
        // Whichever face you're looking at is the one you're giving a photo to —
        // so the existing picker serves both and there's no second control to find.
        patch(side === 'rear' ? { rear: { ...part.rear, imageData: flat } } : { imageData: flat })
        setImageOriginal({ side, data: flat, layer: faceImageLayer(part, side) }) // a fresh upload is the new pristine original
        setVisible((v) => ({ ...v, image: true }))
        setSelection({ type: 'image' })
        setTool('select')
        setStatus({
          kind: 'info',
          text: 'Image added to the PCB layer — drag it / its corners to place + size it.'
        })
      }
    }
    reader.onerror = () => setStatus({ kind: 'error', text: 'Could not read that image.' })
    reader.readAsDataURL(file)
    e.target.value = ''
  }
  const removeImage = (): void => {
    patchFaceImage(undefined)
    setImageOriginal(undefined)
    if (tool === 'erasebg' || tool === 'crop') setTool('select')
    if (selection?.type === 'image') setSelection(null)
  }

  // --- background removal (#132) --------------------------------------------
  /** Load a data-URL image, hand its pixels to `mutate`, and return a new PNG
   *  data URL (or null on any failure). All the flood-fill ops go through this. */
  const processImage = (
    dataUrl: string,
    mutate: (img: { data: Uint8ClampedArray; width: number; height: number }) => void
  ): Promise<string | null> =>
    new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        if (!ctx || canvas.width === 0 || canvas.height === 0) return resolve(null)
        ctx.drawImage(img, 0, 0)
        let data: ImageData
        try {
          data = ctx.getImageData(0, 0, canvas.width, canvas.height)
        } catch {
          return resolve(null) // e.g. a tainted canvas
        }
        mutate(data)
        ctx.putImageData(data, 0, 0)
        resolve(canvas.toDataURL('image/png'))
      }
      img.onerror = () => resolve(null)
      img.src = dataUrl
    })
  /** Decode a data-URL image into its pixels (null on any failure). */
  const loadPixels = (dataUrl: string): Promise<ImageData | null> =>
    new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        if (!ctx || canvas.width === 0 || canvas.height === 0) return resolve(null)
        ctx.drawImage(img, 0, 0)
        try {
          resolve(ctx.getImageData(0, 0, canvas.width, canvas.height))
        } catch {
          resolve(null) // e.g. a tainted canvas
        }
      }
      img.onerror = () => resolve(null)
      img.src = dataUrl
    })
  /** Encode pixels back into a PNG data URL (PNG keeps the transparency). */
  const pixelsToDataUrl = (img: RGBAImage): string | null => {
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')
    if (!ctx || img.width === 0 || img.height === 0) return null
    const out = ctx.createImageData(img.width, img.height)
    out.data.set(img.data)
    ctx.putImageData(out, 0, 0)
    return canvas.toDataURL('image/png')
  }
  // --- the CURRENT face's photo -------------------------------------------
  // Every background control used to read `part.imageData` — the FRONT — whatever
  // face was showing. On the back that made the chip say "Replace" when there was
  // nothing to replace, and made the trash delete the front photo you couldn't
  // even see (#636 follow-up).
  const faceImageData = side === 'rear' ? part.rear?.imageData : part.imageData
  /** Patch the photo of whichever face is showing. */
  const patchFaceImage = (data: string | undefined): void => {
    if (side === 'rear') {
      setPart((d) => {
        const rear = { ...(d.rear ?? {}) }
        if (data === undefined) delete rear.imageData
        else rear.imageData = data
        const next = { ...d }
        if (Object.keys(rear).length) next.rear = rear
        else delete next.rear
        return next
      })
    } else if (data === undefined) {
      setPart((d) => {
        const next = { ...d }
        delete next.imageData
        delete next.image
        delete next.imageLayer
        return next
      })
    } else {
      patch({ imageData: data })
    }
  }

  /** Snapshot the face's photo before the first edit of it, so "Reset image" has
   *  something to go back to (the effect above only ever sees the front's). */
  const keepOriginal = (): void => {
    if (faceImageData && imageOriginal?.side !== side)
      setImageOriginal({ side, data: faceImageData, layer: faceImageLayer(part, side) })
  }
  /** Replace the face's photo AND its placement in one edit, so one undo puts
   *  both back (a crop changes the pixels and the box they sit in together). */
  const setFaceImageAndLayer = (data: string, box: Partial<ImageLayer>): void => {
    setPart((d) => {
      const layer = { ...faceImageLayer(d, side), ...box }
      if (side === 'rear')
        return { ...d, rear: { ...(d.rear ?? {}), imageData: data, imageLayer: layer } }
      return { ...d, imageData: data, imageLayer: layer }
    })
  }

  // --- The crop frame (guided steps) -----------------------------------------
  // `cropEdit` is the frame while it is open. `cropSources` remembers, for each
  // cropped photo, the uncropped photo it came from and where the frame was, so
  // pressing Crop again reopens the same frame on the whole photo. It is keyed
  // by the photo itself, which keeps it right through Undo and Redo.
  interface CropSource {
    src: string
    rect: CropRect
    /** The background was removed, so a new crop removes it again. */
    bg: boolean
  }
  const [cropEdit, setCropEdit] = useState<(CropSource & { from: CropRect }) | null>(null)
  const cropSources = useRef(new Map<string, CropSource>())
  const round1 = (v: number): number => Math.round(v * 10) / 10
  /** Cut `c.src` to `c.rect` and make it the front of the board. Pins and sockets
   *  stay on the same spot of the photo, and the size in millimetres keeps its
   *  scale. One edit, so one Undo puts everything back. */
  const applyCropWith = async (c: CropSource & { from: CropRect }): Promise<boolean> => {
    const pixels = await loadPixels(c.src)
    if (!pixels) {
      setStatus({ kind: 'error', text: 'Could not process that image.' })
      return false
    }
    const px = cropPixelRect(c.rect, pixels.width, pixels.height)
    const kept = cropPixels(pixels, px)
    if (c.bg) removeBackgroundFromEdges(kept, bgTol)
    const out = pixelsToDataUrl(kept)
    if (!out) {
      setStatus({ kind: 'error', text: 'Could not process that image.' })
      return false
    }
    keepOriginal()
    cropSources.current.set(out, { src: c.src, rect: c.rect, bg: c.bg })
    // The size is the BOARD's. Cutting the backdrop off the whole photo (or going
    // back to it) leaves the width alone: the 25 mm start, or what was typed, was
    // never the width of the backdrop. Only adjusting an existing crop rescales,
    // so a board measured after its first crop stays true (sockets draw to scale).
    const scale =
      isFullCrop(c.from) || isFullCrop(c.rect) ? 1 : (c.rect.x1 - c.rect.x0) / (c.from.x1 - c.from.x0 || 1)
    const moved = <P extends { x?: number; y?: number; side?: PartSide }>(q: P): P =>
      q.x === undefined || q.y === undefined || q.side === 'rear'
        ? q
        : { ...q, ...recropPoint({ x: q.x, y: q.y }, c.from, c.rect) }
    setPart((d) => {
      const width = round1(Math.max(1, (d.dimensions?.width || 25) * scale))
      return {
        ...d,
        imageData: out,
        imageLayer: { ...faceImageLayer(d, 'front'), x: 0, y: 0, w: 1, h: 1 },
        dimensions: { ...(d.dimensions ?? {}), width, height: round1(Math.max(1, (width * px.h) / px.w)) },
        headers: d.headers.map((h) => ({ ...h, pins: h.pins.map(moved) })),
        ...(d.connectors ? { connectors: d.connectors.map(moved) } : {})
      }
    })
    setSelection(null)
    setFitSignal((n) => n + 1)
    return true
  }
  const cancelCrop = (): void => {
    setCropEdit(null)
    setCoach(null)
  }
  const applyCrop = async (): Promise<void> => {
    const c = cropEdit
    if (!c) return
    cancelCrop()
    const same = (['x0', 'y0', 'x1', 'y1'] as const).every((k) => Math.abs(c.rect[k] - c.from[k]) < 0.0005)
    if (same) return
    if (await applyCropWith(c))
      setStatus({
        kind: 'ok',
        text: isFullCrop(c.rect)
          ? 'Showing the whole photo again.'
          : 'Cropped. Press Crop to the board again any time to adjust it.'
      })
  }
  /** In the guided steps, until a pin or socket is placed, the board takes the
   *  photo's shape, so cropping or trimming never leaves the photo off-centre. */
  const boardFollowsPhoto = (): boolean =>
    panelMode === 'guide' &&
    side === 'front' &&
    part.headers.every((h) => h.pins.length === 0) &&
    (part.connectors ?? []).length === 0
  /** Make `data` (w x h pixels) the whole front of the board, keeping the board's
   *  width in millimetres and taking the height from the photo's shape. One edit. */
  const boardFromPhoto = (data: string, w: number, h: number, cutOut = false): void => {
    setPart((d) => {
      const width = d.dimensions?.width || 25
      const height = w > 0 ? Math.round(((width * h) / w) * 10) / 10 : (d.dimensions?.height ?? 25)
      return {
        ...d,
        imageData: data,
        imageLayer: { ...faceImageLayer(d, 'front'), x: 0, y: 0, w: 1, h: 1 },
        dimensions: { ...(d.dimensions ?? {}), width, height },
        // A cut-out photo shows the bench through its gaps, not a green board.
        ...(cutOut ? { layerVisibility: { ...DEFAULT_LAYERS, ...(d.layerVisibility ?? {}), pcb: false } } : {})
      }
    })
    setSelection(null)
    setFitSignal((n) => n + 1)
  }
  /** Crop: keep only the part of the photo inside the box dragged on the canvas,
   *  left where it was on the board, then (optionally) remove its background. */
  const cropImageTo = async (sel: NormSelection): Promise<void> => {
    const src = faceImageData
    if (!src) return
    const pixels = await loadPixels(src)
    if (!pixels) return setStatus({ kind: 'error', text: 'Could not process that image.' })
    const crop = cropFromSelection(faceImageLayer(part, side), sel, pixels.width, pixels.height)
    if (!crop)
      return setStatus({ kind: 'info', text: 'Drag the box over the photo itself to crop it.' })
    const kept = cropPixels(pixels, crop.px)
    if (boardFollowsPhoto()) {
      // Guided steps, nothing placed yet: the cropped photo IS the board.
      const out = pixelsToDataUrl(kept)
      if (!out) return setStatus({ kind: 'error', text: 'Could not process that image.' })
      keepOriginal()
      boardFromPhoto(out, kept.width, kept.height)
      setTool('select')
      setCoach(null)
      setStatus({ kind: 'ok', text: 'Cropped. The board now matches the photo: check its size, then go to Pins.' })
      return
    }
    if (cropRemovesBg) removeBackgroundFromEdges(kept, bgTol)
    const out = pixelsToDataUrl(kept)
    if (!out) return setStatus({ kind: 'error', text: 'Could not process that image.' })
    keepOriginal()
    setFaceImageAndLayer(out, crop.box)
    setTool('select')
    setSelection({ type: 'image' })
    setStatus({
      kind: 'info',
      text: cropRemovesBg
        ? 'Cropped and removed the background. Click leftover patches with "Click to erase" if any remain.'
        : 'Cropped the photo.',
      action: {
        label: 'Zoom to fit',
        run: () => {
          setStatus(null)
          // Read the new photo straight off the result: state hasn't settled into
          // this closure, and fitting the old one would undo the crop.
          void zoomImageToFit(out)
        }
      }
    })
  }

  /** Zoom to fit: trim the transparent margin background removal leaves, then
   *  scale the photo (undistorted, centred) to fill as much of the board as it can. */
  const zoomImageToFit = async (srcOverride?: string): Promise<void> => {
    const src = srcOverride ?? faceImageData
    if (!src) return
    const pixels = await loadPixels(src)
    if (!pixels) return setStatus({ kind: 'error', text: 'Could not process that image.' })
    const bounds = opaqueBounds(pixels)
    if (!bounds)
      return setStatus({
        kind: 'info',
        text: 'The photo is fully transparent, so there is nothing to fit.'
      })
    const trimmed = bounds.w < pixels.width || bounds.h < pixels.height
    const out = trimmed ? pixelsToDataUrl(cropPixels(pixels, bounds)) : src
    if (!out) return setStatus({ kind: 'error', text: 'Could not process that image.' })
    keepOriginal()
    setFaceImageAndLayer(out, fitBoxToBoard(bounds.w / bounds.h, boardAspectOf(part)))
    setFitSignal((n) => n + 1) // and bring the whole board back into view
    setSelection({ type: 'image' })
    setStatus({ kind: 'info', text: 'Zoomed the photo to fit the board.' })
  }

  /** Auto: knock out the connected border background from every edge. */
  const autoRemoveBg = async (): Promise<void> => {
    if (!faceImageData) return
    keepOriginal()
    if (panelMode === 'guide' && side === 'front') {
      // Guided steps: knock the background out and show the bench through it.
      const current = faceImageData
      const pixels = await loadPixels(current)
      if (!pixels) return setStatus({ kind: 'error', text: 'Could not process that image.' })
      removeBackgroundFromEdges(pixels, bgTol)
      const bounds = opaqueBounds(pixels)
      if (!bounds || bounds.w < pixels.width * 0.2 || bounds.h < pixels.height * 0.2)
        return setStatus({
          kind: 'info',
          text: 'That would remove most of the photo, so nothing was changed. Crop to the board instead.'
        })
      const cut = pixelsToDataUrl(pixels)
      if (!cut) return setStatus({ kind: 'error', text: 'Could not process that image.' })
      const known = cropSources.current.get(current)
      cropSources.current.set(cut, { src: known?.src ?? current, rect: known?.rect ?? FULL_CROP, bg: true })
      setPart((d) => ({
        ...d,
        imageData: cut,
        layerVisibility: { ...DEFAULT_LAYERS, ...(d.layerVisibility ?? {}), pcb: false }
      }))
      setStatus({
        kind: 'ok',
        text: 'Removed the background. Tap any leftover patch with "Erase a leftover patch", or press Undo.'
      })
      return
    }
    const out = await processImage(faceImageData, (img) => removeBackgroundFromEdges(img, bgTol))
    if (out) {
      patchFaceImage(out)
      setStatus({
        kind: 'info',
        text: 'Removed the background from the image edges. Click leftover patches to erase them.'
      })
    } else setStatus({ kind: 'error', text: 'Could not process that image.' })
  }
  /** Click-to-erase: flood-fill the background at a clicked board point. */
  const eraseBgAt = async (nx: number, ny: number): Promise<void> => {
    const src = faceImageData
    if (!src) return
    // The face's own layer (#687) — mapping the click through the FRONT's box put
    // the erase somewhere else entirely when working on the back.
    const layer = faceImageLayer(part, side)
    const u = (nx - layer.x) / (layer.w || 1) // 0..1 across the image
    const v = (ny - layer.y) / (layer.h || 1)
    if (u < 0 || u > 1 || v < 0 || v > 1) return
    keepOriginal()
    const out = await processImage(src, (img) => {
      const px = Math.min(img.width - 1, Math.max(0, Math.round(u * img.width)))
      const py = Math.min(img.height - 1, Math.max(0, Math.round(v * img.height)))
      floodFillTransparent(img, [[px, py]], bgTol)
    })
    if (out && panelMode === 'guide' && side === 'front') {
      const known = cropSources.current.get(src)
      if (known) cropSources.current.set(out, known)
      setPart((d) => ({
        ...d,
        imageData: out,
        layerVisibility: { ...DEFAULT_LAYERS, ...(d.layerVisibility ?? {}), pcb: false }
      }))
    } else if (out) patchFaceImage(out)
  }
  /** A finished eraser stroke: rub out a round brush along it. A single tap also
   *  clears the matching patch under it, as the tool does with no brush. */
  const eraseBgStroke = async (points: { nx: number; ny: number }[]): Promise<void> => {
    const src = faceImageData
    if (!src || !points.length) return
    const layer = faceImageLayer(part, side)
    keepOriginal()
    const out = await processImage(src, (img) => {
      const pts = points.map(
        (q): [number, number] => [
          ((q.nx - layer.x) / (layer.w || 1)) * img.width,
          ((q.ny - layer.y) / (layer.h || 1)) * img.height
        ]
      )
      if (pts.length === 1) {
        const [x, y] = pts[0].map(Math.round)
        if (x >= 0 && y >= 0 && x < img.width && y < img.height) floodFillTransparent(img, [[x, y]], bgTol)
      }
      eraseStroke(img, pts, (eraseRadius / (layer.w || 1)) * img.width)
    })
    if (out && panelMode === 'guide' && side === 'front') {
      const known = cropSources.current.get(src)
      if (known) cropSources.current.set(out, known)
      setPart((d) => ({
        ...d,
        imageData: out,
        layerVisibility: { ...DEFAULT_LAYERS, ...(d.layerVisibility ?? {}), pcb: false }
      }))
    } else if (out) patchFaceImage(out)
  }
  /** Restore the pristine image captured on load/upload. */
  const resetBg = (): void => {
    const known = side === 'front' && part.imageData ? cropSources.current.get(part.imageData) : undefined
    if (known && panelMode === 'guide') {
      // Back to the whole photo, with pins and size following it.
      void applyCropWith({ src: known.src, rect: FULL_CROP, from: known.rect, bg: false }).then((ok) => {
        if (ok) setStatus({ kind: 'info', text: 'Back to the photo you chose.' })
      })
      return
    }
    if (imageOriginal && imageOriginal.side === side) {
      if (boardFollowsPhoto()) {
        // The board took the cropped photo's shape, so give it the original's back.
        const original = imageOriginal.data
        void imageSize(original).then((size) => {
          if (size) boardFromPhoto(original, size.w, size.h)
          else setFaceImageAndLayer(original, imageOriginal.layer)
        })
      } else setFaceImageAndLayer(imageOriginal.data, imageOriginal.layer)
      setStatus({ kind: 'info', text: 'Restored the original image.' })
    }
  }
  const canResetBg =
    imageOriginal !== undefined &&
    imageOriginal.side === side &&
    faceImageData !== undefined &&
    (faceImageData !== imageOriginal.data ||
      JSON.stringify(faceImageLayer(part, side)) !== JSON.stringify(imageOriginal.layer))
  // Edit the layer of the face ON SCREEN (#687): the rear photo has its own
  // placement, and writing the front's while showing the rear moved the wrong one.
  const setImageLayer = (p: Partial<ImageLayer>): void => patch(withFaceImageLayer(part, side, p))
  // Toggle the lock; when turning it ON, immediately reshape the image layer to
  // the photo's native aspect (so an already-stretched image snaps back).
  const toggleLockAspect = (): void => {
    const next = !lockImageAspect
    setLockImageAspect(next)
    if (next && imageNativeAspect && imageNativeAspect > 0 && faceImageDataOf(part, side)) {
      const cur = faceImageLayer(part, side)
      // (w·boardAspect)/(h) === native  ⇒  h = w·boardAspect/native (box w/h ratio = boardAspect)
      patch(
        withFaceImageLayer(part, side, { h: (cur.w * boardAspectOf(part)) / imageNativeAspect })
      )
    }
  }

  // --- delete the selected object ------------------------------------------
  /** Drop any group left with no members after a delete (#690) — otherwise it
   *  lists in the Layers panel, selects nothing, and Delete appears to do nothing. */
  const dropEmptyGroups = (d: PartDefinition): PartDefinition => ({
    ...d,
    groups: pruneEmptyGroups(d)
  })

  const deleteSelection = (): void => {
    const sel = selection
    if (!sel) return
    // A locked layer's items can't be deleted (keyboard or the Layers trash).
    const lk = selectionLockKey(sel)
    if (lk && locked[lk]) return
    // Nor can a LOCKED item, or one inside a locked group — locking is worth
    // little if Delete still removes the thing you froze. Resolved through the
    // group ancestry, so locking a group protects every member.
    const selFlags: PartItemFlags | null =
      sel.type === 'pin'
        ? (part.headers[sel.hi]?.pins[sel.pi] ?? null)
        : sel.type === 'shape' || sel.type === 'shape-vertex'
          ? (part.shapes?.[sel.index] ?? null)
          : sel.type === 'label'
            ? (part.labels?.[sel.index] ?? null)
            : sel.type === 'button'
              ? (part.buttons?.[sel.index] ?? null)
              : sel.type === 'led'
                ? (part.onboardLeds?.[sel.index] ?? null)
                : sel.type === 'connector'
                  ? (part.connectors?.[sel.index] ?? null)
                  : sel.type === 'hole'
                    ? (part.mountingHoles?.[sel.index] ?? null)
                    : null
    if (selFlags && itemLocked(part.groups, selFlags)) return
    // A grouped item (#630) deletes its whole group tree — every member pin,
    // shape + label (recursively through nested sub-groups) + the registry entries.
    // Every groupable kind, not three (#665) — otherwise deleting a group whose
    // primary is a connector/LED/button/hole removed just that one item and left
    // the rest of the group behind.
    const selGroup = selectionGroupId(part, sel)
    if (selGroup) {
      const ids = groupTreeIds(part.groups, groupRootId(part.groups, selGroup))
      const inTree = (g: string | undefined): boolean => !!g && ids.has(g)
      setPart((d) =>
        dropEmptyGroups({
          ...d,
          headers: d.headers
            .map((h) => ({ ...h, pins: h.pins.filter((p) => !inTree(p.group)) }))
            .filter((h) => h.pins.length > 0),
          shapes: (d.shapes ?? []).filter((s) => !inTree(s.group)),
          labels: (d.labels ?? []).filter((l) => !inTree(l.group)),
          connectors: (d.connectors ?? []).filter((c) => !inTree(c.group)),
          onboardLeds: (d.onboardLeds ?? []).filter((l) => !inTree(l.group)),
          buttons: (d.buttons ?? []).filter((b) => !inTree(b.group)),
          mountingHoles: (d.mountingHoles ?? []).filter((h) => !inTree(h.group)),
          groups: (d.groups ?? []).filter((g) => !ids.has(g.id))
        })
      )
      setSelection(null)
      return
    }
    if (sel.type === 'pin') {
      setPart((d) =>
        dropEmptyGroups({
          ...d,
          headers: d.headers
            .map((h, i) => ({
              ...h,
              pins: h.pins.filter((_, j) => !(i === sel.hi && j === sel.pi))
            }))
            .filter((h) => h.pins.length > 0)
        })
      )
    } else if (sel.type === 'hole') {
      patch({ mountingHoles: (part.mountingHoles ?? []).filter((_, i) => i !== sel.index) })
    } else if (sel.type === 'mount') {
      const m = (part.mounts ?? [])[sel.index]
      if (m) setPart((d) => removeMountImprint(d, m.id))
    } else if (sel.type === 'button') {
      patch({ buttons: (part.buttons ?? []).filter((_, i) => i !== sel.index) })
    } else if (sel.type === 'led') {
      patch({ onboardLeds: (part.onboardLeds ?? []).filter((_, i) => i !== sel.index) })
    } else if (sel.type === 'connector') {
      patch({ connectors: (part.connectors ?? []).filter((_, i) => i !== sel.index) })
    } else if (sel.type === 'shape') {
      patch({ shapes: (part.shapes ?? []).filter((_, i) => i !== sel.index) })
    } else if (sel.type === 'shape-vertex') {
      // Delete a polygon vertex (keep ≥ 3); falls back to deleting nothing.
      patch({
        shapes: (part.shapes ?? []).map((s, i) =>
          i === sel.index && (s.points?.length ?? 0) > 3
            ? { ...s, points: (s.points ?? []).filter((_, v) => v !== sel.vi) }
            : s
        )
      })
    } else if (sel.type === 'label') {
      patch({ labels: (part.labels ?? []).filter((_, i) => i !== sel.index) })
    } else if (sel.type === 'vertex') {
      const poly = part.polygon ?? []
      if (poly.length > 3) patch({ polygon: poly.filter((_, i) => i !== sel.index) })
    } else if (sel.type === 'image') {
      removeImage()
    }
    setSelection(null)
  }

  // --- arrow-key nudge (#632) -----------------------------------------------
  // Move the selected item — or, if it belongs to a group, the WHOLE group tree
  // — by a small normalised delta. Shift = a coarser step.
  const nudgeSelection = (dx: number, dy: number): void => {
    const sel = selection
    if (!sel) return
    const lk = selectionLockKey(sel)
    if (lk && locked[lk]) return
    const clamp = (v: number): number => Math.min(1, Math.max(0, v))
    const shiftPin = (p: (typeof part.headers)[number]['pins'][number]): typeof p =>
      p.x != null && p.y != null ? { ...p, x: clamp(p.x + dx), y: clamp(p.y + dy) } : p
    // Every groupable kind, not three (#665) — otherwise deleting a group whose
    // primary is a connector/LED/button/hole removed just that one item and left
    // the rest of the group behind.
    const selGroup = selectionGroupId(part, sel)
    if (selGroup) {
      const ids = groupTreeIds(part.groups, groupRootId(part.groups, selGroup))
      const inTree = (g: string | undefined): boolean => !!g && ids.has(g)
      patch({
        headers: part.headers.map((h) => ({
          ...h,
          pins: h.pins.map((p) => (inTree(p.group) ? shiftPin(p) : p))
        })),
        shapes: (part.shapes ?? []).map((s) => (inTree(s.group) ? translateShape(s, dx, dy) : s)),
        labels: (part.labels ?? []).map((l) =>
          inTree(l.group) ? { ...l, x: clamp(l.x + dx), y: clamp(l.y + dy) } : l
        )
      })
      return
    }
    // A loose single item.
    if (sel.type === 'shape') {
      patch({
        shapes: (part.shapes ?? []).map((s, i) => (i === sel.index ? translateShape(s, dx, dy) : s))
      })
    } else if (sel.type === 'label') {
      patch({
        labels: (part.labels ?? []).map((l, i) =>
          i === sel.index ? { ...l, x: clamp(l.x + dx), y: clamp(l.y + dy) } : l
        )
      })
    } else if (sel.type === 'pin') {
      patch({
        headers: part.headers.map((h, hi) => ({
          ...h,
          pins: h.pins.map((p, pi) => (hi === sel.hi && pi === sel.pi ? shiftPin(p) : p))
        }))
      })
    }
  }

  // --- undo / redo (#187) ---------------------------------------------------
  // The property-rows table is editable state derived from part.properties, so
  // after an undo/redo (which restores the part) we resync it. The flag defers
  // the resync to the effect that fires once the restored `part` is committed.
  const resyncPropsRef = useRef(false)
  const undo = (): void => {
    if (!canUndo) return
    resyncPropsRef.current = true
    setSelection(null) // the previously selected object may not exist post-undo
    undoHistory()
  }
  const redo = (): void => {
    if (!canRedo) return
    resyncPropsRef.current = true
    setSelection(null)
    redoHistory()
  }
  useEffect(() => {
    if (!resyncPropsRef.current) return
    resyncPropsRef.current = false
    setPropRows(Object.entries(part.properties ?? {}))
  }, [part])

  // The installed libraries WITH parts (#166) — the vocabulary the Footprint field
  // offers and the reference boards a carrier mount imprints its pins from.
  const [partLibs, setPartLibs] = useState<PartLibraryWithParts[]>([])
  useEffect(() => {
    let live = true
    window.api.parts
      .listLibraries()
      .then((libs) => live && setPartLibs(libs))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const footprints = useMemo(() => collectFootprints(partLibs), [partLibs])
  /** Boards that can be imprinted as a footprint — those with positioned pins. */
  const referenceBoards = useMemo<ReferenceBoard[]>(
    () =>
      sortByName(
        partLibs.flatMap((l) =>
          l.parts
            .filter((p) => (p.headers ?? []).some((h) => h.pins.some((pin) => pin.x !== undefined)))
            .map((p) => ({ lib: l.id, part: p }))
        ),
        (r) => r.part.name ?? r.part.id
      ),
    [partLibs]
  )
  const resolveRefPart = (lib: string, partId: string): PartDefinition | null =>
    partLibs.find((l) => l.id === lib)?.parts.find((p) => p.id === partId) ?? null

  // Footprint imprint operations (#166 phase 2): add stamps a reference board's real
  // pins into the carrier; rotate/re-sync recompute them; remove strips them.
  const addFootprint = (lib: string, ref: PartDefinition): void => {
    const used = new Set((part.mounts ?? []).map((m) => m.id))
    let n = (part.mounts?.length ?? 0) + 1
    let id = `mount-${n}`
    while (used.has(id)) id = `mount-${++n}`
    const nextIndex = part.mounts?.length ?? 0
    setPart((d) =>
      applyImprint(d, ref, { lib, part: ref.id ?? '' }, { id, x: 0.5, y: 0.5, label: ref.name })
    )
    setSelection({ type: 'mount', index: nextIndex })
  }
  const reimprint = (mountId: string, patchPlacement: Partial<MountPlacement>): void =>
    setPart((d) => {
      const m = (d.mounts ?? []).find((x) => x.id === mountId)
      if (!m?.ref) return d
      const ref = resolveRefPart(m.ref.lib, m.ref.part)
      if (!ref) return d
      return applyImprint(d, ref, m.ref, {
        id: mountId,
        x: m.x,
        y: m.y,
        rotation: m.rotation,
        label: m.label,
        footprint: m.footprint,
        ...patchPlacement
      })
    })
  const removeFootprint = (mountId: string): void => setPart((d) => removeMountImprint(d, mountId))
  const moveFootprint = (mountId: string, x: number, y: number): void =>
    setPart((d) => {
      const m = (d.mounts ?? []).find((mm) => mm.id === mountId)
      return m ? translateMount(d, mountId, x - m.x, y - m.y) : d
    })
  const footprintOps: FootprintOps = {
    referenceBoards,
    resolveRefPart,
    addFootprint,
    reimprint,
    removeFootprint,
    moveFootprint
  }

  // Delete / Backspace removes the selected object; Ctrl/Cmd+Z undoes and
  // Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes — but never while typing in a field, so
  // editing a name/number (and a text input's own native undo) isn't hijacked.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const el = document.activeElement as HTMLElement | null
      const tag = el?.tagName
      const typing =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable
      const mod = e.metaKey || e.ctrlKey
      if (mod && (e.key === 'z' || e.key === 'Z')) {
        if (typing) return
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && (e.key === 'y' || e.key === 'Y')) {
        if (typing) return
        e.preventDefault()
        redo()
        return
      }
      // Ctrl/Cmd+D duplicates the selected item (#661) — the same action as the
      // canvas mini-toolbar's ⧉ button, through the same helper. preventDefault
      // matters: in the web build this is the browser's "bookmark page".
      if (mod && (e.key === 'd' || e.key === 'D')) {
        if (typing || !selection) return
        const res = duplicateSelection(part, selection)
        if (!res) return // nothing duplicable selected — leave the key alone
        e.preventDefault()
        setPart(res.part)
        setSelection(res.selection)
        return
      }
      // Arrow keys nudge the selected item / group (#632); Shift = a coarser step.
      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        if (typing || !selection || mod) return
        e.preventDefault()
        const step = e.shiftKey ? 0.02 : 0.005
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        // Left is left on screen, also for what the back view draws mirrored.
        nudgeSelection(mirroredOnFace(part, selection, side) ? -dx : dx, dy)
        return
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      if (typing) return
      // A marquee leaves `selection` null and the picked items in the canvas's own
      // multi-selection, so with no single selection ask the canvas to delete
      // that instead of doing nothing (#667).
      if (!selection) {
        e.preventDefault()
        setDeleteRequest((r) => ({ nonce: (r?.nonce ?? 0) + 1 }))
        return
      }
      e.preventDefault()
      deleteSelection()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // --- persistence ----------------------------------------------------------
  /**
   * Re-read the opened part from disk and make it the editor's part (#750). The
   * way out of a refused save: the file changed under us, so the only safe next
   * step is to look at what is actually there. Unsaved edits are discarded —
   * that is the point, they were made against a copy that no longer exists —
   * and the read stamp is refreshed so the next save presents the right one.
   */
  const reloadFromDisk = async (): Promise<void> => {
    const fromLib = openedLibId
    const fromId = openedId
    if (!fromId) {
      setStatus({
        kind: 'error',
        text: 'This part has not been saved yet, so there is nothing on disk to reload.'
      })
      return
    }
    try {
      const libs = await window.api.parts.listLibraries()
      const fresh = libs
        .find((l) => l.id === fromLib)
        ?.parts.find((p) => sanitisePartId(p.id) === sanitisePartId(fromId))
      if (!fresh) {
        setStatus({
          kind: 'error',
          text: `"${fromId}" is no longer in ${fromLib} on disk. Close the editor and pick a part from the Parts panel.`
        })
        return
      }
      const seed = withShapesFromFeatures(withPinPositions(fresh))
      resetHistory(seed) // you can't undo across a reload — the old copy is gone
      setPropRows(Object.entries(seed.properties ?? {}))
      setSelection(null)
      lastSavedRef.current = { content: partContentKey(seed), version: seed.version }
      sourceHashRef.current = fresh.sourceHash
      setStatus({
        kind: 'info',
        text: `Reloaded "${fresh.name}" (v${fresh.version ?? '?'}) from disk. Re-apply your edit and save again.`
      })
    } catch (e) {
      setStatus({ kind: 'error', text: `Could not reload the part: ${(e as Error).message}` })
    }
  }

  const save = async (): Promise<boolean> => {
    const err = validatePart(part)
    if (err) {
      setStatus({ kind: 'error', text: err })
      return false
    }
    const clean = normalisePart(part)
    // Check the id collision against the destination library's CURRENT parts,
    // read fresh here so switching the Library dropdown can't race a stale list.
    let destParts: PartDefinition[] = existingParts
    try {
      const libs = await window.api.parts.listLibraries()
      destParts = libs.find((l) => l.id === libId)?.parts ?? []
    } catch {
      // Fall back to the parts we were given if the read fails.
    }
    // Only suppress the warning when saving back to the SAME library + id we
    // opened (an in-place edit); a same-id part in a DIFFERENT library is a real
    // collision we must not silently overwrite.
    const sameTarget = openedLibId === libId && sanitisePartId(openedId ?? '') === clean.id
    const collision = !sameTarget && destParts.some((p) => sanitisePartId(p.id) === clean.id)
    if (collision) {
      setStatus({
        kind: 'error',
        text: `A part with id "${clean.id}" already exists in this library. Rename it, or open it to edit.`
      })
      return false
    }
    // Auto-bump the PATCH version when an EDIT changed the content (#172), so the
    // update is detectable — unless the user manually changed the version this
    // session (then their value wins). New parts keep their authored version.
    const contentChanged = partContentKey(clean) !== lastSavedRef.current.content
    const versionUntouched = (clean.version ?? '') === (lastSavedRef.current.version ?? '')
    // Only auto-bump an EDIT of an already-saved/opened part; a brand-new part's
    // first save keeps its authored version (openedId is null until first save).
    const nextVersion =
      contentChanged && versionUntouched && openedId !== null
        ? bumpPatch(clean.version)
        : clean.version
    // `helpText`/`imageData` are runtime-only (normalisePart strips them); re-add
    // them so the main process can write help.md / the image asset out on save.
    // `sourceHash` is runtime-only for the same reason and comes from the REF,
    // not from `part` — the editor's copy of it is whatever the file said when
    // this part was opened, and it must be the freshest one we know of (#750).
    const payload: PartDefinition = {
      ...clean,
      version: nextVersion,
      imageData: part.imageData,
      helpText: part.helpText,
      sourceHash: sourceHashRef.current
    }
    // The REAR photo is runtime-only too, and `normalisePart` strips it for the
    // same reason it strips the front's — so re-attach it, or the back face saves
    // without its picture (#636 follow-up).
    if (part.rear?.imageData) {
      payload.rear = { ...(clean.rear ?? {}), imageData: part.rear.imageData }
    }
    try {
      const res: PartsWriteResult = await window.api.parts.savePart(libId, payload, {
        // The folder this part was OPENED from. When the save lands in a
        // different one — another library, or a renamed id — the main process
        // brings the linked model with it (#787). The image and help ride in
        // memory and move for free; the mesh only exists on disk, so it used to
        // be left behind.
        assetsFrom: { libraryId: openedLibId, partId: openedId ?? undefined }
      })
      if (res?.ok) {
        setOpenedId(clean.id)
        setOpenedLibId(res.libraryId ?? libId)
        lastSavedRef.current = { content: partContentKey(payload), version: nextVersion }
        // Adopt the stamp of what we just wrote, or the NEXT save would present
        // the pre-save one and be refused as stale (#750).
        sourceHashRef.current = res.sourceHash
        if (nextVersion !== part.version) patch({ version: nextVersion }) // reflect the bump in the field
        // Say the library's name, not its folder ("My Parts", not "my-parts").
        const savedLib = res.libraryId ?? libId
        const savedTo = targets.find((t) => t.id === savedLib)?.name ?? savedLib
        if (savedLib !== libId) setLibId(savedLib)
        // A part whose `mesh:` names a file that isn't beside it is broken, and
        // nothing downstream can tell that from "no model" (#787). The save DID
        // work, so this is a warning on a success — not an error.
        setStatus(
          res.missingMesh
            ? {
                kind: 'error',
                text: `Saved "${clean.name}" to ${savedTo} (v${nextVersion}) — but its 3-D model "${res.missingMesh}" is not in the part folder. Re-link it in the 3-D tab, or it will show as a plain block in Build.`
              }
            : res.note
              ? { kind: 'error', text: `Saved "${clean.name}" to ${savedTo}. ${res.note}` }
              : {
                  kind: 'ok',
                  text: `Saved "${clean.name}" to ${savedTo} (v${nextVersion}).`
                }
        )
        onSaved(res.libraryId ?? libId, res.id ?? clean.id)
        return true
      } else if (res?.conflict) {
        // Not a broken save — a refused one. The file moved under us, so the
        // only safe next step is to look at what is actually on disk (#750).
        setStatus({
          kind: 'error',
          text:
            res.error ??
            `"${clean.id}" changed on disk since you opened it — reload it from disk, then re-apply your edit.`,
          action: { label: 'Reload from disk', run: () => void reloadFromDisk() }
        })
      } else {
        setStatus({ kind: 'error', text: res?.error ?? 'Save failed.' })
      }
    } catch (e) {
      // Never let a thrown IPC error fail silently (the button would look dead).
      setStatus({ kind: 'error', text: `Save failed: ${(e as Error)?.message ?? 'unknown error'}` })
    }
    return false
  }

  // --- Guided editor (Part editor redesign) ---------------------------------
  // The right panel opens on "Make it better" (a checklist from the completeness
  // score); the old Details / Layers / Inspector / Board stack is still there,
  // behind "Shape and layers". Pins are named on the canvas with a pin card.
  const [panelMode, setPanelMode] = useState<'guide' | 'advanced' | 'pins'>('guide')
  // A new part opens on "how would you like to start?".
  const [startOpen, setStartOpen] = useState<boolean>(isNew || !initial)
  const [coach, setCoach] = useState<{
    step?: string
    text: string
    action?: { label: string; run: () => void }
  } | null>(null)
  // Pins whose role the author picked by hand: renaming them keeps the chip.
  const [roleChosen, setRoleChosen] = useState<Set<string>>(() => new Set())
  // Clicking pins onto a photo: each click adds a pin and opens its card.
  const [photoPins, setPhotoPins] = useState(false)
  const [pinsDraft, setPinsDraft] = useState('')
  const photoInputRef = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const pinOrder = useMemo(
    () => part.headers.flatMap((h, hi) => h.pins.map((_, pi) => ({ hi, pi }))),
    [part.headers]
  )
  const selPin =
    selection?.type === 'pin' ? part.headers[selection.hi]?.pins[selection.pi] : undefined
  const selPinIndex =
    selection?.type === 'pin'
      ? pinOrder.findIndex((p) => p.hi === selection.hi && p.pi === selection.pi)
      : -1
  const pinKey = (hi: number, pi: number): string => `${hi}:${pi}`
  const updatePin = (hi: number, pi: number, fn: (p: PartPin) => PartPin): void =>
    setPart((d) => ({
      ...d,
      headers: d.headers.map((h, i) =>
        i !== hi ? h : { ...h, pins: h.pins.map((p, j) => (j === pi ? fn(p) : p)) }
      )
    }))

  /** Start editing a fresh part: new undo history, no file behind it yet. */
  const loadSeed = (seed: PartDefinition): void => {
    resetHistory(seed)
    setPropRows(Object.entries(seed.properties ?? {}))
    setOpenedId(null)
    setSelection(null)
    setRoleChosen(new Set())
    lastSavedRef.current = { content: partContentKey(seed), version: seed.version }
    sourceHashRef.current = undefined
  }
  const imageSize = (src: string): Promise<{ w: number; h: number } | null> =>
    new Promise((resolve) => {
      const im = new Image()
      im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight })
      im.onerror = () => resolve(null)
      im.src = src
    })
  const finishPhotoPins = (): void => {
    setPhotoPins(false)
    setTool('select')
    setSelection(null)
    setCoach(null)
    setStatus({ kind: 'info', text: 'Pins placed. The checklist shows what to add next.' })
  }
  /** Crop mode with a hint saying what to drag. */
  /** Open the crop frame on the front photo (`fresh` when it was only just loaded). */
  const startCrop = (fresh?: string): void => {
    const current = fresh ?? part.imageData
    setPhotoPins(false)
    setSelection(null)
    if (!current) {
      setStatus({ kind: 'info', text: 'Choose a photo first, then crop it to the board.' })
      return
    }
    const layer = fresh ? { x: 0, y: 0, w: 1, h: 1 } : faceImageLayer(part, 'front')
    const fills =
      Math.abs(layer.x) < 0.005 && Math.abs(layer.y) < 0.005 && Math.abs(layer.w - 1) < 0.005 && Math.abs(layer.h - 1) < 0.005
    if (!fills || side !== 'front') {
      // A photo placed by hand in Shape and layers: crop it with a dragged box.
      setTool('crop')
      setCoach({ text: 'Drag a box around the part of the photo to keep.' })
      return
    }
    setTool('select')
    const known = fresh ? undefined : cropSources.current.get(current)
    const rect = known?.rect ?? FULL_CROP
    setCropEdit({ src: known?.src ?? current, rect, from: rect, bg: known?.bg ?? false })
    setCoach({ text: 'Drag the handles to frame the board, then press Use this crop.' })
  }
  const beginPhotoPins = (): void => {
    setPanelMode('guide')
    setSide('front')
    setTool('pin')
    setPhotoPins(true)
    setCoach({
      step: '1',
      text: `${tapWord} each pin on the photo, then type its name.`,
      action: { label: 'That’s all the pins', run: finishPhotoPins }
    })
  }
  /** A new part with `src` as its front photo, filling the board, sized to the
   *  photo's shape (25 mm wide until the author says otherwise). */
  const startFromPhoto = async (src: string, base: Partial<PartDefinition> = {}): Promise<void> => {
    const flat = await flattenImportedImage(src)
    const size = await imageSize(flat)
    const width = 25
    const height = size && size.w > 0 ? Math.round(((width * size.h) / size.w) * 10) / 10 : 25
    loadSeed(
      withShapesFromFeatures(
        withPinPositions({
          ...blankPart(),
          name: '',
          headers: [],
          dimensions: { width, height },
          imageData: flat,
          imageLayer: { x: 0, y: 0, w: 1, h: 1 },
          layerVisibility: { ...DEFAULT_LAYERS, image: true },
          ...base
        })
      )
    )
    setImageOriginal({ side: 'front', data: flat, layer: { x: 0, y: 0, w: 1, h: 1 } })
    setStartOpen(false)
    setFitSignal((n) => n + 1)
    if (base.headers?.length) return
    // First tidy the photo: crop it to the board, then the pins.
    setPanelMode('guide')
    setSide('front')
    setWizStep('photo')
    startCrop(flat)
  }
  const copyFromPart = (sp: StartPart): void => {
    const { mesh: _mesh, sourceHash: _hash, ...rest } = sp.part
    void _mesh
    void _hash
    loadSeed(
      withShapesFromFeatures(
        withPinPositions({
          ...rest,
          id: sanitisePartId(`${sp.part.id}-copy`) || 'my-part',
          name: `${sp.part.name} (copy)`,
          version: '0.1.0'
        })
      )
    )
    setStartOpen(false)
    setFitSignal((n) => n + 1)
    setStatus({ kind: 'info', text: `Copied ${sp.part.name}. Change what differs, then Save.` })
  }
  const startFromProduct = async (res: ProductPageResult): Promise<void> => {
    const info = res.info ?? {}
    const base: Partial<PartDefinition> = {
      ...(info.name ? { name: info.name, id: sanitisePartId(info.name) || 'my-part' } : {}),
      ...(info.description ? { description: info.description } : {}),
      ...(info.manufacturer ? { manufacturer: info.manufacturer } : {})
    }
    if (res.imageData) await startFromPhoto(res.imageData, base)
    else {
      loadSeed(
        withShapesFromFeatures(withPinPositions({ ...blankPart(), name: '', headers: [], ...base }))
      )
      setStartOpen(false)
    }
    if (info.pinNames?.length) {
      // Found a pin list: show it to check before it lands on the board.
      setPhotoPins(false)
      setTool('select')
      setCoach(null)
      setPinsDraft(info.pinNames.join(', '))
      setPanelMode('pins')
    } else if (!res.imageData) {
      setPinsDraft('')
      setPanelMode('pins')
    }
    setStatus({
      kind: 'info',
      text: `Read ${info.name ?? 'the page'}${res.imageData ? ' and its photo' : ''}${info.pinNames ? ` and ${info.pinNames.length} pin names` : ''}.`
    })
  }
  const applyTypedPins = (pins: PartPin[], placement: PinRowPlacement): void => {
    setPart((d) =>
      withPinPositions({
        ...d,
        headers: headersFromPins(pins, placement),
        dimensions: boardSizeForPins(pins.length, placement, {
          width: d.dimensions?.width || 20,
          height: d.dimensions?.height || 20
        })
      })
    )
    setRoleChosen(new Set())
    setSelection(null)
    setPanelMode('guide')
    setPhotoPins(false)
    setTool('select')
    setCoach(null)
    setFitSignal((n) => n + 1)
    setStatus({
      kind: 'ok',
      text: `Added ${pins.length} pin${pins.length === 1 ? '' : 's'}. Tap one to change it.`
    })
  }
  const pickFacePhoto = (face: PartSide): void => {
    const go = (): void => photoInputRef.current?.click()
    if (face !== side) {
      flipBoard()
      setTimeout(go, 50)
    } else go()
  }
  const onGuidePhoto = (e: React.ChangeEvent<HTMLInputElement>): void => {
    setPanelMode('guide')
    onPickImage(e)
  }
  const stepPin = (dir: 1 | -1): void => {
    if (selPinIndex < 0) return
    if (photoPins && dir === 1) {
      // Back to clicking: the next click on the photo adds the next pin.
      setSelection(null)
      setTool('pin')
      setCoach({
        step: String(pinOrder.length + 1),
        text: `${tapWord} the next pin on the photo.`,
        action: { label: 'That’s all the pins', run: finishPhotoPins }
      })
      return
    }
    const next = selPinIndex + dir
    if (next < 0) return
    if (next >= pinOrder.length) {
      setSelection(null)
      setStatus({ kind: 'ok', text: 'That was the last pin.' })
      return
    }
    setSelection({ type: 'pin', ...pinOrder[next] })
  }
  const firstUnnamedPin = (): { hi: number; pi: number } | undefined =>
    pinOrder.find(({ hi, pi }) => isPlaceholderPinName(part.headers[hi]?.pins[pi]?.name))

  const completeness = partCompleteness(part)
  const pinCount = pinOrder.length
  const named = pinOrder.filter(
    ({ hi, pi }) => !isPlaceholderPinName(part.headers[hi]?.pins[pi]?.name)
  ).length
  const has = (id: string): boolean => completeness.items.find((i) => i.id === id)?.done ?? false
  const applies = (id: string): boolean => completeness.items.some((i) => i.id === id)
  const guideItems: GuideItem[] = [
    {
      id: 'name',
      label: 'Name',
      sub: part.name.trim() || 'What is printed on it, or what the shop calls it',
      done: !!part.name.trim(),
      action: part.name.trim()
        ? undefined
        : { label: 'Name it', run: () => titleRef.current?.focus() }
    },
    {
      id: 'pins',
      label: 'Pins',
      sub: pinCount
        ? `${pinCount} pin${pinCount === 1 ? '' : 's'}`
        : 'Click them on the photo, or type their names',
      done: pinCount > 0,
      action: {
        label: pinCount ? 'Retype' : faceImageData ? 'Click them' : 'Add pins',
        run: () => {
          if (!pinCount && faceImageData) beginPhotoPins()
          else {
            setPinsDraft(pinOrder.map(({ hi, pi }) => part.headers[hi].pins[pi].name).join(', '))
            setPanelMode('pins')
          }
        }
      }
    },
    ...(pinCount
      ? [
          {
            id: 'pin-names',
            label: 'What each pin does',
            sub:
              named === pinCount
                ? 'Every pin has a name and a job'
                : `${named} of ${pinCount} named`,
            done: named === pinCount,
            action: {
              label: named === pinCount ? 'Check' : 'Name pins',
              run: () => {
                const target = firstUnnamedPin() ?? pinOrder[0]
                if (target) setSelection({ type: 'pin', ...target })
              }
            }
          }
        ]
      : []),
    {
      id: 'photo-front',
      label: 'A photo or drawing',
      sub: has('photo-front') ? 'Front photo added' : 'So people recognise it on the bench',
      done: has('photo-front'),
      action: {
        label: has('photo-front') ? 'Replace' : 'Add photo',
        run: () => pickFacePhoto('front')
      }
    },
    {
      id: 'description',
      label: 'What it does',
      sub: part.description?.trim() || 'One sentence, for the parts list',
      done: has('description'),
      expand: (
        <div className="pg-check__field">
          <textarea
            className="pg-input"
            value={part.description ?? ''}
            placeholder="Measures temperature, pressure and humidity over I2C."
            onChange={(e) => patch({ description: e.target.value })}
            aria-label="What it does"
          />
        </div>
      )
    },
    ...(applies('driver')
      ? [
          {
            id: 'driver',
            label: 'How to code it',
            sub: has('driver') ? 'Driver linked' : 'The MicroPython driver or library it uses',
            done: has('driver'),
            expand: (
              <>
                <I2cSection part={part} patch={patch} existingParts={existingParts} />
                <DriversSection part={part} patch={patch} libraryId={openedLibId} />
              </>
            )
          }
        ]
      : []),
    {
      id: 'manufacturer',
      label: 'Who makes it',
      sub: part.manufacturer?.trim() || 'Adafruit, Pimoroni, Seeed…',
      done: has('manufacturer'),
      expand: (
        <div className="pg-check__field">
          <input
            className="pg-input"
            value={part.manufacturer ?? ''}
            placeholder="Who makes it"
            onChange={(e) => patch({ manufacturer: e.target.value })}
            aria-label="Who makes it"
          />
        </div>
      )
    },
    {
      id: 'dimensions',
      label: 'Size',
      sub:
        part.dimensions?.width && part.dimensions?.height
          ? `${part.dimensions.width} × ${part.dimensions.height} mm`
          : 'Width and height in millimetres',
      done: has('dimensions'),
      expand: (
        <div className="pg-check__field">
          <input
            className="pg-input"
            type="number"
            min={1}
            step={0.1}
            value={part.dimensions?.width ?? ''}
            onChange={(e) =>
              patch({
                dimensions: {
                  width: Number(e.target.value) || 0,
                  height: part.dimensions?.height ?? 0
                }
              })
            }
            aria-label="Width in millimetres"
          />
          <span>×</span>
          <input
            className="pg-input"
            type="number"
            min={1}
            step={0.1}
            value={part.dimensions?.height ?? ''}
            onChange={(e) =>
              patch({
                dimensions: {
                  width: part.dimensions?.width ?? 0,
                  height: Number(e.target.value) || 0
                }
              })
            }
            aria-label="Height in millimetres"
          />
          <span className="pg-muted">mm</span>
        </div>
      )
    },
    {
      id: 'photo-back',
      label: 'A photo of the back',
      sub: has('photo-back') ? 'Back photo added' : 'Handy when the labels are underneath',
      done: has('photo-back'),
      optional: true,
      action: { label: has('photo-back') ? 'Replace' : 'Add', run: () => pickFacePhoto('rear') }
    },
    {
      id: 'help',
      label: 'How-to notes',
      sub: has('help') ? 'Notes written' : 'Wiring tips and gotchas',
      done: has('help'),
      optional: true,
      action: {
        label: has('help') ? 'Edit' : 'Write',
        run: () => {
          setDetailsOpen(true)
          setPanelMode('advanced')
        }
      }
    },
    {
      id: 'model-3d',
      label: '3D model',
      sub: has('model-3d')
        ? 'Model linked'
        : hasBasicBoard(part)
          ? 'A basic board, made from your drawing'
          : 'For the Build view',
      done: has('model-3d'),
      optional: true,
      action: { label: has('model-3d') ? 'Open' : 'Add', run: () => setView('model') }
    }
  ]

  // --- The five guided steps (Photo, Pins, Sockets, Details, Share) -----------
  const [wizStep, setWizStep] = useState<WizardStep>(() =>
    isNew || !initial ? 'photo' : 'pins'
  )
  // The author said "no sockets" (or walked past the step), so it reads as done.
  const [socketsSeen, setSocketsSeen] = useState(false)
  // A socket kind waiting for a tap on the board.
  const [pendingSocket, setPendingSocket] = useState<PartConnectorKind | null>(null)
  // A row of pins being laid out: its two ends, then how many and their names.
  const [row, setRow] = useState<{
    a?: RowPoint
    b?: RowPoint
    count: number
    names: string
    /** Where the row's pins start in the first header. */
    start: number
  } | null>(null)
  // The look picked for all pins: pins added later get it too.
  const [pinLook, setPinLook] = useState<PartPinShape | null>(null)
  const allPins = pinOrder.map(({ hi, pi }) => part.headers[hi].pins[pi])
  const sockets = part.connectors ?? []
  const wizDone: Record<WizardStep, boolean> = {
    photo: has('photo-front'),
    pins: pinCount > 0 && named === pinCount,
    sockets: sockets.length > 0 || socketsSeen,
    details:
      !!part.name.trim() &&
      has('description') &&
      has('manufacturer') &&
      has('dimensions') &&
      (!applies('driver') || has('driver')),
    share: false
  }
  // An existing part opens on the first step with something left to do.
  const openedStepRef = useRef(false)
  useEffect(() => {
    if (openedStepRef.current || isNew || !initial) return
    openedStepRef.current = true
    setSocketsSeen(true)
    setWizStep(firstOpenStep({ ...wizDone, sockets: true }))
    // Once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // --- AI drafts the part from its photo (only once someone has set AI up) ---
  const aiAccess = useAiAccess()
  const chat = useChatProviders()
  const aiReady = aiAccess === 'on' && !!chat.keyStatus?.hasKey
  const [aiBusy, setAiBusy] = useState(false)
  // The steps the draft filled in, until the author says each looks right.
  const [aiCheck, setAiCheck] = useState<ReadonlySet<WizardStep>>(new Set())
  const draftWithAi = async (): Promise<void> => {
    if (aiBusy) return
    const photo = part.imageData
    if (!photo) {
      setStatus({ kind: 'info', text: 'Add a photo of the front first. AI reads the labels printed on the board.' })
      return
    }
    setAiBusy(true)
    setStatus({ kind: 'info', text: `Asking ${chat.provider?.label ?? 'AI'} to read the photo. This can take a minute.` })
    try {
      const image = await photoForAi(photo)
      if (!image) throw new Error('That photo could not be read.')
      const reply = await window.api.llm.sendMessage({
        providerId: chat.providerId,
        model: chat.model,
        silent: true,
        messages: [{ role: 'user', content: partDraftPrompt({ name: part.name }), images: [image] }]
      })
      const draft = parsePartDraft(reply)
      if (!draft) {
        setStatus({ kind: 'info', text: 'AI could not make out a part in that photo. You can add the pins by tapping them.' })
        return
      }
      const layer = faceImageLayer(part, 'front')
      const onBoard = (q: { x: number; y: number }): { x: number; y: number } => ({
        x: Math.min(1, Math.max(0, layer.x + q.x * layer.w)),
        y: Math.min(1, Math.max(0, layer.y + q.y * layer.h))
      })
      const keptPins = pinCount > 0
      const keptSockets = sockets.length > 0
      // Worked out from the part as it is now, not inside the update below.
      const filled = new Set<WizardStep>()
      if (
        (!part.name?.trim() && draft.name) ||
        (!part.description?.trim() && draft.description) ||
        (!part.manufacturer?.trim() && draft.manufacturer)
      )
        filled.add('details')
      if (!keptPins && draft.pins.length) filled.add('pins')
      if (!keptSockets && draft.sockets.length) filled.add('sockets')
      setPart((d) => {
        const next: PartDefinition = { ...d }
        if (!d.name?.trim() && draft.name) next.name = draft.name
        if (!d.description?.trim() && draft.description) next.description = draft.description
        if (!d.manufacturer?.trim() && draft.manufacturer) next.manufacturer = draft.manufacturer
        if (!keptPins && draft.pins.length) {
          const look = draft.pinLook
          const pins = draft.pins.map((q, i) => {
            const base: PartPin = {
              name: `P${i + 1}`,
              type: 'io',
              capabilities: ['digital'],
              number: i + 1,
              ...onBoard(q),
              ...(look ? lookPatch(look) : {})
            }
            return q.name === '?' ? base : renamePinWithGuess(base, q.name, false)
          })
          const headers = d.headers.length ? d.headers : [{ edge: 'left' as const, pins: [] }]
          next.headers = headers.map((h, i) => (i === 0 ? { ...h, pins } : h))
        }
        if (!keptSockets && draft.sockets.length) {
          next.connectors = draft.sockets.map((q, i) => {
            const variant = q.kind === 'grove' ? ('i2c' as const) : undefined
            return { kind: q.kind, variant, ...onBoard(q), pins: standardConnPins(q.kind, variant), z: nextItemZ(d) + i }
          })
        }
        return next
      })
      if (!keptPins && draft.pinLook) setPinLook(draft.pinLook)
      setAiCheck(filled)
      stopPlacing()
      setSelection(null)
      setWizStep(filled.has('pins') ? 'pins' : filled.has('sockets') ? 'sockets' : 'details')
      setStatus({
        kind: 'ok',
        text: draftSummary(draft) + (keptPins || keptSockets ? ' It kept the pins and sockets you had already added.' : '')
      })
    } catch (err) {
      setStatus({ kind: 'error', text: `AI could not draft this part: ${err instanceof Error ? err.message : String(err)}` })
    } finally {
      setAiBusy(false)
    }
  }
  const aiCheckNote = aiCheck.has(wizStep) ? (
    <div className="pw-aicheck" role="note">
      <span className="pw-aicheck__chip">Check</span>
      <span className="pw-aicheck__text">AI drafted this step. Compare it with your board before you share.</span>
      <button
        type="button"
        className="pg-btn"
        onClick={() => setAiCheck((s) => new Set([...s].filter((x) => x !== wizStep)))}
      >
        Looks right
      </button>
    </div>
  ) : null

  const stopPlacing = (): void => {
    setPhotoPins(false)
    setRow(null)
    setPendingSocket(null)
    setCoach(null)
    setTool('select')
  }
  const goStep = (next: WizardStep): void => {
    if (next === wizStep) return
    if (wizStep === 'sockets') setSocketsSeen(true)
    stopPlacing()
    setCropEdit(null)
    if (tool === 'crop' || tool === 'erasebg') setTool('select')
    setSelection(null)
    setPanelMode('guide')
    setView('breadboard')
    setWizStep(next)
    if (next === 'pins' && pinCount === 0 && part.imageData) beginPhotoPins()
  }
  // Selecting a pin or a socket on the photo brings up the step that edits it.
  useEffect(() => {
    if (panelMode !== 'guide') return
    if (selection?.type === 'pin' && wizStep !== 'pins') setWizStep('pins')
    if (selection?.type === 'connector' && wizStep !== 'sockets') setWizStep('sockets')
    // Only when the selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection])
  const lookPatch = (shape: PartPinShape): Pick<PartPin, 'shape' | 'castellated'> => ({
    shape,
    castellated: shape === 'castellated' ? true : undefined
  })
  const setAllPinLooks = (shape: PartPinShape): void => {
    setPinLook(shape)
    setPart((d) => ({
      ...d,
      headers: d.headers.map((h) => ({ ...h, pins: h.pins.map((p) => ({ ...p, ...lookPatch(shape) })) }))
    }))
  }
  // A pin tapped onto the photo after a look was picked for all gets that look.
  useEffect(() => {
    if (!pinLook) return
    if (!allPins.some((p) => p.shape === undefined)) return
    setPart((d) => ({
      ...d,
      headers: d.headers.map((h) => ({
        ...h,
        pins: h.pins.map((p) => (p.shape === undefined ? { ...p, ...lookPatch(pinLook) } : p))
      }))
    }))
    // Runs when a pin is added.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinCount, pinLook])

  /** The row's pins, named and given a job from their names. */
  const rowPins = (r: { a: RowPoint; b: RowPoint; count: number; names: string; start: number }): PartPin[] => {
    const typed = parsePinNames(r.names)
    return rowOfPins(r.a, r.b, r.count).map((pt, i) => {
      const number = r.start + i + 1
      const base: PartPin = {
        name: `P${number}`,
        type: 'io',
        capabilities: ['digital'],
        number,
        x: pt.x,
        y: pt.y,
        ...(pinLook ? lookPatch(pinLook) : {}),
        ...(side === 'rear' ? { side: 'rear' as const } : {})
      }
      return typed[i] ? renamePinWithGuess(base, typed[i], false) : base
    })
  }
  /** Put the row on the board, replacing the pins its last version made. */
  const writeRow = (
    next: { a: RowPoint; b: RowPoint; count: number; names: string; start: number },
    hadCount: number
  ): void => {
    const pins = rowPins(next)
    setPart((d) => {
      const headers = d.headers.length ? d.headers : [{ edge: 'left' as const, pins: [] }]
      return {
        ...d,
        headers: headers.map((h, i) =>
          i !== 0
            ? h
            : { ...h, pins: [...h.pins.slice(0, next.start), ...pins, ...h.pins.slice(next.start + hadCount)] }
        )
      }
    })
    setRow(next)
  }
  const startRow = (): void => {
    stopPlacing()
    setSelection(null)
    setWizStep('pins')
    setRow({ count: 0, names: '', start: part.headers[0]?.pins.length ?? 0 })
    setCoach({ step: '1', text: 'Tap the first pin of the row on the board.' })
  }
  const changeRow = (change: { count?: number; names?: string }): void => {
    if (!row?.a || !row.b) return
    const names = change.names ?? row.names
    const typed = parsePinNames(names).length
    // Typing more names than there are pins grows the row to fit them.
    const count = Math.max(1, Math.min(60, change.count ?? Math.max(row.count, typed)))
    writeRow({ a: row.a, b: row.b, count, names, start: row.start }, row.count)
  }
  const addSocketAt = (kind: PartConnectorKind, x: number, y: number): void => {
    const variant = kind === 'grove' ? ('i2c' as const) : undefined
    const next = [
      ...sockets,
      {
        kind,
        variant,
        x,
        y,
        pins: standardConnPins(kind, variant),
        z: nextItemZ(part),
        ...(side === 'rear' ? { side: 'rear' as const } : {})
      }
    ]
    patch({ connectors: next })
    setSelection({ type: 'connector', index: next.length - 1 })
    setPendingSocket(null)
    setTool('select')
    setCoach({ text: 'Drag it to line it up with the photo. Pick a kind to add another.' })
  }
  /** A tap on the board while a step is waiting for a point. */
  const onWizardPoint = (x: number, y: number): boolean => {
    if (panelMode !== 'guide') return false
    if (pendingSocket) {
      addSocketAt(pendingSocket, x, y)
      return true
    }
    if (row && !row.a) {
      setRow({ ...row, a: { x, y } })
      setCoach({ step: '2', text: 'Now tap the last pin of the row.' })
      return true
    }
    if (row?.a && !row.b) {
      const b = { x, y }
      const count = guessRowCount(row.a, b, {
        width: part.dimensions?.width ?? 0,
        height: part.dimensions?.height ?? 0
      })
      writeRow({ a: row.a, b, count, names: row.names, start: row.start }, 0)
      setCoach(null)
      return true
    }
    return false
  }
  const expandOf = (id: string): ReactNode => guideItems.find((i) => i.id === id)?.expand
  const stepOfItem = (id: string): WizardStep =>
    id === 'photo-front' || id === 'photo-back'
      ? 'photo'
      : id === 'pins' || id === 'pin-names'
        ? 'pins'
        : 'details'
  const missing = guideItems.filter((i) => !i.done && !i.optional)
  const unsaved =
    openedId === null || partContentKey(normalisePart(part)) !== lastSavedRef.current.content
  const wizIndex = WIZARD_STEPS.indexOf(wizStep)
  const prevStep = wizIndex > 0 ? WIZARD_STEPS[wizIndex - 1] : null
  const nextStep = wizIndex < WIZARD_STEPS.length - 1 ? WIZARD_STEPS[wizIndex + 1] : null
  const wizard = panelMode === 'guide' && view === 'breadboard'

  // "Shape and layers" is also in the command palette while the editor is open.
  useEffect(
    () =>
      registerPaletteSource(() => [
        {
          id: 'part-editor.shape-and-layers',
          title: 'Part editor: Shape and layers',
          category: 'Part editor',
          keywords: ['layers', 'size', 'corner radius', 'footprint', 'advanced'],
          hint: 'Layers, board size, corner radius, footprints',
          run: () => setPanelMode('advanced')
        },
        {
          id: 'part-editor.type-pins',
          title: 'Part editor: Type the pin names',
          category: 'Part editor',
          keywords: ['pins', 'paste', 'pinout'],
          run: () => setPanelMode('pins')
        },
        {
          id: 'part-editor.checklist',
          title: 'Part editor: Make it better checklist',
          category: 'Part editor',
          run: () => setPanelMode('guide')
        }
      ]),
    []
  )

  const startParts: StartPart[] = useMemo(
    () =>
      partLibs.flatMap((l) =>
        (l.parts ?? []).map((p) => ({ libraryId: l.id, libraryName: l.name, part: p }))
      ),
    [partLibs]
  )

  return (
    <div className="pe" role="dialog" aria-label="Part Editor" aria-modal="true">
      <header className="pe__bar">
        <button type="button" className="pe__done" onClick={onClose} title="Close the editor">
          <span aria-hidden="true">←</span> Done
        </button>
        <input
          ref={titleRef}
          className="pe__name"
          value={part.name}
          placeholder="Name this part"
          aria-label="Part name"
          size={Math.max(8, Math.min(28, (part.name || 'Name this part').length + 1))}
          onChange={(e) =>
            patch({ name: e.target.value, id: sanitisePartId(e.target.value) || part.id })
          }
        />
        {/* #633: the Standard library is a DEVELOPER save target — writing to it
            edits the seeder-managed copy and strands the part on an old schema
            (#643). With only one target there is nothing to choose, so show where
            the file lands instead of a pointless dropdown. */}
        <div className="pe__libsel" title={saveHint}>
          <span>in</span>
          {targets.length > 1 ? (
            <select
              value={libId}
              onChange={(e) => setLibId(e.target.value)}
              aria-label="Library to save into"
            >
              {targets.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          ) : (
            <strong className="pe__libsel-one">{targets[0]?.name ?? 'My Parts'}</strong>
          )}
          {partsFolder && (
            <button
              type="button"
              className="pe__libsel-path"
              onClick={() => void window.api.parts.openPartsFolder?.()}
              title={`Open ${partsFolder}`}
            >
              {partsFolder}
            </button>
          )}
        </div>
        <div className="pe__viewtabs" role="tablist" aria-label="Editor view" hidden={wizard}>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'breadboard'}
            className={`pe__tab${view === 'breadboard' ? ' is-active' : ''}`}
            onClick={() => setView('breadboard')}
          >
            Picture
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'schematic'}
            className={`pe__tab${view === 'schematic' ? ' is-active' : ''}`}
            onClick={() => setView('schematic')}
          >
            Schematic
          </button>
          {/* #741: the 3-D model's home. Always offered — a part with no mesh
              yet is exactly who needs it, since this is where one is linked. */}
          <button
            type="button"
            role="tab"
            aria-selected={view === 'model'}
            className={`pe__tab${view === 'model' ? ' is-active' : ''}`}
            onClick={() => setView('model')}
          >
            3D
          </button>
        </div>
        <div className="pe__bar-actions">
          <button
            type="button"
            className="pe__btn"
            onClick={() => setStartOpen(true)}
            title="Start a new part"
          >
            New
          </button>
          {wizard && (
            <>
              <button
                type="button"
                className="pe__btn pe__btn--undo"
                onClick={undo}
                aria-disabled={!canUndo}
                title="Undo"
              >
                Undo
              </button>
              <button
                type="button"
                className="pe__btn pe__btn--undo"
                onClick={redo}
                aria-disabled={!canRedo}
                title="Redo"
              >
                Redo
              </button>
            </>
          )}
          {/* In the steps the green button is the step's own Next, so Save is plain. */}
          <button
            type="button"
            className={`pe__btn${wizard ? ' pe__btn--save' : ' pe__btn--primary'}`}
            onClick={save}
            title="Save this part"
          >
            Save
          </button>
        </div>
      </header>

      {status && (
        <div className={`pe__status pe__status--${status.kind}`} role="status">
          {status.text}
          {status.action && (
            <button type="button" className="pe__status-action" onClick={status.action.run}>
              {status.action.label}
            </button>
          )}
        </div>
      )}

      <div className="pe__body">
        {view === 'breadboard' ? (
          <>
            {/* Canvas takes the lion's share on the LEFT */}
            <div className="pe__canvaspane">
              <div className="pe__toolbar" hidden={wizard}>
                <button
                  type="button"
                  className={`pe__iconbtn${tool === 'select' ? ' is-active' : ''}`}
                  onClick={() => setTool('select')}
                  title="Select & move objects"
                  aria-label="Select"
                >
                  {ICON.select}
                </button>
                <button
                  type="button"
                  className={`pe__iconbtn${tool === 'move' ? ' is-active' : ''}`}
                  onClick={() => setTool('move')}
                  title="Pan (drag); scroll to zoom"
                  aria-label="Pan"
                >
                  {ICON.pan}
                </button>
                <button
                  type="button"
                  className="pe__iconbtn"
                  onClick={() => setFitSignal((n) => n + 1)}
                  title="Fit / reset the view"
                  aria-label="Fit"
                >
                  {ICON.fit}
                </button>
                <span className="pe__divider" />
                <button
                  type="button"
                  className="pe__iconbtn"
                  onClick={() => void rotateBoard('ccw')}
                  title="Rotate the board 90° left"
                  aria-label="Rotate left"
                >
                  {ICON.rotateLeft}
                </button>
                <button
                  type="button"
                  className="pe__iconbtn"
                  onClick={() => void rotateBoard('cw')}
                  title="Rotate the board 90° right"
                  aria-label="Rotate right"
                >
                  {ICON.rotateRight}
                </button>
                <span className="pe__divider" />
                <button
                  type="button"
                  className="pe__iconbtn"
                  onClick={undo}
                  disabled={!canUndo}
                  title={withKeys('Undo', modKeys('Z'))}
                  aria-label="Undo"
                >
                  {ICON.undo}
                </button>
                <button
                  type="button"
                  className="pe__iconbtn"
                  onClick={redo}
                  disabled={!canRedo}
                  title={withKeys('Redo', redoKeys())}
                  aria-label="Redo"
                >
                  {ICON.redo}
                </button>
                <span className="pe__divider" />
                <ShapesMenu tool={tool} setTool={setTool} />
                <button
                  type="button"
                  className={`pe__iconbtn${tool === 'text' ? ' is-active' : ''}`}
                  onClick={() => setTool('text')}
                  title="Add a text label"
                  aria-label="Text"
                >
                  {ICON.text}
                </button>
                <button
                  type="button"
                  className={`pe__iconbtn${tool === 'hole' ? ' is-active' : ''}`}
                  onClick={() => setTool('hole')}
                  title="Add a mounting hole"
                  aria-label="Mounting hole"
                >
                  {ICON.hole}
                </button>
                <button
                  type="button"
                  className={`pe__iconbtn${tool === 'button' ? ' is-active' : ''}`}
                  onClick={() => setTool('button')}
                  title="Add a push-button"
                  aria-label="Push-button"
                >
                  {ICON.button}
                </button>
              </div>
              <div className={`pe__canvas-stage${flipping ? ' is-flipping' : ''}`}>
                <PartCanvas
                  part={part}
                  visible={visible}
                  locked={locked}
                  showGrid={showGrid}
                  showRulers
                  snap={snap}
                  lockAspect={lockImageAspect}
                  imageNativeAspect={imageNativeAspect}
                  tool={tool}
                  selection={selection}
                  groupSelect={groupSelect ?? undefined}
                  deleteRequest={deleteRequest ?? undefined}
                  onGroupDuplicated={selectGroup}
                  onChange={setPart}
                  peek={peek}
                  onSelect={(sel) => {
                    setSelection(sel)
                    setPeek(null)
                  }}
                  onNotify={(msg) => setStatus({ kind: 'info', text: msg })}
                  onEraseImageAt={eraseBgAt}
                  eraseRadius={eraseRadius}
                  onEraseStroke={(pts) => void eraseBgStroke(pts)}
                  onPickPoint={onWizardPoint}
                  guided={wizard}
                  onCropImage={(sel) => void cropImageTo(sel)}
                  onToggleGrid={() => setShowGrid((g) => !g)}
                  onToggleSnap={() => setSnap((s) => !s)}
                  resetSignal={fitSignal}
                  side={side}
                />
                {
                  <button
                    type="button"
                    className="pe__flip"
                    onClick={flipBoard}
                    disabled={flipping}
                    title={
                      side === 'front'
                        ? 'Show the back of the board'
                        : 'Show the front of the board'
                    }
                    aria-label={
                      side === 'front'
                        ? 'Show the back of the board'
                        : 'Show the front of the board'
                    }
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                      {/* A board seen edge-on, mid-turn, with the arrows that got it there. */}
                      <ellipse
                        cx="8"
                        cy="8"
                        rx="3"
                        ry="6.4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                      />
                      <path
                        d="M2.2 4.4A6.6 6.6 0 0 1 8 1.4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                      />
                      <path
                        d="M13.8 11.6A6.6 6.6 0 0 1 8 14.6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                      />
                      <path
                        d="M1.2 2.2l1 2.4 2.4-1"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M14.8 13.8l-1-2.4-2.4 1"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>{side === 'front' ? 'Flip to back' : 'Flip to front'}</span>
                  </button>
                }
                {wizard && cropEdit && (
                  <PhotoCropper
                    src={cropEdit.src}
                    rect={cropEdit.rect}
                    onChange={(rect) => setCropEdit((c) => (c ? { ...c, rect } : c))}
                  />
                )}
                {wizard && !cropEdit && (
                  <div className="pw-tools" role="toolbar" aria-label="Tools">
                    {(
                      [
                        ['select', 'Select', ICON.select],
                        ['move', 'Move', ICON.pan],
                        ['pin', 'Pin', ICON.pin],
                        ['hole', 'Hole', ICON.hole],
                        ['text', 'Label', ICON.text]
                      ] as [CanvasTool, string, JSX.Element][]
                    ).map(([t, label, icon]) => (
                      <button
                        key={t}
                        type="button"
                        className={`pw-tool${tool === t && !row && !pendingSocket ? ' is-on' : ''}`}
                        aria-pressed={tool === t}
                        onClick={() => {
                          setRow(null)
                          setPendingSocket(null)
                          if (t !== 'pin') {
                            setPhotoPins(false)
                            setCoach(null)
                          }
                          setTool(t)
                        }}
                      >
                        {icon}
                        <span>{label}</span>
                      </button>
                    ))}
                    <button type="button" className={`pw-tool${row ? ' is-on' : ''}`} onClick={startRow}>
                      {ICON.row}
                      <span>Row of pins</span>
                    </button>
                    <button
                      type="button"
                      className={`pw-tool${wizStep === 'sockets' ? ' is-on' : ''}`}
                      onClick={() => goStep('sockets')}
                    >
                      {ICON.socket}
                      <span>Socket</span>
                    </button>
                    <button type="button" className="pw-tool" onClick={() => setFitSignal((n) => n + 1)}>
                      {ICON.fit}
                      <span>Fit</span>
                    </button>
                  </div>
                )}
                {coach && (
                  <CoachHint
                    step={coach.step}
                    text={coach.text}
                    onClose={() => setCoach(null)}
                    action={coach.action}
                  />
                )}
                {selPin && selection?.type === 'pin' && panelMode === 'pins' && (
                  <PinCard
                    pin={selPin}
                    index={selPinIndex}
                    total={pinOrder.length}
                    roleChosen={roleChosen.has(pinKey(selection.hi, selection.pi))}
                    nextLabel={
                      photoPins
                        ? 'Next pin'
                        : selPinIndex === pinOrder.length - 1
                          ? 'Finish'
                          : 'Next pin'
                    }
                    onRename={(name) =>
                      updatePin(selection.hi, selection.pi, (p) => {
                        const next = renamePinWithGuess(
                          p,
                          name,
                          roleChosen.has(pinKey(selection.hi, selection.pi))
                        )
                        if (!photoPins) return next
                        // A pin clicked onto a photo is numbered by click order, not
                        // given a made-up GPIO (a sensor's VIN is not GPIO 0).
                        const { gpio: _gpio, ...rest } = next
                        void _gpio
                        return { ...rest, number: selPinIndex + 1 }
                      })
                    }
                    onRole={(role) => {
                      const key = pinKey(selection.hi, selection.pi)
                      setRoleChosen((s) => new Set(s).add(key))
                      updatePin(selection.hi, selection.pi, (p) => applyPinRole(p, role))
                    }}
                    onPrev={() => stepPin(-1)}
                    onNext={() => stepPin(1)}
                    onClose={() => setSelection(null)}
                    onMore={() => setPanelMode('advanced')}
                  />
                )}
              </div>
            </div>

            {/* The right panel: Make it better (default), Type the pin names, or the
                full Shape and layers stack. */}
            {panelMode === 'guide' && (
              <WizardPanel
                step={wizStep}
                done={wizDone}
                onStep={goStep}
                footer={
                  cropEdit ? (
                    <>
                      <button type="button" className="pg-btn" onClick={cancelCrop}>
                        Cancel
                      </button>
                      <span className="pw-nav__grow" />
                      <button type="button" className="pg-btn pg-btn--go" onClick={() => void applyCrop()}>
                        Use this crop
                      </button>
                    </>
                  ) : (
                  <>
                    {prevStep && (
                      <button type="button" className="pg-btn" onClick={() => goStep(prevStep)}>
                        ← Back
                      </button>
                    )}
                    {wizStep === 'sockets' && sockets.length === 0 && (
                      <button type="button" className="pg-link" onClick={() => goStep('details')}>
                        No sockets
                      </button>
                    )}
                    <span className="pw-nav__grow" />
                    {nextStep ? (
                      <button type="button" className="pg-btn pg-btn--go" onClick={() => goStep(nextStep)}>
                        Next: {WIZARD_STEP_LABEL[nextStep]} →
                      </button>
                    ) : (
                      <button type="button" className="pg-btn pg-btn--go" onClick={() => void save()}>
                        {unsaved ? 'Save' : 'Saved'}
                      </button>
                    )}
                  </>
                  )
                }
              >
                {selection && selection.type !== 'pin' && !(selection.type === 'connector' && wizStep === 'sockets') && (
                  <div className="pg-selected">
                    <div className="pg-panel__back">
                      <strong>Selected</strong>
                      <button type="button" className="pg-btn" onClick={() => setSelection(null)}>
                        Done
                      </button>
                    </div>
                    <div className="pe__panels pe__panels--inline">
                      <Inspector
                        part={part}
                        selection={selection}
                        names={names}
                        propRows={propRows}
                        setProps={setProps}
                        detailsOpen={detailsOpen}
                        setDetailsOpen={setDetailsOpen}
                        fileId={fileId}
                        fileInputRef={fileInputRef}
                        onPickImage={onPickImage}
                        removeImage={removeImage}
                        setImageLayer={setImageLayer}
                        lockImageAspect={lockImageAspect}
                        onToggleLockAspect={toggleLockAspect}
                        patch={patch}
                        setPart={setPart}
                        deleteSelection={deleteSelection}
                        footprints={footprints}
                        onSelect={setSelection}
                        footprintOps={footprintOps}
                        existingParts={existingParts}
                        libraryId={openedLibId}
                      />
                    </div>
                  </div>
                )}
                {aiCheckNote}
                {wizStep === 'photo' && (
                  <>
                    <StepHead
                      title={has('photo-front') ? 'The photo' : 'Add a photo'}
                      lead="A photo taken straight on, filling the frame, works best. No photo? Skip this and draw the pins on a plain board."
                    />
                    <div className="pw-actions">
                      <StepAction
                        label={has('photo-front') ? 'Replace the photo' : 'Choose a photo'}
                        sub="The front of the board"
                        onClick={() => pickFacePhoto('front')}
                      />
                      <StepAction
                        label={has('photo-back') ? 'Replace the back' : 'Add the back'}
                        sub="Optional"
                        onClick={() => pickFacePhoto('rear')}
                      />
                      {aiReady && (
                        <StepAction
                          label={aiBusy ? 'Reading the photo…' : 'Let AI draft it'}
                          sub="Pins, sockets and details from the photo"
                          onClick={() => void draftWithAi()}
                        />
                      )}
                    </div>
                    {has('photo-front') && (
                      <>
                        <div className="pw-q">Tidy the photo</div>
                        <div className="pw-actions">
                          <StepAction
                            label="Crop to the board"
                            sub={
                              cropEdit || tool === 'crop'
                                ? 'Drag the handles on the photo'
                                : part.imageData && cropSources.current.has(part.imageData)
                                  ? 'Change the crop'
                                  : 'Cut away what is around it'
                            }
                            on={!!cropEdit || tool === 'crop'}
                            onClick={() => {
                              if (cropEdit) cancelCrop()
                              else if (tool === 'crop') {
                                setTool('select')
                                setCoach(null)
                              } else startCrop()
                            }}
                          />
                          <StepAction
                            label="Remove the background"
                            sub="For a photo on a plain backdrop"
                            onClick={() => {
                              setCropEdit(null)
                              setTool('select')
                              setCoach(null)
                              void autoRemoveBg()
                            }}
                          />
                          <StepAction
                            label="Erase a leftover patch"
                            sub={
                              tool === 'erasebg'
                                ? eraseRadius > 0
                                  ? 'Tap or drag on the photo'
                                  : 'Tap the patch on the photo'
                                : 'Tap what should not be there'
                            }
                            on={tool === 'erasebg'}
                            onClick={() => {
                              if (tool === 'erasebg') {
                                setTool('select')
                                setCoach(null)
                              } else {
                                setCropEdit(null)
                                setPhotoPins(false)
                                setTool('erasebg')
                                setCoach({ text: `${tapWord} a patch of background on the photo to erase it.` })
                              }
                            }}
                          />
                          {canResetBg && (
                            <StepAction
                              label="Start again"
                              sub="Back to the photo you chose"
                              onClick={() => {
                                setCropEdit(null)
                                setTool('select')
                                setCoach(null)
                                resetBg()
                              }}
                            />
                          )}
                          <StepAction label="Turn left" sub="A quarter turn" onClick={() => void rotateBoard('ccw')} />
                          <StepAction label="Turn right" sub="A quarter turn" onClick={() => void rotateBoard('cw')} />
                        </div>
                        {tool === 'erasebg' && (
                          <label className="pw-label pw-erase">
                            Eraser size
                            <span className="pw-erase__row">
                              <input
                                type="range"
                                min={0}
                                max={0.16}
                                step={0.005}
                                value={eraseRadius}
                                onChange={(e) => setEraseRadius(Number(e.target.value))}
                              />
                              <span className="pw-erase__value">
                                {eraseRadius <= 0
                                  ? 'Patch only'
                                  : part.dimensions?.width
                                    ? `${Math.round(eraseRadius * 2 * part.dimensions.width * 10) / 10} mm`
                                    : `${Math.round(eraseRadius * 200)}%`}
                              </span>
                            </span>
                            <span className="pw-erase__hint">
                              {eraseRadius <= 0
                                ? 'A tap clears the patch of one colour under it. Slide right for a round eraser.'
                                : 'Tap a mounting hole to clear it, or drag around a rounded corner. Undo takes back a stroke.'}
                            </span>
                          </label>
                        )}
                      </>
                    )}
                    <div className="pw-label">
                      Size in millimetres
                      {expandOf('dimensions')}
                    </div>
                    <p className="pw-note">
                      Measure the board and type its real width. Sockets and pins are drawn to scale
                      from it.
                    </p>
                    <p className="pw-note">
                      Pins are easiest to read with the main rows down the left and right sides.
                    </p>
                  </>
                )}
                {wizStep === 'pins' && row && (
                  <>
                    <StepHead
                      title="A row of pins"
                      lead={
                        row.b
                          ? 'Set how many there are and type their names in order.'
                          : 'Tap the first pin and the last pin on the board. Snakie spaces the rest evenly.'
                      }
                    />
                    {row.b && (
                      <>
                        <div className="pw-label">
                          How many pins
                          <div className="pw-count">
                            <button
                              type="button"
                              className="pg-btn"
                              aria-label="One fewer"
                              onClick={() => changeRow({ count: row.count - 1 })}
                            >
                              −
                            </button>
                            <input
                              className="pg-input"
                              type="number"
                              min={1}
                              max={60}
                              value={row.count}
                              aria-label="How many pins"
                              onChange={(e) => changeRow({ count: Number(e.target.value) || 1 })}
                            />
                            <button
                              type="button"
                              className="pg-btn"
                              aria-label="One more"
                              onClick={() => changeRow({ count: row.count + 1 })}
                            >
                              +
                            </button>
                          </div>
                        </div>
                        <label className="pw-label">
                          Names, in order
                          <input
                            className="pg-input"
                            value={row.names}
                            placeholder="VIN GND SCL SDA"
                            spellCheck={false}
                            autoCapitalize="characters"
                            onChange={(e) => changeRow({ names: e.target.value })}
                          />
                        </label>
                        <PinList
                          pins={(part.headers[0]?.pins ?? []).slice(row.start, row.start + row.count)}
                          selected={-1}
                          onPick={(i) => {
                            setRow(null)
                            setSelection({ type: 'pin', hi: 0, pi: row.start + i })
                          }}
                        />
                      </>
                    )}
                    <div className="pw-row">
                      <button
                        type="button"
                        className="pg-btn pg-btn--next"
                        onClick={() => {
                          setRow(null)
                          setCoach(null)
                        }}
                      >
                        {row.b ? 'Done with this row' : 'Cancel'}
                      </button>
                      {row.b && (
                        <button type="button" className="pg-btn" onClick={startRow}>
                          Add another row
                        </button>
                      )}
                    </div>
                  </>
                )}
                {wizStep === 'pins' && !row && selPin && selection?.type === 'pin' && (
                  <>
                    <PinCard
                      pin={selPin}
                      index={selPinIndex}
                      total={pinOrder.length}
                      roleChosen={roleChosen.has(pinKey(selection.hi, selection.pi))}
                      onRename={(name) =>
                        updatePin(selection.hi, selection.pi, (p) => {
                          const next = renamePinWithGuess(
                            p,
                            name,
                            roleChosen.has(pinKey(selection.hi, selection.pi))
                          )
                          if (!photoPins) return next
                          // A pin clicked onto a photo is numbered by click order, not
                          // given a made-up GPIO (a sensor's VIN is not GPIO 0).
                          const { gpio: _gpio, ...rest } = next
                          void _gpio
                          return { ...rest, number: selPinIndex + 1 }
                        })
                      }
                      onRole={(role) => {
                        const key = pinKey(selection.hi, selection.pi)
                        setRoleChosen((s) => new Set(s).add(key))
                        updatePin(selection.hi, selection.pi, (p) => applyPinRole(p, role))
                      }}
                      onPrev={() => stepPin(-1)}
                      onNext={() => stepPin(1)}
                      onClose={() => setSelection(null)}
                      onMore={() => setPanelMode('advanced')}
                    />
                    <PinLookPicker
                      value={selPin.shape ?? (selPin.castellated ? 'castellated' : 'square')}
                      onPick={(shape) =>
                        updatePin(selection.hi, selection.pi, (p) => ({ ...p, ...lookPatch(shape) }))
                      }
                    />
                    {pinCount > 1 && (
                      <button
                        type="button"
                        className="pg-link"
                        onClick={() =>
                          setAllPinLooks(selPin.shape ?? (selPin.castellated ? 'castellated' : 'square'))
                        }
                      >
                        Use this look for all {pinCount} pins
                      </button>
                    )}
                    <div className="pw-row">
                      <button type="button" className="pg-btn" onClick={() => stepPin(-1)}>
                        ← Pin before
                      </button>
                      <button type="button" className="pg-btn pg-btn--next" onClick={() => stepPin(1)}>
                        {photoPins ? 'Tap the next pin' : selPinIndex === pinOrder.length - 1 ? 'Done' : 'Next pin →'}
                      </button>
                      <span className="pw-nav__grow" />
                      <button type="button" className="pg-link" onClick={deleteSelection}>
                        Remove pin
                      </button>
                    </div>
                    <p className="pw-note pw-keys">Enter or Tab moves to the next pin.</p>
                  </>
                )}
                {wizStep === 'pins' && !row && !(selPin && selection?.type === 'pin') && (
                  <>
                    <StepHead
                      title={pinCount ? `${pinCount} pin${pinCount === 1 ? '' : 's'}` : 'Add the pins'}
                      lead={
                        pinCount
                          ? 'Tap a pin to name it and say what it does.'
                          : 'Tap each pin on the board, add a whole row at once, or type the names.'
                      }
                    />
                    <div className="pw-actions">
                      <StepAction
                        label="Tap each pin"
                        sub="One at a time"
                        on={photoPins}
                        onClick={() => (photoPins ? finishPhotoPins() : beginPhotoPins())}
                      />
                      <StepAction label="A row of pins" sub="First and last, then how many" onClick={startRow} />
                      <StepAction
                        label="Type the names"
                        sub="Or paste a pinout"
                        onClick={() => {
                          setPinsDraft(allPins.map((p) => p.name).join(', '))
                          setPanelMode('pins')
                        }}
                      />
                    </div>
                    {pinCount > 0 && (
                      <>
                        <PinLookPicker
                          label="What do the pins look like?"
                          value={sharedPinLook(allPins)}
                          onPick={setAllPinLooks}
                        />
                        <PinList
                          pins={allPins}
                          selected={-1}
                          onPick={(i) => setSelection({ type: 'pin', ...pinOrder[i] })}
                        />
                      </>
                    )}
                  </>
                )}
                {wizStep === 'sockets' && (
                  <>
                    <StepHead
                      title="Any sockets?"
                      lead="Plug-in sockets wire up in one go. Pick the kind, then tap where it is on the board. Its pins are filled in for you."
                    />
                    <SocketPicker
                      pending={pendingSocket}
                      onPick={(kind) => {
                        setSelection(null)
                        setPhotoPins(false)
                        setRow(null)
                        setTool('select')
                        if (pendingSocket === kind) {
                          setPendingSocket(null)
                          setCoach(null)
                          return
                        }
                        setPendingSocket(kind)
                        setCoach({ text: 'Tap where the socket is on the board.' })
                      }}
                    />
                    {sockets.length > 0 && (
                      <>
                        <div className="pw-q">On this part</div>
                        <ul className="pw-list" aria-label="Sockets on this part">
                          {sockets.map((c, i) => (
                            <li key={i} className="pw-list__item">
                              <button
                                type="button"
                                className={`pw-list__row${selection?.type === 'connector' && selection.index === i ? ' is-on' : ''}`}
                                onClick={() => setSelection({ type: 'connector', index: i })}
                              >
                                <span className="pw-list__name">{socketName(c)}</span>
                                <span className="pw-list__sub">{c.pins.map((x) => x.name).join(' · ')}</span>
                              </button>
                              <span className="pw-list__tools">
                                <button
                                  type="button"
                                  className="pg-btn"
                                  onClick={() =>
                                    patch({
                                      connectors: sockets.map((x, j) =>
                                        j === i ? { ...x, rotation: ((x.rotation ?? 0) + 90) % 360 } : x
                                      )
                                    })
                                  }
                                >
                                  Turn
                                </button>
                                <button
                                  type="button"
                                  className="pg-btn"
                                  onClick={() => {
                                    setSelection(null)
                                    patch({ connectors: sockets.filter((_, j) => j !== i) })
                                  }}
                                >
                                  Remove
                                </button>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                )}
                {wizStep === 'details' && (
                  <>
                    <StepHead title="About this part" />
                    <label className="pw-label">
                      Name
                      <input
                        className="pg-input"
                        value={part.name}
                        placeholder="What is printed on it, or what the shop calls it"
                        onChange={(e) =>
                          patch({ name: e.target.value, id: sanitisePartId(e.target.value) || part.id })
                        }
                      />
                    </label>
                    <div className="pw-label">
                      What it does
                      {expandOf('description')}
                    </div>
                    <div className="pw-label">
                      Who makes it
                      {expandOf('manufacturer')}
                    </div>
                    {applies('driver') && (
                      <div className="pw-label">
                        How to code it
                        {expandOf('driver')}
                      </div>
                    )}
                    <div className="pw-actions">
                      <StepAction
                        label={has('help') ? 'Edit the how-to notes' : 'Write how-to notes'}
                        sub="Optional"
                        onClick={() => {
                          setDetailsOpen(true)
                          setPanelMode('advanced')
                        }}
                      />
                      <StepAction
                        label={
                          has('model-3d')
                            ? 'Open the 3D model'
                            : hasBasicBoard(part)
                              ? 'See it in 3D'
                              : 'Add a 3D model'
                        }
                        sub={hasBasicBoard(part) ? 'Made from your drawing' : 'Optional, for Build'}
                        onClick={() => setView('model')}
                      />
                    </div>
                  </>
                )}
                {wizStep === 'share' && (
                  <>
                    <StepHead
                      title={missing.length === 0 ? 'Ready to use' : 'Nearly there'}
                      lead={
                        missing.length === 0
                          ? unsaved
                            ? 'Everything is there. Save it to keep it in My Parts.'
                            : 'Saved in My Parts. Place it from the parts catalogue in Electronics.'
                          : 'You can save and use it now. These would help other people use it without guessing.'
                      }
                    />
                    {missing.length > 0 && (
                      <ul className="pw-list" aria-label="Still to add">
                        {missing.map((m) => (
                          <li key={m.id}>
                            <button
                              type="button"
                              className="pw-list__row"
                              onClick={() => goStep(stepOfItem(m.id))}
                            >
                              <span className="pw-list__name">{m.label}</span>
                              <span className="pw-list__sub">Add</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <PartShare
                      part={part}
                      libraryId={openedLibId || libId}
                      unsaved={unsaved}
                      onSave={save}
                    />
                    <p className="pw-note">
                      Layers, corner radius, the schematic and the 3D view are in{' '}
                      <button type="button" className="pg-link" onClick={() => setPanelMode('advanced')}>
                        Shape and layers
                      </button>
                    </p>
                  </>
                )}
              </WizardPanel>
            )}
            {panelMode === 'pins' && (
              <PinNamesPanel
                key={pinsDraft}
                existingCount={pinCount}
                initialText={pinsDraft}
                onApply={(pins, _names, placement) => applyTypedPins(pins, placement)}
                onCancel={() => setPanelMode('guide')}
              />
            )}
            <div className="pe__panels pe__panels--right" hidden={panelMode !== 'advanced'}>
              <div className="pg-panel__back">
                <strong>Shape and layers</strong>
                <button type="button" className="pg-btn" onClick={() => setPanelMode('guide')}>
                  ← Back to steps
                </button>
              </div>
              <DetailsSection
                part={part}
                patch={patch}
                propRows={propRows}
                setProps={setProps}
                detailsOpen={detailsOpen}
                setDetailsOpen={setDetailsOpen}
                fileId={fileId}
              />
              <LayersPanel
                variant="layers"
                part={part}
                side={side}
                visible={visible}
                setVisible={setVisible}
                locked={locked}
                setLocked={setLocked}
                tool={tool}
                setTool={setTool}
                selection={selection}
                setSelection={selectFromPanel}
                footprintOps={footprintOps}
                onSelectGroup={selectGroup}
                onDeleteSelected={deleteSelection}
                fileInputRef={fileInputRef}
                onPickImage={onPickImage}
                patch={patch}
                removeImage={removeImage}
                onAutoRemoveBg={autoRemoveBg}
                onResetBg={resetBg}
                canResetBg={canResetBg}
                onZoomToFit={() => void zoomImageToFit()}
                cropRemovesBg={cropRemovesBg}
                setCropRemovesBg={setCropRemovesBg}
                bgTol={bgTol}
                setBgTol={setBgTol}
              />
              <Inspector
                part={part}
                selection={selection}
                names={names}
                propRows={propRows}
                setProps={setProps}
                detailsOpen={detailsOpen}
                setDetailsOpen={setDetailsOpen}
                fileId={fileId}
                fileInputRef={fileInputRef}
                onPickImage={onPickImage}
                removeImage={removeImage}
                setImageLayer={setImageLayer}
                lockImageAspect={lockImageAspect}
                onToggleLockAspect={toggleLockAspect}
                patch={patch}
                setPart={setPart}
                deleteSelection={deleteSelection}
                footprints={footprints}
                onSelect={setSelection}
                footprintOps={footprintOps}
                existingParts={existingParts}
                libraryId={openedLibId}
              />
              {/* Board structure (mounting holes + PCB + image) sits BELOW the
                  selected-item details, so pin editing stays near the top. */}
              <LayersPanel
                variant="board"
                part={part}
                side={side}
                visible={visible}
                setVisible={setVisible}
                locked={locked}
                setLocked={setLocked}
                tool={tool}
                setTool={setTool}
                selection={selection}
                setSelection={selectFromPanel}
                onDeleteSelected={deleteSelection}
                fileInputRef={fileInputRef}
                onPickImage={onPickImage}
                patch={patch}
                removeImage={removeImage}
                onAutoRemoveBg={autoRemoveBg}
                onResetBg={resetBg}
                canResetBg={canResetBg}
                onZoomToFit={() => void zoomImageToFit()}
                cropRemovesBg={cropRemovesBg}
                setCropRemovesBg={setCropRemovesBg}
                bgTol={bgTol}
                setBgTol={setBgTol}
              />
            </div>
          </>
        ) : view === 'schematic' ? (
          <>
            <div className="pe__panels">
              <SchematicPanels part={part} patch={patch} />
            </div>
            <div className="pe__preview">
              <div className="pe__preview-head">
                <span className="pe__preview-title">Schematic symbol</span>
              </div>
              <div className="pe__preview-stage">
                <PartSchematicView part={part} />
              </div>
            </div>
          </>
        ) : (
          <ModelView
            part={part}
            patch={patch}
            libraryId={openedLibId || libId}
            partsFolder={partsFolder}
            onNotify={setStatus}
            onEditPicture={() => setView('breadboard')}
          />
        )}
      </div>
      <input
        ref={photoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        style={{ display: 'none' }}
        onChange={onGuidePhoto}
      />
      {startOpen && (
        <PartStartSheet
          parts={startParts}
          onPhoto={(src) => void startFromPhoto(src)}
          onCopy={copyFromPart}
          onProduct={(res) => void startFromProduct(res)}
          onTypePins={() => {
            loadSeed(
              withShapesFromFeatures(withPinPositions({ ...blankPart(), name: '', headers: [] }))
            )
            setStartOpen(false)
            setPinsDraft('')
            setPanelMode('pins')
          }}
          onBlank={() => {
            loadSeed(
              withShapesFromFeatures(withPinPositions({ ...blankPart(), name: '', headers: [] }))
            )
            setStartOpen(false)
            setPanelMode('guide')
            setWizStep('pins')
            setFitSignal((n) => n + 1)
          }}
          onClose={() => setStartOpen(false)}
          fetchProductPage={window.api.parts.fetchProductPage}
        />
      )}
    </div>
  )
}

// --- Layers panel -----------------------------------------------------------

interface LayersPanelProps {
  part: PartDefinition
  /** Which face is showing — the background controls act on THAT face's photo,
   *  not always the front's (#636 follow-up). */
  side: PartSide
  visible: LayerVisibility
  setVisible: React.Dispatch<React.SetStateAction<LayerVisibility>>
  locked: LayerLocks
  setLocked: React.Dispatch<React.SetStateAction<LayerLocks>>
  tool: CanvasTool
  setTool: (t: CanvasTool) => void
  selection: CanvasSelection
  setSelection: (s: CanvasSelection) => void
  /** Select a whole group (its every member) from a Layers-panel group node (#631). */
  onSelectGroup?: (gid: string) => void
  onDeleteSelected: () => void
  fileInputRef: React.RefObject<HTMLInputElement>
  onPickImage: (e: React.ChangeEvent<HTMLInputElement>) => void
  patch: (p: Partial<PartDefinition>) => void
  /** Remove the background image (only used by the 'layers' variant's bg row). */
  removeImage: () => void
  /** Background-removal controls (the 'layers' variant's bg row). */
  onAutoRemoveBg: () => void
  onResetBg: () => void
  canResetBg: boolean
  /** Trim the photo's transparent margin and scale it to fill the board. */
  onZoomToFit: () => void
  /** Whether a crop also removes the background of what it keeps. */
  cropRemovesBg: boolean
  setCropRemovesBg: (v: boolean) => void
  bgTol: number
  setBgTol: (v: number) => void
  /** Which sections to show: 'layers' = Components + Pins; 'board' = Mounting holes
   *  + PCB + Image. Lets the board layers sit BELOW the selection inspector. */
  variant?: 'layers' | 'board'
  /** Footprint imprint ops — enables the Footprints bucket's "+ Add" picker (#166). */
  footprintOps?: FootprintOps
}

/**
 * The Layers panel — the board "stack", top → bottom: Components, Pins, Mounting
 * holes, PCB. Each layer has a visibility toggle, a count, an add affordance, and
 * a collapsible list of its items (click one to select it on the canvas).
 */
function LayersPanel({
  part,
  side,
  visible,
  setVisible,
  locked,
  setLocked,
  tool,
  setTool,
  selection,
  setSelection,
  onSelectGroup,
  onDeleteSelected,
  fileInputRef,
  onPickImage,
  patch,
  removeImage,
  onAutoRemoveBg,
  onResetBg,
  canResetBg,
  onZoomToFit,
  cropRemovesBg,
  setCropRemovesBg,
  bgTol,
  setBgTol,
  variant = 'layers',
  footprintOps
}: LayersPanelProps): JSX.Element {
  // The photo of the face on screen. Reading `part.imageData` regardless of face
  // is what made the back's controls describe (and delete) the FRONT.
  const faceImageData = side === 'rear' ? part.rear?.imageData : part.imageData
  const [addOpen, setAddOpen] = useState(false)
  const [bgMenuOpen, setBgMenuOpen] = useState(false)
  const [dragRow, setDragRow] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  // Which servo-header groups are expanded in the pin list (collapsed by default so
  // a board of servo headers reads as one row each, not three).
  // The group node (in the Parts list) whose name is being edited inline (#631).
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null)
  /** Which group row has its housing menu open (#673). */
  const [housingMenu, setHousingMenu] = useState<string | null>(null)
  // Pin list sort (#…): click a column header to sort by it; `col: null` is the
  // default insertion order. Clicking the active column toggles asc ⇄ desc.
  type PinSortCol = 'number' | 'type' | 'gpio'
  const [pinSort, setPinSort] = useState<{ col: PinSortCol | null; dir: 'asc' | 'desc' }>({
    col: null,
    dir: 'asc'
  })
  const cyclePinSort = (col: PinSortCol | null): void =>
    setPinSort((s) =>
      col === null
        ? { col: null, dir: 'asc' }
        : s.col === col
          ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' }
          : { col, dir: 'asc' }
    )
  const pins = resolvedPins(part)
  const roleOrder: Record<string, number> = { io: 0, pwr: 1, gnd: 2, other: 3 }
  // Sort the Pins list. col=null keeps insertion order; 'number'/'gpio' put pins
  // that HAVE that field first (ascending; the rest fall to the bottom in insertion
  // order, regardless of direction); 'type' groups by role. Selection keys off hi/pi.
  const sortedPins = (() => {
    type Row = { rp: (typeof pins)[number]; i: number }
    const rows: Row[] = pins.map((rp, i) => ({ rp, i }))
    const flip = pinSort.dir === 'desc' ? -1 : 1
    const byOptional = (a: Row, b: Row, val: (rp: Row['rp']) => number | undefined): number => {
      const av = val(a.rp)
      const bv = val(b.rp)
      const aHas = typeof av === 'number'
      const bHas = typeof bv === 'number'
      if (aHas !== bHas) return aHas ? -1 : 1 // field-less pins always at the bottom
      if (aHas && bHas && av !== bv) return flip * ((av as number) - (bv as number))
      return a.i - b.i
    }
    const cmp: Record<PinSortCol, (a: Row, b: Row) => number> = {
      number: (a, b) => byOptional(a, b, (rp) => rp.pin.number),
      gpio: (a, b) => byOptional(a, b, (rp) => rp.pin.gpio),
      type: (a, b) => {
        const at = roleOrder[a.rp.pin.type] ?? 9
        const bt = roleOrder[b.rp.pin.type] ?? 9
        return at !== bt ? flip * (at - bt) : a.i - b.i
      }
    }
    return (pinSort.col ? rows.sort(cmp[pinSort.col]) : rows).map((x) => x.rp)
  })()
  const holes = part.mountingHoles ?? []
  const buttons = part.buttons ?? []
  const onboardLeds = part.onboardLeds ?? []
  const connectors = part.connectors ?? []
  const shapes = part.shapes ?? []
  const labels = part.labels ?? []
  const addLed = (kind: OnboardLed['kind'] = 'single'): void => {
    const next = [
      ...onboardLeds,
      {
        kind,
        x: 0.5,
        y: 0.5,
        sizeMm: DEFAULT_LED_MM[kind],
        z: nextItemZ(part)
      } as (typeof onboardLeds)[number]
    ]
    patch({ onboardLeds: next })
    setSelection({ type: 'led', index: next.length - 1 })
  }
  /** Append a connector at the centre + select it, prefilled with its kind's
   *  standard contacts (in the standard order — that order IS the orientation). */
  const addConnector = (kind: PartConnectorKind, variant?: GroveVariant): void => {
    const pins = standardConnPins(kind, variant)
    const next = [...connectors, { kind, variant, x: 0.5, y: 0.5, pins, z: nextItemZ(part) }]
    patch({ connectors: next })
    setSelection({ type: 'connector', index: next.length - 1 })
  }
  /** Append a grey rectangle component (an IC/connector body) on top + select it. */
  const addShape = (): void => {
    const next = [
      ...shapes,
      {
        kind: 'rect',
        x: 0.4,
        y: 0.42,
        w: 0.2,
        h: 0.16,
        z: nextItemZ(part)
      } as (typeof shapes)[number]
    ]
    patch({ shapes: next })
    setSelection({ type: 'shape', index: next.length - 1 })
  }
  /** Remove one part (any kind) by its array index. Clears the selection since
   *  removing shifts later indices (a stale selection could point at the wrong
   *  item). */
  const removeItem = (kind: OrderedItem['kind'], index: number): void => {
    const without = <T,>(arr: T[]): T[] => arr.filter((_, i) => i !== index)
    if (kind === 'shape') patch({ shapes: without(shapes) })
    else if (kind === 'label') patch({ labels: without(labels) })
    else if (kind === 'button') patch({ buttons: without(buttons) })
    else if (kind === 'led') patch({ onboardLeds: without(onboardLeds) })
    else if (kind === 'connector') patch({ connectors: without(connectors) })
    setSelection(null)
  }
  /** Display name + hover helper text + canvas selection for a flat-list part. */
  const describe = (it: OrderedItem): { name: string; sub: string; sel: CanvasSelection } => {
    switch (it.kind) {
      case 'shape': {
        const s = shapes[it.index]
        return { name: s.label || s.kind, sub: s.kind, sel: { type: 'shape', index: it.index } }
      }
      case 'label': {
        const l = labels[it.index]
        return { name: l.text || '(label)', sub: 'text', sel: { type: 'label', index: it.index } }
      }
      case 'button': {
        const b = buttons[it.index]
        return {
          name: b.label || `Button ${it.index + 1}`,
          sub: 'button',
          sel: { type: 'button', index: it.index }
        }
      }
      case 'led': {
        const l = onboardLeds[it.index]
        const word =
          l.kind === 'rgb'
            ? 'RGB'
            : l.kind === 'neopixel'
              ? 'NeoPixel'
              : l.kind === 'power'
                ? 'PWR'
                : 'LED'
        return {
          name: `${l.label || word} ${it.index + 1}`,
          sub: l.kind,
          sel: { type: 'led', index: it.index }
        }
      }
      case 'connector': {
        const c = connectors[it.index]
        return {
          name: `${c.label || connectorDefaultName(c)} ${it.index + 1}`,
          sub: `${c.pins.length}-pin`,
          sel: { type: 'connector', index: it.index }
        }
      }
    }
  }
  // The flat list, TOP-MOST FIRST (index 0 = highest z = drawn on top / wins clicks).
  const items = orderedItems(part).slice().reverse()
  /** Drop the dragged row onto row `target`, rewriting every part's z so the new
   *  visual order sticks (top of the list ⇒ highest z ⇒ painted last). */
  const dropRow = (target: number): void => {
    if (dragRow === null || dragRow === target) {
      setDragRow(null)
      setDragOver(null)
      return
    }
    const nextTopFirst = items.slice()
    const [moved] = nextTopFirst.splice(dragRow, 1)
    nextTopFirst.splice(target, 0, moved)
    patch(applyItemOrder(part, nextTopFirst))
    setDragRow(null)
    setDragOver(null)
  }
  const toggleVis = (key: keyof LayerVisibility): void =>
    setVisible((v) => ({ ...v, [key]: !v[key] }))
  const eye = (key: keyof LayerVisibility): JSX.Element => (
    <input
      type="checkbox"
      className="pe__eye"
      checked={visible[key]}
      onChange={() => toggleVis(key)}
      title={visible[key] ? 'Hide layer' : 'Show layer'}
      aria-label={`${visible[key] ? 'Hide' : 'Show'} layer`}
    />
  )
  const toggleLock = (key: keyof LayerLocks): void => {
    const willLock = !locked[key]
    setLocked((l) => ({ ...l, [key]: !l[key] }))
    // Locking a layer drops a selection that belongs to it, so its items can't
    // then be edited via the inspector either.
    if (willLock && selectionLockKey(selection) === key) setSelection(null)
  }
  /** A padlock toggle so a layer can be frozen (e.g. the background PCB). */
  const lock = (key: keyof LayerLocks): JSX.Element => (
    <button
      type="button"
      className={`pe__lock${locked[key] ? ' is-locked' : ''}`}
      onClick={() => toggleLock(key)}
      title={locked[key] ? 'Unlock layer (allow editing)' : 'Lock layer (prevent editing)'}
      aria-label={`${locked[key] ? 'Unlock' : 'Lock'} layer`}
      aria-pressed={locked[key]}
    >
      {locked[key] ? <LockIcon size={13} /> : <UnlockIcon size={13} />}
    </button>
  )
  const isOpen = (id: string): boolean => !collapsed[id]
  const selEq = (a: CanvasSelection): boolean => JSON.stringify(a) === JSON.stringify(selection)
  /** A `−` button that deletes the selected item, enabled when `active`. */
  // ── Grouped Parts tree (#631) ─────────────────────────────────────────────
  // Loose items render inline; a grouped item collapses under its top-level group
  // node, which nests its members + sub-groups recursively.
  const groups = part.groups ?? []

  // --- per-row hide / lock (#…) ---------------------------------------------
  // The single hierarchy gives every item and group its own hidden/locked flag.
  // Rows read their EFFECTIVE state from the tree (so a member of a hidden group
  // shows as hidden) but their toggle writes only the row's OWN flag — that is
  // what lets un-hiding a group restore exactly what was showing before.
  const layerTree = partLayerTree(part)
  const nodeById = (() => {
    const m = new Map<string, LayerNode>()
    const walk = (ns: LayerNode[]): void => {
      for (const n of ns) {
        m.set(n.id, n)
        walk(n.children)
      }
    }
    walk(layerTree)
    return m
  })()
  /** Flat pin index (what the hierarchy keys pins by) from a header/pin pair. */
  const flatPin = (() => {
    const m = new Map<string, number>()
    pins.forEach((rp, i) => m.set(`${rp.hi}-${rp.pi}`, i))
    return m
  })()

  const flagRow = (
    node: LayerNode | undefined,
    onSet: (flag: 'hidden' | 'locked', value: boolean) => void,
    what: string
  ): JSX.Element | null => {
    if (!node) return null
    // Inherited = hidden/locked by an ancestor group. Shown as active but not
    // clearable here, because the flag it would clear isn't the one in force.
    const inheritedHide = node.hidden && !node.ownHidden
    const inheritedLock = node.locked && !node.ownLocked
    return (
      <>
        <button
          type="button"
          className={`pe__rowflag${node.hidden ? ' is-on' : ''}${inheritedHide ? ' is-inherited' : ''}`}
          onClick={() => onSet('hidden', !node.ownHidden)}
          title={
            inheritedHide
              ? `Hidden because its group is — unhide the group to show ${what}`
              : node.ownHidden
                ? `Show ${what}`
                : `Hide ${what}`
          }
          aria-label={node.ownHidden ? `Show ${what}` : `Hide ${what}`}
          aria-pressed={node.hidden}
        >
          {node.hidden ? '◌' : '●'}
        </button>
        <button
          type="button"
          className={`pe__rowflag${node.locked ? ' is-on' : ''}${inheritedLock ? ' is-inherited' : ''}`}
          onClick={() => onSet('locked', !node.ownLocked)}
          title={
            inheritedLock
              ? `Locked because its group is — unlock the group to edit ${what}`
              : node.ownLocked
                ? `Unlock ${what}`
                : `Lock ${what}`
          }
          aria-label={node.ownLocked ? `Unlock ${what}` : `Lock ${what}`}
          aria-pressed={node.locked}
        >
          {node.locked ? <LockIcon size={11} /> : <UnlockIcon size={11} />}
        </button>
      </>
    )
  }

  /** Eye + padlock for one ITEM row. */
  const itemFlags = (item: HierItem, what: string): JSX.Element | null =>
    flagRow(
      nodeById.get(`${item.kind}:${item.index}`),
      (flag, value) => patch(withItemFlag(part, item, flag, value)),
      what
    )

  /** Eye + padlock for one GROUP row. */
  const groupFlags = (groupId: string, what: string): JSX.Element | null =>
    flagRow(
      nodeById.get(`group:${groupId}`),
      (flag, value) => patch(withGroupFlag(part, groupId, flag, value)),
      what
    )
  /** The root group the current selection belongs to, if any (#691). A canvas
   *  click on a grouped item selects the whole group, so this lights that row. */
  const selectedGroupRoot = useMemo(() => {
    const g = selectionGroupId(part, selection)
    return g ? groupRootId(part.groups, g) : null
  }, [part, selection])
  /**
   * Every group id in the selected tree (#692).
   *
   * Selecting a group selects all of it, so its MEMBER rows have to light up too
   * — otherwise the panel showed the group highlighted and its contents not, apart
   * from the one member that happens to be the selection's primary.
   *
   * Derived rather than read from the canvas's multi-selection, which the panel
   * has no access to: "this item's group is in the selected tree" is exactly the
   * same answer and needs only the part.
   */
  const selectedGroupIds = useMemo(
    () => (selectedGroupRoot ? groupTreeIds(part.groups, selectedGroupRoot) : null),
    [part.groups, selectedGroupRoot]
  )
  /** Is this item inside the selected group tree? */
  const inSelGroup = (g?: string): boolean => !!g && !!selectedGroupIds && selectedGroupIds.has(g)

  /** Duplicate a whole group — its members, its housing and all (#691). */
  const duplicateGroupNode = (gid: string): void => {
    const res = duplicateGroup(part, gid)
    if (!res) return
    patch(res.part)
    // Land on the copy, so a second duplicate makes a third rather than another
    // copy of the original.
    onSelectGroup?.(res.gid)
  }

  const commitRename = (gid: string, text: string): void => {
    patch(withGroupName(part, gid, text))
    setRenamingGroup(null)
  }
  const ungroupNode = (gid: string): void => {
    const d = dissolveGroup(part, gid)
    patch({ headers: d.headers, shapes: d.shapes, labels: d.labels, groups: d.groups })
  }
  const itemRowTree = (it: OrderedItem, depth: number): JSX.Element => {
    const { name, sub, sel } = describe(it)
    const active =
      it.kind === 'shape'
        ? (selection?.type === 'shape' || selection?.type === 'shape-vertex') &&
          selection.index === it.index
        : selEq(sel)
    const inGroup = inSelGroup(itemGroupOf(part, it.kind, it.index))
    return (
      <li
        key={`${it.kind}${it.index}`}
        className={`pe__flatrow${active || inGroup ? ' is-active' : ''}`}
        style={{ paddingLeft: `${0.5 + depth * 0.85}rem` }}
      >
        {itemFlags({ kind: it.kind, index: it.index }, name)}
        <button
          type="button"
          className="pe__flatname"
          disabled={locked.components}
          onClick={() => setSelection(sel)}
        >
          <span className="pe__item-name">{name}</span>
        </button>
        <span className="pe__flathelp">{sub}</span>
        <button
          type="button"
          className="pe__trash"
          onClick={() => removeItem(it.kind, it.index)}
          title={`Remove ${name}`}
          aria-label={`Remove ${name}`}
        >
          <TrashIcon size={13} />
        </button>
      </li>
    )
  }
  /** A `−` that deletes the current selection, enabled when it belongs to this
   *  bucket. Lives on the bucket header rather than on every row: a row-level
   *  trash on 78 pins is noise, and Delete already works from the canvas. */
  const delBtn = (active: boolean): JSX.Element => (
    <button
      type="button"
      className="pe__chip pe__chip--del"
      disabled={!active}
      onClick={onDeleteSelected}
      title={active ? 'Delete the selected item' : 'Select an item in here to delete it'}
      aria-label="Delete selected item"
    >
      −
    </button>
  )

  // --- the single hierarchy (#…) ---------------------------------------------
  // One list: GROUPS at the top (mixing kinds — a Grove connector with its
  // contacts, a servo header's S/V/G trio), then a bucket per kind for whatever
  // is ungrouped. The row renderers below are the SAME ones the old split Parts
  // and Pins sections used, relocated rather than rewritten, so pin columns,
  // sorting and group rename all survive the merge.

  /** One pin row — name, board number, GPIO, type, plus its eye + padlock. */
  const pinRowHier = (rp: ResolvedPin, depth: number): JSX.Element => (
    <li
      key={`p${rp.hi}-${rp.pi}`}
      className={`pe__flatrow pe__flatrow--pin${depth ? ' pe__flatrow--member' : ''}${
        selEq({ type: 'pin', hi: rp.hi, pi: rp.pi }) || inSelGroup(rp.pin.group) ? ' is-active' : ''
      }`}
      style={depth ? { paddingLeft: `${0.4 + depth * 0.7}rem` } : undefined}
    >
      {itemFlags(
        { kind: 'pin', index: flatPin.get(`${rp.hi}-${rp.pi}`) ?? -1 },
        rp.pin.name || 'pin'
      )}
      <button
        type="button"
        className="pe__flatname"
        onClick={() => setSelection({ type: 'pin', hi: rp.hi, pi: rp.pi })}
      >
        <span className="pe__item-name">{rp.pin.name || '(pin)'}</span>
      </button>
      <span
        className="pe__flatnum"
        title={typeof rp.pin.number === 'number' ? `Board pin ${rp.pin.number}` : 'No board number'}
      >
        {typeof rp.pin.number === 'number' ? rp.pin.number : ''}
      </span>
      <span
        className="pe__flatnum"
        title={typeof rp.pin.gpio === 'number' ? `GPIO ${rp.pin.gpio}` : 'No GPIO'}
      >
        {typeof rp.pin.gpio === 'number' ? rp.pin.gpio : ''}
      </span>
      {rp.pin.side === 'rear' && (
        <span className="pe__rearmark" title="On the back of the board">
          REAR
        </span>
      )}
      <span className={`pe__flattype pe__flattype--${rp.pin.type}`}>{rp.pin.type}</span>
    </li>
  )

  const holeRowHier = (index: number, depth: number): JSX.Element => {
    const h = holes[index]
    return (
      <li
        key={`hole${index}`}
        className={`pe__flatrow pe__flatrow--hole${selEq({ type: 'hole', index }) || inSelGroup(h?.group) ? ' is-active' : ''}`}
        style={depth ? { paddingLeft: `${0.4 + depth * 0.7}rem` } : undefined}
      >
        {itemFlags({ kind: 'hole', index }, `hole ${index + 1}`)}
        <button
          type="button"
          className="pe__flatname"
          onClick={() => setSelection({ type: 'hole', index })}
        >
          <span className="pe__item-name">Hole {index + 1}</span>
        </button>
        <span className="pe__flathelp">⌀{h ? holeDiameterMm(h) : ''}mm</span>
      </li>
    )
  }

  /** A footprint (carrier mount) row in the hierarchy (#166) — select it to edit
   *  its source board / placement in the inspector; trash removes it + its pins. */
  const mountRowHier = (index: number, depth: number): JSX.Element => {
    const m = (part.mounts ?? [])[index]
    return (
      <li
        key={`mount${index}`}
        className={`pe__flatrow pe__flatrow--mount${selEq({ type: 'mount', index }) ? ' is-active' : ''}`}
        style={depth ? { paddingLeft: `${0.4 + depth * 0.7}rem` } : undefined}
      >
        <button
          type="button"
          className="pe__flatname"
          onClick={() => setSelection({ type: 'mount', index })}
        >
          <span className="pe__item-name">
            {m?.label || m?.footprint || `Footprint ${index + 1}`}
          </span>
        </button>
        <span className="pe__flathelp">{m?.footprint}</span>
        {m && footprintOps && (
          <button
            type="button"
            className="pe__trash"
            onClick={() => footprintOps.removeFootprint(m.id)}
            title="Remove footprint"
            aria-label="Remove footprint"
          >
            <TrashIcon size={13} />
          </button>
        )}
      </li>
    )
  }

  /** Whether ANY group exists — drag-reorder of the flat component list is only
   *  offered when there are none, exactly as before the merge (reordering a
   *  subset of the z-stack while groups nest is not well defined). */
  const anyGroups = layerTree.some((n) => n.kind === 'group')

  const groupRowHier = (node: LayerNode, depth: number): JSX.Element => {
    const gid = node.groupId!
    const g = groups.find((x) => x.id === gid)
    const open = isOpen(node.id)
    const leaves = (n: LayerNode): number =>
      n.children.reduce((sum, c) => sum + (c.kind === 'item' ? 1 : leaves(c)), 0)
    return (
      <li key={node.id} className="pe__grouprow">
        {/* Clicking a group selects the WHOLE group on the canvas, so the GROUP
            row is what should light up — it used to highlight whichever member
            happened to be picked as the selection's primary (#691). */}
        <div
          className={`pe__flatrow pe__flatrow--partgroup${selectedGroupRoot === groupRootId(part.groups, gid) ? ' is-active' : ''}`}
          style={{ paddingLeft: `${0.5 + depth * 0.85}rem` }}
        >
          <button
            type="button"
            className="pe__flatcaret"
            onClick={() => setCollapsed((c) => ({ ...c, [node.id]: !c[node.id] }))}
            aria-expanded={open}
            title={open ? 'Collapse group' : 'Expand group'}
          >
            {open ? '▾' : '▸'}
          </button>
          {groupFlags(gid, node.label)}
          {renamingGroup === gid ? (
            <input
              className="pe__group-rename"
              autoFocus
              defaultValue={g?.name ?? ''}
              /* An unnamed group falls back to its id, so show that as the ghost
                 text — it's what the row currently reads, and clearing the field
                 returns to it rather than storing a blank. */
              placeholder={gid}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => commitRename(gid, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(gid, (e.target as HTMLInputElement).value)
                else if (e.key === 'Escape') setRenamingGroup(null)
              }}
            />
          ) : (
            <>
              <button
                type="button"
                className="pe__flatname"
                onClick={() => onSelectGroup?.(gid)}
                onDoubleClick={() => setRenamingGroup(gid)}
                title="Select group (double-click, or the pencil, to rename)"
              >
                <span className="pe__item-name">{node.label}</span>
                <span className="pe__flatsub">group · {leaves(node)}</span>
              </button>
              {/* Explicit rename. Double-click works too, but it's undiscoverable
                  — and click alone has to stay as "select the group". */}
              <button
                type="button"
                className="pe__group-edit"
                onClick={() => setRenamingGroup(gid)}
                title={`Rename ${node.label}`}
                aria-label={`Rename ${node.label}`}
              >
                <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                  <path
                    d="M8.2 1.3l2.5 2.5-6 6-3 .5.5-3z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </>
          )}
          {/* Make the group a CONNECTOR (#673): its pins become the contacts of a
              housing, so a lead can plug into them. The pins do not move — which
              is what keeps every saved wire pointing where it did.

              An icon button rather than a dropdown: the row is already dense, and
              this is a rare, deliberate act — not a field you scan. It reads as
              set/unset at a glance and only asks which KIND when you open it. */}
          <div className="pe__hwrap">
            <button
              type="button"
              className={`pe__group-plug${g?.housing ? ' is-on' : ''}`}
              onClick={() => setHousingMenu((m) => (m === gid ? null : gid))}
              title={
                g?.housing
                  ? `${CONN_KIND_LABEL[g.housing.kind]} — a lead can plug into this group`
                  : 'Make this group a connector, so a lead can plug into its pins'
              }
              aria-label={`Connector housing for ${node.label}`}
              aria-haspopup="menu"
              aria-expanded={housingMenu === gid}
            >
              <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                <rect
                  x="1.5"
                  y="4"
                  width="9"
                  height="5.5"
                  rx="1"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
                <path
                  d="M4 4V2.2M8 4V2.2"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            {housingMenu === gid && (
              <>
                <button
                  type="button"
                  className="pe__addback"
                  aria-label="Close"
                  onClick={() => setHousingMenu(null)}
                />
                <div className="pe__addmenu pe__addmenu--housing" role="menu">
                  {PART_CONNECTOR_KINDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHousingMenu(null)
                        patch(withGroupHousing(part, gid, k))
                      }}
                    >
                      {CONN_KIND_LABEL[k]}
                      {g?.housing?.kind === k ? ' ✓' : ''}
                    </button>
                  ))}
                  {/* The WIRING, for the kinds where the same shell is wired
                      several ways (#705). Grove's four ports are physically
                      identical, so this is the only thing that can stop an I2C
                      module being cabled into a digital port — where the plug
                      fits, nothing looks wrong, and the module never responds.
                      Only shown for the current kind, so the menu stays short. */}
                  {g?.housing?.kind === 'grove' && (
                    <>
                      <div className="pe__addmenu-head">Port type</div>
                      {GROVE_VARIANTS.map((v) => (
                        <button
                          key={v}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHousingMenu(null)
                            patch(withGroupHousing(part, gid, 'grove', v))
                          }}
                        >
                          {GROVE_VARIANT_LABEL[v]}
                          {coerceGroveVariant(g.housing?.variant) === v ? ' ✓' : ''}
                        </button>
                      ))}
                    </>
                  )}
                  {g?.housing?.kind === 'jst' && (
                    <>
                      <div className="pe__addmenu-head">Family</div>
                      {JST_FAMILIES.map((f) => (
                        <button
                          key={f}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHousingMenu(null)
                            patch(withGroupHousing(part, gid, 'jst', f))
                          }}
                        >
                          {JST_FAMILY_LABEL[f]}
                          {(coerceJstFamily(g.housing?.variant) ?? 'ph') === f ? ' ✓' : ''}
                        </button>
                      ))}
                    </>
                  )}
                  {g?.housing && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHousingMenu(null)
                        patch(withGroupHousing(part, gid, null))
                      }}
                    >
                      Remove housing
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            className="pe__group-ungroup"
            onClick={() => duplicateGroupNode(gid)}
            title={`Duplicate ${node.label} and everything in it`}
            aria-label={`Duplicate ${node.label}`}
          >
            ⧉
          </button>
          <button
            type="button"
            className="pe__group-ungroup"
            onClick={() => ungroupNode(gid)}
            title="Ungroup"
            aria-label="Ungroup"
          >
            ⊟
          </button>
        </div>
        {open && (
          <ul className="pe__flat pe__flat--nested" role="list">
            {node.children.map((c) => hierRow(c, depth + 1))}
          </ul>
        )}
      </li>
    )
  }

  const bucketRowHier = (node: LayerNode, depth: number): JSX.Element => {
    const open = isOpen(node.id)
    const isPins = node.bucket === 'pins'
    const isComponents = node.bucket === 'components'
    // Pins keep their sort: order the bucket's rows the way the columns say.
    const order = isPins
      ? sortedPins
          .filter((rp) => !rp.pin.group)
          .map((rp) => `pin:${flatPin.get(`${rp.hi}-${rp.pi}`) ?? -1}`)
      : null
    const kids = order
      ? order.map((id) => node.children.find((c) => c.id === id)).filter((c): c is LayerNode => !!c)
      : node.children
    return (
      <li key={node.id} className="pe__grouprow">
        <div
          className={`pe__flatrow pe__flatrow--bucket${isPins && tool === 'pin' ? ' is-active' : ''}`}
          style={{ paddingLeft: `${0.5 + depth * 0.85}rem` }}
        >
          <button
            type="button"
            className="pe__flatcaret"
            onClick={() => setCollapsed((c) => ({ ...c, [node.id]: !c[node.id] }))}
            aria-expanded={open}
            title={open ? 'Collapse' : 'Expand'}
          >
            {open ? '▾' : '▸'}
          </button>
          {bucketFlags(node.bucket!)}
          <span className="pe__layer-name">{node.label}</span>
          <span className="pe__layer-count">{node.children.length}</span>
          {isComponents && (
            <div className="pe__addwrap">
              <button
                type="button"
                className={`pe__chip pe__chip--add${addOpen ? ' is-active' : ''}`}
                onClick={() => setAddOpen((o) => !o)}
                aria-expanded={addOpen}
                aria-haspopup="menu"
                title="Add a part"
              >
                ＋ Add
              </button>
              {addOpen && (
                <>
                  <div className="pe__addback" onClick={() => setAddOpen(false)} aria-hidden />
                  <div className="pe__addmenu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        setTool('button')
                      }}
                      title="Click the board to place a push-button"
                    >
                      Button
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        addLed()
                      }}
                      title="Add an onboard LED (set LED / RGB / NeoPixel + GPIO in the inspector)"
                    >
                      LED
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        addShape()
                      }}
                      title="Add a component body (a grey rectangle — an IC/regulator/connector)"
                    >
                      Component
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        addConnector('qwiic')
                      }}
                      title="Add a QWIIC / STEMMA QT socket (switch kind in the inspector)"
                    >
                      Connector
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        addConnector('grove', 'i2c')
                      }}
                      title="Add a Grove port (pick I2C / UART / digital / analog in the inspector)"
                    >
                      Grove port
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        addConnector('dupont')
                      }}
                      title="Add a 3-way servo / DuPont header (Signal · V+ · GND) — a real housing, so a servo lead can cable to it"
                    >
                      Servo header
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        addConnector('terminal')
                      }}
                      title="Add a green screw terminal block (set how many terminals in the inspector)"
                    >
                      Terminal block
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddOpen(false)
                        setTool('pin')
                      }}
                      title="Click the board to place a pin"
                    >
                      Pin
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {node.bucket === 'holes' && (
            <button
              type="button"
              className={`pe__chip pe__chip--add${tool === 'hole' ? ' is-active' : ''}`}
              onClick={() => setTool('hole')}
              title="Click the board to add a mounting hole (pins can't sit in holes)"
            >
              ＋
            </button>
          )}
          {node.bucket === 'mounts' && footprintOps && (
            <AddFootprintMenu
              boards={footprintOps.referenceBoards}
              onAdd={footprintOps.addFootprint}
              buttonClassName="pe__chip pe__chip--add"
              label="＋ Add"
            />
          )}
          {isPins && (
            <>
              <button
                type="button"
                className={`pe__chip${tool === 'servo-header' ? ' is-active' : ''}`}
                onClick={() => setTool('servo-header')}
                title="Add a servo header (Signal / V+ / GND) — click to place one, or drag to place a row. A servo lead cables all three in one drag."
                aria-label="Add servo header"
              >
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <rect x="4" y="0.5" width="4" height="3" rx="0.6" fill="currentColor" />
                  <rect
                    x="4"
                    y="4.5"
                    width="4"
                    height="3"
                    rx="0.6"
                    fill="currentColor"
                    opacity="0.7"
                  />
                  <rect
                    x="4"
                    y="8.5"
                    width="4"
                    height="3"
                    rx="0.6"
                    fill="currentColor"
                    opacity="0.5"
                  />
                </svg>
              </button>
              <button
                type="button"
                className={`pe__chip pe__chip--add${tool === 'pin' ? ' is-active' : ''}`}
                onClick={() => setTool('pin')}
                title="Click the board to add a pin"
              >
                ＋
              </button>
            </>
          )}
          {delBtn(
            isPins
              ? selection?.type === 'pin'
              : node.bucket === 'holes'
                ? selection?.type === 'hole'
                : node.bucket === 'mounts'
                  ? selection?.type === 'mount'
                  : selection != null &&
                    ['shape', 'shape-vertex', 'label', 'button', 'led', 'connector'].includes(
                      selection.type
                    )
          )}
        </div>
        {open &&
          isPins &&
          kids.length > 1 &&
          (() => {
            const arrow = (col: PinSortCol): string =>
              pinSort.col === col ? (pinSort.dir === 'asc' ? ' ▲' : ' ▼') : ''
            const cls = (col: PinSortCol | null): string =>
              `pe__pin-col${pinSort.col === col ? ' is-sorted' : ''}`
            return (
              <div className="pe__pin-cols" role="row">
                <button
                  type="button"
                  className={`${cls(null)} pe__pin-col--name`}
                  onClick={() => cyclePinSort(null)}
                  title="Sort in the order pins were added"
                >
                  Pin
                </button>
                <button
                  type="button"
                  className={`${cls('number')} pe__pin-col--num`}
                  onClick={() => cyclePinSort('number')}
                  title="Sort by board pin number"
                >
                  #{arrow('number')}
                </button>
                <button
                  type="button"
                  className={`${cls('gpio')} pe__pin-col--num`}
                  onClick={() => cyclePinSort('gpio')}
                  title="Sort by GPIO number"
                >
                  GP{arrow('gpio')}
                </button>
                <button
                  type="button"
                  className={`${cls('type')} pe__pin-col--type`}
                  onClick={() => cyclePinSort('type')}
                  title="Sort by pin type"
                >
                  Type{arrow('type')}
                </button>
              </div>
            )
          })()}
        {open && (
          <ul className={`pe__flat pe__flat--nested${isPins ? ' pe__flat--pins' : ''}`} role="list">
            {/* No groups anywhere ⇒ the component stack is still drag-reorderable,
                exactly as it was before the merge. */}
            {isComponents && !anyGroups
              ? items.map((it, ri) => {
                  const { name, sub, sel } = describe(it)
                  const active =
                    it.kind === 'shape'
                      ? (selection?.type === 'shape' || selection?.type === 'shape-vertex') &&
                        selection.index === it.index
                      : selEq(sel)
                  return (
                    <li
                      key={`${it.kind}${it.index}`}
                      className={`pe__flatrow${active ? ' is-active' : ''}${dragOver === ri ? ' is-dragover' : ''}${dragRow === ri ? ' is-dragging' : ''}`}
                      draggable
                      onDragStart={() => setDragRow(ri)}
                      onDragOver={(e) => {
                        e.preventDefault()
                        if (dragOver !== ri) setDragOver(ri)
                      }}
                      onDrop={() => dropRow(ri)}
                      onDragEnd={() => {
                        setDragRow(null)
                        setDragOver(null)
                      }}
                    >
                      <span className="pe__grip" aria-hidden title="Drag to reorder (top = on top)">
                        ⋮⋮
                      </span>
                      {itemFlags({ kind: it.kind, index: it.index }, name)}
                      <button
                        type="button"
                        className="pe__flatname"
                        onClick={() => setSelection(sel)}
                      >
                        <span className="pe__item-name">{name}</span>
                      </button>
                      <span className="pe__flathelp">{sub}</span>
                      <button
                        type="button"
                        className="pe__trash"
                        onClick={() => removeItem(it.kind, it.index)}
                        title={`Remove ${name}`}
                        aria-label={`Remove ${name}`}
                      >
                        <TrashIcon size={13} />
                      </button>
                    </li>
                  )
                })
              : kids.map((c) => hierRow(c, depth + 1))}
          </ul>
        )}
      </li>
    )
  }

  /** The rows the panel shows: every group, then ALL THREE buckets even when
   *  empty. `partLayerTree` omits an empty bucket — right for a general tree,
   *  wrong for the panel, where the empty bucket is exactly where you go to
   *  create the first pin or hole. */
  const panelNodes: LayerNode[] = [
    ...layerTree.filter((n) => n.kind === 'group'),
    ...(['components', 'pins', 'holes', 'mounts'] as const).map(
      (b): LayerNode =>
        layerTree.find((n) => n.bucket === b) ?? {
          id: `bucket:${b}`,
          kind: 'bucket',
          label:
            b === 'components'
              ? 'Components'
              : b === 'pins'
                ? 'Pins'
                : b === 'holes'
                  ? 'Mounting holes'
                  : 'Footprints',
          bucket: b,
          children: [],
          hidden: false,
          locked: false,
          ownHidden: false,
          ownLocked: false
        }
    )
  ]

  /**
   * Eye + padlock for a BUCKET row. These drive the part's coarse per-layer
   * flags — `layerVisibility` (persisted) and the editor's layer lock — NOT the
   * members' own flags.
   *
   * Two reasons. A bucket is a view over the ungrouped items, so it has no state
   * of its own to store; and fanning the toggle out across every member would
   * clobber per-item flags the user set deliberately. It also keeps
   * `layerVisibility` reachable: it's persisted in every parts.yml and still
   * gates rendering, so leaving it without UI stranded any part saved with a
   * layer switched off.
   */
  const bucketFlags = (bucket: LayerBucket): JSX.Element => {
    const key = bucket as keyof LayerVisibility
    const shownLayer = visible[key] !== false
    const lockedLayer = !!locked[key as keyof LayerLocks]
    return (
      <>
        <button
          type="button"
          className={`pe__rowflag${shownLayer ? '' : ' is-on'}`}
          onClick={() => toggleVis(key)}
          title={shownLayer ? `Hide all ${bucket}` : `Show all ${bucket}`}
          aria-label={shownLayer ? `Hide all ${bucket}` : `Show all ${bucket}`}
          aria-pressed={!shownLayer}
        >
          {shownLayer ? '●' : '◌'}
        </button>
        <button
          type="button"
          className={`pe__rowflag${lockedLayer ? ' is-on' : ''}`}
          onClick={() => toggleLock(key as keyof LayerLocks)}
          title={lockedLayer ? `Unlock ${bucket}` : `Lock ${bucket}`}
          aria-label={lockedLayer ? `Unlock ${bucket}` : `Lock ${bucket}`}
          aria-pressed={lockedLayer}
        >
          {lockedLayer ? <LockIcon size={11} /> : <UnlockIcon size={11} />}
        </button>
      </>
    )
  }

  const hierRow = (node: LayerNode, depth: number): JSX.Element => {
    if (node.kind === 'group') return groupRowHier(node, depth)
    if (node.kind === 'bucket') return bucketRowHier(node, depth)
    const it = node.item!
    if (it.kind === 'pin') {
      const rp = pins[it.index]
      return rp ? pinRowHier(rp, depth) : <li key={node.id} />
    }
    if (it.kind === 'hole') return holeRowHier(it.index, depth)
    if (it.kind === 'mount') return mountRowHier(it.index, depth)
    return itemRowTree({ kind: it.kind, index: it.index, z: 0 }, depth)
  }

  const setShape = (kind: 'rect' | 'polygon'): void => {
    if (kind === 'polygon' && (part.polygon?.length ?? 0) < 3) {
      patch({
        shape: { kind },
        polygon: [
          { x: 0.05, y: 0.05 },
          { x: 0.95, y: 0.05 },
          { x: 0.95, y: 0.95 },
          { x: 0.05, y: 0.95 }
        ]
      })
    } else {
      patch({ shape: { kind } })
    }
    if (kind === 'rect' && tool === 'shape') setTool('select')
  }
  return (
    <section className="pe__section pe__layers">
      <h3 className="pe__h">{variant === 'board' ? 'Board' : 'Layers'}</h3>

      {variant !== 'board' && (
        <>
          {/* ONE hierarchy (#…). Groups sit at the top and may mix kinds — a Grove
          connector with its contacts, a servo header's S/V/G trio — and whatever
          is ungrouped falls into a kind bucket, so a 78-pad board stays
          navigable. Every row carries its own eye + padlock; the toggle writes
          that row's OWN flag, so un-hiding a group restores exactly what was
          showing before. */}
          <ul className="pe__flat pe__flat--hier" role="list">
            {panelNodes.map((n) => hierRow(n, 0))}
          </ul>

          {/* Background image — PINNED to the bottom of the stack (painted under every
          part). Pick / replace, a background eraser + a remover live here (#132). */}
          <div className="pe__layer pe__layer--bg">
            <div className="pe__layer-head">
              {eye('image')}
              {lock('image')}
              <span className="pe__layer-name">Background</span>
              <span className="pe__flatspacer" />
              {faceImageData && (
                <div className="pe__addwrap">
                  <button
                    type="button"
                    className={`pe__chip${bgMenuOpen || tool === 'erasebg' || tool === 'crop' ? ' is-active' : ''}`}
                    onClick={() => setBgMenuOpen((o) => !o)}
                    aria-expanded={bgMenuOpen}
                    aria-haspopup="menu"
                    title="Crop the photo, remove its background, zoom it to fit"
                  >
                    BG ▾
                  </button>
                  {bgMenuOpen && (
                    <>
                      <div
                        className="pe__addback"
                        onClick={() => setBgMenuOpen(false)}
                        aria-hidden
                      />
                      <div className="pe__bgmenu" role="menu">
                        <button
                          type="button"
                          role="menuitem"
                          className={tool === 'crop' ? 'is-active' : ''}
                          onClick={() => {
                            setTool(tool === 'crop' ? 'select' : 'crop')
                            setBgMenuOpen(false) // close so the canvas is free to drag on
                          }}
                          title="Then drag a box over the part of the photo you want to keep"
                        >
                          {tool === 'crop' ? '✓ Crop: drag a box (on)' : 'Crop to a box…'}
                        </button>
                        <label
                          className="pe__bgcheck"
                          title="Remove the white (or plain) background from what the crop keeps"
                        >
                          <input
                            type="checkbox"
                            checked={cropRemovesBg}
                            onChange={(e) => setCropRemovesBg(e.target.checked)}
                          />
                          <span>Remove background after crop</span>
                        </label>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onZoomToFit()
                            setBgMenuOpen(false)
                          }}
                          title="Trim the transparent margin and scale the photo to fill the board"
                        >
                          Zoom to fit
                        </button>
                        <hr className="pe__bgmenu-sep" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onAutoRemoveBg()
                          }}
                          title="Flood-fill the background inward from every edge"
                        >
                          Auto remove (from edges)
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={tool === 'erasebg' ? 'is-active' : ''}
                          onClick={() => {
                            setTool(tool === 'erasebg' ? 'select' : 'erasebg')
                            setBgMenuOpen(false) // close so the canvas is clickable for erasing
                          }}
                          title="Then click a background patch on the image to erase it"
                        >
                          {tool === 'erasebg' ? '✓ Click to erase (on)' : 'Click to erase a spot'}
                        </button>
                        <label className="pe__bgtol">
                          <span>Tolerance</span>
                          <input
                            type="range"
                            min={0}
                            max={120}
                            step={1}
                            value={bgTol}
                            onChange={(e) => setBgTol(Number(e.target.value))}
                          />
                          <span className="pe__bgtol-val">{bgTol}</span>
                        </label>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={!canResetBg}
                          onClick={() => {
                            onResetBg()
                          }}
                          title="Restore the original image (undo all erasing)"
                        >
                          Reset image
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
              <button
                type="button"
                className="pe__chip"
                onClick={() => fileInputRef.current?.click()}
                title={
                  faceImageData
                    ? `Replace the ${side === 'rear' ? 'back' : 'board'} photo`
                    : `Add a ${side === 'rear' ? 'photo of the back' : 'board photo'}`
                }
              >
                {faceImageData ? 'Replace' : '＋'}
              </button>
              {faceImageData && (
                <button
                  type="button"
                  className="pe__trash"
                  onClick={removeImage}
                  title={`Remove the ${side === 'rear' ? 'back' : 'front'} photo`}
                  aria-label={`Remove the ${side === 'rear' ? 'back' : 'front'} photo`}
                >
                  <TrashIcon size={13} />
                </button>
              )}
            </div>
            {tool === 'erasebg' && (
              <p className="pe__hint pe__hint--muted">
                Erase mode: click a background patch on the image. Adjust Tolerance if it takes too
                much / too little.
              </p>
            )}
            {tool === 'crop' && (
              <p className="pe__hint pe__hint--muted">
                Crop mode: drag a box over the part of the photo to keep.
                {cropRemovesBg ? ' Its background is removed too (Tolerance sets how much).' : ''}
              </p>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              style={{ display: 'none' }}
              onChange={onPickImage}
            />
          </div>
        </>
      )}

      {variant === 'board' && (
        <>
          {/* PCB body (outline + fill) — its own toggle so board-less parts (motors)
          can hide it independently of the photo. Buttons + the background image now
          live in the flat Parts list above (#132). */}
          <div className={`pe__layer pe__layer--pcb${tool === 'shape' ? ' is-active' : ''}`}>
            <div className="pe__layer-head">
              {eye('pcb')}
              <span className="pe__layer-name">PCB</span>
            </div>
            <div className="pe__layer-tools">
              <select
                className="pe__chip-select"
                value={part.shape?.kind ?? 'rect'}
                onChange={(e) => setShape(e.target.value as 'rect' | 'polygon')}
                title="Board outline shape"
              >
                <option value="rect">Rectangle</option>
                <option value="polygon">Polygon</option>
              </select>
              {part.shape?.kind === 'polygon' && (
                <button
                  type="button"
                  className={`pe__chip${tool === 'shape' ? ' is-active' : ''}`}
                  onClick={() => setTool('shape')}
                  title="Drag the polygon vertices (or click an edge to add one)"
                >
                  Edit shape
                </button>
              )}
            </div>
          </div>
          <p className="pe__hint pe__hint--muted">
            PCB on the bottom; holes cut through it; pins &amp; parts on top.
          </p>
        </>
      )}
    </section>
  )
}

// --- Footprint imprint plumbing (#166 phase 2) ------------------------------

/** A board that can be imprinted as a carrier footprint (it has positioned pins). */
interface ReferenceBoard {
  lib: string
  part: PartDefinition
}

/** Footprint operations threaded to the mounts UI (add/rotate/re-sync/remove). */
interface FootprintOps {
  referenceBoards: ReferenceBoard[]
  resolveRefPart: (lib: string, part: string) => PartDefinition | null
  addFootprint: (lib: string, ref: PartDefinition) => void
  /** Re-imprint a mount with a placement patch (rotation change, or a fresh re-sync). */
  reimprint: (mountId: string, patch: Partial<MountPlacement>) => void
  removeFootprint: (mountId: string) => void
  /** Move a mount + its imprinted pins to an absolute normalised centre. */
  moveFootprint: (mountId: string, x: number, y: number) => void
}

// --- Breadboard inspector ---------------------------------------------------

interface InspectorProps {
  part: PartDefinition
  selection: CanvasSelection
  names: string[]
  propRows: [string, string][]
  setProps: (rows: [string, string][]) => void
  detailsOpen: boolean
  setDetailsOpen: (b: boolean) => void
  fileId: string
  fileInputRef: React.RefObject<HTMLInputElement>
  onPickImage: (e: React.ChangeEvent<HTMLInputElement>) => void
  removeImage: () => void
  setImageLayer: (p: Partial<ImageLayer>) => void
  lockImageAspect: boolean
  onToggleLockAspect: () => void
  patch: (p: Partial<PartDefinition>) => void
  setPart: React.Dispatch<React.SetStateAction<PartDefinition>>
  deleteSelection: () => void
  footprints: FootprintInfo[]
  onSelect: (sel: CanvasSelection) => void
  footprintOps: FootprintOps
  /** Other parts in the same library — for the I²C address-clash warning. */
  existingParts: PartDefinition[]
  /** The library the part is being edited in — for listing its shipped files (#655). */
  libraryId: string
}

/** "Add footprint…" dropdown (#166): a scrollable, fixed-positioned menu of
 *  reference boards. Fixed positioning escapes the inspector's `overflow: auto`
 *  (a native <select>'s list would be cropped), and it scrolls when the list is
 *  long. Picking a board imprints its pins. */
function AddFootprintMenu({
  boards,
  onAdd,
  buttonClassName = 'pe__mounts-add',
  label = '+ Add footprint…'
}: {
  boards: ReferenceBoard[]
  onAdd: (lib: string, ref: PartDefinition) => void
  buttonClassName?: string
  label?: string
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number }>({
    left: 0,
    top: 0,
    width: 220,
    maxH: 320
  })
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent): void => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    // Close when something ELSE scrolls (e.g. the inspector panel, which would
    // detach this fixed menu) — but NOT when the menu scrolls its own list, or
    // dragging its scrollbar / wheeling it would dismiss it.
    const onScroll = (e: Event): void => {
      const t = e.target as Node | null
      if (t && menuRef.current && (t === menuRef.current || menuRef.current.contains(t))) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])
  const toggle = (): void => {
    const r = btnRef.current?.getBoundingClientRect()
    if (r) {
      const margin = 8
      const spaceBelow = window.innerHeight - r.bottom - margin
      const spaceAbove = r.top - margin
      // Flip up when there isn't room below and there's more above; size to fit so
      // it never runs off the viewport (and scrolls within whatever space it gets).
      const openUp = spaceBelow < 180 && spaceAbove > spaceBelow
      const maxH = Math.min(320, Math.max(120, openUp ? spaceAbove : spaceBelow))
      const top = openUp ? r.top - 4 - maxH : r.bottom + 4
      // FIXED width so the clamp is exact — a min-width menu grows to its longest
      // item and then its right edge (and scrollbar) fall off-screen. Long names
      // ellipsis instead. Right-align to the trigger, then clamp into the viewport.
      const width = Math.min(280, window.innerWidth - 2 * margin)
      const left = Math.max(margin, Math.min(r.right - width, window.innerWidth - width - margin))
      setPos({ left, top: Math.max(margin, top), width, maxH })
    }
    setOpen((o) => !o)
  }
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={buttonClassName}
        onClick={toggle}
        disabled={!boards.length}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Imprint a reference board's pins as a footprint mount"
      >
        {label}
      </button>
      {open &&
        createPortal(
          <ul
            ref={menuRef}
            className="pe__mounts-menu"
            role="listbox"
            style={{ left: pos.left, top: pos.top, width: pos.width, maxHeight: pos.maxH }}
          >
            {boards.map((b) => (
              <li key={`${b.lib}/${b.part.id}`}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="pe__mounts-menu-item"
                  onClick={() => {
                    onAdd(b.lib, b.part)
                    setOpen(false)
                  }}
                >
                  {b.part.name || b.part.id}
                </button>
              </li>
            ))}
          </ul>,
          document.body
        )}
    </>
  )
}

function Inspector(props: InspectorProps): JSX.Element {
  const { part, patch } = props
  return (
    <>
      {/* Contextual: the selected object */}
      <SelectionInspector {...props} />

      {/* Board size + appearance (shape + image live in the Layers panel) */}
      <section className="pe__section">
        <h3 className="pe__h">Board</h3>
        <div className="pe__row">
          <label className="pe__field">
            <span>Width (mm)</span>
            <input
              type="number"
              step="0.1"
              value={part.dimensions?.width ?? ''}
              onChange={(e) =>
                patch({
                  dimensions: {
                    width: Number(e.target.value) || 0,
                    height: part.dimensions?.height ?? 0
                  }
                })
              }
            />
          </label>
          <label className="pe__field">
            <span>Height (mm)</span>
            <input
              type="number"
              step="0.1"
              value={part.dimensions?.height ?? ''}
              onChange={(e) =>
                patch({
                  dimensions: {
                    width: part.dimensions?.width ?? 0,
                    height: Number(e.target.value) || 0
                  }
                })
              }
            />
          </label>
        </div>
        <div className="pe__row">
          <label className="pe__field">
            <span>Background</span>
            <SwatchPicker
              value={part.pcbColor}
              fallback="#0f5a2e"
              used={collectUsedColors(part)}
              onChange={(c) => patch({ pcbColor: c })}
              ariaLabel="PCB / board background colour"
            />
          </label>
        </div>
        {part.shape?.kind !== 'polygon' && <CornerRadiusFields part={part} patch={patch} />}
        <label className="pe__field">
          <span>Onboard LED pin</span>
          <select
            value={part.ledLabel ?? ''}
            onChange={(e) => patch({ ledLabel: e.target.value || undefined })}
          >
            <option value="">None</option>
            {!props.names.includes('LED') && <option value="LED">LED</option>}
            {props.names.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {/* The seating footprint (#166): a board with a footprint plugs into any
            carrier mount that accepts the same footprint. */}
        <FootprintField
          value={part.footprint}
          onChange={(fp) => patch({ footprint: fp })}
          footprints={props.footprints}
          hint="Boards sharing a footprint plug into the same carriers (e.g. a XIAO base)."
        />
      </section>

      {/* Electrical behaviour — what the netlist / ERC / DC solver read (#597) */}
      <ElectricalSection part={part} patch={patch} names={props.names} />

      {/* Internal rails — the pins a PCB trace ties together (#695/#706) */}
      <RailsSection part={part} patch={patch} names={props.names} />

      {/* I²C addresses — what the I²C-detect instrument matches a scan against (#653) */}
      <I2cSection part={part} patch={patch} existingParts={props.existingParts} />

      {/* Drivers — what the Driver Install banner offers when the part is placed (#655) */}
      <DriversSection part={part} patch={patch} libraryId={props.libraryId} />
    </>
  )
}

/**
 * The **I²C** inspector section (#653, epic #654) — declares the address(es) this
 * part answers on, so the I²C-detect instrument can match a live bus scan back to
 * it and offer "add this part".
 *
 * Until now `i2cAddresses` could only be hand-written into `parts.yml`, which put
 * the commonest breadboard part there is — an I²C sensor — out of reach of anyone
 * authoring in the app.
 *
 * Deliberately NOT the generic key/value `properties` table: that is display-only,
 * so an address typed there looks declared and does nothing. Follows
 * {@link ElectricalSection} instead — a typed field consumed by a subsystem gets a
 * control that can validate it.
 */
function I2cSection({
  part,
  patch,
  existingParts
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  existingParts: PartDefinition[]
}): JSX.Element {
  const [draft, setDraft] = useState('')
  const addrs = part.i2cAddresses ?? []
  // `76` is decimal 0x4C, but I²C addresses are conventionally written in hex — so
  // rather than guess what the author meant, show them the parse as they type.
  const parsed = parseI2cAddress(draft)
  const duplicate = parsed !== null && addrs.includes(parsed)

  const commit = (next: number[]): void =>
    patch({ i2cAddresses: next.length ? [...next].sort((a, b) => a - b) : undefined })

  const add = (): void => {
    if (parsed === null || duplicate) return
    commit([...addrs, parsed])
    setDraft('')
  }

  return (
    <section className="pe__section">
      <h3 className="pe__h">I²C</h3>

      {addrs.length > 0 && (
        <ul className="pe__addrs">
          {addrs.map((a) => {
            const clash = partsClaimingAddress(a, existingParts, part.id)
            const known = knownDevicesFor(a)
            return (
              <li key={a} className="pe__addr">
                <span className="pe__addr-hex">{hexAddr(a)}</span>
                {known.length > 0 && <span className="pe__addr-known">{known[0]}</span>}
                {isReservedI2cAddress(a) && (
                  <span className="pe__addr-warn" title="The I²C spec reserves this address">
                    reserved
                  </span>
                )}
                {clash.length > 0 && (
                  <span
                    className="pe__addr-warn"
                    title={`Also claimed by: ${clash.map((p) => p.name).join(', ')}`}
                  >
                    also {clash.length === 1 ? clash[0].name : `${clash.length} parts`}
                  </span>
                )}
                <button
                  type="button"
                  className="pe__chip pe__chip--del"
                  aria-label={`Remove ${hexAddr(a)}`}
                  onClick={() => commit(addrs.filter((x) => x !== a))}
                >
                  ✕
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="pe__row">
        <label className="pe__field">
          <span>Add address</span>
          <input
            type="text"
            value={draft}
            placeholder="0x76"
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                add()
              }
            }}
          />
        </label>
        <button
          type="button"
          className="pe__add pe__add--inline"
          disabled={parsed === null || duplicate}
          onClick={add}
        >
          Add
        </button>
      </div>

      {/* The live parse. This is the whole answer to "did you mean 0x76 or 76?" */}
      {draft.trim() !== '' && (
        <p className="pe__hint">
          {parsed === null ? (
            <span className="pe__addr-warn">
              Not a 7-bit address — use <code>0x76</code>, <code>76h</code> or a decimal 0–127.
            </span>
          ) : duplicate ? (
            <span className="pe__addr-warn">{hexAddr(parsed)} is already listed.</span>
          ) : (
            <>
              → <code>{hexAddr(parsed)}</code>
              {knownDevicesFor(parsed).length > 0 && ` — ${knownDevicesFor(parsed)[0]}`}
              {isReservedI2cAddress(parsed) && ' (reserved by the I²C spec)'}
            </>
          )}
        </p>
      )}

      <p className="pe__hint pe__hint--muted">
        {hasI2cInterface(part)
          ? 'The I²C-detect instrument offers this part when a scan finds one of these addresses.'
          : 'This part has no I²C pin or QWIIC/Grove port yet — addresses are still saved.'}
      </p>
    </section>
  )
}

/**
 * The board outline's corner radius, in EITHER unit (#739).
 *
 * A PCB is specified in millimetres — that's the number on the drawing and on
 * the fabricator's order — so a part that knows its physical size should be
 * able to say "2 mm" rather than a fraction someone reverse-engineered from it.
 * It is one control: millimetres when the board has a size, and the normalised
 * fraction only for parts with no declared dimensions.
 */
function CornerRadiusFields({
  part,
  patch
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
}): JSX.Element {
  const dims = part.dimensions
  const minSideMm = dims ? Math.min(dims.width, dims.height) : 0
  const mm = part.shape?.cornerRadiusMm
  const mmSet = typeof mm === 'number' && Number.isFinite(mm)

  // `patch` REPLACES `shape` wholesale, so carry the other field through or
  // editing one silently wipes the other.
  const patchShape = (p: Partial<PartShape>): void => {
    const next: PartShape = { ...(part.shape ?? { kind: 'rect' }), kind: 'rect', ...p }
    // Drop rather than carry an `undefined`, so the cleared field doesn't
    // round-trip through robot.yml/parts.yml as a null.
    if (next.cornerRadiusMm === undefined) delete next.cornerRadiusMm
    patch({ shape: next })
  }

  // One control. With a board size it is in millimetres (what a PCB drawing
  // gives) and stores `cornerRadiusMm`; without one it is the old fraction.
  if (minSideMm > 0) {
    const frac = part.shape?.cornerRadius ?? 0.04
    const shown = Math.round((mmSet ? (mm as number) : frac * minSideMm) * 10) / 10
    const maxMm = Math.round((minSideMm / 2) * 10) / 10
    return (
      <SliderField
        label="Corner radius (mm)"
        value={Math.min(maxMm, shown)}
        min={0}
        max={maxMm}
        step={0.1}
        onChange={(v) => patchShape({ cornerRadiusMm: Math.round(v * 10) / 10 })}
      />
    )
  }
  return (
    <>
      <SliderField
        label="Corner radius"
        value={part.shape?.cornerRadius ?? 0.04}
        min={0}
        max={0.5}
        step={0.01}
        onChange={(v) => patchShape({ cornerRadius: v })}
      />
      <p className="pe__hint pe__hint--muted">
        Set the board&rsquo;s size above to give this in millimetres.
      </p>
    </>
  )
}

/** Explains each install method where the chip is hovered (#655). */
const DRIVER_METHOD_TITLES: Record<ReturnType<typeof driverInstallMethod>, string> = {
  module: 'A driver Snakie already ships — installed via the modules catalog',
  mip: 'Installed on the board by mip (the MicroPython package manager)',
  copy: 'A file copied onto the board — shipped beside this part, or fetched from a URL'
}

/**
 * The **Drivers** inspector section (#655, epic #654) — the MicroPython file(s)
 * a part needs on the board, i.e. what makes the Driver Install banner (#184)
 * fire when the part is placed. Until now `drivers` could only be hand-written
 * into `parts.yml`, so a community part could not ship one.
 *
 * `target` means a DIFFERENT thing per source kind — an install folder for
 * `mip`, a full destination path for `copy`, catalog-derived for `module:` —
 * and that rule lived only in {@link driverInstallMethod}. Here it is made
 * visible: the detected method is shown beside the source as the author types,
 * and the target field is relabelled to match ({@link driverTargetSpec}).
 * `module:` sources are PICKED from the catalog so a bad id cannot be authored,
 * and a bundled filename that doesn't ship with the part is flagged — that part
 * installs nothing, and today the only way to find out is on hardware.
 */
function DriversSection({
  part,
  patch,
  libraryId
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  libraryId: string
}): JSX.Element {
  const drivers = part.drivers ?? []
  // The .py/.mpy files that actually sit beside the part in its library folder —
  // offered as copy sources and checked against. `null` ⇒ could not list (no api);
  // that produces NO missing-file warnings, because warning from ignorance would
  // cry wolf on every healthy part.
  const [partFiles, setPartFiles] = useState<string[] | null>(null)
  useEffect(() => {
    let alive = true
    window.api.parts
      .listPartFiles(libraryId, part.id)
      .then((files) => {
        if (alive) setPartFiles(files)
      })
      .catch(() => {
        if (alive) setPartFiles(null)
      })
    return () => {
      alive = false
    }
  }, [libraryId, part.id])

  const set = (next: DriverFile[]): void => patch({ drivers: next.length ? next : undefined })

  return (
    <section className="pe__section">
      <h3 className="pe__h">Drivers</h3>
      <p className="pe__hint">
        Files this part NEEDS on the board. Placing the part offers to install them — nothing is
        copied without consent.
      </p>

      {drivers.length > 0 && (
        <ul className="pe__drvs">
          {drivers.map((d, i) => {
            const method = driverInstallMethod(d.source)
            const spec = driverTargetSpec(method)
            const warns = driverRowWarnings(d, partFiles)
            const modId = driverModuleId(d.source)
            return (
              <li key={i} className="pe__drv">
                <div className="pe__drv-grid">
                  {method === 'module' ? (
                    <label className="pe__field pe__drv-source">
                      <span>Module</span>
                      <select
                        value={modId}
                        onChange={(e) => {
                          const row = moduleDriverRow(e.target.value)
                          if (row) {
                            set(
                              updateDriver(drivers, i, {
                                source: row.source,
                                target: row.target,
                                label: d.label || row.label
                              })
                            )
                          }
                        }}
                      >
                        {/* A hand-edited yaml can carry an id the catalog doesn't
                            know — keep it selectable so the row isn't silently
                            rewritten, and let the warning below say why it's dead. */}
                        {!moduleById(modId) && (
                          <option value={modId}>{modId || '(none)'} — unknown</option>
                        )}
                        {MODULES.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} (import {m.importName})
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="pe__field pe__drv-source">
                      <span>Source</span>
                      <input
                        type="text"
                        value={d.source}
                        list="pe-drv-files"
                        placeholder="driver.py · github:user/repo/file.py · https://…"
                        spellCheck={false}
                        onChange={(e) => set(updateDriver(drivers, i, { source: e.target.value }))}
                      />
                    </label>
                  )}
                  <span
                    className={`pe__drv-method pe__drv-method--${method}`}
                    title={DRIVER_METHOD_TITLES[method]}
                  >
                    {method}
                  </span>
                  <label className="pe__field pe__drv-target" title={spec.hint}>
                    <span>{spec.label}</span>
                    {spec.editable ? (
                      <input
                        type="text"
                        value={d.target}
                        placeholder={spec.placeholder}
                        spellCheck={false}
                        onChange={(e) => set(updateDriver(drivers, i, { target: e.target.value }))}
                      />
                    ) : (
                      <span className="pe__drv-target-ro">{d.target || '(catalog decides)'}</span>
                    )}
                  </label>
                  <label className="pe__field pe__drv-label">
                    <span>Label</span>
                    <input
                      type="text"
                      value={d.label ?? ''}
                      placeholder="Shown in the install prompt"
                      onChange={(e) =>
                        set(updateDriver(drivers, i, { label: e.target.value || undefined }))
                      }
                    />
                  </label>
                  <div className="pe__drv-ops">
                    <button
                      type="button"
                      className="pe__chip"
                      disabled={i === 0}
                      aria-label="Move this driver up"
                      onClick={() => set(moveDriver(drivers, i, -1))}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="pe__chip"
                      disabled={i === drivers.length - 1}
                      aria-label="Move this driver down"
                      onClick={() => set(moveDriver(drivers, i, 1))}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="pe__chip pe__chip--del"
                      aria-label="Remove this driver"
                      onClick={() => set(removeDriver(drivers, i))}
                    >
                      ✕
                    </button>
                  </div>
                </div>
                {warns.map((w) => (
                  <p key={w} className="pe__drv-warn">
                    {w}
                  </p>
                ))}
              </li>
            )
          })}
        </ul>
      )}

      {partFiles && partFiles.length > 0 && (
        <datalist id="pe-drv-files">
          {partFiles.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      )}

      <div className="pe__row">
        <select
          className="pe__drv-addmod"
          value=""
          aria-label="Add a driver from the modules catalog"
          onChange={(e) => {
            const row = moduleDriverRow(e.target.value)
            if (row) set([...drivers, row])
          }}
        >
          <option value="">+ From modules catalog…</option>
          {MODULES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} (import {m.importName})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="pe__add pe__add--inline"
          onClick={() => set([...drivers, { source: '', target: '' }])}
        >
          + Custom driver
        </button>
      </div>
    </section>
  )
}

const ELECTRICAL_MODELS: { value: ElectricalModel; label: string }[] = [
  { value: 'passive', label: 'Passive (no model)' },
  { value: 'source', label: 'Source (battery / PSU)' },
  { value: 'regulator', label: 'Regulator (LDO / buck)' },
  { value: 'consumer', label: 'Consumer (load)' },
  { value: 'resistor', label: 'Resistor' },
  { value: 'potentiometer', label: 'Potentiometer' },
  { value: 'led', label: 'LED' },
  { value: 'diode', label: 'Diode' },
  { value: 'switch', label: 'Switch / button' }
]

/** Keys of {@link PartElectrical} that hold a single number, for the shared field helper. */
type ElectricalNumKey =
  | 'vf'
  | 'resistanceOhms'
  | 'supplyV'
  | 'maxCurrentA'
  | 'capacityMah'
  | 'currentDrawA'
  | 'stallCurrentA'
  | 'outputV'
  | 'dropoutV'

/**
 * The **Rails** inspector section (#706) — the pins a PCB trace ties together.
 *
 * Without this the netlist cannot know that a PCA9685's V+ terminal feeds all
 * sixteen servo headers, so a servo on header 3 reads as unpowered even with the
 * terminal wired to a battery. The connection exists on the board and was
 * invisible; declaring it is what makes a distribution board work.
 *
 * One row per rail, pins PICKED from the part's own pins rather than typed —
 * a rail joins by name, so a typo would silently join nothing. A pin already on
 * another rail says so, because two rails sharing a pin is one net described
 * twice.
 */
function RailsSection({
  part,
  patch,
  names
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  names: string[]
}): JSX.Element {
  const rails = part.rails ?? []
  const set = (next: PartRail[]): void => patch({ rails: next.length ? next : undefined })

  return (
    <section className="pe__section">
      <h3 className="pe__h">Rails</h3>
      <p className="pe__hint">
        Pins joined by a trace INSIDE the part — a power bus feeding every header, a shared ground.
        Wire one and the rest go live with it.
      </p>

      {rails.length > 0 && (
        <table className="pe__rails">
          <thead>
            <tr>
              <th>Rail</th>
              <th>Pins</th>
              <th aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {rails.map((rail, i) => (
              <tr key={i}>
                <td>
                  <input
                    type="text"
                    className="pe__rail-name"
                    value={rail.name}
                    placeholder="V+"
                    onChange={(e) => set(renameRail(rails, i, e.target.value))}
                  />
                </td>
                <td>
                  <div className="pe__rail-pins">
                    {rail.pins.map((pin) => (
                      <button
                        key={pin}
                        type="button"
                        className="pe__rail-pin"
                        title={`Remove ${pin} from ${rail.name || 'this rail'}`}
                        onClick={() => set(toggleRailPin(rails, i, pin))}
                      >
                        {pin} <span aria-hidden="true">×</span>
                      </button>
                    ))}
                    <select
                      className="pe__rail-add"
                      value=""
                      aria-label={`Add a pin to ${rail.name || 'this rail'}`}
                      onChange={(e) =>
                        e.target.value && set(toggleRailPin(rails, i, e.target.value))
                      }
                    >
                      <option value="">+ pin</option>
                      {names
                        .filter((n) => !rail.pins.includes(n))
                        .map((n) => {
                          const other = railHolding(rails, n)
                          return (
                            <option key={n} value={n}>
                              {other ? `${n} — on ${other.name || 'another rail'}` : n}
                            </option>
                          )
                        })}
                    </select>
                  </div>
                  {rail.pins.length === 1 && (
                    <span className="pe__rail-warn">one pin isn&rsquo;t a net — add another</span>
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    className="pe__rail-del"
                    title="Delete this rail"
                    onClick={() => set(removeRail(rails, i))}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <button
        type="button"
        className="pe__add pe__add--inline"
        onClick={() => set(addRail(rails, ''))}
      >
        + Rail
      </button>
    </section>
  )
}

/**
 * The **Electrical** inspector section (#600) — the in-app editor for a part's
 * {@link PartElectrical} block, so behaviour no longer has to be hand-authored in
 * `parts.yml`. A model dropdown reveals only the fields that model reads; terminals
 * and rails are picked from the part's own pins so they can't be mistyped.
 */
function ElectricalSection({
  part,
  patch,
  names
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  names: string[]
}): JSX.Element {
  const el: PartElectrical = part.electrical ?? { model: 'passive' }
  const model = el.model
  // Patch the block; picking `passive` with nothing else drops it (keeps YAML clean).
  const setEl = (p: Partial<PartElectrical>): void => {
    const next = { ...el, ...p }
    if (next.model === 'passive') patch({ electrical: undefined })
    else patch({ electrical: next })
  }
  /** Edit one end of the operating range, dropping the pair when both are empty. */
  const setOperating = (i: 0 | 1, raw: string): void => {
    const cur = el.operatingV ?? [Number.NaN, Number.NaN]
    const next: [number, number] = [cur[0], cur[1]]
    next[i] = raw === '' ? Number.NaN : Number(raw)
    if (!Number.isFinite(next[0]) && !Number.isFinite(next[1])) {
      setEl({ operatingV: undefined })
      return
    }
    // A half-filled range is not usable, so mirror the one end until the other is
    // typed — better than storing a NaN the coercer would silently drop.
    const lo = Number.isFinite(next[0]) ? next[0] : next[1]
    const hi = Number.isFinite(next[1]) ? next[1] : next[0]
    setEl({ operatingV: [Math.min(lo, hi), Math.max(lo, hi)] })
  }

  const num = (key: ElectricalNumKey, label: string, step = 'any', hint?: string): JSX.Element => (
    <label className="pe__field">
      <span>{label}</span>
      <input
        type="number"
        step={step}
        value={el[key] ?? ''}
        placeholder={hint}
        onChange={(e) =>
          setEl({
            [key]: e.target.value === '' ? undefined : Number(e.target.value)
          } as Partial<PartElectrical>)
        }
      />
    </label>
  )
  const pinSelect = (
    label: string,
    value: string | undefined,
    onChange: (v: string | undefined) => void
  ): JSX.Element => (
    <label className="pe__field">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">—</option>
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  )
  const setTerminal = (side: 'positive' | 'negative', v: string | undefined): void =>
    setEl({ terminals: { ...el.terminals, [side]: v } })
  // The +/− pin pickers, labelled for the model (anode/cathode for diodes, etc.).
  const terminals = (posLabel = '+ terminal', negLabel = '− terminal'): JSX.Element => (
    <div className="pe__row">
      {pinSelect(posLabel, el.terminals?.positive, (v) => setTerminal('positive', v))}
      {pinSelect(negLabel, el.terminals?.negative, (v) => setTerminal('negative', v))}
    </div>
  )

  return (
    <section className="pe__section">
      <h3 className="pe__h">Electrical</h3>
      <label className="pe__field">
        <span>Model</span>
        <select value={model} onChange={(e) => setEl({ model: e.target.value as ElectricalModel })}>
          {ELECTRICAL_MODELS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </label>

      {model === 'source' && (
        <>
          <div className="pe__row">
            {num('supplyV', 'Supply (V)')}
            {num('capacityMah', 'Capacity (mAh)')}
          </div>
          <div className="pe__row">
            {num('resistanceOhms', 'Internal R (Ω)')}
            {num('maxCurrentA', 'Max current (A)')}
          </div>
          {terminals()}
        </>
      )}

      {model === 'regulator' && (
        <>
          <div className="pe__row">
            {pinSelect('Input rail', el.inputRail, (v) => setEl({ inputRail: v }))}
            {pinSelect('Output rail', el.outputRail, (v) => setEl({ outputRail: v }))}
          </div>
          <div className="pe__row">
            {num('outputV', 'Output (V)')}
            {num('dropoutV', 'Dropout (V)')}
          </div>
          {num('maxCurrentA', 'Max current (A)')}
          <p className="pe__hint">
            Holds the output rail at its voltage, drawn from the input rail (only when powered).
          </p>
        </>
      )}

      {model === 'consumer' && (
        <>
          <div className="pe__row">
            {num('currentDrawA', 'Typical draw (A)')}
            {num('stallCurrentA', 'Peak / stall (A)')}
          </div>
          {num('maxCurrentA', 'Max current (A)')}
          {/* What the part needs FROM a supply (#687). The model described amps
              only, so the sim knew a servo drew 100 mA and had no idea it wanted
              4.8–6 V — the commonest way to destroy a part, invisible to the ERC. */}
          <div className="pe__row">
            <label className="pe__field">
              <span>Supply min (V)</span>
              <input
                type="number"
                step="any"
                value={el.operatingV?.[0] ?? ''}
                placeholder={part.voltage || undefined}
                onChange={(e) => setOperating(0, e.target.value)}
              />
            </label>
            <label className="pe__field">
              <span>Supply max (V)</span>
              <input
                type="number"
                step="any"
                value={el.operatingV?.[1] ?? ''}
                placeholder={part.voltage || undefined}
                onChange={(e) => setOperating(1, e.target.value)}
              />
            </label>
          </div>
          <p className="pe__hint">
            Warns when the part is wired to a rail outside this range. Absent ⇒ no check.
          </p>
          {terminals()}
        </>
      )}

      {model === 'resistor' && (
        <>
          {num('resistanceOhms', 'Resistance (Ω)')}
          {terminals()}
        </>
      )}

      {model === 'potentiometer' && (
        <>
          {num('resistanceOhms', 'Track (Ω)')}
          {pinSelect('Wiper pin', el.wiper, (v) => setEl({ wiper: v }))}
          {terminals('VCC pin', 'GND pin')}
        </>
      )}

      {(model === 'led' || model === 'diode') && (
        <>
          {num('vf', 'Forward drop Vf (V)')}
          {terminals('Anode (+)', 'Cathode (−)')}
        </>
      )}

      {model === 'switch' && terminals('Pin A', 'Pin B')}

      {model === 'passive' && (
        <p className="pe__hint">
          No electrical behaviour — the part is drawn but wires pass through it.
        </p>
      )}
    </section>
  )
}

/** The part's identity / catalogue metadata — placed at the TOP of the panel. */
function DetailsSection({
  part,
  patch,
  propRows,
  setProps,
  detailsOpen,
  setDetailsOpen,
  fileId
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  propRows: [string, string][]
  setProps: (rows: [string, string][]) => void
  detailsOpen: boolean
  setDetailsOpen: (b: boolean) => void
  fileId: string
}): JSX.Element {
  return (
    <section className="pe__section">
      <h3 className="pe__h">
        Details
        <button type="button" className="pe__add" onClick={() => setDetailsOpen(!detailsOpen)}>
          {detailsOpen ? 'Hide' : 'Show'}
        </button>
      </h3>
      <label className="pe__field">
        <span>Name</span>
        <input
          type="text"
          value={part.name}
          onChange={(e) =>
            patch({ name: e.target.value, id: sanitisePartId(e.target.value) || part.id })
          }
          placeholder="VL53L0X ToF"
        />
      </label>
      <p className="pe__hint">
        Saves as <code>{fileId || '—'}/parts.yml</code>
      </p>
      {detailsOpen && (
        <DetailsFields part={part} patch={patch} propRows={propRows} setProps={setProps} />
      )}
    </section>
  )
}

/** A labelled slider paired with a number box, so values can be set precisely. */
function SliderField({
  label,
  value,
  min,
  max,
  step,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
}): JSX.Element {
  const set = (raw: number): void => {
    const v = Number.isFinite(raw) ? Math.min(max, Math.max(min, raw)) : min
    onChange(v)
  }
  return (
    <label className="pe__field">
      <span>{label}</span>
      <div className="pe__slider">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => set(Number(e.target.value))}
        />
        <input
          className="pe__slider-num"
          type="number"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : min}
          onChange={(e) => set(Number(e.target.value))}
        />
      </div>
    </label>
  )
}

/** Text-alignment icon (rows of lines anchored left / centred / right). */
function alignIcon(a: TextAlign): JSX.Element {
  const lines =
    a === 'left'
      ? ['M2 4h12', 'M2 8h7', 'M2 12h10']
      : a === 'right'
        ? ['M2 4h12', 'M7 8h7', 'M4 12h10']
        : ['M2 4h12', 'M4.5 8h7', 'M3 12h10']
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        {lines.map((d, k) => (
          <path key={k} d={d} />
        ))}
      </g>
    </svg>
  )
}

/** Inline text-style controls (bold / italic / underline, alignment, optional
 *  wrap) shared by the free-label and shape-label inspectors. `onChange` is
 *  called with ONLY the field that changed. */
function TextStyleRow({
  bold,
  italic,
  underline,
  align,
  wrap,
  showWrap,
  onChange
}: {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  align?: TextAlign
  wrap?: boolean
  showWrap?: boolean
  onChange: (p: {
    bold?: boolean
    italic?: boolean
    underline?: boolean
    align?: TextAlign
    wrap?: boolean
  }) => void
}): JSX.Element {
  const a: TextAlign = align ?? 'center'
  const btn = (
    active: boolean,
    label: JSX.Element | string,
    title: string,
    on: () => void,
    style?: CSSProperties
  ): JSX.Element => (
    <button
      type="button"
      className={`pe__tbtn${active ? ' is-active' : ''}`}
      title={title}
      aria-pressed={active}
      onClick={on}
      style={style}
    >
      {label}
    </button>
  )
  return (
    <label className="pe__field">
      <span>Text style</span>
      <div className="pe__tbtns">
        {btn(!!bold, 'B', 'Bold', () => onChange({ bold: !bold }), { fontWeight: 700 })}
        {btn(!!italic, 'I', 'Italic', () => onChange({ italic: !italic }), { fontStyle: 'italic' })}
        {btn(!!underline, 'U', 'Underline', () => onChange({ underline: !underline }), {
          textDecoration: 'underline'
        })}
        <span className="pe__tsep" />
        {btn(a === 'left', alignIcon('left'), 'Align left', () => onChange({ align: 'left' }))}
        {btn(a === 'center', alignIcon('center'), 'Align centre', () =>
          onChange({ align: 'center' })
        )}
        {btn(a === 'right', alignIcon('right'), 'Align right', () => onChange({ align: 'right' }))}
        {showWrap && (
          <>
            <span className="pe__tsep" />
            {btn(!!wrap, '↵', 'Wrap text to the shape', () => onChange({ wrap: !wrap }))}
          </>
        )}
      </div>
    </label>
  )
}

/** The editable fields for whatever is selected on the canvas. */
function SelectionInspector({
  part,
  selection,
  setPart,
  patch,
  onSelect,
  setImageLayer,
  lockImageAspect,
  onToggleLockAspect,
  deleteSelection,
  footprintOps
}: InspectorProps): JSX.Element {
  if (!selection) {
    return (
      <section className="pe__section">
        <h3 className="pe__h">Inspector</h3>
        <p className="pe__hint">
          Use a tool to add a <strong>pin</strong>, <strong>hole</strong> or <strong>label</strong>,
          or pick
          <strong> Select</strong> and click an object on the canvas to edit it here.
        </p>
      </section>
    )
  }

  const num = (label: string, value: number, on: (v: number) => void, step = 0.01): JSX.Element => (
    <label className="pe__num">
      <span>{label}</span>
      <input
        type="number"
        step={step}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => on(Number(e.target.value))}
      />
    </label>
  )

  // A size field shown in millimetres: `norm` is a 0..1 fraction of `dimMm` (the
  // board's real dimension). Edits convert mm back to the stored fraction. With no
  // board dimension it degrades to the raw fraction so nothing breaks.
  const mmSize = (
    label: string,
    norm: number,
    dimMm: number | undefined,
    onNorm: (n: number) => void
  ): JSX.Element =>
    dimMm && dimMm > 0
      ? num(`${label} (mm)`, Math.round(norm * dimMm * 10) / 10 || 0, (mm) => onNorm(mm / dimMm), 0.5)
      : num(label, Math.round(norm * 1000) / 1000, onNorm)

  let body: JSX.Element = <></>
  let title = 'Inspector'

  if (selection.type === 'pin') {
    const pin = part.headers[selection.hi]?.pins[selection.pi]
    if (pin) {
      title = `Pin: ${pin.name || '—'}`
      const updatePin = (p: Partial<PartPin>): void =>
        setPart((d) => ({
          ...d,
          headers: d.headers.map((h, i) =>
            i === selection.hi
              ? { ...h, pins: h.pins.map((pp, j) => (j === selection.pi ? { ...pp, ...p } : pp)) }
              : h
          )
        }))
      // Break this pin's servo-header group apart so its pads move individually.
      const ungroup = (): void => {
        const g = pin.group
        if (!g) return
        setPart((d) => ({
          ...d,
          headers: d.headers.map((h) => ({
            ...h,
            pins: h.pins.map((pp) => (pp.group === g ? { ...pp, group: undefined } : pp))
          }))
        }))
      }
      const toggleCap = (c: PartPinCapability): void => {
        const has = pin.capabilities?.includes(c)
        updatePin({
          capabilities: has
            ? (pin.capabilities ?? []).filter((x) => x !== c)
            : [...(pin.capabilities ?? []), c]
        })
      }
      const setSignal = (cap: keyof PartPinSignals, value: string): void => {
        const signals: Record<string, string> = { ...(pin.signals ?? {}) }
        if (value) signals[cap] = value
        else delete signals[cap]
        updatePin({
          signals: Object.keys(signals).length ? (signals as PartPinSignals) : undefined
        })
      }
      const setBus = (cap: keyof PartPinBuses, value: number | undefined): void => {
        const buses: Record<string, number> = { ...(pin.buses ?? {}) }
        if (value != null && Number.isFinite(value)) buses[cap] = value
        else delete buses[cap]
        updatePin({ buses: Object.keys(buses).length ? (buses as PartPinBuses) : undefined })
      }
      body = (
        <>
          <div className="pe__row">
            <label className="pe__field">
              <span>Name</span>
              <input
                type="text"
                value={pin.name}
                onChange={(e) => updatePin({ name: e.target.value })}
              />
            </label>
            <label className="pe__field">
              <span>Type</span>
              <select
                value={pin.type}
                onChange={(e) => updatePin({ type: e.target.value as PartPinType })}
              >
                {PIN_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {PIN_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="pe__row">
            <label className="pe__field">
              <span>Board pin #</span>
              <input
                type="number"
                value={pin.number ?? ''}
                onChange={(e) =>
                  updatePin({ number: e.target.value === '' ? undefined : Number(e.target.value) })
                }
              />
            </label>
            {pin.type === 'io' && (
              <label className="pe__field">
                <span>GPIO</span>
                <input
                  type="number"
                  value={pin.gpio ?? ''}
                  onChange={(e) =>
                    updatePin({ gpio: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                />
              </label>
            )}
          </div>
          {pin.type === 'io' && (
            <div className="pe__caps">
              {CAPABILITIES.map((c) => (
                <label
                  key={c}
                  className={`pe__cap${pin.capabilities?.includes(c) ? ' is-on' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={!!pin.capabilities?.includes(c)}
                    onChange={() => toggleCap(c)}
                  />
                  {CAPABILITY_LABEL[c]}
                </label>
              ))}
            </div>
          )}
          {/* Bus/channel number + signal per ticked capability — ONE ROW EACH so
              the labels + dropdowns don't clash (I2C0 SDA, SPI1 SCK, ADC2, PWM A). */}
          {pin.type === 'io' && PIN_CAP_CONFIG.some((o) => pin.capabilities?.includes(o.cap)) && (
            <div className="pe__signals">
              {PIN_CAP_CONFIG.filter((o) => pin.capabilities?.includes(o.cap)).map((o) => (
                <div key={o.cap} className="pe__row">
                  {o.bus && (
                    <label className="pe__field">
                      <span>
                        {o.label} {o.bus}
                      </span>
                      <input
                        type="number"
                        value={pin.buses?.[o.cap as keyof PartPinBuses] ?? ''}
                        onChange={(e) =>
                          setBus(
                            o.cap as keyof PartPinBuses,
                            e.target.value === '' ? undefined : Number(e.target.value)
                          )
                        }
                      />
                    </label>
                  )}
                  {o.signals && (
                    <label className="pe__field">
                      <span>{o.label} signal</span>
                      <select
                        value={pin.signals?.[o.cap as keyof PartPinSignals] ?? ''}
                        onChange={(e) => setSignal(o.cap as keyof PartPinSignals, e.target.value)}
                      >
                        <option value="">—</option>
                        {o.signals.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              ))}
            </div>
          )}
          <label className="pe__field">
            <span>Pad shape</span>
            <select
              value={pinShapeOf(pin)}
              onChange={(e) => {
                const shape = e.target.value as PartPinShape
                // Keep the legacy `castellated` flag consistent with the shape.
                updatePin({ shape, castellated: shape === 'castellated' ? true : undefined })
              }}
            >
              {PIN_SHAPES.map((s) => (
                <option key={s} value={s}>
                  {PIN_SHAPE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="pe__field">
            <span>Side</span>
            {/* A pad on the far face. Changing this makes the pin vanish from the
                view you're in — which is correct, and the Pins list keeps showing
                it with a REAR badge so it isn't lost. */}
            <select
              value={pin.side ?? 'front'}
              onChange={(e) => updatePin({ side: e.target.value === 'rear' ? 'rear' : undefined })}
            >
              <option value="front">Front</option>
              <option value="rear">Rear (back of the board)</option>
            </select>
          </label>
          {/* Suppress the silk annotation for the repeated V+/GND rows of a servo /
              DuPont header block — the pad + its role stay, only the label is hidden
              (the shared legend / photo carries the +/− marking). */}
          <label
            className="pe__field"
            style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
          >
            <input
              type="checkbox"
              checked={pin.labelHidden === true}
              onChange={(e) => updatePin({ labelHidden: e.target.checked ? true : undefined })}
            />
            <span>Hide label (servo V+/GND row)</span>
          </label>
          {/* Part of a servo-header group → offer to break it apart (the pads then
              move individually). Shown only for grouped pins. */}
          {pin.group && (
            <button
              type="button"
              className="pe__btn"
              onClick={ungroup}
              title="Break this servo header into individual pins"
            >
              Ungroup servo header
            </button>
          )}
          {/* Rotation applies to EVERY pin — it turns the silk label (and the
              half-hole on castellated pads). Shown for all shapes so the label can
              be aimed any of the four ways; the degree readout confirms it saved. */}
          {(() => {
            // Default to the SAME nearest-border direction the label is drawn with
            // (pinOutwardDir uses x AND y), so the readout + the +90/+180 base match
            // what's on the canvas for top/bottom-edge pins too.
            const dir = pinOutwardDir(pin.rotation, pin.x ?? 0.5, pin.y ?? 0.5)
            const rot = pin.rotation ?? { right: 0, bottom: 90, left: 180, top: 270 }[dir]
            return (
              <div className="pe__pinrot">
                <span>Rotation</span>
                <button
                  type="button"
                  className="pe__iconbtn"
                  title="Rotate 90° (turns the label; the half-hole on castellated pads)"
                  aria-label="Rotate pin"
                  onClick={() => updatePin({ rotation: (rot + 90) % 360 })}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M20 11a8 8 0 1 0-2.3 5.6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    <path
                      d="M20 4v5h-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  className="pe__iconbtn"
                  title="Flip 180°"
                  aria-label="Flip pin"
                  onClick={() => updatePin({ rotation: (rot + 180) % 360 })}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M12 3v18"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeDasharray="2 2"
                    />
                    <path
                      d="M8 8l-4 4 4 4M16 8l4 4-4 4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <span className="pe__pinrot-deg">{rot}°</span>
              </div>
            )
          })()}
          <div className="pe__row">
            {num('x', pin.x ?? 0, (v) => updatePin({ x: v }))}
            {num('y', pin.y ?? 0, (v) => updatePin({ y: v }))}
          </div>
          {/* Manual label placement: the label is dragged on the canvas; offer a
              reset once it's been moved off its default spot. */}
          {pin.labelOffset && (
            <button
              type="button"
              className="pe__btn pe__btn--sm"
              onClick={() => updatePin({ labelOffset: undefined })}
              title="Move this pin's label back to its default position"
            >
              Reset label position
            </button>
          )}
          <p className="pe__hint pe__hint--muted">
            Drag a pin&apos;s label on the canvas to place it by hand.
          </p>
        </>
      )
    }
  } else if (selection.type === 'hole') {
    const hole = (part.mountingHoles ?? [])[selection.index]
    if (hole) {
      title = 'Mounting hole'
      const upd = (p: Partial<MountingHole>): void =>
        patch({
          mountingHoles: (part.mountingHoles ?? []).map((h, i) =>
            i === selection.index ? { ...h, ...p } : h
          )
        })
      body = (
        <div className="pe__row">
          {mmSize('x', hole.x, part.dimensions?.width, (v) => upd({ x: v }))}
          {mmSize('y', hole.y, part.dimensions?.height, (v) => upd({ y: v }))}
          {num('⌀mm', holeDiameterMm(hole), (v) => upd(holeOfDiameter(v)), 0.1)}
        </div>
      )
    }
  } else if (selection.type === 'mount') {
    const mount = (part.mounts ?? [])[selection.index]
    if (mount) {
      title = 'Footprint mount'
      const upd = (p: Partial<PartMount>): void =>
        patch({
          mounts: (part.mounts ?? []).map((m, i) => (i === selection.index ? { ...m, ...p } : m))
        })
      const ref = mount.ref ? footprintOps.resolveRefPart(mount.ref.lib, mount.ref.part) : null
      const pinCount = (part.headers ?? []).reduce(
        (n, h) => n + h.pins.filter((p) => p.derived === mount.id).length,
        0
      )
      body = (
        <>
          <label className="pe__field">
            <span>Label</span>
            <input
              type="text"
              value={mount.label ?? ''}
              onChange={(e) => upd({ label: e.target.value || undefined })}
              placeholder="e.g. XIAO"
            />
          </label>
          <div className="pe__field">
            <span>Source board</span>
            <div className="pe__mounts-src">
              <span className="pe__mounts-srcname">
                {ref?.name ?? mount.ref?.part ?? '— none —'}
              </span>
              {mount.ref && (
                <button
                  type="button"
                  className="pe__mounts-add"
                  disabled={!ref}
                  onClick={() => footprintOps.reimprint(mount.id, {})}
                  title="Re-copy the pins from the source board"
                >
                  Re-sync
                </button>
              )}
            </div>
          </div>
          {mount.ref && !ref && (
            <p className="pe__hint">Source board not installed — its pins can’t be re-synced.</p>
          )}
          <p className="pe__hint">
            Footprint <code>{mount.footprint || '—'}</code> · {pinCount} pins · read-only (edit the
            source board to change them).
          </p>
          <div className="pe__row">
            {num('x', mount.x, (v) => footprintOps.moveFootprint(mount.id, v, mount.y))}
            {num('y', mount.y, (v) => footprintOps.moveFootprint(mount.id, mount.x, v))}
            <label className="pe__num">
              <span>Rotation</span>
              <select
                value={mount.rotation ?? 0}
                onChange={(e) =>
                  footprintOps.reimprint(mount.id, {
                    rotation: Number(e.target.value) || undefined
                  })
                }
              >
                <option value={0}>0°</option>
                <option value={90}>90°</option>
                <option value={180}>180°</option>
                <option value={270}>270°</option>
              </select>
            </label>
          </div>
        </>
      )
    }
  } else if (selection.type === 'button') {
    const btn = (part.buttons ?? [])[selection.index]
    if (btn) {
      title = 'Button'
      const upd = (p: Partial<PartButton>): void =>
        patch({
          buttons: (part.buttons ?? []).map((b, i) => (i === selection.index ? { ...b, ...p } : b))
        })
      body = (
        <>
          <label className="pe__field">
            <span>Label</span>
            <input
              type="text"
              value={btn.label}
              onChange={(e) => upd({ label: e.target.value })}
              placeholder="e.g. BOOT"
            />
          </label>
          <label
            className="pe__field"
            style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
          >
            <input
              type="checkbox"
              checked={btn.labelHidden === true}
              onChange={(e) => upd({ labelHidden: e.target.checked ? true : undefined })}
            />
            <span>Hide label (the photo already shows it)</span>
          </label>
          <label
            className="pe__field"
            title="The GPIO a user button is wired to, so the Blocks pin dropdowns can offer it. Leave blank for BOOT / RESET."
          >
            <span>GPIO</span>
            <input
              type="number"
              value={btn.gpio ?? ''}
              placeholder="none"
              onChange={(e) =>
                upd({ gpio: e.target.value === '' ? undefined : Number(e.target.value) })
              }
            />
          </label>
          <div className="pe__row">
            {num('x', btn.x, (v) => upd({ x: v }))}
            {num('y', btn.y, (v) => upd({ y: v }))}
          </div>
        </>
      )
    }
  } else if (selection.type === 'led') {
    const led = (part.onboardLeds ?? [])[selection.index]
    if (led) {
      title =
        led.kind === 'rgb'
          ? 'Onboard RGB LED'
          : led.kind === 'neopixel'
            ? 'Onboard NeoPixel'
            : led.kind === 'power'
              ? 'Power indicator LED'
              : 'Onboard LED'
      const upd = (p: Partial<OnboardLed>): void =>
        patch({
          onboardLeds: (part.onboardLeds ?? []).map((l, i) =>
            i === selection.index ? { ...l, ...p } : l
          )
        })
      const updRgb = (ch: 'r' | 'g' | 'b', v: number | undefined): void =>
        upd({ rgb: { ...(led.rgb ?? {}), [ch]: v } })
      const gpioField = (
        label: string,
        value: number | undefined,
        on: (v: number | undefined) => void,
        ph?: string
      ): JSX.Element => (
        <label className="pe__field">
          <span>{label}</span>
          <input
            type="number"
            value={value ?? ''}
            placeholder={ph}
            onChange={(e) => on(e.target.value === '' ? undefined : Number(e.target.value))}
          />
        </label>
      )
      body = (
        <>
          <div className="pe__row">
            <label className="pe__field">
              <span>Type</span>
              <select
                value={led.kind}
                onChange={(e) => upd({ kind: e.target.value as OnboardLed['kind'] })}
              >
                <option value="single">LED</option>
                <option value="rgb">RGB</option>
                <option value="neopixel">NeoPixel</option>
                <option value="power">Power indicator</option>
              </select>
            </label>
            <label className="pe__field">
              <span>Size</span>
              {/* Drawn life-size against the board's real dimensions, so this is
                  what makes a 5 mm LED read as the quarter of a 20 mm module it
                  actually is. */}
              <select
                value={String(led.sizeMm ?? DEFAULT_LED_MM[led.kind])}
                onChange={(e) => upd({ sizeMm: Number(e.target.value) })}
              >
                {LED_SIZES.map((sz) => (
                  <option key={sz.mm} value={String(sz.mm)}>
                    {sz.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="pe__field">
              <span>Label</span>
              <input
                type="text"
                value={led.label ?? ''}
                onChange={(e) => upd({ label: e.target.value || undefined })}
                placeholder={
                  led.kind === 'rgb'
                    ? 'RGB'
                    : led.kind === 'neopixel'
                      ? 'NeoPixel'
                      : led.kind === 'power'
                        ? 'PWR'
                        : 'LED'
                }
              />
            </label>
          </div>
          <label
            className="pe__field"
            style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
          >
            <input
              type="checkbox"
              checked={led.labelHidden === true}
              onChange={(e) => upd({ labelHidden: e.target.checked ? true : undefined })}
            />
            <span>Hide label (the photo already shows it)</span>
          </label>
          {led.labelOffset && (
            <button
              type="button"
              className="pe__btn pe__btn--sm"
              onClick={() => upd({ labelOffset: undefined })}
              title="Let Snakie find a clear place for this label again"
            >
              Place label automatically
            </button>
          )}
          {led.kind === 'single' && (
            <div className="pe__row">
              {gpioField('GPIO', led.gpio, (v) => upd({ gpio: v }))}
              <label className="pe__field">
                <span>Colour</span>
                <input
                  type="color"
                  value={led.color ?? '#39d353'}
                  onChange={(e) => upd({ color: e.target.value })}
                />
              </label>
            </div>
          )}
          {led.kind === 'power' && (
            <>
              <div className="pe__row">
                <label className="pe__field">
                  <span>Colour</span>
                  <input
                    type="color"
                    value={led.color ?? '#39d353'}
                    onChange={(e) => upd({ color: e.target.value })}
                  />
                </label>
              </div>
              {/* No GPIO field: nothing drives a power LED. Saying so beats leaving
                  an empty box that looks unfinished (#698). */}
              <p className="pe__hint">
                Lights in the Board View when this part&rsquo;s supply is present
                {part.electrical?.operatingV
                  ? ` — at or above ${part.electrical.operatingV[0]} V.`
                  : '. Set a supply range in Electrical to say how much it needs.'}
              </p>
            </>
          )}
          {led.kind === 'rgb' && (
            <div className="pe__row">
              {(['r', 'g', 'b'] as const).map((ch) => (
                <label key={ch} className="pe__field">
                  <span>{ch.toUpperCase()} GPIO</span>
                  <input
                    type="number"
                    value={led.rgb?.[ch] ?? ''}
                    onChange={(e) =>
                      updRgb(ch, e.target.value === '' ? undefined : Number(e.target.value))
                    }
                  />
                </label>
              ))}
            </div>
          )}
          {led.kind === 'neopixel' && (
            <div className="pe__row">
              {gpioField('Data GPIO', led.gpio, (v) => upd({ gpio: v }))}
              {gpioField('Power GPIO', led.power, (v) => upd({ power: v }), 'optional')}
            </div>
          )}
          <div className="pe__row">
            {num('x', led.x, (v) => upd({ x: v }))}
            {num('y', led.y, (v) => upd({ y: v }))}
          </div>
        </>
      )
    }
  } else if (selection.type === 'connector') {
    const conn = (part.connectors ?? [])[selection.index]
    if (conn) {
      title = CONN_KIND_TITLE[conn.kind]
      const upd = (p: Partial<PartConnector>): void =>
        patch({
          connectors: (part.connectors ?? []).map((c, i) =>
            i === selection.index ? { ...c, ...p } : c
          )
        })
      const updPin = (pi: number, p: Partial<PartPin>): void =>
        upd({ pins: conn.pins.map((pp, j) => (j === pi ? { ...pp, ...p } : pp)) })
      const updBus = (pi: number, v: number | undefined): void => {
        const buses: Record<string, number> = { ...(conn.pins[pi].buses ?? {}) }
        if (v != null && Number.isFinite(v)) buses.i2c = v
        else delete buses.i2c
        updPin(pi, { buses: Object.keys(buses).length ? (buses as PartPin['buses']) : undefined })
      }
      body = (
        <>
          <div className="pe__row">
            <label className="pe__field">
              <span>Kind</span>
              {/* Changing the kind swaps the HOUSING only — the contacts are left
                  alone so a hand-assigned pinout survives. Use "Standard contacts"
                  below to reset them to the new kind's default wiring. */}
              <select
                value={conn.kind}
                onChange={(e) => upd({ kind: e.target.value as PartConnectorKind })}
              >
                {PART_CONNECTOR_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {CONN_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            {/* Ways. Terminal blocks, JST housings and DuPont headers all come in
                a range; QWIIC and Grove are 4 by definition, so they don't (#694). */}
            {(conn.kind === 'terminal' || conn.kind === 'jst' || conn.kind === 'dupont') && (
              <label className="pe__field">
                <span>{conn.kind === 'terminal' ? 'Terminals' : 'Contacts'}</span>
                {/* The block's way-count IS its contact count, so this grows and
                    shrinks the contacts directly — configured ones are kept. */}
                <input
                  type="number"
                  min={TERMINAL_MIN}
                  max={TERMINAL_MAX}
                  step={1}
                  value={conn.pins.length}
                  onChange={(e) =>
                    upd({
                      pins: resizeContacts(
                        conn.pins,
                        Number(e.target.value),
                        conn.kind === 'terminal' ? 'T' : 'P'
                      )
                    })
                  }
                />
              </label>
            )}
            {conn.kind === 'jst' && (
              <label className="pe__field">
                <span>Family</span>
                {/* The family is the PITCH, so it decides the drawn size and
                    whether a lead can seat at all. Absent ⇒ PH, which is how
                    every JST connector authored before families behaved. */}
                <select
                  value={coerceJstFamily(conn.variant) ?? 'ph'}
                  onChange={(e) => upd({ variant: e.target.value as JstFamily })}
                >
                  {JST_FAMILIES.map((f) => (
                    <option key={f} value={f}>
                      {JST_FAMILY_LABEL[f]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {conn.kind === 'grove' && (
              <label className="pe__field">
                <span>Port type</span>
                <select
                  value={coerceGroveVariant(conn.variant) ?? 'i2c'}
                  onChange={(e) => upd({ variant: e.target.value as GroveVariant })}
                >
                  {GROVE_VARIANTS.map((v) => (
                    <option key={v} value={v}>
                      {GROVE_VARIANT_LABEL[v]}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <label className="pe__field">
            <span>Label</span>
            <input
              type="text"
              value={conn.label ?? ''}
              onChange={(e) => upd({ label: e.target.value || undefined })}
              placeholder={connectorDefaultName(conn)}
            />
          </label>
          <label
            className="pe__field"
            style={{ flexDirection: 'row', alignItems: 'center', gap: '0.4rem' }}
          >
            <input
              type="checkbox"
              checked={conn.labelHidden === true}
              onChange={(e) => upd({ labelHidden: e.target.checked ? true : undefined })}
            />
            <span>Hide label (the photo already shows it)</span>
          </label>
          {conn.labelOffset && (
            <button
              type="button"
              className="pe__btn pe__btn--sm"
              onClick={() => upd({ labelOffset: undefined })}
              title="Let Snakie find a clear place for this label again"
            >
              Place label automatically
            </button>
          )}
          {/* Contact ORDER is the connector's orientation — contact 1 is the end
              the housing's pin-1 marker sits at. Resetting restores the standard
              order for the kind, which is what lets a cable seat the right way. */}
          <button
            type="button"
            className="pe__btn"
            onClick={() => upd({ pins: standardConnPins(conn.kind, conn.variant) })}
            title="Replace the contacts with this kind's standard wiring, in the standard order"
          >
            Standard contacts
          </button>
          {/* Convert to the model where a contact is simply a pin (#677): it
              becomes selectable, marquee-able and editable by the full pin
              inspector, while the group's housing keeps it a connector a lead can
              plug into. Converts EVERY connector on the part, because the flattened
              pin order is the wiring endpoint index and moving one connector's
              contacts ahead of another's would rewire saved designs. */}
          <button
            type="button"
            className="pe__btn"
            onClick={() => {
              const next = connectorsToHousedGroups(part)
              if (next) {
                patch(next)
                onSelect(null)
              }
            }}
            title="Turn this part's connectors into groups of ordinary pins, each keeping its housing — so the contacts can be selected and edited like any other pin"
          >
            Convert to pin groups
          </button>
          {/* Each contact is a full pin. One ROW each, under a single header, rather
              than two labelled rows apiece — a 16-way block was otherwise 32 rows
              of mostly whitespace (#694). */}
          <div className="pe__contacts">
            <div className="pe__contacts-head" aria-hidden="true">
              <span>#</span>
              <span>Name</span>
              <span>Type</span>
              <span>GPIO</span>
            </div>
            {conn.pins.map((p, pi) => (
              <div key={pi} className="pe__contact">
                <span className="pe__contact-n">{pi + 1}</span>
                <input
                  type="text"
                  className="pe__contact-name"
                  value={p.name}
                  aria-label={`Contact ${pi + 1} name`}
                  onChange={(e) => updPin(pi, { name: e.target.value })}
                />
                <select
                  value={p.type}
                  aria-label={`Contact ${pi + 1} type`}
                  onChange={(e) => updPin(pi, { type: e.target.value as PartPinType })}
                >
                  {PIN_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {PIN_TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
                {/* Only an io contact has a GPIO; the cell stays so the columns
                    line up down the list rather than jumping about. */}
                {p.type === 'io' ? (
                  <input
                    type="number"
                    value={p.gpio ?? ''}
                    aria-label={`Contact ${pi + 1} GPIO`}
                    onChange={(e) =>
                      updPin(pi, {
                        gpio: e.target.value === '' ? undefined : Number(e.target.value)
                      })
                    }
                  />
                ) : (
                  <span className="pe__contact-gap" />
                )}
                {p.type === 'io' && p.capabilities?.includes('i2c') && (
                  <input
                    type="number"
                    className="pe__contact-bus"
                    value={p.buses?.i2c ?? ''}
                    aria-label={`Contact ${pi + 1} I2C bus`}
                    title="I²C bus number"
                    onChange={(e) =>
                      updBus(pi, e.target.value === '' ? undefined : Number(e.target.value))
                    }
                  />
                )}
                {/* Capabilities, on a second line for `io` contacts only (#677).
                    The one thing this editor could never reach, so a QWIIC's SDA
                    could not be marked i2c without hand-editing the YAML. Toggle
                    chips rather than a field row, to keep the list compact. */}
                {p.type === 'io' && (
                  <div className="pe__contact-caps">
                    {CAPABILITIES.map((c) => {
                      const on = p.capabilities?.includes(c) === true
                      return (
                        <button
                          key={c}
                          type="button"
                          className={`pe__chip pe__chip--cap${on ? ' is-active' : ''}`}
                          aria-pressed={on}
                          title={`${CAPABILITY_LABEL[c]}${on ? ' — on' : ''}`}
                          onClick={() => {
                            const cur = p.capabilities ?? []
                            const next = on ? cur.filter((x) => x !== c) : [...cur, c]
                            updPin(pi, { capabilities: next.length ? next : undefined })
                          }}
                        >
                          {CAPABILITY_LABEL[c]}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="pe__row">
            {num('x', conn.x, (v) => upd({ x: v }))}
            {num('y', conn.y, (v) => upd({ y: v }))}
          </div>
        </>
      )
    }
  } else if (selection.type === 'shape' || selection.type === 'shape-vertex') {
    const si = selection.index
    const shp = (part.shapes ?? [])[si]
    if (shp) {
      title = `Component (${shp.kind})`
      const upd = (p: Partial<ComponentShape>): void =>
        patch({ shapes: (part.shapes ?? []).map((s, i) => (i === si ? { ...s, ...p } : s)) })
      const used = collectUsedColors(part)
      const colour = (
        val: string | undefined,
        fallback: string,
        on: (v: string) => void
      ): JSX.Element => <SwatchPicker value={val} fallback={fallback} used={used} onChange={on} />
      body = (
        <>
          <label className="pe__field">
            <span>Text</span>
            <textarea
              className="pe__textarea"
              value={shp.label ?? ''}
              onChange={(e) => upd({ label: e.target.value })}
              placeholder="(optional — Enter for a new line)"
              rows={2}
            />
          </label>
          <div className="pe__row">
            <label className="pe__field">
              <span>Fill</span>
              {colour(shp.fill, '#1c2227', (v) => upd({ fill: v }))}
            </label>
            <label className="pe__field">
              <span>Outline</span>
              {colour(shp.stroke, '#8a8f96', (v) => upd({ stroke: v }))}
            </label>
            <label className="pe__field">
              <span>Width</span>
              <input
                type="number"
                step="0.5"
                min="0"
                value={shp.strokeWidth ?? 1}
                onChange={(e) => upd({ strokeWidth: Number(e.target.value) })}
              />
            </label>
          </div>
          <div className="pe__row">
            {mmSize('x', shp.x, part.dimensions?.width, (v) => upd({ x: v }))}
            {mmSize('y', shp.y, part.dimensions?.height, (v) => upd({ y: v }))}
            {/* Size shown in mm (a fraction of the board's real dimensions) so equal
                w/h is a true square; falls back to the raw fraction with no board size. */}
            {shp.kind === 'rect' &&
              mmSize('w', shp.w ?? 0.2, part.dimensions?.width, (v) => upd({ w: v }))}
            {shp.kind === 'rect' &&
              mmSize('h', shp.h ?? 0.15, part.dimensions?.height, (v) => upd({ h: v }))}
            {shp.kind === 'circle' &&
              mmSize('r', shp.r ?? 0.08, part.dimensions?.width, (v) => upd({ r: v }))}
          </div>
          {shp.kind === 'rect' && (
            <SliderField
              label="Corner radius"
              value={shp.cornerRadius ?? 3}
              min={0}
              max={40}
              step={1}
              onChange={(v) => upd({ cornerRadius: v })}
            />
          )}
          <div className="pe__row">
            <SliderField
              label="Label size"
              value={shp.labelFontSize ?? 10}
              min={4}
              max={48}
              step={1}
              onChange={(v) => upd({ labelFontSize: v })}
            />
            <label className="pe__field">
              <span>Label colour</span>
              {colour(shp.labelColor, '#cfd6dd', (v) => upd({ labelColor: v }))}
            </label>
          </div>
          <TextStyleRow
            bold={shp.labelBold}
            italic={shp.labelItalic}
            underline={shp.labelUnderline}
            align={shp.labelAlign}
            wrap={shp.labelWrap}
            showWrap
            onChange={(p) => {
              const m: Partial<ComponentShape> = {}
              if ('bold' in p) m.labelBold = p.bold
              if ('italic' in p) m.labelItalic = p.italic
              if ('underline' in p) m.labelUnderline = p.underline
              if ('align' in p) m.labelAlign = p.align
              if ('wrap' in p) m.labelWrap = p.wrap
              upd(m)
            }}
          />
          {shp.kind === 'polygon' && (
            <p className="pe__hint">Drag the polygon vertices on the canvas to reshape it.</p>
          )}
        </>
      )
    }
  } else if (selection.type === 'label') {
    const lbl = (part.labels ?? [])[selection.index]
    if (lbl) {
      title = 'Label'
      const upd = (p: Partial<PartLabel>): void =>
        patch({
          labels: (part.labels ?? []).map((l, i) => (i === selection.index ? { ...l, ...p } : l))
        })
      body = (
        <>
          <label className="pe__field">
            <span>Text</span>
            <input type="text" value={lbl.text} onChange={(e) => upd({ text: e.target.value })} />
          </label>
          <div className="pe__row">
            {mmSize('x', lbl.x, part.dimensions?.width, (v) => upd({ x: v }))}
            {mmSize('y', lbl.y, part.dimensions?.height, (v) => upd({ y: v }))}
            {num('size', lbl.fontSize ?? 12, (v) => upd({ fontSize: v }), 1)}
          </div>
          {/* Colour + swatches in their own full-width row (like the Board's
              Background), so the well + used-colour swatches aren't squeezed
              into a narrow fourth column beside x / y / size. */}
          <div className="pe__row">
            <label className="pe__field">
              <span>Colour</span>
              <SwatchPicker
                value={lbl.color}
                fallback="#e9edf1"
                used={collectUsedColors(part)}
                onChange={(c) => upd({ color: c })}
                ariaLabel="Label colour"
              />
            </label>
          </div>
          <TextStyleRow
            bold={lbl.bold}
            italic={lbl.italic}
            underline={lbl.underline}
            align={lbl.align}
            onChange={(p) => {
              const m: Partial<PartLabel> = {}
              if ('bold' in p) m.bold = p.bold
              if ('italic' in p) m.italic = p.italic
              if ('underline' in p) m.underline = p.underline
              if ('align' in p) m.align = p.align
              upd(m)
            }}
          />
        </>
      )
    }
  } else if (selection.type === 'vertex') {
    const v = (part.polygon ?? [])[selection.index]
    if (v) {
      title = `Vertex ${selection.index + 1}`
      const upd = (p: Partial<{ x: number; y: number }>): void =>
        patch({
          polygon: (part.polygon ?? []).map((pt, i) =>
            i === selection.index ? { ...pt, ...p } : pt
          )
        })
      body = (
        <div className="pe__row">
          {mmSize('x', v.x, part.dimensions?.width, (val) => upd({ x: val }))}
          {mmSize('y', v.y, part.dimensions?.height, (val) => upd({ y: val }))}
        </div>
      )
    }
  } else if (selection.type === 'image') {
    title = 'Image layer'
    const layer = part.imageLayer ?? { x: 0, y: 0, w: 1, h: 1 }
    body = (
      <>
        <div className="pe__row">
          {mmSize('x', layer.x, part.dimensions?.width, (v) => setImageLayer({ x: v }))}
          {mmSize('y', layer.y, part.dimensions?.height, (v) => setImageLayer({ y: v }))}
        </div>
        <div className="pe__row">
          {mmSize('w', layer.w, part.dimensions?.width, (v) => setImageLayer({ w: v }))}
          {mmSize('h', layer.h, part.dimensions?.height, (v) => setImageLayer({ h: v }))}
        </div>
        <SliderField
          label="Opacity"
          value={layer.opacity ?? 1}
          min={0.1}
          max={1}
          step={0.05}
          onChange={(v) => setImageLayer({ opacity: v })}
        />
        <button
          type="button"
          className={`pe__togglebtn${lockImageAspect ? ' is-active' : ''}`}
          onClick={onToggleLockAspect}
          aria-pressed={lockImageAspect}
          title="Keep the image at its native aspect ratio while resizing"
        >
          <span className="pe__togglebtn-dot" aria-hidden="true" />
          Lock aspect ratio
        </button>
      </>
    )
  }

  return (
    <section className="pe__section pe__section--sel">
      <h3 className="pe__h">
        {title}
        <button
          type="button"
          className="pe__add pe__add--danger"
          onClick={deleteSelection}
          title="Delete the selected object"
        >
          Delete
        </button>
      </h3>
      {body}
    </section>
  )
}

/** The catalogue/identity fields (collapsed by default). */
/**
 * The **Tags** field (#660) — tags as removable chips rather than one
 * comma-separated string.
 *
 * The string version was unusable: its `value` was derived from the parsed model
 * (`tags.join(', ')`) and the parse dropped empties, so pressing `,` produced a
 * model identical to the one before it, React re-rendered the old string, and the
 * comma was erased. A second tag was literally unreachable by typing.
 *
 * Chips remove the bug class rather than patching it: the comma is a **command**
 * that commits a chip, so no intermediate typing state has to survive a
 * round-trip through the model. The draft lives here in local state and the
 * committed tags live on the part, which is the same split the `properties` table
 * already uses.
 */
function TagsField({
  tags,
  onChange
}: {
  tags: string[]
  onChange: (tags: string[]) => void
}): JSX.Element {
  const [draft, setDraft] = useState('')

  /** Commit whatever is in the draft. Returns true if anything was added. */
  const commit = (text: string): boolean => {
    const next = addTags(tags, text)
    setDraft('')
    if (next.length === tags.length) return false
    onChange(next)
    return true
  }

  return (
    <div className="pe__field">
      <span>Tags</span>
      {tags.length > 0 && (
        <ul className="pe__tags">
          {tags.map((t, i) => (
            <li key={`${t}-${i}`} className="pe__tag">
              <span className="pe__tag-text">{t}</span>
              <button
                type="button"
                className="pe__tag-x"
                aria-label={`Remove tag ${t}`}
                onClick={() => onChange(tags.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        type="text"
        value={draft}
        placeholder="Add a tag, then press Enter"
        spellCheck={false}
        aria-label="Add a tag"
        onChange={(e) => {
          // A pasted "i2c, distance, tof" arrives as ONE change — commit the
          // complete tags and leave any unterminated remainder in the draft, so
          // pasting keeps working exactly as it did before.
          const v = e.target.value
          if (!v.includes(',')) {
            setDraft(v)
            return
          }
          const cut = v.lastIndexOf(',')
          const remainder = v.slice(cut + 1)
          commit(v.slice(0, cut))
          setDraft(remainder.trim())
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit(draft)
          } else if (e.key === 'Backspace' && draft === '' && tags.length > 0) {
            // The standard chip gesture: backspace on an empty box eats the last chip.
            e.preventDefault()
            onChange(tags.slice(0, -1))
          }
        }}
        // Commit on blur so a typed-but-uncommitted tag isn't silently lost when
        // the author clicks Save — losing it would be the same class of quiet
        // data loss the chips are here to fix.
        onBlur={() => commit(draft)}
      />
    </div>
  )
}

function DetailsFields({
  part,
  patch,
  propRows,
  setProps
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  propRows: [string, string][]
  setProps: (rows: [string, string][]) => void
}): JSX.Element {
  return (
    <>
      <label className="pe__field">
        <span>Description</span>
        <input
          type="text"
          value={part.description ?? ''}
          onChange={(e) => patch({ description: e.target.value })}
          placeholder="Time-of-flight distance sensor"
        />
      </label>
      <div className="pe__row">
        <label className="pe__field">
          <span>Manufacturer</span>
          <input
            type="text"
            value={part.manufacturer ?? ''}
            onChange={(e) => patch({ manufacturer: e.target.value })}
            placeholder="Pimoroni"
          />
        </label>
        <label className="pe__field">
          <span>Family</span>
          <input
            type="text"
            list="pe-family-options"
            value={part.family ?? ''}
            onChange={(e) => patch({ family: e.target.value })}
            placeholder="Sensor"
          />
          <datalist id="pe-family-options">
            <option value="Microcontroller" />
            <option value="Sensor" />
            <option value="Motor Driver" />
            <option value="Display" />
            <option value="Breakout" />
            <option value="Connector" />
          </datalist>
        </label>
      </div>
      <label className="pe__check pe__check--board">
        <input
          type="checkbox"
          checked={(part.family ?? '').trim().toLowerCase() === 'microcontroller'}
          onChange={(e) => patch({ family: e.target.checked ? 'Microcontroller' : '' })}
        />
        <span>
          This part is a <strong>microcontroller board</strong> — it appears in the Board
          Viewer&rsquo;s board selector.
        </span>
      </label>
      <TagsField
        tags={part.tags ?? []}
        onChange={(tags) => patch({ tags: tags.length ? tags : undefined })}
      />
      <div className="pe__row">
        <label className="pe__field">
          <span>Package</span>
          <select
            value={part.package ?? 'THT'}
            onChange={(e) => patch({ package: e.target.value as PartDefinition['package'] })}
          >
            {PACKAGES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="pe__field">
          <span>Pin spacing (mm)</span>
          <input
            type="number"
            step="0.01"
            value={part.pinSpacing ?? 2.54}
            onChange={(e) => patch({ pinSpacing: Number(e.target.value) || 2.54 })}
          />
        </label>
      </div>
      <div className="pe__row">
        <label className="pe__field">
          <span>Voltage</span>
          <input
            type="text"
            value={part.voltage ?? ''}
            onChange={(e) => patch({ voltage: e.target.value })}
            placeholder="3.3V"
          />
        </label>
        <label className="pe__field">
          <span>Part #</span>
          <input
            type="text"
            value={part.partNumber ?? ''}
            onChange={(e) => patch({ partNumber: e.target.value })}
            placeholder="SC0918"
          />
        </label>
        <label className="pe__field">
          <span>Version</span>
          <input
            type="text"
            value={part.version ?? ''}
            onChange={(e) => patch({ version: e.target.value })}
            placeholder="1.0.0"
          />
        </label>
      </div>

      <h4 className="pe__subh">Code library</h4>
      <label className="pe__field">
        <span>Module (import name)</span>
        <input
          type="text"
          value={part.library?.module ?? ''}
          onChange={(e) => patch({ library: { ...part.library, module: e.target.value } })}
          placeholder="vl53l0x"
        />
      </label>
      <label className="pe__field">
        <span>Library URL (mip / git)</span>
        <input
          type="text"
          value={part.library?.url ?? ''}
          onChange={(e) => patch({ library: { ...part.library, url: e.target.value } })}
          placeholder="github:org/repo or https://…"
        />
      </label>
      <label className="pe__field">
        <span>Docs / README URL</span>
        <input
          type="text"
          value={part.library?.docs ?? ''}
          onChange={(e) => patch({ library: { ...part.library, docs: e.target.value } })}
          placeholder="https://…"
        />
      </label>

      <h4 className="pe__subh">Mini-help (markdown)</h4>
      <p className="pe__hint">
        Bundled <strong>offline</strong> help — a quick overview, how to use it, and links. Shown in
        the Board View&rsquo;s help panel when this part is placed. Plain markdown; saved as{' '}
        <code>help.md</code> alongside the part.
      </p>
      <textarea
        className="pe__help-edit"
        value={part.helpText ?? ''}
        onChange={(e) => patch({ helpText: e.target.value })}
        placeholder={
          '## Overview\n\nWhat this board is and does.\n\n## Using it\n\n- how to wire it\n- example code\n\n## Links\n\n- [Datasheet](https://…)'
        }
        rows={8}
        spellCheck={false}
      />
      {(part.helpText ?? '').trim() && (
        <details className="pe__help-preview">
          <summary>Preview</summary>
          <Markdown source={part.helpText ?? ''} />
        </details>
      )}

      <h4 className="pe__subh">
        Properties
        <button type="button" className="pe__add" onClick={() => setProps([...propRows, ['', '']])}>
          + Add
        </button>
      </h4>
      {propRows.map(([k, v], i) => (
        <div className="pe__row pe__subitem" key={i}>
          <input
            className="pe__grow"
            type="text"
            value={k}
            placeholder="key"
            onChange={(e) =>
              setProps(propRows.map((p, j) => (j === i ? [e.target.value, p[1]] : p)))
            }
          />
          <input
            className="pe__grow"
            type="text"
            value={v}
            placeholder="value"
            onChange={(e) =>
              setProps(propRows.map((p, j) => (j === i ? [p[0], e.target.value] : p)))
            }
          />
          <button
            type="button"
            className="pe__icon pe__icon--danger"
            onClick={() => setProps(propRows.filter((_, j) => j !== i))}
            title="Delete property"
          >
            ✕
          </button>
        </div>
      ))}

      <h4 className="pe__subh">
        Ground contacts (mm)
        <button
          type="button"
          className="pe__add"
          onClick={() => patch({ contacts: [...(part.contacts ?? []), [0, 0, 0]] })}
        >
          + Add
        </button>
      </h4>
      <p className="pe__hint">
        Where this part (a foot or wheel) touches the floor, in its own frame. Travels with the part
        across projects and feeds the balance support-polygon when it&rsquo;s placed on a robot
        (#569).
      </p>
      {(part.contacts ?? []).map((pt, i) => (
        <div className="pe__row pe__subitem" key={i}>
          {([0, 1, 2] as const).map((a) => (
            <input
              key={a}
              className="pe__grow"
              type="number"
              step="0.1"
              value={pt[a]}
              aria-label={`Contact ${i + 1} ${['x', 'y', 'z'][a]} (mm)`}
              onChange={(e) => {
                const v = Number(e.target.value)
                patch({
                  contacts: (part.contacts ?? []).map((p, j): [number, number, number] =>
                    j === i ? [a === 0 ? v : p[0], a === 1 ? v : p[1], a === 2 ? v : p[2]] : p
                  )
                })
              }}
            />
          ))}
          <button
            type="button"
            className="pe__icon pe__icon--danger"
            onClick={() => {
              const next = (part.contacts ?? []).filter((_, j) => j !== i)
              patch({ contacts: next.length ? next : undefined })
            }}
            title="Delete contact point"
          >
            ✕
          </button>
        </div>
      ))}
    </>
  )
}

// --- Schematic view panels --------------------------------------------------

function SchematicPanels({
  part,
  patch
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
}): JSX.Element {
  // The pad ↔ pin table: each physical pin maps to a schematic symbol side.
  // Addressed by ROW INDEX so same-named pins (e.g. multiple GND) edit alone.
  const rows = part.schematic?.pins?.length
    ? part.schematic.pins.map((sp) => ({ name: sp.pin, side: sp.side, order: sp.order }))
    : resolvedPins(part).map((rp) => ({ name: rp.pin.name, side: rp.edge, order: rp.pi }))

  const setMapping = (
    index: number,
    p: Partial<{ side: PartHeader['edge']; order: number }>
  ): void => {
    const next = rows.map((row, i) => (i === index ? { ...row, ...p } : row))
    patch({
      schematic: {
        ...(part.schematic?.aspect !== undefined ? { aspect: part.schematic.aspect } : {}),
        pins: next.map((r) => ({ pin: r.name, side: r.side, order: r.order }))
      }
    })
  }

  return (
    <>
      <section className="pe__section">
        <h3 className="pe__h">Schematic</h3>
        <p className="pe__hint">
          Define the pins in the Breadboard view, then place each on a side of the symbol. Connect
          pads ↔ pins with the table below; the symbol updates live on the right.
        </p>
      </section>
      <section className="pe__section">
        <h3 className="pe__h">Pad ↔ pin table</h3>
        {rows.length === 0 && (
          <p className="pe__hint">No pins yet — add some in the Breadboard view.</p>
        )}
        {rows.map((row, i) => (
          <div className="pe__row pe__subitem" key={i}>
            <span className="pe__grow pe__padname">{row.name}</span>
            <label className="pe__num">
              <span>side</span>
              <select
                value={row.side}
                onChange={(e) => setMapping(i, { side: e.target.value as PartHeader['edge'] })}
              >
                {PART_EDGES.map((edge) => (
                  <option key={edge} value={edge}>
                    {edge}
                  </option>
                ))}
              </select>
            </label>
            <label className="pe__num">
              <span>order</span>
              <input
                type="number"
                value={row.order}
                onChange={(e) => setMapping(i, { order: Number(e.target.value) || 0 })}
              />
            </label>
          </div>
        ))}
      </section>
    </>
  )
}

// --- The 3-D view (#741) -----------------------------------------------------

/** The three axes, in the order the orientation controls list them. */
const MESH_AXES: { axis: MeshAxis; label: string; hint: string }[] = [
  {
    axis: 'x',
    label: 'X',
    hint: 'Tip forward / back — the usual fix for a model standing on its face'
  },
  { axis: 'y', label: 'Y', hint: 'Roll left / right — the usual fix for one lying on its side' },
  { axis: 'z', label: 'Z', hint: 'Spin about the up axis — turn the board to face the right way' }
]

/** Which slot of `meshRotation` an axis occupies. */
const AXIS_INDEX: Record<MeshAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 }

/** The nudge axes, with what moving along each one is FOR (#788). */
const MESH_MOVE_AXES: { axis: MeshAxis; label: string; hint: string }[] = [
  { axis: 'x', label: 'X', hint: 'Slide left / right across the board' },
  { axis: 'y', label: 'Y', hint: 'Slide forward / back across the board' },
  { axis: 'z', label: 'Z', hint: 'Raise / lower — Z = 0 is the surface the part rests on' }
]

/** The per-axis snap picks, in the order the buttons sit (#788). Labelled by
 *  what the user is looking at, not by the field name. */
const ANCHOR_PICKS: { value: MeshAnchorAxis; label: string }[] = [
  { value: 'min', label: 'min' },
  { value: 'centre', label: 'centre' },
  { value: 'max', label: 'max' }
]

/** `41.2` — one decimal, no trailing `.0`, for the size readouts. */
function mm(n: number): string {
  return (Math.round(n * 10) / 10).toString()
}

/** What the empty 3-D stage says, when there is neither a model nor a made board. */
function noBoardHint(part: PartDefinition): string {
  if (part.mesh) return 'This model can’t be shown here. See the note on the left.'
  const d = part.dimensions
  if (basicModelKind(part) === 'board' && !(d && d.width > 0 && d.height > 0))
    return 'Set the board’s size in Picture, and Snakie makes a 3-D board from your drawing.'
  return 'Build shows this part as a plain block of its real size. Choose Circuit board on the left if it is one, or add a model of your own.'
}

/** `1 mounting hole`, `4 mounting holes`. */
function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * THE BASIC BOARD — what a part looks like in 3-D before anyone adds a model.
 *
 * Made from the drawing, so there is nothing to file or keep in step: the panel
 * only holds the few things a drawing can't say (how thick, and whether the
 * photo goes on top). Whatever the drawing is missing is offered as the next
 * step rather than left as a gap.
 */
function BasicModelPanel({
  part,
  patch,
  onEditPicture
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  onEditPicture: () => void
}): JSX.Element {
  const kind = basicModelKind(part)
  const set = (p: Partial<PartBasicModel>): void =>
    patch({ basicModel: { ...part.basicModel, ...p } })
  const d = part.dimensions
  const sized = !!d && d.width > 0 && d.height > 0
  const holes = part.mountingHoles?.length ?? 0
  const pins = part.headers.reduce((n, h) => n + h.pins.length, 0)
  const sockets = allConnectors(part).length
  const thickness = boardThicknessMm(part)
  const height = Math.round(placeholderBoxSpec(part).size[2] * 10000) / 10
  return (
    <section className="pe__section">
      <h3 className="pe__h">Basic 3-D model</h3>
      <p className="pe__hint">
        {kind === 'board'
          ? 'Made from your drawing, and it changes when the drawing does. Build uses it until you add a model of your own.'
          : 'Build shows this part as a block of its real size until you add a model of your own.'}
      </p>
      <div className="pe__row">
        <div className="pe__seg" role="group" aria-label="What the part is">
          {(['board', 'block'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`pe__seg-btn${kind === k ? ' is-active' : ''}`}
              aria-pressed={kind === k}
              onClick={() => set({ kind: k })}
            >
              {k === 'board' ? 'Circuit board' : 'Plain block'}
            </button>
          ))}
        </div>
      </div>
      {!sized && (
        <>
          <p className="pe__hint">Snakie needs the part’s size to make this.</p>
          <div className="pe__row">
            <button type="button" className="pe__btn" onClick={onEditPicture}>
              Set the size
            </button>
          </div>
        </>
      )}
      {kind === 'board' ? (
        <>
          <label className="pe__num">
            <span>Board thickness: {thickness} mm</span>
            <input
              type="range"
              min={PCB_THICKNESS_MIN_MM}
              max={PCB_THICKNESS_MAX_MM}
              step={0.1}
              value={thickness}
              aria-label="Board thickness in millimetres"
              onChange={(e) => set({ thicknessMm: Number(e.target.value) })}
            />
          </label>
          <p className="pe__hint">Most boards are {PCB_THICKNESS_MM} mm thick.</p>
          {part.imageData ? (
            <label className="pe__check">
              <input
                type="checkbox"
                checked={part.basicModel?.photo !== false}
                onChange={(e) => set({ photo: e.target.checked })}
              />
              Show my photo on top
            </label>
          ) : (
            <div className="pe__row">
              <span className="pe__grow pe__hint">Add a photo and it goes on top.</span>
              <button type="button" className="pe__btn" onClick={onEditPicture}>
                Add a photo
              </button>
            </div>
          )}
          {sized && (
            <p className="pe__hint">
              {mm(d.width)} × {mm(d.height)} mm, {count(holes, 'mounting hole')},{' '}
              {count(pins, 'pin')}, {count(sockets, 'socket')}
            </p>
          )}
          {holes === 0 && (
            <div className="pe__row">
              <span className="pe__grow pe__hint">
                If the board has mounting holes, draw them so other parts can line up on them.
              </span>
              <button type="button" className="pe__btn" onClick={onEditPicture}>
                Add holes
              </button>
            </div>
          )}
        </>
      ) : (
        <label className="pe__num">
          <span>height in mm</span>
          <input
            type="number"
            min={BLOCK_HEIGHT_MIN_MM}
            max={BLOCK_HEIGHT_MAX_MM}
            step={0.5}
            value={height}
            onChange={(e) => {
              const n = Number(e.target.value)
              set({ heightMm: n > 0 ? n : undefined })
            }}
          />
        </label>
      )}
    </section>
  )
}

/**
 * THE PART'S 3-D MODEL — link it, size it, stand it up (#741).
 *
 * Until now attaching an STL meant copying the file into the part folder by hand
 * and editing two lines of `parts.yml`, and a model that arrived lying on its
 * side could not be corrected in Snakie at all. Both live here:
 *
 *  - **Link** copies the chosen file INTO this part's own folder, because a part
 *    folder is the unit that gets zipped, committed and published — a `mesh:`
 *    pointing at `~/Downloads` travels nowhere.
 *  - **Orientation and position are stored, never baked.** The user's file is
 *    left exactly as supplied; the corrections ride on the part as
 *    `meshRotation` (#741) and `meshOffset` (#788) and every consumer honours
 *    them (this stage, the catalog turntable, and the URDF `<visual>` origin a
 *    placed part gets).
 *
 * Position (#788) is the other half of orientation, and it works the way the
 * Robot View's Join tool does: **the user names the feature, the tool does the
 * arithmetic.** There is no auto-fit and no inference of what they probably
 * meant — #785's lesson is that guessing was wrong often enough to be worse than
 * useless. So there are exactly two mechanisms: nudge along an axis by a step
 * they chose, and snap a feature they picked (a corner, an edge midpoint, a face
 * centre, or the centre) onto the origin.
 *
 * Laid out like the Schematic view — controls left, live stage right — so the
 * tab feels like the two beside it rather than a new place.
 */
function ModelView({
  part,
  patch,
  libraryId,
  partsFolder,
  onNotify,
  onEditPicture
}: {
  part: PartDefinition
  patch: (p: Partial<PartDefinition>) => void
  /** The library the part lives in ON DISK — where the model is copied to. */
  libraryId: string
  partsFolder: string
  onNotify: (s: Status) => void
  /** Go to the Picture tab, where the board's size, holes and photo are set. */
  onEditPicture: () => void
}): JSX.Element {
  const [measured, setMeasured] = useState<MeshMeasurement | null>(null)
  const [fitSignal, setFitSignal] = useState(0)
  const [busy, setBusy] = useState(false)
  // The nudge step in millimetres, and the feature the user has picked to snap
  // (#788). Both are UI state, not part data: what is persisted is only where
  // the model ended up, never how it got there.
  const [stepMm, setStepMm] = useState<number>(1)
  const [anchor, setAnchor] = useState<MeshAnchor>(CENTRE_ANCHOR)
  const mesh = useMemo(
    () => partMeshRef(part, { partsFolder, libraryId }),
    [part, partsFolder, libraryId]
  )
  // A different file needs a fresh measurement, not the last one's.
  const meshPath = mesh?.path
  useEffect(() => setMeasured(null), [meshPath])

  // Millimetres per mesh unit: the SAME rule the placement path uses
  // (`meshImportScale`, which answers in metres) scaled up — including its
  // bounding-box fallback for a mesh that declares no units. So the size shown
  // here is the size the part will actually be in Build.
  const scaleMm = meshImportScale(part, measured?.rawSpan) * 1000
  const rotation: MeshRotation | undefined = part.meshRotation
  const offset: MeshOffset | undefined = part.meshOffset

  const link = async (replace: boolean): Promise<void> => {
    if (!window.api.parts.importMesh) {
      onNotify({ kind: 'error', text: 'Linking a model needs the desktop app.' })
      return
    }
    if (!part.id?.trim()) {
      onNotify({
        kind: 'error',
        text: 'Give the part an id first — the model is copied into its folder.'
      })
      return
    }
    setBusy(true)
    try {
      const res = await window.api.parts.importMesh(libraryId, part.id, {
        // The ONE file this import may overwrite is the model the part already
        // references (#750: never clobber a file this part did not author).
        replaces: replace ? part.mesh : undefined
      })
      if (res.cancelled) return
      if (!res.ok || !res.filename) {
        onNotify({ kind: 'error', text: res.error ?? 'Could not link that model.' })
        return
      }
      // Record the units NOW (#787 fault 2). An `.stl` states none, so this is
      // the only moment the geometry can be looked at and a conclusion written
      // down — without it a 48 mm part read as metres arrives 1000× too big.
      // An EXPLICIT choice the part already carries is never overwritten: the
      // guess fills a blank, it does not overrule the author.
      const units =
        part.meshUnits === undefined && part.meshScale === undefined
          ? inferMeshUnits(res.maxDim)
          : undefined
      patch(units ? { mesh: res.filename, meshUnits: units } : { mesh: res.filename })
      const sized = units
        ? ` It measures ${units === 'mm' ? 'millimetres' : 'metres'} — change that under Units if it looks wrong.`
        : ''
      onNotify({
        kind: 'ok',
        text: res.reused
          ? `Linked ${res.filename} — that exact file was already in the part folder.${sized}`
          : `Copied ${res.filename} into the part folder. Save the part to keep the link.${sized}`
      })
    } catch (e) {
      onNotify({
        kind: 'error',
        text: `Could not link that model: ${(e as Error)?.message ?? 'unknown error'}`
      })
    } finally {
      setBusy(false)
    }
  }

  const unlink = (): void => {
    const was = part.mesh
    patch({ mesh: undefined, meshRotation: undefined, meshOffset: undefined })
    onNotify({
      kind: 'info',
      text: was
        ? `Unlinked ${was}. The file stays in the part folder — Snakie never deletes one it did not write.`
        : 'No model was linked.'
    })
  }

  const nudge = (axis: MeshAxis, deg: number): void =>
    patch({ meshRotation: rotateMesh(rotation, axis, deg) })

  const move = (axis: MeshAxis, mm: number): void =>
    patch({ meshOffset: nudgeMeshOffset(offset, axis, mm) })

  /** Put the picked feature of the model's bounding box on the origin (#788).
   *  Needs a measurement, because the box is what the arithmetic is about. */
  const snap = (): void => {
    const bounds = measured?.boundsMm
    if (!bounds) {
      onNotify({
        kind: 'error',
        text: 'Snapping needs the model measured — wait for the 3-D view to load it.'
      })
      return
    }
    patch({ meshOffset: snapOffsetFor(bounds, anchor) })
    onNotify({ kind: 'ok', text: `Snapped the model’s ${describeAnchor(anchor)} to the origin.` })
  }

  const declared = part.dimensions
  const size = measured?.sizeMm
  // No model linked: the board Snakie makes from the drawing stands in (or a
  // plain block, for something that isn't a board).
  const board = useBasicBoard(part)
  const own = ownMesh(part)
  // A model whose footprint is wildly unlike the part's declared one is the
  // wrong-units (or wrong-file) case this view exists to make obvious.
  const mismatch =
    !!size &&
    size[0] > 0 &&
    size[1] > 0 &&
    !!declared &&
    declared.width > 0 &&
    declared.height > 0 &&
    (Math.max(size[0] / declared.width, declared.width / size[0]) > 1.5 ||
      Math.max(size[1] / declared.height, declared.height / size[1]) > 1.5)

  return (
    <>
      <div className="pe__panels">
        {!own && (
          <BasicModelPanel part={part} patch={patch} onEditPicture={onEditPicture} />
        )}
        <section className="pe__section">
          <h3 className="pe__h">{own ? '3-D model' : 'Use your own model'}</h3>
          {own ? (
            <>
              <div className="pe__row pe__subitem">
                <span className="pe__grow pe__padname">{part.mesh}</span>
              </div>
              <div className="pe__row">
                <button
                  type="button"
                  className="pe__btn"
                  disabled={busy}
                  onClick={() => void link(true)}
                >
                  Replace…
                </button>
                <button type="button" className="pe__btn" disabled={busy} onClick={unlink}>
                  Unlink
                </button>
              </div>
              {!mesh && (
                <p className="pe__hint">
                  {partsFolder
                    ? `“${part.mesh}” is not a readable model in this part’s folder — link it again, or check that an .stl or .dae of that name sits beside parts.yml.`
                    : 'A linked model can only be shown in the desktop app.'}
                </p>
              )}
            </>
          ) : IS_WEB ? (
            <>
              {/* No parts folder on the web to copy a model into, so instead of
                  a dead end: send it to the parts catalogue, for everyone. */}
              <p className="pe__hint">
                Have a model of this board? Send it to the parts catalogue and it&apos;s added for
                everyone.
              </p>
              <SuggestDetail part={part} item={MODEL_ITEM} />
            </>
          ) : (
            <>
              <p className="pe__hint">
                Have a detailed model? Picking one <strong>copies it into this part’s own folder</strong>,
                so the model travels with the part when it is zipped, committed or published.
              </p>
              <div className="pe__row">
                <button
                  type="button"
                  className="pe__btn pe__btn--primary"
                  disabled={busy}
                  onClick={() => void link(false)}
                >
                  Link a model…
                </button>
              </div>
            </>
          )}
        </section>

        {/* These correct a linked file. A made board is already the right size
            and the right way up. */}
        {own && (
          <>
        <section className="pe__section">
          <h3 className="pe__h">Size</h3>
          <div className="pe__row">
            <label className="pe__num pe__grow">
              <span>units</span>
              <select
                value={part.meshScale !== undefined ? 'custom' : (part.meshUnits ?? 'auto')}
                onChange={(e) => {
                  const v = e.target.value
                  if (v === 'custom')
                    patch({ meshScale: part.meshScale ?? 0.001, meshUnits: undefined })
                  else if (v === 'mm' || v === 'm') patch({ meshUnits: v, meshScale: undefined })
                  else patch({ meshUnits: undefined, meshScale: undefined })
                }}
              >
                <option value="auto">auto (guess from size)</option>
                <option value="mm">millimetres</option>
                <option value="m">metres</option>
                <option value="custom">custom scale</option>
              </select>
            </label>
          </div>
          {part.meshScale !== undefined && (
            <div className="pe__row">
              <label className="pe__num pe__grow">
                <span>metres per unit</span>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  value={part.meshScale}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    patch({ meshScale: Number.isFinite(n) && n > 0 ? n : undefined })
                  }}
                />
              </label>
            </div>
          )}
          <p className="pe__hint">
            Model{' '}
            {size ? (
              <strong>
                {mm(size[0])} × {mm(size[1])} × {mm(size[2])} mm
              </strong>
            ) : (
              '—'
            )}
            {declared && declared.width > 0 && declared.height > 0 && (
              <>
                {' '}
                · part {mm(declared.width)} × {mm(declared.height)} mm
              </>
            )}
          </p>
          {mismatch && (
            <p className="pe__hint pe__meshwarn">
              The model is a very different size from the part’s dimensions — check the units above.
            </p>
          )}
        </section>

        <section className="pe__section">
          <h3 className="pe__h">Orientation</h3>
          <p className="pe__hint">
            Snakie’s convention is <strong>Z up</strong>, board flat in X/Y, underside resting on
            the grid. Turn the model until it sits that way. Your file is never rewritten — the
            rotation is stored on the part and applied everywhere the model is used.
          </p>
          {MESH_AXES.map(({ axis, label, hint }) => (
            <div className="pe__row pe__subitem" key={axis} title={hint}>
              <span className="pe__padname">{label}</span>
              <button
                type="button"
                className="pe__btn"
                onClick={() => nudge(axis, -90)}
                aria-label={`Rotate the model 90 degrees anticlockwise about ${label}`}
              >
                −90°
              </button>
              <button
                type="button"
                className="pe__btn"
                onClick={() => nudge(axis, 90)}
                aria-label={`Rotate the model 90 degrees clockwise about ${label}`}
              >
                +90°
              </button>
              <label className="pe__num">
                <span>deg</span>
                <input
                  type="number"
                  step="1"
                  value={rotation?.[AXIS_INDEX[axis]] ?? 0}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    patch({
                      meshRotation: setMeshRotationAxis(rotation, axis, Number.isFinite(n) ? n : 0)
                    })
                  }}
                />
              </label>
            </div>
          ))}
          <div className="pe__row">
            <span className="pe__grow pe__hint">Rotation: {formatMeshRotation(rotation)}</span>
            <button
              type="button"
              className="pe__btn"
              disabled={!rotation}
              onClick={() => patch({ meshRotation: undefined })}
            >
              Reset
            </button>
          </div>
        </section>

        <section className="pe__section">
          <h3 className="pe__h">Position</h3>
          <p className="pe__hint">
            An STL’s origin is wherever the exporter left it — often a corner of the build plate.
            Move the model until it sits where the part needs it. The offset is applied{' '}
            <strong>after</strong> the rotation, so a nudge always travels along the axis you press.
          </p>

          <div className="pe__row pe__subitem">
            <span className="pe__padname">Step</span>
            <div className="pe__meshsteps" role="group" aria-label="Nudge step">
              {MESH_NUDGE_STEPS_MM.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`pe__btn${stepMm === s ? ' pe__btn--primary' : ''}`}
                  aria-pressed={stepMm === s}
                  onClick={() => setStepMm(s)}
                >
                  {s} mm
                </button>
              ))}
            </div>
          </div>

          {MESH_MOVE_AXES.map(({ axis, label, hint }) => (
            <div className="pe__row pe__subitem" key={axis} title={hint}>
              <span className="pe__padname">{label}</span>
              <button
                type="button"
                className="pe__btn"
                onClick={() => move(axis, -stepMm)}
                aria-label={`Move the model ${stepMm} millimetres in the negative ${label} direction`}
              >
                −{stepMm}
              </button>
              <button
                type="button"
                className="pe__btn"
                onClick={() => move(axis, stepMm)}
                aria-label={`Move the model ${stepMm} millimetres in the positive ${label} direction`}
              >
                +{stepMm}
              </button>
              <label className="pe__num">
                <span>mm</span>
                <input
                  type="number"
                  step="0.1"
                  value={offset?.[OFFSET_AXIS_INDEX[axis]] ?? 0}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    patch({
                      meshOffset: setMeshOffsetAxis(offset, axis, Number.isFinite(n) ? n : 0)
                    })
                  }}
                />
              </label>
            </div>
          ))}

          <p className="pe__hint">
            Or pick the feature that belongs at the origin — one end of each axis, or its middle.
            Three picks name any <strong>corner</strong>, <strong>edge</strong>,{' '}
            <strong>face</strong> or the <strong>centre</strong>. Snakie does the arithmetic; it
            never guesses which one you meant.
          </p>
          {MESH_MOVE_AXES.map(({ axis, label }) => (
            <div className="pe__row pe__subitem" key={`anchor-${axis}`}>
              <span className="pe__padname">{label}</span>
              <div
                className="pe__meshsteps"
                role="group"
                aria-label={`Which end of ${label} snaps`}
              >
                {ANCHOR_PICKS.map(({ value, label: pick }) => {
                  const on = anchor[OFFSET_AXIS_INDEX[axis]] === value
                  return (
                    <button
                      key={value}
                      type="button"
                      className={`pe__btn${on ? ' pe__btn--primary' : ''}`}
                      aria-pressed={on}
                      onClick={() =>
                        setAnchor((a) => {
                          const next: MeshAnchor = [a[0], a[1], a[2]]
                          next[OFFSET_AXIS_INDEX[axis]] = value as MeshAnchorAxis
                          return next
                        })
                      }
                    >
                      {pick}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          <div className="pe__row">
            <button
              type="button"
              className="pe__btn pe__btn--primary pe__grow"
              disabled={!measured?.boundsMm}
              onClick={snap}
              title={
                measured?.boundsMm
                  ? `Move the model so its ${describeAnchor(anchor)} sits at (0, 0, 0)`
                  : 'Waiting for the 3-D view to measure the model'
              }
            >
              Snap {describeAnchor(anchor)} to origin
            </button>
          </div>

          <div className="pe__row">
            <span className="pe__grow pe__hint">Offset: {formatMeshOffset(offset)}</span>
            <button
              type="button"
              className="pe__btn"
              disabled={!offset}
              onClick={() => patch({ meshOffset: undefined })}
            >
              Reset
            </button>
          </div>
        </section>
          </>
        )}
      </div>

      <div className="pe__preview">
        <div className="pe__preview-head">
          <span className="pe__preview-title">
            {own ? '3-D model' : board !== null ? 'Basic board' : 'Plain block'}
          </span>
          <button
            type="button"
            className="pe__btn"
            onClick={() => setFitSignal((n) => n + 1)}
            title="Re-frame the camera on the model"
          >
            Fit
          </button>
        </div>
        <div className="pe__preview-stage">
          {mesh ? (
            <Suspense fallback={<div className="pe__hint">Loading the 3-D view…</div>}>
              <PartMeshStage
                path={mesh.path}
                rotation={rotation}
                offset={offset}
                scaleMm={scaleMm}
                dimensions={declared}
                label={part.name || part.id}
                onMeasured={setMeasured}
                fitSignal={fitSignal}
              />
            </Suspense>
          ) : board ? (
            <Suspense fallback={<div className="pe__hint">Loading the 3-D view…</div>}>
              <PartMeshStage
                path="board.dae"
                bytes={board}
                scaleMm={1000}
                dimensions={declared}
                label={part.name || part.id}
                fitSignal={fitSignal}
              />
            </Suspense>
          ) : board === undefined ? (
            <div className="pe__hint">Making the board from your drawing…</div>
          ) : (
            <p className="pe__hint">{noBoardHint(part)}</p>
          )}
        </div>
      </div>
    </>
  )
}
