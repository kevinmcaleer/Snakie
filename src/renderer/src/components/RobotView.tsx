import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  anchorCell,
  coverMask,
  EMPTY,
  labelEnd,
  MOVES,
  OTHER,
  overlaps,
  placeLabel,
  STAYS,
  type PartMask,
  type Pt,
  type Rect
} from './joint-callouts'
import { SHELF_DRAG_TYPE } from './build-shelf'
import * as THREE from 'three'
import { releaseRenderer } from '../lib/release-webgl'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { AnaglyphEffect } from 'three/examples/jsm/effects/AnaglyphEffect.js'
import { StereoEffect } from 'three/examples/jsm/effects/StereoEffect.js'
import { useLocalStorage } from '../hooks/useLocalStorage'
import URDFLoader from 'urdf-loader'
import type { URDFRobot } from 'urdf-loader'
import { useWorkspace } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import { baseName, dirname } from './robot-mesh'
import { loadMeshObject, measureMeshFile, placeholderMesh } from './robot-mesh-load'
import {
  type JointMeta,
  type NamedPoseLike,
  capturePoseValues,
  clamp,
  effectiveLimit,
  extractJoints,
  normPin,
  poseTargetNative,
  servoToJointNative,
  toDisplay,
  toNative,
  uniquePoseName
} from './robot-pose'
import { solveCCD, type IkJoint } from './robot-ik'
import { createIkGizmo, type IkChainRef, type IkGizmoHandle } from './robot-ik-gizmo'
import { createJointRing, type JointRingHandle } from './robot-joint-ring'
import {
  friendlyJointName,
  loadBuildMode,
  loadLiveMirror,
  mirrorPatch,
  mirrorPoseValues,
  mirroredPoseName,
  nextPoseName,
  poseKey,
  posturesDiffer,
  thumbnailCrop,
  animateBlocker,
  saveBuildMode,
  saveLiveMirror,
  type BuildMode,
  type Travel
} from './robot-animate'
import { RobotJointsPanel } from './RobotJointsPanel'
import { RobotPoseShelf } from './RobotPoseShelf'
import {
  blockAt,
  blockTimes,
  insertBlock,
  keyframesToBlocks,
  makeWalkCycle,
  moveBlock,
  removeBlock,
  renamePoseInSequence,
  setGap,
  setGapEasing
} from '../../../shared/robot-pose-timeline'
import {
  addMeshLink,
  addPrimitive,
  connectJoint,
  externalMeshes,
  rewriteMeshFilename,
  jointNames,
  jointDisplayLimits,
  looseLinks,
  effectiveBaseLink as computeBaseLink,
  parseAssembly,
  readAllJoints,
  readJoint,
  readPrimitive,
  readInertial,
  setInertial,
  removeInertial,
  removeJoint,
  markLoose,
  moveTarget,
  type JointFull,
  removeLink,
  renameLink,
  renameJoint,
  setJoint,
  setJointOrigin,
  dropDoubleJoints,
  subtreeOf,
  setPrimitiveSize,
  setLinkColor,
  readLinkColor,
  collectLinkColors,
  linkPaints,
  withoutLinkColors,
  setVisualOrigin,
  type JointDef,
  type JointSpec,
  type PrimitiveGeom,
  meshImportScale
} from './robot-assembly'
import { loadHidden, renameHidden, saveHidden } from './build-hidden'
import { followLinkRename, followStaleJoints, jointRenamesBetween, type JointRename } from './joint-follow'
import { paintLink } from './robot-link-paint'
import { canReRoot, reRoot } from './robot-reroot'
import { resolveUrdfWriteTarget } from './urdf-target'
import { writeUrdfDocument } from './robot-part-mesh'
import { onSettleProject } from '../lib/project-refresh'
import { createBoneMode, duplicateNames, type BoneModeHandle } from './robot-bone-mode'
import { createComOverlay, poseBalance, type ComOverlayHandle, type ComStatus } from './robot-com-overlay'
import { readLinkMasses } from './robot-com'
import type { StabilityState } from './robot-support'
import { usePrompt } from './PromptModal'
import { createViewCube } from './robot-viewcube'
import { cameraForView, viewFromCamera } from './robot-home-view'
import { ContextMenu, type ContextMenuPosition } from './ContextMenu'
import {
  historyInit,
  historyPush,
  historyUndo,
  historyRedo,
  canUndo as histCanUndo,
  canRedo as histCanRedo,
  type History
} from './use-history'
import {
  classifyFace,
  faceSnapPoints,
  movedJointOrigin,
  resizeFromDrag,
  SNAP_PX,
  catchPx,
  snapRoleLabel,
  type BuildTool,
  type FaceEdit,
  type PrimitiveKind,
  type Vec3
} from './robot-build'
import { RobotBuildPanel } from './RobotBuildPanel'
import { detectSnapCentres, type SnapCentre } from './robot-holes'
import { faceBox, isBoxRole, withBoxPoints, type FaceBox } from './face-box'
import { faceRpy, snapToHole } from './build-snap'
import {
  changeChild,
  changeParent,
  flipJoint,
  joinAt,
  firstAxis,
  nudgeGap,
  pickChildPoint,
  pickParentPoint,
  swapJoint,
  type JointEdit
} from './joint-edit'
import type { JointEditorProps, JointEnd } from './RobotJointPanel'
import { RobotPropertiesDialog, type PropsContext } from './RobotPropertiesDialog'
import { RobotToolbar } from './RobotToolbar'
import { loadPin, savePin, PIN_KEYS } from './pin-overlay'
import { RobotTimeline } from './RobotTimeline'
import { RobotPoseTimeline } from './RobotPoseTimeline'
import { SESSION } from '../lib/first-minute'
import { RobotNextStep, type NextStep } from './RobotNextStep'
import {
  createFrameSink,
  drawRenderWatermark,
  frameClipTime,
  RENDER_WATERMARK,
  type RenderJob,
  type RenderResult
} from './robot-render'
import { RobotRenderPanel } from './RobotRenderPanel'
import { RobotControls } from './RobotControls'
import { RobotMotionDock } from './RobotMotionDock'
import {
  autoMirrorPairs,
  deleteKey,
  dropPose,
  duplicateKey,
  duplicatePose,
  generateMicroPython,
  mirrorTracks,
  moveKey,
  poseSequenceToManagedSteps,
  samplePoseSequence,
  sampleControl,
  sampleTimeline,
  sequenceDuration,
  upsertKey
} from '../../../shared/robot-timeline'
import {
  writeManagedBlocks,
  selectManagedMotionFile,
  type ManagedMotion,
  type ManagedServo,
  type ManagedSequenceStep
} from '../../../shared/managed-blocks'
import { jointToServo } from '../../../shared/krf'
import { findPart } from '../../../shared/part'
import { prettyUrdf, robotNameOf, urdfExportPath } from '../../../shared/urdf-export'
import { explodeDirection, explodeLayout, explodedReach, explodeProgress, easeInOutCubic, orbitPosition, probeRecorderMime, extForMime, videoBytesLookValid, type Box, type ExplodePart, type Vec3 as Xyz } from './robot-explode'
import { recordCanvasMp4, createGifSink } from './robot-video'
import { buildServosPayload } from '../../../shared/control'
import {
  bindableServos,
  bindServoJoint,
  busPin,
  servoPinLabel,
  type BindableServo
} from './servo-bind'
import { onServoDrive } from './servo-drive-bus'
import type { PartLibraryWithParts } from '../../../preload/index.d'
import { useTelemetryStream } from './instrument-telemetry-subscribe'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import type {
  JointFixing,
  JointMate,
  MirrorPair,
  MotionEasing,
  MotionSequence,
  MotionTimeline,
  PuppetControl,
  RobotConnection,
  HomeView,
  RobotDefinition,
  RobotModel,
  RobotPart,
  ServoJointBinding
} from '../../../shared/robot'
import type { PartDefinition } from '../../../preload/index.d'
import {
  ExplodeIcon,
  ClapperIcon,
  BoneIcon,
  BalanceIcon,
  TargetIcon,
  CameraIcon,
  RulerIcon,
  LockIcon
} from './ui-icons'
import {
  estimateFromMesh,
  estimateWarning,
  gramsToKg,
  kgToGrams,
  mmToM,
  mToMm,
  DEFAULT_MATERIAL,
  DEFAULT_INFILL,
  type MassEstimate
} from './robot-mass'
import { useHierarchy } from './use-hierarchy'
import { SendToBettercadDialog } from './SendToBettercadDialog'
import { useHierarchySelection } from './hierarchy-selection'
import { findHierarchyNode, flattenHierarchy } from './hierarchy-tree'
import type { MassEditorProps, ContactsEditorProps } from './RobotPropertiesDialog'
import type { MeshTriangles } from './robot-mass-geometry'
import { addContact, removeContact, setContact } from './robot-contacts'
import { isPhoneViewport } from '../hooks/useViewportSize'
import { LONG_PRESS_MS, LONG_PRESS_SLOP } from '../hooks/useLongPress'
import {
  BODY_KEYS,
  HOME_BODY,
  bodyOf,
  hasBody,
  isHomeBody,
  mirrorBodyValues,
  pinChain,
  posesOnTheSpot,
  timelineMovesBody,
  withBody,
  type BodyPose
} from './robot-body'
import { registerShareCapture } from '../lib/share-captures'
import './RobotView.css'
import './RobotView.small.css'

/** An empty motion clip (2 s, ease-in-out, looping). */
const EMPTY_TIMELINE: MotionTimeline = { duration: 2, easing: 'easeInOut', loop: true, fps: 20, tracks: [] }

/** An empty pose sequence (#415) — looping, no steps yet. */
const EMPTY_SEQUENCE: MotionSequence = { name: 'sequence', loop: true, fps: 20, steps: [] }

// Camera view per robot, kept at MODULE scope so it survives the RobotView unmounting
// when you switch to a non-URDF editor tab — otherwise the orbit is lost and the view
// resets to the default framing on return (#399). Keyed by the same `frameKey` the
// in-run preservation uses (the active file, or the base link for the compact viewer).
type CamState = { pos: THREE.Vector3; target: THREE.Vector3; zoom: number; halfView: number }
const cameraCache = new Map<string, CamState>()
// The home view each of those cameras last went to ('' = the standard one). When the
// project's home is no longer that, the kept camera is out of date: go to the new home.
const homeShown = new Map<string, string>()

/**
 * ROBOT VIEW (#311, epic #309) — a 3D panel that renders a URDF robot.
 * =============================================================================
 *
 * Opening a `.urdf` file shows the model in a three.js scene with orbit / pan /
 * zoom. The URDF is parsed from the OPEN FILE's content (so it lives in the
 * workspace, no server); primitives (box / cylinder / sphere) render with no
 * external files — a primitives-only model such as `examples/demo-arm.urdf` is zero-setup.
 *
 * Phase 1b (#319) adds STL + DAE mesh loading: a real robot references meshes by
 * relative or `package://` path, which we resolve against the URDF's folder and
 * read through the app's fs (binary-safe for STL), so meshes render straight from
 * the workspace with no web server. A mesh that can't load degrades to a small
 * placeholder + a panel note rather than a blank model. Code-split so three.js
 * and the mesh loaders stay out of the initial bundle.
 */
export interface RobotViewProps {
  /** URDF text to render. When omitted, the active editor file is used (opening
   *  a `.urdf`). Provided directly by the docked Robot-mode panel (#320). */
  urdfContent?: string
  /**
   * The FILE `urdfContent` was read from — where an edit to it must be written
   * (#782). A view handed its text is editing the PROJECT's robot, not the
   * focused editor tab, and writing the model back through `activeFile` is what
   * replaced a user's `.py` with generated URDF. Absent/null with a
   * `urdfContent` (e.g. a project with no robot yet) means "no file" and every builder
   * edit is refused rather than redirected somewhere plausible.
   */
  urdfPath?: string | null
  /** The URDF's folder — the base for resolving relative / `package://` mesh
   *  refs. When omitted it's derived from the active local file's path. */
  basePath?: string
  /** Compact chrome for the small docked panel (a slimmer HUD). */
  compact?: boolean
  /** Open at the HOME (zoomed-to-fit isometric) view instead of restoring the
   *  preserved camera. Set for the Build workspace so switching to it always
   *  frames the model fresh rather than keeping a stale camera (#615). */
  homeOnMount?: boolean
  /** The parts shelf (Build workspace): shown under the space while assembling. */
  shelf?: ReactNode
  /** A shelf part was dropped on the space. Dropped on a part, `onto` names it
   *  and `at` is the point in THAT part's frame; dropped on the ground, `at` is
   *  in the robot's own frame (metres). Resolves to the new body's link. */
  onDropPart?: (
    partId: string,
    at: [number, number, number],
    onto: string | null,
    /** How to turn the part so it sits flat on the face it was dropped on
     *  (roll, pitch, yaw in `onto`'s frame). Absent on the ground. */
    rpy?: [number, number, number]
  ) => Promise<{ link: string; onServo?: { label: string; pin: string | null } } | null>
  /** What dropping a shelf part on `link` will do, in words. `onHole` when the
   *  part has snapped to a hole there. */
  dropHint?: (link: string, onHole?: boolean) => string
  /** Add part ▸ Printed part (the shelf's import). Absent, the view's own
   *  STL / DAE import is used. */
  onAddPrinted?: () => void
  /** Add part ▸ From Electronics. */
  onOpenElectronics?: () => void
}

/** A neutral material for a mesh (e.g. STL) that carries no URDF `<material>`. */


/** A link name as people read it (`left_foot` → `left foot`). */
const plainName = (link: string): string => link.replace(/_/g, ' ')

/** Hidden parts live on this layer. The camera and every raycaster look at
 *  layer 0 only, so a hidden part is neither drawn nor clickable, and the tools
 *  need no knowledge of it. */
const HIDDEN_LAYER = 1

/**
 * Put each hidden body's OWN shapes on the hidden layer and everything else
 * back on layer 0. Layers aren't inherited, which is the point: a joined child
 * nests under its parent in the scene, and hiding the parent must leave it be.
 */
function applyHiddenLayers(robot: URDFRobot | null, hidden: ReadonlySet<string>): void {
  if (!robot) return
  robot.traverse((o) => {
    const owner = ownerLink(o)
    if (owner === null) return
    const layer = hidden.has(owner) ? HIDDEN_LAYER : 0
    if (o.layers.mask !== 1 << layer) o.layers.set(layer)
  })
}

/** The `urdfName` of the URDFLink an object belongs to, or null (#555). */
function ownerLink(obj: THREE.Object3D | null): string | null {
  let o = obj
  while (o && !(o as unknown as { isURDFLink?: boolean }).isURDFLink) o = o.parent
  return (o as unknown as { urdfName?: string } | null)?.urdfName ?? null
}

/**
 * Extract a link's OWN mesh triangles in its LOCAL frame, in metres (#555).
 *
 * A joined child nests under its parent in the scene graph, so we keep only
 * meshes this link actually owns (`ownerLink`). Each vertex is pushed through
 * `mesh.matrixWorld` then back into the link's local frame, which bakes in the
 * mesh's `scale` (mm→m etc.) — so the caller measures volume in metres and
 * converts with a fixed unitScaleToMm of 1000, regardless of authored units.
 * Returns null when the link has no triangle geometry (a primitive-only link
 * is handled elsewhere; a bare/empty link has no mesh to estimate from).
 */
function linkLocalTriangles(robot: URDFRobot, link: string): MeshTriangles | null {
  const linkObj = robot.links[link]
  if (!linkObj) return null
  robot.updateMatrixWorld(true)
  const toLocal = new THREE.Matrix4().copy(linkObj.matrixWorld).invert()
  const positions: number[] = []
  const v = new THREE.Vector3()
  linkObj.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || ownerLink(mesh) !== link) return
    const geom = mesh.geometry as THREE.BufferGeometry
    const pos = geom.getAttribute('position') as THREE.BufferAttribute | undefined
    if (!pos) return
    const toLinkLocal = new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld)
    const index = geom.getIndex()
    const emit = (i: number): void => {
      v.fromBufferAttribute(pos, i).applyMatrix4(toLinkLocal)
      positions.push(v.x, v.y, v.z)
    }
    if (index) for (let i = 0; i < index.count; i++) emit(index.getX(i))
    else for (let i = 0; i < pos.count; i++) emit(i)
  })
  return positions.length >= 9 ? { positions } : null
}

/**
 * The link's LOCAL-frame point that sits lowest in the WORLD (#557) — the
 * natural spot to seed a ground-contact for a foot. Scans the link's own mesh
 * vertices, tracks the one with the smallest world Y (Snakie's up axis), and
 * returns it back in link-local coordinates. Null when the link has no mesh.
 */
function lowestLinkPointLocal(robot: URDFRobot, link: string): [number, number, number] | null {
  const linkObj = robot.links[link]
  if (!linkObj) return null
  robot.updateMatrixWorld(true)
  const toWorld = new THREE.Matrix4().copy(linkObj.matrixWorld)
  const toLocal = new THREE.Matrix4().copy(toWorld).invert()
  const world = new THREE.Vector3()
  let best: THREE.Vector3 | null = null
  let bestY = Infinity
  linkObj.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || ownerLink(mesh) !== link) return
    const geom = mesh.geometry as THREE.BufferGeometry
    const pos = geom.getAttribute('position') as THREE.BufferAttribute | undefined
    if (!pos) return
    for (let i = 0; i < pos.count; i++) {
      world.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)
      if (world.y < bestY) {
        bestY = world.y
        best = world.clone()
      }
    }
  })
  if (!best) return null
  const local = (best as THREE.Vector3).applyMatrix4(toLocal)
  return [local.x, local.y, local.z]
}

/** Stereo 3-D mode (#521): red/cyan or red/green anaglyph, or side-by-side. */
type StereoMode = 'rc' | 'rg' | 'sbs'
const STEREO_MODES: { value: StereoMode; label: string }[] = [
  { value: 'rc', label: 'Red / Cyan' },
  { value: 'rg', label: 'Red / Green' },
  { value: 'sbs', label: 'Side-by-side' }
]
// AnaglyphEffect colour matrices (fed to its public colorMatrixLeft/Right).
// Red/Cyan = three's Dubois matrices (best colour); Red/Green = greyscale left→red,
// right→green (avoids retinal rivalry with red/green glasses).
const ANAGLYPH_RC_LEFT = [0.4561, -0.0400822, -0.0152161, 0.500484, -0.0378246, -0.0205971, 0.176381, -0.0157589, -0.00546856]
const ANAGLYPH_RC_RIGHT = [-0.0434706, 0.378476, -0.0721527, -0.0879388, 0.73364, -0.112961, -0.00155529, -0.0184503, 1.2264]
const ANAGLYPH_RG_LEFT = [0.299, 0, 0, 0.587, 0, 0, 0.114, 0, 0]
const ANAGLYPH_RG_RIGHT = [0, 0.299, 0, 0, 0.587, 0, 0, 0.114, 0]
/** Depth = StereoCamera eye separation. Human IPD ≈ 0.064; clamp for comfort. */
const STEREO_DEPTH_MIN = 0.01
const STEREO_DEPTH_MAX = 0.12
const STEREO_DEPTH_DEFAULT = 0.064

// ── The body (robot-body.ts) on the three.js model ─────────────────────────────
// A URDF is Z-up and the scene is Y-up, so the robot's root is stood up by this
// base turn. A pose's body is an extra offset + tilt INSIDE that frame.
const BODY_BASE_Q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0))
const BODY_BASE_QI = BODY_BASE_Q.clone().invert()
const _bodyE = new THREE.Euler()
const _bodyQ = new THREE.Quaternion()
const _bodyV = new THREE.Vector3()
/** Where the robot's root sits right now, as a pose's body (mm / degrees). */
function readBodyOf(r: THREE.Object3D): BodyPose {
  _bodyQ.copy(BODY_BASE_QI).multiply(r.quaternion)
  _bodyE.setFromQuaternion(_bodyQ, 'XYZ')
  _bodyV.copy(r.position).applyQuaternion(BODY_BASE_QI)
  const deg = THREE.MathUtils.radToDeg
  return {
    x: _bodyV.x * 1000,
    y: _bodyV.y * 1000,
    z: _bodyV.z * 1000,
    rx: deg(_bodyE.x),
    ry: deg(_bodyE.y),
    rz: deg(_bodyE.z)
  }
}
/** Put the robot's root where `vals` says (a no-op when it stores no body). */
function applyBodyTo(r: THREE.Object3D, vals: Record<string, number>): void {
  const b = bodyOf(vals)
  if (!b) return
  const rad = THREE.MathUtils.degToRad
  _bodyE.set(rad(b.rx), rad(b.ry), rad(b.rz), 'XYZ')
  r.quaternion.copy(BODY_BASE_Q).multiply(_bodyQ.setFromEuler(_bodyE))
  r.position.set(b.x / 1000, b.y / 1000, b.z / 1000).applyQuaternion(BODY_BASE_Q)
  r.updateMatrixWorld(true)
}

/** What the next click in the 3-D view is for. */
const pickTitle = (step: JointEnd, moving: string | null): string => {
  const it = moving ? friendlyJointName(moving) : 'the part that moves'
  return step === 'child' ? `Click the point where ${it} joins on` : `Click where ${it} goes`
}

export function RobotView({
  urdfContent,
  urdfPath,
  basePath,
  compact = false,
  homeOnMount = false,
  shelf,
  onDropPart,
  dropHint,
  onAddPrinted,
  onOpenElectronics
}: RobotViewProps = {}): JSX.Element {
  const onDropPartRef = useRef(onDropPart)
  onDropPartRef.current = onDropPart
  const dropHintRef = useRef(dropHint)
  dropHintRef.current = dropHint
  // While a shelf part is dragged over the space: what a drop here would do.
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const dropTargetRef = useRef<string | null>(null)
  // A part just dropped on to another: open its joint once it is in the model.
  const [pendingJoint, setPendingJoint] = useState<{
    link: string
    onServo?: { label: string; pin: string | null }
  } | null>(null)
  // Read inside the once-per-mount 3-D effect without adding it to the deps.
  const homeOnMountRef = useRef(homeOnMount)
  homeOnMountRef.current = homeOnMount
  const { openFiles, activeId, currentFolder, updateContent, saveFile, openBuffer, openFile } =
    useWorkspace()
  const activeFile = openFiles.find((f) => f.id === activeId) ?? null
  // Optimistic text for a FILE-target edit (#782): the disk write comes back to
  // us through a fresh `urdfContent` a moment later, so hold our own version in
  // the meantime or the next edit would build on the pre-edit document. Any new
  // `urdfContent` — ours returning, or another window's write — retires it.
  const [localUrdf, setLocalUrdf] = useState<string | null>(null)
  useEffect(() => setLocalUrdf(null), [urdfContent])
  const savedUrdf = localUrdf ?? urdfContent ?? activeFile?.content ?? ''
  // A part saved with two joints is drawn at the wrong one; the next edit saves the repair.
  const content = useMemo(() => dropDoubleJoints(savedUrdf), [savedUrdf])
  /**
   * WHERE AN EDIT TO THIS DOCUMENT IS WRITTEN (#782) — decided from data, not
   * from whatever tab is focused. `urdfContent` means the document came from a
   * file of its own (`urdfPath`); otherwise the document IS the active buffer.
   * Either way the target must be a `.urdf`, or the edit is refused: this is a
   * whole-document write, and landing it on the wrong file destroys that file.
   */
  const writeTarget = resolveUrdfWriteTarget(
    urdfContent !== undefined ? (urdfPath ?? null) : null,
    activeFile
  )
  /** The document's OWN file, or null when it has none (an unsaved buffer, the
   *  empty space of a project with no robot). Everything that treats a path as "this robot's path" —
   *  mesh import, tidy export, external-mesh copies — uses this, never
   *  `activeFile.path`, which in a handed-in document is some other file. */
  const docPath = writeTarget.kind === 'refuse' ? null : writeTarget.path
  // Where to resolve mesh files from: an explicit base (docked panel) else the
  // document's own folder (opening a `.urdf` from a project).
  const effectiveBase = basePath ?? (docPath ? dirname(docPath) : '')

  const mountRef = useRef<HTMLDivElement>(null)
  const cubeMountRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<{ name: string; joints: number; links: number } | null>(null)
  const [meshNote, setMeshNote] = useState<string | null>(null)
  const prompt = usePrompt() // in-app modal (window.prompt is dead in the renderer)

  const isEmpty = !content.trim()
  // The full-screen (non-compact) view is the Pose tool (#312): a joint sidebar,
  // named poses and a measure tool. The docked mini-panel stays view-only.
  const poseUI = !compact

  const [jointMeta, setJointMeta] = useState<JointMeta[]>([])
  const [values, setValues] = useState<Record<string, number>>({}) // native (rad/m)
  const [overrides, setOverrides] = useState<Record<string, { min?: number; max?: number }>>({})
  const [poses, setPoses] = useState<NamedPoseLike[]>([])
  // The pose the robot is in right now (last applied or saved on the shelf).
  const [activePose, setActivePose] = useState<string | null>(null)
  const posesRef = useRef<NamedPoseLike[]>([])
  // Per-link ground-contact points (#557), link-local metres — mirrors robot.yml
  // `contacts`, kept reactive so the inspector reflects edits immediately.
  const [contacts, setContacts] = useState<Record<string, [number, number, number][]>>({})
  const contactsRef = useRef<Record<string, [number, number, number][]>>({})
  contactsRef.current = contacts
  // The scene ground-plane Y (the grid's height) + the per-link masses, held in
  // refs so the CoM overlay's per-frame getData reads them without re-closing (#558).
  const groundYRef = useRef(0)
  const linkMassesRef = useRef<ReturnType<typeof readLinkMasses>>({})
  posesRef.current = poses
  // Managed sequences (#413) parsed from an opened motion.py — round-tripped
  // losslessly on re-export even though the sequence editor UI (#415) is pending.
  const managedSequencesRef = useRef<Record<string, ManagedSequenceStep[]>>({})
  // Files whose managed blocks last failed to parse (a broken hand-edit): sync is
  // paused so we neither re-read nor silently clobber their intentional edits.
  const suspendedSyncRef = useRef<Set<string>>(new Set())
  // Guards the one-time managed-block seed per focused file id.
  const seededManagedRef = useRef<string>('')
  const [measureActive, setMeasureActive] = useState(false)
  const [boneMode, setBoneMode] = useState(false) // skeleton overlay (#536)
  const boneModeRef = useRef(false)
  const boneApiRef = useRef<BoneModeHandle | null>(null)
  const [comMode, setComMode] = useState(false) // CoM + support-polygon overlay (#558)
  const comModeRef = useRef(false)
  const comApiRef = useRef<ComOverlayHandle | null>(null)
  const [comStatus, setComStatus] = useState<ComStatus | null>(null)
  // Interactive IK goal gizmo (#540, epic #533 §5): a draggable end-effector goal
  // that live-solves the selected chain (shared planar solver).
  const [ikGoal, setIkGoal] = useState(false)
  const ikGoalRef = useRef(false)
  const ikApiRef = useRef<IkGizmoHandle | null>(null)
  const [measureDist, setMeasureDist] = useState<number | null>(null)
  const [savingLabel, setSavingLabel] = useState<string | null>(null)
  // True while a running program's `SNK SERVO` telemetry is actively driving a
  // mapped joint (#414) — so the pose editor can show a "Live ●" hint that a
  // Capture reads the hardware/simulator posture. Clears ~1.2s after it stops.
  const [poseLive, setPoseLive] = useState(false)
  const poseLiveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Refs kept fresh for imperative handlers + the three.js pointer callbacks.
  const robotRef = useRef<URDFRobot | null>(null)
  // Parts hidden from view (the hierarchy's eye), by body name. Remembered per
  // robot on this computer, never in the project's files.
  const hiddenRobotKey = `${currentFolder ?? ''}|${urdfPath ?? activeFile?.id ?? ''}`
  const [hiddenLinks, setHiddenLinksState] = useState<ReadonlySet<string>>(() =>
    loadHidden(typeof window === 'undefined' ? undefined : window.localStorage, hiddenRobotKey)
  )
  const hiddenRef = useRef(hiddenLinks)
  hiddenRef.current = hiddenLinks
  const hiddenKeyRef = useRef(hiddenRobotKey)
  const setHiddenLinks = useCallback(
    (next: ReadonlySet<string> | ((h: ReadonlySet<string>) => ReadonlySet<string>)): void => {
      const value = typeof next === 'function' ? next(hiddenRef.current) : next
      if (value === hiddenRef.current) return
      hiddenRef.current = value
      setHiddenLinksState(value)
      saveHidden(window.localStorage, hiddenKeyRef.current, value)
      applyHiddenLayers(robotRef.current, value)
    },
    []
  )
  // Another robot opened in this view: its own hidden parts, not the last one's.
  useEffect(() => {
    if (hiddenKeyRef.current === hiddenRobotKey) return
    hiddenKeyRef.current = hiddenRobotKey
    const value = loadHidden(window.localStorage, hiddenRobotKey)
    hiddenRef.current = value
    setHiddenLinksState(value)
    applyHiddenLayers(robotRef.current, value)
  }, [hiddenRobotKey])
  const defRef = useRef<RobotDefinition | null>(null)
  const metaRef = useRef<JointMeta[]>([])
  const valuesRef = useRef<Record<string, number>>({})
  const overridesRef = useRef<Record<string, { min?: number; max?: number }>>({})
  const defaultPoseRef = useRef<Record<string, number>>({}) // native, non-mimic
  const jointRollRef = useRef<Record<string, number>>({}) // joint name → absolute roll (deg)
  const startAtRef = useRef<Record<string, number>>({}) // joint → where it starts, deg or mm (defaultPose)
  const jointNormalRef = useRef<Record<string, [number, number, number]>>({}) // joint → mating normal (parent frame)
  const jointMateRef = useRef<Record<string, JointMate>>({}) // joint → what its points are, and the gap
  const jointFixingsRef = useRef<Record<string, JointFixing>>({}) // joint → the screws that hold it
  const measureActiveRef = useRef(false)
  const measureApiRef = useRef<{ clear: () => void } | null>(null)
  const highlightApiRef = useRef<{ apply: (link: string | null) => void } | null>(null)
  // Recolours parts of the model on screen, without loading it again.
  const paintApiRef = useRef<{ paint: (paints: { link: string; hex: string | null }[]) => void } | null>(null)
  // The selected part while its colour is being chosen: shown in its real colour,
  // because the blue selection tint would hide what is being picked.
  const trueColorLinkRef = useRef<string | null>(null)
  // Imperative zoom API (the buttons live in React; the ortho camera lives in the
  // three.js effect) + the live zoom % for the readout.
  const zoomApiRef = useRef<{
    in: () => void
    out: () => void
    fit: () => void
    toggle: () => void
    home: () => void
    /** Go to the project's home view if it has changed since this viewer last went there. */
    followHome: () => void
    /** What the camera shows now, to keep as the home view or carry across a rebuild. */
    view: () => HomeView
    focusLink: (name: string) => void
    /** Exploded view (#499): set the separation factor (0 = assembled). */
    setExplode: (f: number) => void
    /** Animate 0→f→0 with easing; optionally orbit the camera one full turn. */
    animateExplode: (f: number, orbit: boolean, onDone?: () => void) => void
    /** Record the explode animation off the canvas → downloads an mp4/webm. */
    recordExplode: (f: number, orbit: boolean) => Promise<boolean>
    /** A small picture of the robot in a posture (native joint values) — the
     *  pose shelf's thumbnail. Null when there is nothing to draw. */
    snapshotPose: (native: Record<string, number>) => string | null
    /** Onion skin: faint copies of the robot in other postures (native joint
     *  values). An empty list clears them. */
    setGhosts: (list: { native: Record<string, number>; tone: 'before' | 'after' }[]) => void
    /** Render movie: draw every frame offline at the output size and encode it.
     *  With `still`, draw only the first frame into `preview` and return. */
    renderMovie: (job: RenderJob) => Promise<RenderResult>
    setPinMarker: (link: string | null) => void
  } | null>(null)
  const [zoomPct, setZoomPct] = useState(100)
  // Exploded view UI (#499): popover open, separation slider, orbit toggle, busy.
  const [explodeOpen, setExplodeOpen] = useState(false)
  const [explodeF, setExplodeF] = useState(0.6)
  const [explodeOrbit, setExplodeOrbit] = useState(true)
  const [explodeBusy, setExplodeBusy] = useState(false)
  // Camera projection — PERSPECTIVE is the default view (the ViewCube dropdown
  // toggles it). Changing it rebuilds the 3-D effect + re-frames.
  const [projection, setProjection] = useState<'ortho' | 'persp'>('persp')
  // Switching rebuilds the scene; the new camera picks up this view, so only the
  // projection changes and the robot stays put on screen.
  const carryViewRef = useRef<HomeView | null>(null)
  const switchProjection = (next: 'ortho' | 'persp'): void => {
    if (next === projection) return
    carryViewRef.current = zoomApiRef.current?.view() ?? null
    setProjection(next)
  }
  // HOME VIEW: the one the user chose, kept in robot.yml with the project it
  // belongs to (so another project never opens at this one's home).
  const homeViewRef = useRef<{ folder: string; view: HomeView | null }>({ folder: '', view: null })
  const rememberHome = useCallback(
    (def: RobotDefinition): void => {
      homeViewRef.current = { folder: currentFolder || '', view: def.robot?.homeView ?? null }
    },
    [currentFolder]
  )
  const homeFor = (folder: string): HomeView | null =>
    homeViewRef.current.folder === folder ? homeViewRef.current.view : null
  // The cube's menu, and a short note saying what a choice in it did.
  const [cubeMenu, setCubeMenu] = useState<ContextMenuPosition | null>(null)
  const cubeMenuBtnRef = useRef<HTMLButtonElement>(null)
  const cubeMenuWasOpen = useRef(false)
  const closeCubeMenu = useCallback((): void => {
    setCubeMenu(null)
    cubeMenuBtnRef.current?.focus()
  }, [])
  const [viewNote, setViewNote] = useState<string | null>(null)
  useEffect(() => {
    if (!viewNote) return
    const t = setTimeout(() => setViewNote(null), 6000)
    return () => clearTimeout(t)
  }, [viewNote])
  // Stereoscopic 3-D glasses (#521): render the scene as a red/cyan anaglyph when on.
  // Held in a ref the render loop reads each frame, so toggling doesn't rebuild the
  // scene. Shared by the full view + mini-viewer. Always starts OFF (the anaglyph is
  // opt-in per session — the on/off is deliberately NOT persisted so the Build view
  // opens flat by default; only the mode + depth below persist). Parallax needs
  // perspective — enabling it prefers persp.
  const [stereo3d, setStereo3d] = useState(false)
  const stereoRef = useRef(stereo3d)
  stereoRef.current = stereo3d
  // 3-D type (#624) + depth/eye-separation (#625), persisted; read by the render loop.
  const [stereoMode, setStereoMode] = useLocalStorage<StereoMode>('snakie.robot.stereoMode', 'rc')
  const [stereoDepth, setStereoDepth] = useLocalStorage('snakie.robot.stereoDepth', STEREO_DEPTH_DEFAULT)
  const stereoModeRef = useRef(stereoMode)
  stereoModeRef.current = stereoMode
  const stereoDepthRef = useRef(stereoDepth)
  stereoDepthRef.current = stereoDepth
  const toggleStereo = (): void => {
    const next = !stereo3d
    if (next) switchProjection('persp')
    setStereo3d(next)
  }
  metaRef.current = jointMeta
  valuesRef.current = values
  overridesRef.current = overrides
  // Animate-mode bridges, filled in further down (the handlers they point at need
  // state declared later). Safe no-ops until then.
  const mirrorLiveRef = useRef<(changed: string[]) => Record<string, number>>(() => ({}))
  const poseGestureRef = useRef({ begin: (): void => {}, commit: (): void => {} })
  // PIN (Animate ▸ Pin): one part held still in the world while the rest of the
  // robot is posed, so the body moves over a planted foot. `hold` puts the body
  // back wherever the pinned part needs it; `reanchor` accepts the part's new
  // place after something else (a recalled pose, playback) moved the robot.
  const pinRef = useRef({
    link: null as string | null,
    paused: false,
    hold: (): void => {},
    reanchor: (): void => {}
  })

  // Set a joint on the live robot (mimic followers update automatically).
  const applyToRobot = (native: Record<string, number>): void => {
    const r = robotRef.current
    if (!r) return
    for (const m of metaRef.current) {
      if (!m.isMimic && typeof native[m.name] === 'number') r.setJointValue(m.name, native[m.name])
    }
    if (animatingRef.current) applyBodyTo(r, native)
    pinRef.current.reanchor()
  }

  // A joint edit changes the URDF and robot.yml together, and the changed URDF makes
  // the view load robot.yml again. That load must not read the file from before the
  // save, or the next save would write the old notes back over the new ones.
  const persistSeq = useRef(0)
  const savingRef = useRef<Promise<unknown>>(Promise.resolve())
  const loadSettled = async (): Promise<RobotDefinition> => {
    for (;;) {
      await savingRef.current
      const at = persistSeq.current
      const def = await window.api.robot.load(currentFolder || undefined)
      if (at === persistSeq.current) return def
    }
  }

  // Merge a patch into robot.yml's `robot:` section and persist (preserving the
  // wiring). Writes to the project folder's robot.yml, else userData.
  const persist = async (mutate: (m: RobotModel) => void, done = 'saved ✓'): Promise<void> => {
    // Never overwrite an existing robot.yml with a blank: load it first if we
    // haven't captured the full definition yet (preserves wiring + urdf ref).
    let def = defRef.current
    if (!def) {
      try {
        def = await window.api.robot.load(currentFolder || undefined)
      } catch {
        def = { parts: [], connections: [] }
      }
    }
    def.robot = { ...(def.robot ?? {}) }
    mutate(def.robot)
    defRef.current = def
    setSavingLabel('saving…')
    try {
      persistSeq.current++
      const saving = window.api.robot.save(currentFolder || undefined, def)
      savingRef.current = saving.catch(() => {})
      const res = await saving
      setSavingLabel(res.ok ? done : 'save failed')
    } catch {
      setSavingLabel('save failed')
    }
  }

  const setHomeHere = (): void => {
    const view = zoomApiRef.current?.view()
    if (!view) return
    homeViewRef.current = { folder: currentFolder || '', view }
    setViewNote('Home is now this view')
    void persist((m) => {
      m.homeView = view
    }, '')
  }
  const resetHome = (): void => {
    if (!homeFor(currentFolder || '')) {
      setViewNote('Home is already the standard view. To change it, turn the robot and choose Set as home view.')
      return
    }
    homeViewRef.current = { folder: currentFolder || '', view: null }
    zoomApiRef.current?.home()
    setViewNote('Home is the standard view again')
    void persist((m) => {
      delete m.homeView
    }, '')
  }

  const handleJointChange = (name: string, native: number): void => {
    robotRef.current?.setJointValue(name, native)
    // Animate + Mirror: the partner joint follows (a no-op everywhere else).
    const mirrored = mirrorLiveRef.current([name])
    setValues((v) => ({ ...v, [name]: native, ...mirrored }))
  }


  // Capture the live posture as a named pose (#414). `include` (when given) makes
  // it a PARTIAL pose — only those joints are stored, so a face-only capture
  // leaves the legs out of `values`. Works whether the sliders OR a running
  // program's `SNK SERVO` telemetry are driving the joints (both update `values`).
  const handleSavePose = (name: string, include?: string[]): void => {
    // A partial capture with nothing ticked would persist a dead, empty pose — refuse it.
    if (include && include.length === 0) return
    const vals = capturePoseValues(metaRef.current, valuesRef.current, include)
    const next = [...poses.filter((p) => p.name !== name), { name, values: vals }]
    setPoses(next)
    void persist((m) => {
      m.poses = next
    })
    // Advance the editor to the just-saved pose so it flips from "new" to edit mode
    // (Recall/Delete appear, the name locks in), instead of a stale new-pose draft.
    if (name) setDialogCtx({ kind: 'pose', name })
  }

  // The IK goal gizmo's target chain (#540): the movable revolute/continuous
  // joints from the selected link UP to the root, BASE-first (the shared planar
  // solver's convention). Reused for both the gizmo and Capture Pose.
  const ikGoalChain = (endLink: string | null): IkChainRef | null => {
    if (!endLink) return null
    const byChild = new Map(readAllJoints(contentRef.current).map((j) => [j.child, j]))
    const names: string[] = []
    const seen = new Set<string>()
    let cur: string | undefined = endLink
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const j = byChild.get(cur) // the joint whose child is `cur` (its parent joint)
      if (!j) break
      const m = metaRef.current.find((x) => x.name === j.name)
      if (m && !m.isMimic && (m.type === 'revolute' || m.type === 'continuous')) names.push(j.name)
      cur = j.parent
    }
    if (!names.length) return null
    names.reverse() // walk was tip→base; the solver wants base→tip
    return { joints: names, endLink }
  }

  // Capture the current IK-solved posture as a Motion Studio pose (#540) — a
  // PARTIAL pose of just the chain the gizmo drove, so it composes with the rest.
  const handleCaptureIkPose = async (): Promise<void> => {
    const joints = ikApiRef.current?.chainJoints() ?? []
    if (!joints.length) return
    const name = await prompt('Name this IK pose', uniquePoseName('ik pose', posesRef.current.map((p) => p.name)))
    if (name && name.trim()) handleSavePose(name.trim(), joints)
  }
  // Refs so the (stable-deps) three.js scene effect can call the latest chain
  // resolver + board streamer without re-subscribing the whole scene each render.
  const ikGoalChainRef = useRef(ikGoalChain)
  ikGoalChainRef.current = ikGoalChain

  // Duplicate a pose under a unique "<name> copy" name, keeping the original and
  // never clobbering an existing entry (#414). Opens the copy for editing.
  const handleDuplicatePose = (name: string): void => {
    const src = poses.find((p) => p.name === name)
    if (!src) return
    const copyName = uniquePoseName(name, poses.map((p) => p.name))
    const next = [...poses, { name: copyName, values: { ...src.values } }]
    setPoses(next)
    void persist((m) => {
      m.poses = next
    })
    setDialogCtx({ kind: 'pose', name: copyName })
  }

  // Recall a pose by smoothly EASING the model from its current joints to the saved
  // ones (#409/#409-follow-up), rather than snapping — used EVERYWHERE a pose is
  // selected (the compact preview dropdown, the Poses list, and the pose dialog's
  // Recall). Self-contained rAF (the scene renders every frame anyway); re-picking
  // mid-tween re-targets smoothly from the live joint angles. `values` is settled at
  // the end so the sidebar sliders land on the pose.
  const poseTweenRef = useRef<number | null>(null)
  const handleRecallPose = (pose: NamedPoseLike): void => {
    const r = robotRef.current
    if (!r) return
    // Partial poses leave omitted joints where they are (#414) — see poseTargetNative.
    const target = poseTargetNative(metaRef.current, valuesRef.current, pose.values, overridesRef.current)
    const start: Record<string, number> = {}
    for (const m of metaRef.current) {
      if (m.isMimic) continue
      const a = (r.joints?.[m.name] as { angle?: number } | undefined)?.angle
      start[m.name] = typeof a === 'number' ? a : valuesRef.current[m.name] ?? 0
    }
    // The body eases with the joints when the pose says where it should be.
    const bodyTo = bodyOf(target)
    const bodyFrom = readBodyOf(r)
    if (poseTweenRef.current !== null) cancelAnimationFrame(poseTweenRef.current)
    const DURATION = 380
    const t0 = performance.now()
    // easeInOutCubic
    const ease = (x: number): number => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
    const step = (): void => {
      // Robot torn down / replaced (effect re-run or unmount) → abandon the tween.
      if (robotRef.current !== r) {
        poseTweenRef.current = null
        return
      }
      const k = Math.min(1, (performance.now() - t0) / DURATION)
      const e = ease(k)
      for (const m of metaRef.current) {
        if (m.isMimic) continue
        const a = start[m.name] ?? 0
        const b = target[m.name] ?? a
        r.setJointValue(m.name, a + (b - a) * e)
      }
      if (bodyTo && animatingRef.current) {
        const mix = (f: keyof BodyPose): number => bodyFrom[f] + (bodyTo[f] - bodyFrom[f]) * e
        applyBodyTo(r, withBody({}, { x: mix('x'), y: mix('y'), z: mix('z'), rx: mix('rx'), ry: mix('ry'), rz: mix('rz') }, true))
      }
      pinRef.current.reanchor()
      if (k < 1) {
        poseTweenRef.current = requestAnimationFrame(step)
      } else {
        poseTweenRef.current = null
        setValues(target) // settle state so the next recall starts from the right base
      }
    }
    poseTweenRef.current = requestAnimationFrame(step)
  }

  const handleDeletePose = (name: string): void => {
    const next = poses.filter((p) => p.name !== name)
    setPoses(next)
    setActivePose((a) => (a === name ? null : a))
    // Degrade any puppet control that referenced this pose: drop the ref (#416). A
    // control left with <2 poses can't blend and (unlike the sanitiser's silent
    // drop on reload) has no UI to recover, so remove it outright — in-memory and
    // persisted state stay in step. Never throws.
    const cur = controlsRef.current
    const pruned = cur
      .map((c) => ({ ...c, poses: c.poses.filter((p) => p !== name) }))
      .filter((c) => c.poses.length >= 2)
    const controlsChanged = pruned.length !== cur.length || pruned.some((c, i) => c.poses.length !== cur[i].poses.length)
    if (controlsChanged) setControls(pruned)
    void persist((m) => {
      m.poses = next
      if (controlsChanged) m.controls = pruned
    })
  }

  // Rename a pose (#353 pose dialog): keep its captured values. REFUSE a name that
  // already belongs to a DIFFERENT pose — overwriting would silently destroy that
  // pose's captured values (persisted to robot.yml, outside the URDF undo history).
  const handleRenamePose = (oldName: string, newName: string): void => {
    const target = newName.trim()
    const pose = poses.find((p) => p.name === oldName)
    if (!pose || !target || target === oldName) return
    if (poses.some((p) => p.name === target)) {
      setSavingLabel(`A pose named “${target}” already exists`)
      return
    }
    // In place: the pose keeps its spot in the list (and on the shelf).
    const next = poses.map((p) => (p.name === oldName ? { name: target, values: pose.values } : p))
    setPoses(next)
    setActivePose((a) => (a === oldName ? target : a))
    // Cascade the rename into any puppet control that references the pose (#416).
    const cur = controlsRef.current
    const renamed = cur.map((c) =>
      c.poses.includes(oldName) ? { ...c, poses: c.poses.map((p) => (p === oldName ? target : p)) } : c
    )
    const controlsChanged = renamed.some((c, i) => c !== cur[i])
    if (controlsChanged) setControls(renamed)
    void persist((m) => {
      m.poses = next
      if (controlsChanged) m.controls = renamed
    })
    // …and into the timeline's blocks, so a renamed pose stays on the timeline.
    const seq = renamePoseInSequence(sequenceRef.current, oldName, target)
    if (seq !== sequenceRef.current) commitSequence(seq)
  }

  const handleResetPose = (): void => {
    const dp = defaultPoseRef.current
    const nv = { ...valuesRef.current }
    for (const m of metaRef.current) {
      if (m.isMimic) continue
      const lim = effectiveLimit(m, overridesRef.current[m.name])
      nv[m.name] = clamp(dp[m.name] ?? 0, lim.lower, lim.upper)
    }
    // Rest puts the body back too (when anything has ever moved it).
    const r = robotRef.current
    if (hasBody(nv) || (r && !isHomeBody(readBodyOf(r)))) Object.assign(nv, withBody({}, HOME_BODY))
    applyToRobot(nv)
    setValues(nv)
  }

  // The model's links + meshes, for the assembly panel.
  const assembly = useMemo(() => parseAssembly(content), [content])
  // The model's joints, for the hierarchy's Joints branch (#353).
  const joints = useMemo(() => readAllJoints(content), [content])
  // Bone Mode (#536) needs unique joint names (IK keys on them) — URDF requires
  // it, but a hand-edited file can break it; surface a friendly error.
  const dupJointNames = useMemo(() => duplicateNames(jointNames(content)), [content])
  // Import is only possible for a saved local `.urdf` (a file we can edit).
  const canImport = poseUI && !!docPath
  const [, setImporting] = useState(false)
  // Meshes this URDF points at that live OUTSIDE the project folder (#407) — they
  // load now but go missing if the project is moved/shared. Offer to copy them in.
  const externalMeshRefs = useMemo(
    () => (canImport ? externalMeshes(content, effectiveBase) : []),
    [canImport, content, effectiveBase]
  )
  const [copyingMeshes, setCopyingMeshes] = useState(false)
  const pendingSaveRef = useRef<string | null>(null)

  // Persist a just-imported URDF once the buffer state has updated (so saveFile
  // writes the new content + clears the dirty flag). Keyed on `content`.
  useEffect(() => {
    const id = pendingSaveRef.current
    if (id) {
      pendingSaveRef.current = null
      void saveFile(id)
    }
  }, [content, saveFile])

  // ── Block builder (#315a) ──────────────────────────────────────────────────
  // The build menu defaults to PINNED OPEN (first run / no stored preference).
  const [buildPinned, setBuildPinned] = useState(() =>
    loadPin(window.localStorage, PIN_KEYS.builder, true)
  )
  // …except on a phone, where the panel is a sheet over the 3-D view: it starts
  // closed so the robot is what you see first.
  const [buildOpen, setBuildOpen] = useState(
    () => !isPhoneViewport() && loadPin(window.localStorage, PIN_KEYS.builder, true)
  )
  const [selectedLink, setSelectedLink] = useState<string | null>(null)
  // A part's menu asked for FROM THE 3-D VIEW: right-click, or press and hold on
  // touch. The Build panel owns the menu (and its items); this just points at it.
  const [partMenuReq, setPartMenuReq] = useState<{ x: number; y: number; link: string } | null>(null)
  // The link the user designated as the base (root) of the chain, from robot.yml.
  // Distinguishes the intended base from other still-unconnected imported parts (#354).
  const [chosenBase, setChosenBase] = useState<string | null>(null)
  // The hierarchy node whose context dialog (#353) is open — a block/mesh, a
  // joint, a servo binding or a pose. `editLink` (the block whose URDF is being
  // edited + highlighted in 3-D) is DERIVED from it (link + joint contexts).
  const [dialogCtx, setDialogCtx] = useState<PropsContext | null>(null)
  const editLink =
    dialogCtx?.kind === 'link' ? dialogCtx.link : dialogCtx?.kind === 'joint' ? dialogCtx.child : null
  // `text` is a ReactNode, not a string: the "locked" label carries an inline
  // padlock ICON (#549) — an emoji there is invisible on Linux without an
  // emoji font. Every other producer still passes a plain string.
  const [buildDim, setBuildDim] = useState<{ x: number; y: number; text: ReactNode } | null>(null)
  // Join tool (#354): the two points picked in 3-D. Non-null = pick mode is armed.
  // `local` + `normal` are in the link's LOCAL frame (the point + its face normal).
  type JointPickPt = {
    link: string
    local: [number, number, number]
    normal: [number, number, number]
    role: string
  }
  const [jointPick, setJointPick] = useState<{
    step: 'parent' | 'child'
    parent: JointPickPt | null
    child: JointPickPt | null
    /** Re-picking a point of this part's joint, rather than joining two parts. */
    edit?: string
  } | null>(null)
  // What the last joint change did beyond what was asked, said in the panel.
  const [jointNote, setJointNote] = useState<string | null>(null)
  // Refs the three.js pointer callbacks read (avoids re-subscribing on each edit).
  const buildToolsRef = useRef(false)
  const selectedLinkRef = useRef<string | null>(null)
  const editLinkRef = useRef<string | null>(null)
  // Join-tool bridges: pick mode state for the effect, the pick callback, + a
  // handle to clear the 3-D pick markers. `allows` says which parts the next click
  // can land on: the rest are looked straight through.
  const jointPickRef = useRef<{ active: boolean; step: JointEnd; allows: (link: string | null) => boolean }>({
    active: false,
    step: 'child',
    allows: () => false
  })
  const pickBanned = useMemo(
    () => (jointPick?.edit ? subtreeOf(content, jointPick.edit) : null),
    [content, jointPick?.edit]
  )
  jointPickRef.current = {
    active: !!jointPick,
    step: jointPick?.step ?? 'child',
    allows: (link) => {
      if (!link || !jointPick) return false
      // A point on the moving part can only be on that part. Its other end can be
      // on any part that doesn't hang from it (the part list covers those).
      if (jointPick.edit) return jointPick.step === 'child' ? link === jointPick.edit : !pickBanned?.has(link)
      return link !== (jointPick.step === 'child' ? jointPick.parent : jointPick.child)?.link
    }
  }
  // The full pick state (with local coords) for the effect to REDRAW markers after
  // a rebuild mid-pick (deps change) — otherwise the dialog shows picks but 3-D is bare.
  const jointPickStateRef = useRef(jointPick)
  jointPickStateRef.current = jointPick
  const onJointPickRef = useRef<
    | ((
        link: string,
        local: [number, number, number],
        normal: [number, number, number],
        role: string
      ) => void)
    | null
  >(null)
  const jointPickApiRef = useRef<{
    clear: () => void
    dim: (link: string | null) => void
    /** Keep the two name tags over their parts (called every frame). */
    placeTags: () => void
  } | null>(null)
  // The part names shown over a joint while it is open: which moves, which stays.
  const jointTagsRef = useRef<{ moves: string | null; stays: string | null }>({ moves: null, stays: null })
  const movesTagRef = useRef<HTMLSpanElement>(null)
  const staysTagRef = useRef<HTMLSpanElement>(null)
  const calloutLinesRef = useRef<SVGSVGElement>(null)
  // The build TOOLS act on the viewport and their toolbar stays up while the
  // hierarchy panel is hidden, so they must keep working then too — on a phone
  // the panel is a sheet that is closed most of the time.
  buildToolsRef.current = poseUI
  selectedLinkRef.current = selectedLink
  editLinkRef.current = editLink
  // Editing needs somewhere legitimate to write the model — a `.urdf` of its own
  // (#782), not merely "some saved file is focused".
  const canEdit = poseUI && writeTarget.kind !== 'refuse'
  const canEditRef = useRef(false)
  canEditRef.current = canEdit
  // A phone starts on Grab: a finger on a part poses it, a finger on empty space
  // orbits. (Grab on a robot with nothing to pose is a no-op, so orbit and
  // tap-to-select still work there.)
  const [buildTool, setBuildTool] = useState<BuildTool>(() => (isPhoneViewport() ? 'ik' : 'select'))
  // ASSEMBLE shapes the model; ANIMATE poses it. Animate needs a joint that can
  // turn, so a remembered "animate" on a robot with none falls back to Assemble.
  const [buildMode, setBuildMode] = useState<BuildMode>(() =>
    loadBuildMode(typeof window === 'undefined' ? undefined : window.localStorage, 'assemble')
  )
  // Any joint that moves can be posed: one that turns, or one that slides.
  const canPose = jointMeta.some((m) => !m.isMimic)
  const animating = poseUI && buildMode === 'animate' && canPose
  const animatingRef = useRef(false)
  animatingRef.current = animating
  const buildToolRef = useRef<BuildTool>(buildTool)
  // In Animate a drag on the robot always poses it — no tool to pick first.
  buildToolRef.current = animating ? 'ik' : buildTool
  const onSetTool = (t: BuildTool): void => {
    setBuildTool(t)
    setMeasureActive(false) // the two canvas interaction modes are exclusive
  }
  // NEXT STEP: a feature pressed before it can run says what is missing and
  // offers the step that fixes it (nothing is greyed out and left unexplained).
  const [nextStep, setNextStep] = useState<NextStep | null>(null)
  const onSetMode = (m: BuildMode): void => {
    if (m === 'animate' && !canPose) {
      explainAnimate()
      return
    }
    setNextStep(null)
    setBuildMode(m)
    saveBuildMode(window.localStorage, m)
    if (m === 'animate') setMeasureActive(false)
  }
  // Import and export write beside the robot's .urdf, so they need one in a
  // project. Pressed without it, say so and offer the way there.
  const explainNeedsFile = (what: string): void =>
    setNextStep({
      title: 'Open the robot from a project first',
      body: `To ${what}, Snakie saves next to the robot’s .urdf file, so the robot needs to be a file in your project folder. Open a .urdf from your project to carry on.`,
      actions: [
        { label: 'Open a robot…', primary: true, onPress: () => void handleOpenRobotFile() }
      ]
    })
  // Animate has nothing to move: say why, and offer to fix it in one press.
  const explainAnimate = (): void => {
    const why = animateBlocker(readAllJoints(contentRef.current))
    if (why.kind === 'no-joints') {
      setNextStep({
        title: 'Join two parts first',
        body: 'Animate moves the robot at its joints, and this robot has none yet. Add a joint between two parts, and choose "turns" so it can move.',
        actions: [
          {
            label: 'Add a joint',
            primary: true,
            onPress: () => {
              setNextStep(null)
              handleAddJoint()
            }
          }
        ]
      })
      return
    }
    if (why.kind === 'fixed') {
      const letTurn = (child: string): void => {
        setNextStep(null)
        handleSetJoint(child, { type: 'revolute' })
        setBuildMode('animate')
        saveBuildMode(window.localStorage, 'animate')
        setMeasureActive(false)
      }
      setNextStep({
        title: 'Nothing can move yet',
        body:
          why.joints.length === 1
            ? 'Your joint is fixed, which holds its two parts rigidly together. Let it turn and you can pose the robot. You can change how far it turns, or which way, by selecting the part in Assemble.'
            : 'Your joints are all fixed, which holds the parts rigidly together. Pick the part that should turn and you can pose the robot. You can change the others later by selecting a part in Assemble.',
        actions: why.joints.slice(0, 4).map((j, i) => ({
          label: `Let ${friendlyJointName(j.child)} turn`,
          primary: i === 0,
          onPress: () => letTurn(j.child)
        }))
      })
    }
  }
  // Camera state preserved across the content re-parse (so an edit never jumps
  // the view); keyed by the open file so a NEW robot still auto-frames.
  const cameraStateRef = useRef<{
    pos: THREE.Vector3
    target: THREE.Vector3
    zoom: number
    halfView: number
  } | null>(null)
  const framedKeyRef = useRef<string | null>(null)
  // Set before an ADD (primitive / STL) so the next re-parse RE-FRAMES to reveal
  // the new object at the origin, instead of preserving the camera like an edit.
  const refitNextRef = useRef(false)

  const editGeom: PrimitiveGeom | null = useMemo(
    () => (editLink ? readPrimitive(content, editLink) : null),
    [content, editLink]
  )
  const editJoint: JointDef | null = useMemo(
    () => (editLink ? readJoint(content, editLink) : null),
    [content, editLink]
  )
  const allJoints = useMemo(() => readAllJoints(content), [content])
  // Each joint's real travel (deg / mm), to seed a new servo binding's joint range
  // from the joint's limits instead of a flat 0…180 (which clamped the 3-D model).
  const jointLimits = useMemo(() => jointDisplayLimits(content), [content])
  // The edited link's colour + the palette of colours already on the robot (#405).
  const editLinkColor = useMemo(
    () => (editLink ? readLinkColor(content, editLink) ?? undefined : undefined),
    [content, editLink]
  )
  const usedLinkColors = useMemo(
    () => collectLinkColors(content, editLink ?? undefined),
    [content, editLink]
  )
  // A link is recolourable if it's a primitive (has editable geometry) OR an STL mesh
  // (no baked material, so the inline <material> shows). DAE/Collada keep their own
  // materials — no colour control for those (#405).
  const editColorable = useMemo(() => {
    if (!editLink) return false
    if (readPrimitive(content, editLink)) return true
    const it = parseAssembly(content).find((i) => i.link === editLink)
    return it?.kind === 'mesh' && /\.stl$/i.test(it.mesh ?? '')
  }, [content, editLink])
  // Parts that are only parked on the base, so the count under the view goes up
  // when one is joined.
  const parkedCount = useMemo(() => allJoints.filter((j) => j.loose).length, [allJoints])
  // The effective base for the hierarchy's anchor marker. The rule moved into
  // `robot-assembly` with #718 so the Electronics hierarchy resolves the SAME
  // base — two trees that disagreed about the root would not be one hierarchy.
  const effectiveBaseLink = useMemo(() => computeBaseLink(content, chosenBase), [content, chosenBase])

  // ── The shared hierarchy (#718) ──────────────────────────────────────────
  // The identical rows the Electronics workspace renders. The URDF is this
  // view's LIVE buffer (unsaved edits must show up immediately); robot.yml and
  // the libraries are loaded by the hook, off the same buses the board hosts use.
  const { nodes: hierarchy, coverage: massCoverageInfo } = useHierarchy({
    folder: currentFolder || undefined,
    urdf: content,
    baseLink: chosenBase
  })
  const [hierarchyKey, setHierarchyKey] = useHierarchySelection()
  // Shared key → this view's selected link. A row with no 3-D body (a part that
  // hasn't been added to Build yet, a joint) leaves the 3-D selection alone —
  // the row still highlights, there is simply nothing to ring in the scene.
  //
  // Ordering matters: this effect runs BEFORE the publish effect below in the
  // same commit. When a 3-D click has just changed `selectedLink` and it hasn't
  // been published yet, the shared key is the OLD selection — pulling it in here
  // would drag the 3-D pick back, the publish would then push the pick out, and
  // the two would ping-pong forever (the browser flickering between the previous
  // and the clicked part). A pending 3-D change wins; the key catches up next.
  const publishedLinkRef = useRef<string | null>(null)
  useEffect(() => {
    if (publishedLinkRef.current !== selectedLinkRef.current) return // pending publish
    const node = findHierarchyNode(hierarchy, hierarchyKey)
    if (node?.link && node.link !== selectedLinkRef.current) setSelectedLink(node.link)
  }, [hierarchyKey, hierarchy])
  // …and back: a 3-D click / an edit that moves the selection publishes it. Only
  // on an actual CHANGE — re-deriving it every render would drag the shared key
  // back onto a stale link whenever the other workspace selected a bodyless row.
  useEffect(() => {
    if (publishedLinkRef.current === selectedLink) return
    publishedLinkRef.current = selectedLink
    if (!selectedLink) return
    const node = flattenHierarchy(hierarchy).find((n) => n.link === selectedLink)
    if (node) setHierarchyKey(node.key)
  }, [selectedLink, hierarchy, setHierarchyKey])

  const setBuildPinnedPersist = (p: boolean): void => {
    setBuildPinned(p)
    savePin(window.localStorage, PIN_KEYS.builder, p)
  }

  const contentRef = useRef(content)
  contentRef.current = content

  // ── Undo/redo (#338) ──────────────────────────────────────────────────────
  // Every builder action funnels through commitUrdf, so checkpointing the
  // pre-edit text there gives undo over ALL of them. The URDF's "present" lives
  // in the workspace store (and can also change via a Monaco text edit), so we
  // sync `present` from the live content before each op — an interleaved text
  // edit is still captured. Reuses the pure #187 stack ops.
  const histRef = useRef<History<string>>(historyInit(content))
  const [, bumpHist] = useReducer((n: number) => n + 1, 0)
  const syncPresent = (): void => {
    if (histRef.current.present !== contentRef.current) {
      // An out-of-band content change is a fresh checkpoint: fold it in AND clear
      // the redo stack (like any undo manager) so a later Redo can't resurrect a
      // stale future state on top of it.
      histRef.current = historyPush(histRef.current, contentRef.current, 50)
    }
  }
  // Low-level: persist the edited document to its OWN file. NO checkpoint.
  //
  // The target is `writeTarget`, never `activeFile` (#782): a buffer target is
  // the open `.urdf` this view is editing (patch it + schedule the deferred
  // save), a file target is the project `.urdf` behind a handed-in document
  // (write it through the bridge's serialisation chain, which announces the
  // change so this and every other view re-reads it). A refusal writes NOTHING
  // and says so — there is no third file that would have been a good guess.
  const applyUrdf = (next: string): void => {
    if (writeTarget.kind === 'buffer') {
      updateContent(writeTarget.id, next)
      pendingSaveRef.current = writeTarget.id
      return
    }
    if (writeTarget.kind === 'file') {
      setLocalUrdf(next) // hold it until the write returns through `urdfContent`
      void writeUrdfDocument(writeTarget.path, next).catch((err) =>
        setSavingLabel(`save failed: ${err instanceof Error ? err.message : String(err)}`)
      )
      return
    }
    console.error(`[snakie] ${writeTarget.reason} (#782)`)
    setSavingLabel(writeTarget.reason)
  }
  // Commit a builder edit (the one choke point → one undo step per action).
  const commitUrdf = (next: string): void => {
    if (next === contentRef.current) return
    if (writeTarget.kind === 'refuse') {
      console.error(`[snakie] ${writeTarget.reason} (#782)`)
      setSavingLabel(writeTarget.reason)
      return
    }
    syncPresent()
    histRef.current = historyPush(histRef.current, next, 50)
    applyUrdf(next)
    bumpHist()
  }
  // What is kept by joint NAME (servo connections, poses, the timeline, joint
  // settings) follows a joint whose name changes, on undo and redo as well.
  const followRenamesRef = useRef<(renames: JointRename[]) => void>(() => {})
  const undoUrdf = (): void => {
    syncPresent()
    if (!histCanUndo(histRef.current)) return
    const was = histRef.current.present
    histRef.current = historyUndo(histRef.current)
    applyUrdf(histRef.current.present)
    bumpHist()
    followRenamesRef.current(jointRenamesBetween(was, histRef.current.present))
    notesFollowRef.current(histRef.current.present)
  }
  const redoUrdf = (): void => {
    syncPresent()
    if (!histCanRedo(histRef.current)) return
    const was = histRef.current.present
    histRef.current = historyRedo(histRef.current)
    applyUrdf(histRef.current.present)
    bumpHist()
    followRenamesRef.current(jointRenamesBetween(was, histRef.current.present))
    notesFollowRef.current(histRef.current.present)
  }
  // Joint notes as they stood at each URDF a joint edit touched, so undo and redo
  // put back what robot.yml says about the joint along with the joint itself.
  const notesAtRef = useRef(new Map<string, JointNotes>())
  const notesFollowRef = useRef<(urdf: string) => void>(() => {})
  notesFollowRef.current = (urdf) => {
    const n = notesAtRef.current.get(urdf)
    if (n) saveJointNotes(n)
    if (dialogCtx?.kind !== 'joint') return
    setJointNote(null) // it described the change that was just undone
    disarmPick()
  }
  const [, bumpNotes] = useState(0)
  // Latest undo/redo for the (stable-deps) keyboard listener.
  const undoRedoRef = useRef({ undo: (): void => {}, redo: (): void => {} })
  undoRedoRef.current = { undo: undoUrdf, redo: redoUrdf }
  const commitUrdfRef = useRef<((next: string) => void) | null>(null)
  commitUrdfRef.current = commitUrdf

  // Undo history is per-file — reset it when the open file changes.
  useEffect(() => {
    histRef.current = historyInit(contentRef.current)
    bumpHist()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.id])
  // Cmd/Ctrl+Z = undo, +Shift (or Ctrl+Y) = redo — only in the full builder view,
  // and never while typing in a field or the Monaco editor (it has its own undo).
  useEffect(() => {
    if (!poseUI) return
    const onKey = (e: KeyboardEvent): void => {
      const k = e.key.toLowerCase()
      if (!(e.metaKey || e.ctrlKey) || (k !== 'z' && k !== 'y')) return
      const el = document.activeElement as HTMLElement | null
      if (
        el &&
        ((el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') ||
          el.tagName === 'TEXTAREA' ||
          el.isContentEditable ||
          el.closest('.monaco-editor'))
      )
        return
      e.preventDefault()
      if (k === 'y' || e.shiftKey) undoRedoRef.current.redo()
      else undoRedoRef.current.undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [poseUI])

  const handleAddPrimitive = (kind: PrimitiveKind): void => {
    if (!canEdit) return // needs a saved project file — don't set a phantom selection
    // Bring a new block in at the WORKSPACE ORIGIN, attached to the base (never
    // auto-stuck onto the selected part — that placement can't be guessed). The
    // user then moves/joins it. Reframe so it's actually in view.
    refitNextRef.current = true
    const { urdf, link } = addPrimitive(content, { kind, jointXyz: [0, 0, 0], loose: true })
    commitUrdf(urdf)
    setSelectedLink(link)
    setDialogCtx({ kind: 'link', link })
    if (!buildOpen) setBuildOpen(true)
  }
  // Open a different robot model (.urdf) via the native file picker — lets you
  // switch robots from the pose tool, including when it's popped out full-screen.
  const handleOpenRobotFile = async (): Promise<void> => {
    const path = await window.api.fs.openFileDialog({
      filters: [
        { name: 'Robot model', extensions: ['urdf', 'xacro'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (path) await openFile('local', path)
  }
  const handleSetSize = (link: string, dims: number[]): void => {
    commitUrdf(setPrimitiveSize(content, link, dims))
  }

  // ── Per-link mass (#555, epic #535 §1) ────────────────────────────────────
  // The value lives in the URDF <inertial>; the estimate settings (material +
  // infill) live in robot.yml so the estimate stays reproducible. Material/infill
  // are held in React state, seeded from robot.yml when the open link changes, so
  // dragging the infill slider re-estimates live.
  const [massMaterial, setMassMaterial] = useState(DEFAULT_MATERIAL)
  const [massInfill, setMassInfill] = useState(DEFAULT_INFILL)
  useEffect(() => {
    const lm = editLink ? defRef.current?.robot?.linkMass?.[editLink] : undefined
    setMassMaterial(lm?.material ?? DEFAULT_MATERIAL)
    setMassInfill(typeof lm?.infill === 'number' ? lm.infill : DEFAULT_INFILL)
    // editLink is the only real dependency; the ref read is intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editLink])

  /** Estimate the open link's mass from its mesh, in the current material/infill. */
  const estimateLink = useCallback(
    (link: string, material: string, infill: number): MassEstimate | null => {
      const robot = robotRef.current
      if (!robot) return null
      const tris = linkLocalTriangles(robot, link)
      if (!tris) return null
      return estimateFromMesh(tris, { material, infill, unitScaleToMm: 1000 })
    },
    []
  )

  /** The CoM (URDF metres) to store with a mass: an existing one wins, else the
   *  estimate's centroid, else the origin. */
  const comForLink = (link: string, est: MassEstimate | null): [number, number, number] => {
    const existing = readInertial(contentRef.current, link)
    if (existing) return existing.com
    if (est) return [mmToM(est.centroidMm[0]), mmToM(est.centroidMm[1]), mmToM(est.centroidMm[2])]
    return [0, 0, 0]
  }

  const handleSetMeasured = (link: string, grams: number | null): void => {
    if (grams === null) {
      commitUrdf(removeInertial(contentRef.current, link))
      void persist((m) => {
        if (m.linkMass) delete m.linkMass[link]
      })
      return
    }
    commitUrdf(setInertial(contentRef.current, link, { mass: gramsToKg(grams), com: comForLink(link, null) }))
    void persist((m) => {
      m.linkMass = { ...(m.linkMass ?? {}), [link]: { source: 'measured' } }
    })
  }

  const handleUseEstimate = (link: string): void => {
    const est = estimateLink(link, massMaterial, massInfill)
    if (!est) return
    const com: [number, number, number] = [
      mmToM(est.centroidMm[0]),
      mmToM(est.centroidMm[1]),
      mmToM(est.centroidMm[2])
    ]
    commitUrdf(setInertial(contentRef.current, link, { mass: gramsToKg(est.grams), com }))
    void persist((m) => {
      m.linkMass = {
        ...(m.linkMass ?? {}),
        [link]: { source: 'estimated', material: massMaterial, infill: massInfill }
      }
    })
  }

  /** Persist new estimate settings; if this link's mass IS the estimate, re-apply
   *  it so the stored value tracks the sliders. */
  const handleSetMassSettings = (link: string, material: string, infill: number): void => {
    const wasEstimate = defRef.current?.robot?.linkMass?.[link]?.source === 'estimated'
    if (wasEstimate) {
      const est = estimateLink(link, material, infill)
      if (est) {
        const com: [number, number, number] = [
          mmToM(est.centroidMm[0]),
          mmToM(est.centroidMm[1]),
          mmToM(est.centroidMm[2])
        ]
        commitUrdf(setInertial(contentRef.current, link, { mass: gramsToKg(est.grams), com }))
      }
    }
    void persist((m) => {
      const prev = m.linkMass?.[link]
      m.linkMass = { ...(m.linkMass ?? {}), [link]: { source: prev?.source ?? 'none', material, infill } }
    })
  }

  // Live mass estimate for the open link (#555). Recomputes when the link, the
  // material/infill, or the geometry (content) changes; robotRef is populated by
  // the time a link dialog is open.
  const editMassEstimate = useMemo<MassEstimate | null>(() => {
    if (!editLink || dialogCtx?.kind !== 'link') return null
    return estimateLink(editLink, massMaterial, massInfill)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editLink, dialogCtx, massMaterial, massInfill, content, estimateLink])

  const massEditor = useMemo<MassEditorProps | null>(() => {
    if (!editLink || dialogCtx?.kind !== 'link') return null
    const inertial = readInertial(content, editLink)
    const provenance = defRef.current?.robot?.linkMass?.[editLink]
    // The URDF <inertial> holds the authoritative value; provenance labels it.
    const grams = inertial ? kgToGrams(inertial.mass) : 0
    const source = inertial ? provenance?.source ?? 'measured' : 'none'
    const comMm: [number, number, number] | undefined = inertial
      ? [mToMm(inertial.com[0]), mToMm(inertial.com[1]), mToMm(inertial.com[2])]
      : editMassEstimate?.centroidMm
    return {
      grams,
      source,
      estimateG: editMassEstimate?.grams,
      material: massMaterial,
      infill: massInfill,
      warning: editMassEstimate ? estimateWarning(editMassEstimate) : null,
      comMm,
      onSetMeasured: (g) => handleSetMeasured(editLink, g),
      onUseEstimate: () => handleUseEstimate(editLink),
      onSetMaterial: (m) => {
        setMassMaterial(m)
        handleSetMassSettings(editLink, m, massInfill)
      },
      onSetInfill: (i) => {
        setMassInfill(i)
        handleSetMassSettings(editLink, massMaterial, i)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editLink, dialogCtx, content, editMassEstimate, massMaterial, massInfill])

  // The whole-robot mass total is now the hierarchy's mass COVERAGE (#719):
  // counted over the robot's bodies (the board, placed parts and structural
  // links) rather than raw URDF links, so the footer total and the tree's
  // per-row badges can't disagree — and so a part with no 3-D body still counts
  // as unweighed instead of quietly vanishing from the denominator.

  // Per-link masses for the CoM overlay (#558) — recomputed only on edit, held in
  // a ref so the render loop reads them without re-parsing the URDF every frame.
  useEffect(() => {
    linkMassesRef.current = readLinkMasses(content, parseAssembly(content).map((i) => i.link))
  }, [content])

  // ── Ground-contact points (#557, epic #535 §2) ───────────────────────────
  const persistContacts = (next: Record<string, [number, number, number][]>): void => {
    setContacts(next)
    void persist((m) => {
      if (Object.keys(next).length) m.contacts = next
      else delete m.contacts
    })
  }
  const handleAddContact = (link: string): void => {
    const robot = robotRef.current
    const local = robot ? lowestLinkPointLocal(robot, link) : null
    persistContacts(addContact(contacts, link, local ?? [0, 0, 0]))
  }
  const handleRemoveContact = (link: string, index: number): void => {
    persistContacts(removeContact(contacts, link, index))
  }
  const handleSetContactMm = (link: string, index: number, mm: [number, number, number]): void => {
    persistContacts(setContact(contacts, link, index, [mmToM(mm[0]), mmToM(mm[1]), mmToM(mm[2])]))
  }

  const contactsEditor = useMemo<ContactsEditorProps | null>(() => {
    if (!editLink || dialogCtx?.kind !== 'link') return null
    const pointsMm = (contacts[editLink] ?? []).map(
      (p): [number, number, number] => [mToMm(p[0]), mToMm(p[1]), mToMm(p[2])]
    )
    return {
      pointsMm,
      onAdd: () => handleAddContact(editLink),
      onRemove: (i) => handleRemoveContact(editLink, i),
      onSet: (i, mm) => handleSetContactMm(editLink, i, mm)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editLink, dialogCtx, contacts])

  // Colour a link (#405) — an inline URDF <material>, so it round-trips + undoes like
  // any other build edit. The model on screen is repainted, not reloaded.
  const handleSetColor = (link: string, hex: string): void => {
    // The picker saves a half-finished drag as it closes. If another file has been
    // opened by then, that colour isn't for the document now on screen.
    if (content !== contentRef.current) return
    trueColorLinkRef.current = link
    commitUrdf(setLinkColor(content, link, hex))
  }
  // Every step of a drag in the colour picker: show it, but don't save it yet.
  const handlePreviewColor = (link: string, hex: string): void => {
    trueColorLinkRef.current = link
    paintApiRef.current?.paint([{ link, hex }])
  }
  const handleSetJoint = (link: string, spec: JointSpec): void => {
    const j = readJoint(content, link)
    // The first time a fixed joint is told to move, it moves about the face that
    // was picked, so there is no axis to work out.
    const axis = spec.axis ?? (j ? firstAxis(j, spec.type, jointNormalRef.current[j.name]) : undefined)
    commitUrdf(setJoint(content, link, { ...spec, axis }))
  }
  // Reposition an existing joint's origin (keep its orientation): the exact-position
  // fields on the joint panel.
  const handleSetJointOrigin = (child: string, xyz: [number, number, number]): void => {
    const j = readJoint(content, child)
    if (!j) return
    commitUrdf(setJointOrigin(content, child, xyz, j.rpy))
    // It has left the point that was picked, so stop naming it.
    keepJointNotes((n) => {
      n.mate = { ...n.mate }
      delete n.mate[j.name]
    })
  }

  // ── What robot.yml remembers about joints ────────────────────────────────
  // Everything keyed by joint that a finished URDF can't hold. It changes together
  // with the URDF, so it is read, written and put back as one thing.
  type JointNotes = {
    roll: Record<string, number>
    normal: Record<string, [number, number, number]>
    mate: Record<string, JointMate>
    fixings: Record<string, JointFixing>
    startAt: Record<string, number>
    contacts: Record<string, [number, number, number][]>
    base: string | null
  }
  const jointNotes = (): JointNotes => ({
    roll: jointRollRef.current,
    normal: jointNormalRef.current,
    mate: jointMateRef.current,
    fixings: jointFixingsRef.current,
    startAt: startAtRef.current,
    contacts: contactsRef.current,
    base: chosenBase
  })
  const saveJointNotes = (n: JointNotes, done?: string): void => {
    jointRollRef.current = n.roll
    jointNormalRef.current = n.normal
    jointMateRef.current = n.mate
    jointFixingsRef.current = n.fixings
    startAtRef.current = n.startAt
    contactsRef.current = n.contacts
    setContacts(n.contacts)
    setChosenBase(n.base)
    bumpNotes((v) => v + 1)
    void persist((m) => {
      const keep = <K extends keyof RobotModel>(key: K, v: NonNullable<RobotModel[K]>): void => {
        if (Object.keys(v).length) m[key] = v
        else delete m[key] // an empty section only clutters the file
      }
      keep('jointRoll', n.roll)
      keep('jointNormal', n.normal)
      keep('jointMate', n.mate)
      keep('jointFixings', n.fixings)
      keep('defaultPose', n.startAt)
      keep('contacts', n.contacts)
      if (n.base) m.baseLink = n.base
      else delete m.baseLink
    }, done)
  }
  const keepJointNotes = (change: (n: JointNotes) => void, done?: string): void => {
    const n = { ...jointNotes() }
    change(n)
    saveJointNotes(n, done)
  }
  // Commit a joint edit: the URDF, and everything that has to follow it.
  const commitJointEdit = (e: JointEdit, change?: (n: JointNotes) => void, done?: string): void => {
    const before = jointNotes()
    notesAtRef.current.set(contentRef.current, before)
    const n: JointNotes = { ...before, normal: e.normals }
    // Floor points are kept in their part's own frame, which may have moved.
    for (const { link, map } of e.reframed) {
      const points = n.contacts[link]
      if (points) n.contacts = { ...n.contacts, [link]: points.map(map) }
    }
    // A chain that was turned about may have a different part at its root.
    const up = new Map(readAllJoints(e.urdf).map((j) => [j.child, j.parent]))
    let root = effectiveBaseLink
    for (let i = 0; root && up.has(root) && i < 500; i++) root = up.get(root)!
    if (root !== effectiveBaseLink) n.base = root
    change?.(n)
    notesAtRef.current.set(e.urdf, n)
    while (notesAtRef.current.size > 100) {
      notesAtRef.current.delete(notesAtRef.current.keys().next().value as string)
    }
    commitUrdf(e.urdf)
    saveJointNotes(n, done)
    setSelectedLink(e.child)
  }

  // ── Editing a joint that is already there ────────────────────────────────
  const disarmPick = (): void => {
    setJointPick(null)
    jointPickApiRef.current?.clear()
  }
  /** Ask for a new point on one end of the open joint, or of the one being made. */
  const handlePickPoint = (end: JointEnd): void => {
    setMeasureActive(false)
    jointPickApiRef.current?.clear()
    setJointPick((jp) =>
      jp && !jp.edit
        ? { ...jp, step: end, [end]: null }
        : dialogCtx?.kind === 'joint'
          ? { step: end, parent: null, child: null, edit: dialogCtx.child }
          : jp
    )
  }
  const handleSwapJoint = (): void => {
    if (dialogCtx?.kind !== 'joint') return
    const e = swapJoint(content, dialogCtx.child, jointNormalRef.current)
    if (!e) return
    disarmPick()
    const base = effectiveBaseLink === e.child
    setJointNote(
      base
        ? `${friendlyJointName(e.child)} was the base. ${friendlyJointName(dialogCtx.child)} is the base now.`
        : null
    )
    commitJointEdit(e, (n) => {
      const m = n.mate[dialogCtx.joint]
      if (m) n.mate = { ...n.mate, [dialogCtx.joint]: { ...m, child: m.parent, parent: m.child } }
    })
    setDialogCtx({ ...dialogCtx, child: e.child })
  }
  const handleSetJointPart = (end: JointEnd, link: string): void => {
    if (dialogCtx?.kind !== 'joint') return
    const { child, joint } = dialogCtx
    const now = readJoint(content, child)
    if (!now) return
    if (end === 'child' && link === now.parent) {
      handleSwapJoint()
      return
    }
    const e =
      end === 'child'
        ? changeChild(content, child, link, jointNormalRef.current)
        : changeParent(content, child, link, jointNormalRef.current)
    if (!e) return
    const had = end === 'child' ? readJoint(content, link) : null
    setJointNote(
      end === 'child'
        ? `${friendlyJointName(child)} stays where it was, not joined to anything.` +
            (had && !had.loose
              ? ` ${friendlyJointName(link)} is no longer joined to ${friendlyJointName(had.parent)}.`
              : '')
        : subtreeOf(content, child).has(link)
          ? `${friendlyJointName(link)} hung from ${friendlyJointName(child)}, so they have swapped round.`
          : null
    )
    commitJointEdit(e, (n) => {
      // That end is on a part nobody has picked a point on yet.
      const rest = { ...n.mate[joint] }
      delete rest.gap
      delete rest[end]
      n.mate = { ...n.mate, [joint]: rest }
      n.roll = { ...n.roll, [joint]: 0 }
      if (e.removed && e.removed !== joint) {
        n.fixings = { ...n.fixings }
        delete n.fixings[e.removed]
      }
    })
    setDialogCtx({ kind: 'joint', child: e.child, joint })
    // Nothing has moved: the next thing to say is where the new part joins.
    jointPickApiRef.current?.clear()
    setJointPick({ step: end, parent: null, child: null, edit: e.child })
  }
  const handleFlipJoint = (child: string): void => {
    const j = readJoint(content, child)
    if (j) commitUrdf(flipJoint(content, child, jointNormalRef.current[j.name]))
  }
  const handleSetGap = (child: string, gap: number): void => {
    const j = readJoint(content, child)
    if (!j) return
    const m = jointMateRef.current[j.name] ?? {}
    commitUrdf(nudgeGap(content, child, gap - (m.gap ?? 0), jointNormalRef.current[j.name]))
    keepJointNotes((n) => {
      n.mate = { ...n.mate, [j.name]: { ...m, gap } }
    })
  }
  // "Try it": run the joint through its travel once and put it back.
  const tryRef = useRef<{ raf: number; stop: () => void } | null>(null)
  const handleTryJoint = (name: string): void => {
    const m = metaRef.current.find((x) => x.name === name)
    if (!m) {
      setJointNote('A fixed joint doesn’t move. Pick Hinge, Wheel or Slider first, then try it.')
      return
    }
    if (m.isMimic) {
      setJointNote(`This joint copies ${friendlyJointName(m.master ?? '')}, so try that one.`)
      return
    }
    tryRef.current?.stop()
    setJointNote(null)
    const home = valuesRef.current[name] ?? 0
    const wheel = m.type === 'continuous'
    const [lo, hi] = wheel ? [home, home + 2 * Math.PI] : [m.lower, m.upper]
    const start = performance.now()
    const stop = (): void => {
      cancelAnimationFrame(tryRef.current?.raf ?? 0)
      tryRef.current = null
      robotRef.current?.setJointValue(name, home)
    }
    const step = (t: number): void => {
      const k = (t - start) / 2600
      if (k >= 1) return stop()
      // Home, up to one end, down to the other, and home again.
      const legs = wheel ? [lo, hi] : [home, hi, lo, home]
      const at = k * (legs.length - 1)
      const i = Math.min(Math.floor(at), legs.length - 2)
      robotRef.current?.setJointValue(name, legs[i] + (legs[i + 1] - legs[i]) * easeInOutCubic(at - i))
      if (tryRef.current) tryRef.current.raf = requestAnimationFrame(step)
    }
    tryRef.current = { raf: requestAnimationFrame(step), stop }
  }
  const handleDrivenBy = (joint: string, pin: string | null): void => {
    const rest = bindingsRef.current.filter((b) => b.joint !== joint)
    const next = pin ? bindServoJoint(rest, pin, joint, jointLimits[joint]) : rest
    setBindings(next)
    void persist((mm) => {
      mm.servoJointMap = next
    })
  }
  const handleSetStart = (joint: string, value: number): void => {
    keepJointNotes((n) => {
      n.startAt = { ...n.startAt, [joint]: value }
    })
    const m = metaRef.current.find((x) => x.name === joint)
    if (!m || m.isMimic) return
    const native = clamp(toNative(m.type, value), m.lower, m.upper)
    defaultPoseRef.current = { ...defaultPoseRef.current, [joint]: native }
    handleJointChange(joint, native) // show it there now
  }
  const handleSetFixing = (joint: string, fixing: JointFixing | null): void =>
    keepJointNotes((n) => {
      n.fixings = { ...n.fixings }
      if (fixing) n.fixings[joint] = fixing
      else delete n.fixings[joint]
    })
  // Set an existing joint's ABSOLUTE roll about the MATING NORMAL — the same axis the
  // Add-Joint mate rolled about (the parent's picked face normal, stored per joint since
  // it can't be recovered from the finished rpy). Keeps position; applied as a DELTA on
  // the rpy (pre-multiply, in the parent frame, to match jointFromPicks). The absolute
  // value is remembered in robot.yml so the field shows the stored roll on reopen. A
  // joint with no stored normal (mated before this shipped) falls back to its local Z —
  // re-run Add Joint on it to capture the normal.
  const setJointRoll = (child: string, absDeg: number): void => {
    const j = readJoint(content, child)
    if (!j) return
    const prev = jointRollRef.current[j.name] ?? 0
    keepJointNotes((n) => {
      n.roll = { ...n.roll, [j.name]: absDeg }
    })
    const delta = absDeg - prev
    if (!delta) return
    const R = new THREE.Quaternion().setFromEuler(new THREE.Euler(j.rpy[0], j.rpy[1], j.rpy[2], 'ZYX'))
    const spin = new THREE.Quaternion()
    const n = jointNormalRef.current[j.name]
    if (n) {
      // Roll about the mating normal in the PARENT frame → pre-multiply (matches the mate).
      spin.setFromAxisAngle(new THREE.Vector3(n[0], n[1], n[2]).normalize(), (delta * Math.PI) / 180)
      R.premultiply(spin)
    } else {
      // No stored normal — fall back to the joint's local Z (post-multiply).
      spin.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (delta * Math.PI) / 180)
      R.multiply(spin)
    }
    const e = new THREE.Euler().setFromQuaternion(R, 'ZYX')
    commitUrdf(setJointOrigin(content, child, j.xyz, [e.x, e.y, e.z]))
  }
  const handleDeleteLink = (link: string): void => {
    // Deleting the base would cascade-remove the whole tree → an empty, unusable
    // URDF. The UI disables it; guard here too. (A loose, unconnected part is fine
    // to delete — it just removes that one link.)
    if (link === effectiveBaseLink) {
      setSavingLabel('this is the base: make another part the base first, then delete this one')
      return
    }
    commitUrdf(removeLink(content, link))
    setSelectedLink(null)
    setDialogCtx(null)
  }
  /** Delete several parts in one undoable step. The base stays while anything
   *  else would remain, because deleting it takes the whole robot with it. */
  const handleDeleteLinks = (links: string[]): void => {
    const doomed = links.filter((l) => l !== effectiveBaseLink)
    const keptBase = doomed.length !== links.length
    if (doomed.length === 0) {
      handleDeleteLink(links[0])
      return
    }
    if (doomed.length > 1 && !window.confirm(`Delete ${doomed.length} parts from the robot?`)) return
    let next = content
    for (const link of doomed) next = removeLink(next, link)
    commitUrdf(next)
    setSelectedLink(null)
    setDialogCtx(null)
    setSavingLabel(
      keptBase
        ? `deleted ${doomed.length} parts. The base stays: make another part the base first to delete it`
        : `deleted ${doomed.length} parts. Undo brings them back`
    )
  }
  const handleMakeBase = (link: string): void => {
    // A link can become the base only if it's already a root (a loose part) or it can
    // be re-rooted up to the current root. A link stuck in a SEPARATE, still-detached
    // sub-assembly can't yet — persisting it would leave robot.yml pointing at a base
    // the UI will never honour. Guide the user to connect it first instead.
    const isRoot = looseLinks(content).includes(link)
    if (!isRoot && !canReRoot(content, link)) {
      setSavingLabel('connect this part to the rest first to make it the base')
      return
    }
    // Record the choice in robot.yml AND re-root the tree onto it (a no-op flip when
    // the link is already a loose root; flips the joint chain when it isn't).
    setChosenBase(link)
    void persist((m) => {
      m.baseLink = link
    })
    commitUrdf(reRoot(content, link))
  }
  const handleRenameLink = (link: string, to: string): void => {
    const renamed = renameLink(content, link, to)
    const name = renamed.name
    if (name === link) return // unchanged / no-op
    setHiddenLinks((h) => renameHidden(h, link, name))
    // The joint that moves it was named for it: that name follows, with the
    // servo connections and poses that use it.
    const followed = followLinkRename(renamed.urdf, link, name)
    commitUrdf(followed.urdf)
    followJointRenames(followed.renames)
    if (selectedLink === link) setSelectedLink(name)
    // Follow the rename through the base bookkeeping so the anchor + robot.yml stay in
    // sync — keyed on the EFFECTIVE base (which may be the implicit `base_link` fallback,
    // with chosenBase still null) so renaming the base never silently loses it.
    if (link === effectiveBaseLink || chosenBase === link) {
      setChosenBase(name)
      void persist((m) => {
        m.baseLink = name
      })
    }
    // Follow it through an open properties dialog so it doesn't orphan onto the old name.
    setDialogCtx((c) => {
      if (c?.kind === 'link' && c.link === link) return { kind: 'link', link: name }
      if (c?.kind === 'joint' && c.child === link) return { ...c, child: name }
      return c
    })
  }
  // Rename a PART from Electronics: its label in robot.yml, the name its row
  // shows in both workspaces. The 3-D body keeps its own name.
  const handleRenamePart = async (partId: string, label: string): Promise<void> => {
    let def = defRef.current
    if (!def) {
      try {
        def = await window.api.robot.load(currentFolder || undefined)
      } catch {
        return
      }
    }
    const name = label.trim()
    if (!def.parts.some((p) => p.id === partId)) return
    def = { ...def, parts: def.parts.map((p) => (p.id === partId ? { ...p, label: name || undefined } : p)) }
    defRef.current = def
    setSavingLabel('saving…')
    try {
      persistSeq.current++
      const saving = window.api.robot.save(currentFolder || undefined, def)
      savingRef.current = saving.catch(() => {})
      const res = await saving
      setSavingLabel(res.ok ? 'renamed ✓' : 'save failed')
    } catch {
      setSavingLabel('save failed')
    }
  }
  // Rename a JOINT (#): rewrite the URDF, then cascade every store that keys by joint
  // NAME (servo map, poses, timeline tracks, mirror pairs, per-joint config/roll/
  // normal, defaultPose) so the servo keeps driving it and its poses still apply.
  const handleRenameJoint = (oldName: string, to: string): void => {
    const { urdf, name } = renameJoint(content, oldName, to)
    if (name === oldName) return
    commitUrdf(urdf)
    followJointRenames([{ from: oldName, to: name }])
  }
  // Everything keyed by a joint's NAME moves to its new name.
  const followJointRenames = (renames: JointRename[]): void => {
    if (renames.length === 0) return
    const to = new Map(renames.map((r) => [r.from, r.to]))
    const nm = (n: string): string => to.get(n) ?? n
    const rekey = <T,>(rec: Record<string, T> | undefined): Record<string, T> | undefined => {
      if (!rec || !Object.keys(rec).some((k) => to.has(k))) return rec
      return Object.fromEntries(Object.entries(rec).map(([k, v]) => [nm(k), v]))
    }
    setBindings((bs) => bs.map((b) => (b.joint && to.has(b.joint) ? { ...b, joint: nm(b.joint) } : b)))
    setPoses((ps) => ps.map((p) => ({ ...p, values: rekey(p.values)! })))
    setTimeline((tl) => ({ ...tl, tracks: tl.tracks.map((t) => (to.has(t.joint) ? { ...t, joint: nm(t.joint) } : t)) }))
    setMirrorPairs((ms) => ms.map((mp) => ({ ...mp, a: nm(mp.a), b: nm(mp.b) })))
    void persist((m) => {
      if (m.servoJointMap) m.servoJointMap = m.servoJointMap.map((b) => (b.joint && to.has(b.joint) ? { ...b, joint: nm(b.joint) } : b))
      if (m.poses) m.poses = m.poses.map((p) => ({ ...p, values: rekey(p.values)! }))
      m.joints = rekey(m.joints)
      if (m.timeline) m.timeline = { ...m.timeline, tracks: m.timeline.tracks.map((t) => (to.has(t.joint) ? { ...t, joint: nm(t.joint) } : t)) }
      if (m.mirror) m.mirror = m.mirror.map((mp) => ({ ...mp, a: nm(mp.a), b: nm(mp.b) }))
    })
    keepJointNotes((n) => {
      n.roll = rekey(n.roll)!
      n.normal = rekey(n.normal)!
      n.mate = rekey(n.mate)!
      n.fixings = rekey(n.fixings)!
      n.startAt = rekey(n.startAt)!
    })
    // Follow an open joint dialog to the new name.
    setDialogCtx((c) => (c?.kind === 'joint' && to.has(c.joint) ? { ...c, joint: nm(c.joint) } : c))
  }
  followRenamesRef.current = followJointRenames

  // Properties dialog (#352 / #353): clicking a node opens its context here. For a
  // block/mesh/joint we snapshot the URDF so Cancel can revert the live edits; OK
  // keeps them. Servo/pose contexts hold their own drafts (committed on OK).
  const editSnapshotRef = useRef<string | null>(null)
  const notesSnapshotRef = useRef<{ notes: JointNotes; bindings: ServoJointBinding[] } | null>(null)
  // Live joint values captured when the pose editor opens (it recalls the pose onto
  // the model) — restored on Cancel so opening a pose to peek/rename can be undone.
  const poseRevertRef = useRef<Record<string, number> | null>(null)
  // Opening a DIFFERENT node while a link/joint edit is live keeps that edit
  // (Fusion-style — it's already a step in the undo history, so ⌘Z still discards
  // it). We just re-base the snapshot to the current content so the NEW node's
  // Cancel only ever reverts the NEW node's edits, never the previous node's.
  const openContext = (ctx: PropsContext | null, snapshot: string | null): void => {
    editSnapshotRef.current = snapshot
    notesSnapshotRef.current = snapshot === null ? null : { notes: jointNotes(), bindings: bindingsRef.current }
    setJointNote(null)
    tryRef.current?.stop()
    setDialogCtx(ctx)
    if (ctx?.kind !== 'addjoint') {
      setJointPick(null) // leaving the Join tool disarms picking + clears markers
      jointPickApiRef.current?.clear()
    }
  }
  const handleOpenProps = (link: string | null): void => {
    if (link) {
      setSelectedLink(link)
      openContext({ kind: 'link', link }, contentRef.current)
    } else {
      openContext(null, null)
    }
  }
  const handleOpenJoint = (child: string, joint: string): void => {
    setSelectedLink(child) // highlight the joint's child block in 3-D
    openContext({ kind: 'joint', child, joint }, contentRef.current)
  }
  // A shelf part dropped on to another part: once its body is in the model,
  // open its joint so the user says how it moves (Fixed unless they change it).
  useEffect(() => {
    if (!pendingJoint) return
    const { link, onServo } = pendingJoint
    const j = readJoint(content, link)
    // On a servo's shaft the joint arrives fixed and is then made a hinge:
    // wait for the hinge before opening, or the panel would show it as fixed.
    if (!j || (onServo && j.type === 'fixed')) return
    setPendingJoint(null)
    if (!buildOpen) setBuildOpen(true)
    if (onServo) {
      const name = link.replace(/_/g, ' ')
      if (onServo.pin) {
        // The servo that carries it drives it: connect the two now, with the
        // joint's own travel as the range the servo's sweep maps on to.
        const deg = (r: number): number => Math.round((r * 180) / Math.PI)
        const range = j.limit ? { min: deg(j.limit.lower), max: deg(j.limit.upper) } : undefined
        const next = bindServoJoint(bindingsRef.current, onServo.pin, j.name, range)
        setBindings(next)
        void persist((mm) => {
          mm.servoJointMap = next
        })
        setSavingLabel(`${name} is on ${onServo.label}, which now turns it (${servoPinLabel(onServo.pin)})`)
      } else {
        setSavingLabel(
          `${name} is on ${onServo.label}. Wire that servo's signal in Electronics and it will turn it`
        )
      }
    }
    handleOpenJoint(link, j.name)
  }, [pendingJoint, content]) // eslint-disable-line react-hooks/exhaustive-deps
  const handleOpenServo = (pin: string): void => {
    openContext({ kind: 'servo', pin }, null) // servo edits are drafted, not URDF
  }
  const handleOpenPose = (name: string): void => {
    // Recall the pose so the editor's sliders start on its saved values — snapshot the
    // current live posture first so Cancel can put it back.
    const p = poses.find((x) => x.name === name)
    poseRevertRef.current = { ...valuesRef.current }
    if (p) handleRecallPose(p)
    openContext({ kind: 'pose', name }, null)
  }
  // "+ Pose" — open the editor for a NEW pose: keep the current joint values so the
  // user tweaks the live posture, names it, and Saves.
  const handleNewPose = (): void => {
    poseRevertRef.current = null // a new pose starts from the live posture — no revert
    openContext({ kind: 'pose', name: '' }, null)
  }
  // Join two parts (#354): open the panel with its first point ARMED. The user clicks
  // a point on the part that moves, then where it goes (onJointPick), and the joint
  // is made there and then: the panel carries straight on as that joint's editor.
  const handleAddJoint = (): void => {
    setMeasureActive(false) // picking + measuring both own clicks — don't double-fire
    jointPickApiRef.current?.clear()
    // The snapshot is from BEFORE the join, so Cancel takes the joint away again.
    openContext({ kind: 'addjoint' }, contentRef.current)
    setJointPick({ step: 'child', parent: null, child: null })
    if (!buildOpen) setBuildOpen(true)
  }
  // A 3-D pick landed (the effect resolved the click → link + local snap point + face normal).
  const onJointPick = (
    link: string,
    local: [number, number, number],
    normal: [number, number, number],
    role: string
  ): void => {
    const jp = jointPick
    if (!jp) return
    const pt: JointPickPt = { link, local, normal, role }
    if (jp.edit) {
      const name = readJoint(content, jp.edit)?.name
      const e = (jp.step === 'child' ? pickChildPoint : pickParentPoint)(
        content,
        jp.edit,
        pt,
        jointNormalRef.current
      )
      disarmPick()
      if (!e || !name) return
      setJointNote(null)
      commitJointEdit(e, (n) => {
        const m = { ...n.mate[name], [jp.step]: role }
        if (jp.step === 'parent') delete m.gap // it now sits right on the new point
        n.mate = { ...n.mate, [name]: m }
        n.roll = { ...n.roll, [name]: 0 }
      })
      return
    }
    const picked = { ...jp, [jp.step]: pt }
    if (!picked.child || !picked.parent) {
      setJointPick({ ...picked, step: jp.step === 'child' ? 'parent' : 'child' })
      return
    }
    // The robot's own structure is never hung from a part that isn't on it yet.
    let { child: moves, parent: stays } = picked
    const onBase = effectiveBaseLink ? subtreeOf(content, effectiveBaseLink) : new Set<string>()
    if (onBase.has(moves.link) && !onBase.has(stays.link)) [moves, stays] = [stays, moves]
    const e = joinAt(content, stays, moves, jointNormalRef.current)
    const name = e && readJoint(e.urdf, e.child)?.name
    disarmPick()
    if (!e || !name) return
    // A part hangs off ONE other part, so joining it again moves it: name the joint
    // that replaced, or it just seems to have vanished.
    const was = readJoint(content, e.child)
    const now = readJoint(e.urdf, e.child)?.parent ?? ''
    const swapped = was && !was.loose && was.parent !== now
    const part = friendlyJointName(e.child)
    const notes = [
      e.child === picked.child.link
        ? ''
        : `${friendlyJointName(picked.child.link)} holds up the rest of the robot, so ${part} is the one that moves.`,
      swapped ? `${part} is no longer joined to ${friendlyJointName(was.parent)}.` : ''
    ].filter(Boolean)
    setJointNote(notes.join(' ') || null)
    commitJointEdit(e, (n) => {
      const [c, p] = e.child === moves.link ? [moves, stays] : [stays, moves]
      n.mate = { ...n.mate, [name]: { child: c.role, parent: p.role } }
      n.roll = { ...n.roll, [name]: 0 }
    }, `${plainName(e.child)} is joined to ${plainName(now)}` + (swapped ? `, and no longer to ${plainName(was.parent)}` : ''))
    setDialogCtx({ kind: 'joint', child: e.child, joint: name })
  }
  onJointPickRef.current = onJointPick
  // Delete a joint (#354): detach the child from its parent, then RE-ATTACH it to the
  // base as a LOOSE fixed joint — NUDGED to a clear, staggered spot beside the base
  // (like a fresh import), not left on top of its old parent where it's hard to pick.
  // It must NOT be left rootless — the loader collapses every rootless link into the
  // base's single scene node, so freed parts would co-highlight and you couldn't pick
  // one to re-join it. Its whole sub-assembly comes with it (descendant joints are
  // relative to the child link, so the freed part relocates as a unit).
  // The Move tool was dragged on a part whose joints lead to the base: say why it
  // stayed put and offer the joint, where Delete frees it and Offset nudges it.
  const explainHeldRef = useRef<(joint: JointFull) => void>(() => {})
  explainHeldRef.current = (j) =>
    setNextStep({
      title: `${plainName(j.child)} is joined to ${plainName(j.parent)}`,
      body: 'Joined parts stay together. Open the joint to pick a different point, or remove the joint to move this part on its own.',
      actions: [
        {
          label: 'Open the joint',
          primary: true,
          onPress: () => {
            setNextStep(null)
            handleOpenJoint(j.child, j.name)
          }
        }
      ]
    })
  const handleDeleteJoint = (child: string): void => {
    const before = content
    const base = effectiveBaseLink
    if (!base || child === base) {
      setDialogCtx(null) // can't detach the base itself
      return
    }
    const oldJointName = readJoint(before, child)?.name
    let next = removeJoint(before, child)
    if (next === before) {
      setDialogCtx(null) // no such joint
      return
    }
    // A clear loose spot BEYOND every part already parked directly on the base, along X —
    // so successive detaches (which don't change the link count) don't stack on the same
    // spot. Placed just past the current max so it's off its old parent, upright + pickable.
    const baseChildX = readAllJoints(next)
      .filter((j) => j.parent === base)
      .map((j) => j.xyz[0])
    const looseXyz: [number, number, number] = [Math.max(0, ...baseChildX) + 0.08, 0, 0]
    next = connectJoint(next, { parent: base, child, xyz: looseXyz })
    next = markLoose(setJointOrigin(next, child, looseXyz, [0, 0, 0]), child)
    commitUrdf(next)
    // Fresh loose attachment → its orientation is the new zero-roll baseline. Drop the
    // old joint's remembered roll + mating normal (its name is gone, and the loose fixed
    // joint has no mate) so the maps don't accrete cruft.
    const jn = readJoint(next, child)?.name
    keepJointNotes((n) => {
      n.roll = { ...n.roll }
      n.normal = { ...n.normal }
      n.mate = { ...n.mate }
      n.fixings = { ...n.fixings }
      if (oldJointName) {
        delete n.roll[oldJointName]
        delete n.normal[oldJointName]
        delete n.mate[oldJointName]
        delete n.fixings[oldJointName]
      }
      if (jn) n.roll[jn] = 0
    }, `${plainName(child)} is free. Press Join to join it to another part`)
    setDialogCtx(null)
    setSelectedLink(child)
  }
  const handlePropsOk = (): void => {
    tryRef.current?.stop()
    editSnapshotRef.current = null
    notesSnapshotRef.current = null
    poseRevertRef.current = null
    setDialogCtx(null)
    disarmPick()
  }
  const handlePropsCancel = (): void => {
    tryRef.current?.stop()
    const snap = editSnapshotRef.current
    editSnapshotRef.current = null
    if (snap != null && snap !== contentRef.current) commitUrdf(snap) // discard edits
    const kept = notesSnapshotRef.current
    notesSnapshotRef.current = null
    if (kept) {
      saveJointNotes(kept.notes)
      if (kept.bindings !== bindingsRef.current) {
        setBindings(kept.bindings)
        void persist((m) => {
          m.servoJointMap = kept.bindings
        })
      }
    }
    // Put the model back to the posture it had before the pose editor recalled a pose.
    const revert = poseRevertRef.current
    poseRevertRef.current = null
    if (revert) {
      applyToRobot(revert)
      setValues(revert)
    }
    setDialogCtx(null)
    disarmPick()
  }
  // Undo and redo can hand the open joint to another part, or take it away.
  useEffect(() => {
    if (dialogCtx?.kind !== 'joint') return
    const j = allJoints.find((x) => x.name === dialogCtx.joint)
    if (!j) setDialogCtx(null)
    else if (j.child !== dialogCtx.child) setDialogCtx({ ...dialogCtx, child: j.child })
  }, [allJoints]) // eslint-disable-line react-hooks/exhaustive-deps
  // While a point is being picked, fade the part it can't be on, so what's behind
  // it can be seen and clicked.
  useEffect(() => {
    const dim = !jointPick
      ? null
      : jointPick.edit
        ? jointPick.step === 'child'
          ? (readJoint(contentRef.current, jointPick.edit)?.parent ?? null)
          : jointPick.edit
        : ((jointPick.step === 'child' ? jointPick.parent : jointPick.child)?.link ?? null)
    jointPickApiRef.current?.dim(dim)
  }, [jointPick, content])

  // Popping the robot out full-screen (the dock's Pop-out enters focus mode) should
  // open in the HOME view — but a RobotView already mounted for this file keeps its
  // preserved camera. Re-frame home on the transition into focus (full-screen only).
  const { focus: layoutFocus } = useWorkspaceLayout()
  const prevFocusRef = useRef(layoutFocus)
  useEffect(() => {
    if (poseUI && layoutFocus && !prevFocusRef.current) zoomApiRef.current?.home()
    prevFocusRef.current = layoutFocus
  }, [layoutFocus, poseUI])

  // ── Servo → joint binding + code-driven simulation (#313) ──────────────────
  // The KRF servo↔joint map, loaded from robot.yml. Kept in a ref for the
  // telemetry callback (which must not re-subscribe on every binding edit).
  const [bindings, setBindings] = useState<ServoJointBinding[]>([])
  const bindingsRef = useRef<ServoJointBinding[]>([])
  bindingsRef.current = bindings

  // The breadboard servos + wiring (from robot.yml) and the installed libraries, for
  // the "bindable servos" list (#) — servos placed on the board that this URDF editor
  // can bind to a joint. Reloads when the Board window edits robot.yml.
  const [placedParts, setPlacedParts] = useState<RobotPart[]>([])
  const [placedConns, setPlacedConns] = useState<RobotConnection[]>([])
  const [partLibs, setPartLibs] = useState<PartLibraryWithParts[]>([])
  const [robotSyncNonce, setRobotSyncNonce] = useState(0)
  useEffect(() => window.api.robot.onChanged(() => setRobotSyncNonce((n) => n + 1)), [])
  useEffect(() => {
    window.api.parts.listLibraries().then(setPartLibs).catch(() => setPartLibs([]))
  }, [])
  const resolvePartDef = useCallback(
    (p: RobotPart): PartDefinition | undefined =>
      findPart(partLibs, p.lib, p.part) ?? undefined,
    [partLibs]
  )
  const servoList = useMemo<BindableServo[]>(() => {
    const base = bindableServos(placedParts, placedConns, resolvePartDef)
    // Tag each servo with the LOOSE mesh link its drop appended to the URDF (if the
    // servo is already a joint in the model) — matched by the same sanitised part
    // name attachPartMesh/uniqueLinkName use — so the panel can offer to drop the
    // duplicate 3-D copy and bind instead (#).
    const loose = looseLinks(content)
    if (loose.length === 0) return base
    const sanitize = (s: string): string => s.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
    return base.map((s) => {
      const part = placedParts.find((p) => p.id === s.id)
      const nm = sanitize(resolvePartDef(part ?? ({} as RobotPart))?.name || part?.part || '')
      const meshLink = nm ? loose.find((l) => l === nm || l.startsWith(`${nm}_`)) : undefined
      return meshLink ? { ...s, meshLink } : s
    })
  }, [placedParts, placedConns, resolvePartDef, content])

  // Load the servo map whenever the project folder changes — for the docked mini
  // viewer too, so it animates on Run. (The full pose tool also refreshes it in
  // its model load below.)
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const def = await window.api.robot.load(currentFolder || undefined)
        if (!live) return
        defRef.current = def // seed so persist() never clobbers an unloaded robot.yml
        rememberHome(def)
        zoomApiRef.current?.followHome()
        setBindings(def.robot?.servoJointMap ?? [])
        setControls(def.robot?.controls ?? []) // puppet controls (#416)
        setContacts(def.robot?.contacts ?? {}) // ground contacts (#557)
        setPlacedParts(def.parts ?? []) // breadboard parts (for the bindable-servos list)
        setPlacedConns(def.connections ?? [])
      } catch {
        if (live) {
          setBindings([])
          setControls([])
          setPlacedParts([])
          setPlacedConns([])
        }
      }
    })()
    return () => {
      live = false
    }
  }, [currentFolder, robotSyncNonce, rememberHome])

  // A robot whose parts were renamed before joint names followed: bring the
  // joints up to date once, when it opens with its settings loaded. It is one
  // step in the undo history like any other edit.
  const staleJointsCheckedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!canEdit || !defRef.current || !contentRef.current) return
    const key = `${currentFolder ?? ''}|${activeFile?.id ?? urdfPath ?? ''}`
    if (staleJointsCheckedRef.current === key) return
    staleJointsCheckedRef.current = key
    const fixed = followStaleJoints(contentRef.current)
    if (fixed.renames.length === 0) return
    commitUrdfRef.current?.(fixed.urdf)
    followRenamesRef.current(fixed.renames)
    setSavingLabel(
      fixed.renames.length === 1
        ? 'A joint now has its part’s name'
        : `${fixed.renames.length} joints now have their parts’ names`
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, content, placedParts, currentFolder, activeFile?.id])

  // A running program's servo writes drive the mapped joints in real time. This
  // works headless: the simulator runs the Python and `inst.servo_on(pin).angle`
  // emits `SNK SERVO <pin> <deg>` — no board required.
  useTelemetryStream((r) => {
    if (r.kind !== 'servo') return
    const res = servoToJointNative(bindingsRef.current, metaRef.current, r.pin, r.angle)
    if (!res || !robotRef.current) return
    robotRef.current.setJointValue(res.joint, res.native)
    setValues((v) => (v[res.joint] === res.native ? v : { ...v, [res.joint]: res.native }))
    // Flag "live" so the pose editor knows a Capture reads the hardware posture.
    setPoseLive(true)
    if (poseLiveTimer.current) clearTimeout(poseLiveTimer.current)
    poseLiveTimer.current = setTimeout(() => setPoseLive(false), 1200)
  })
  useEffect(() => () => void (poseLiveTimer.current && clearTimeout(poseLiveTimer.current)), [])

  // A dock instrument (the Pose bench) can drive the model directly — no running
  // program needed. It emits pin→angle batches on the in-renderer servo-drive bus;
  // apply each the same way as `SNK SERVO` telemetry so sliders/pose presses move
  // the 3-D model live (the instrument also streams to hardware separately).
  useEffect(
    () =>
      onServoDrive((byPin) => {
        if (!robotRef.current) return
        const updates: Record<string, number> = {}
        for (const [pin, angle] of Object.entries(byPin)) {
          const res = servoToJointNative(bindingsRef.current, metaRef.current, pin, angle)
          if (!res) continue
          robotRef.current.setJointValue(res.joint, res.native)
          updates[res.joint] = res.native
        }
        if (Object.keys(updates).length > 0) setValues((v) => ({ ...v, ...updates }))
      }),
    []
  )

  // Round-trip managed Motion Studio blocks (#413): when the user focuses a local
  // .py carrying Snakie-managed blocks in the full Robot View, read its pose
  // library + servo map back via the Python host and MERGE them into the live
  // state (additive by pose name / pin), persisting so they stick. Seeds once per
  // focused file. A broken/hand-edited block pauses sync + warns via the status
  // bar; no Python skips the round-trip gracefully. The compact mini-viewer never
  // seeds (it's preview-only).
  // The project's exported motion.py (scoped to currentFolder), if open. The full
  // Robot View only mounts for a .urdf active file, so the motion source is a
  // SEPARATE open buffer — this is what the round-trip reads FROM, not activeFile.
  const managedMotionFile = selectManagedMotionFile(openFiles, currentFolder)
  useEffect(() => {
    if (!poseUI || compact) return
    const mf = managedMotionFile
    if (!mf) return
    if (seededManagedRef.current === mf.id) return
    let live = true
    void (async () => {
      try {
        const res = await window.api.plugins.motionRead(mf.content)
        if (!live) return
        if (res.pythonFound === false) {
          setSavingLabel('install Python to sync poses')
          return
        }
        if (!res.ok) {
          suspendedSyncRef.current.add(mf.id)
          window.dispatchEvent(
            new CustomEvent('snakie:status', {
              detail: {
                text: `${mf.name}: ${res.error ?? 'managed block broken'} — pose sync paused`,
                priority: 6
              }
            })
          )
          return
        }
        seededManagedRef.current = mf.id
        suspendedSyncRef.current.delete(mf.id)
        managedSequencesRef.current = res.sequences ?? {}

        const parsedPoses = res.poses ?? {}
        const parsedServos = res.servos ?? []
        let nextPoses: NamedPoseLike[] | null = null
        let nextServos: ServoJointBinding[] | null = null

        if (Object.keys(parsedPoses).length) {
          const byName = new Map(posesRef.current.map((p) => [p.name, p]))
          for (const [name, values] of Object.entries(parsedPoses)) byName.set(name, { name, values })
          nextPoses = [...byName.values()]
          setPoses(nextPoses)
        }
        if (parsedServos.length) {
          const byPin = new Map(bindingsRef.current.map((b) => [normPin(b.pin), b]))
          for (const s of parsedServos) {
            // Mirror buildManagedMotion's conditionality so the round trip is
            // shape-preserving: only materialise servoMin/servoMax when the file
            // actually carries them (else leave them at the mapping default).
            byPin.set(normPin(s.pin), {
              pin: s.pin,
              joint: s.joint,
              jointMin: s.jointMin ?? 0,
              jointMax: s.jointMax ?? 180,
              ...(typeof s.servoMin === 'number' ? { servoMin: s.servoMin } : {}),
              ...(typeof s.servoMax === 'number' ? { servoMax: s.servoMax } : {}),
              ...(s.invert ? { invert: true } : {})
            })
          }
          nextServos = [...byPin.values()]
          setBindings(nextServos)
        }
        if (nextPoses || nextServos) {
          void persist((m) => {
            if (nextPoses) m.poses = nextPoses
            if (nextServos) m.servoJointMap = nextServos
          })
          const bits: string[] = []
          if (nextPoses) bits.push(`${Object.keys(parsedPoses).length} pose${Object.keys(parsedPoses).length > 1 ? 's' : ''}`)
          if (nextServos) bits.push(`${parsedServos.length} servo${parsedServos.length > 1 ? 's' : ''}`)
          setSavingLabel(`synced ${bits.join(' + ')} from ${mf.name}`)
        }
        if (res.warnings?.length) {
          window.dispatchEvent(
            new CustomEvent('snakie:status', { detail: { text: `${mf.name}: ${res.warnings[0]}`, priority: 5 } })
          )
        }
      } catch {
        /* non-fatal — a failed round-trip must never disrupt the Robot View */
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs carry current poses/bindings; seed once per motion file
  }, [poseUI, compact, currentFolder, managedMotionFile?.id])

  const handleAddBinding = (pin: string, joint: string): void => {
    const m = metaRef.current.find((j) => j.name === joint)
    const lim = m ? effectiveLimit(m, overridesRef.current[joint]) : null
    // Default the joint range to its limits (display units) + servo 0..180.
    const binding: ServoJointBinding = {
      pin,
      joint,
      servoMin: 0,
      servoMax: 180,
      jointMin: m && lim ? Math.round(toDisplay(m.type, lim.lower)) : 0,
      jointMax: m && lim ? Math.round(toDisplay(m.type, lim.upper)) : 180
    }
    const next = [...bindings.filter((b) => b.pin !== pin), binding]
    setBindings(next)
    void persist((mm) => {
      mm.servoJointMap = next
    })
  }
  // "+ Servo" — bind the next free pin to the first movable joint, then open its
  // editor (the pose sidebar's add-servo, moved to the build panel — #312).
  const handleNewServo = (): void => {
    if (movableNames.length === 0) return // nothing to drive — no valid binding
    const used = new Set(bindings.map((b) => normPin(b.pin)))
    let pin = 0
    while (used.has(normPin(String(pin)))) pin++
    handleAddBinding(String(pin), movableNames[0])
    handleOpenServo(String(pin))
  }

  const handleUpdateBinding = (pin: string, patch: Partial<ServoJointBinding>): void => {
    const next = bindings.map((b) => (b.pin === pin ? { ...b, ...patch } : b))
    setBindings(next)
    void persist((mm) => {
      mm.servoJointMap = next
    })
  }

  const handleDeleteBinding = (pin: string): void => {
    const next = bindings.filter((b) => b.pin !== pin)
    setBindings(next)
    void persist((mm) => {
      mm.servoJointMap = next
    })
  }

  // Bind a breadboard servo's GPIO to a joint from the URDF editor (#) — the same
  // servoJointMap the Board View writes; '' unbinds. Mirrors the board-side picker.
  /** A bus servo's ID changed: save it on the part, and carry the joint it
   *  drives over to the new ID (whatever was on that ID before lets go). */
  const handleSetBusId = (partId: string, id: number): void => {
    const was = servoList.find((s) => s.id === partId)?.pin ?? null
    const now = busPin(id)
    if (was === now) return
    const parts = placedParts.map((p) => (p.id === partId ? { ...p, busId: id } : p))
    setPlacedParts(parts)
    const next = bindingsRef.current
      .filter((b) => normPin(b.pin) !== now)
      .map((b) => (was && normPin(b.pin) === normPin(was) ? { ...b, pin: now } : b))
    setBindings(next)
    void persist((mm) => {
      if (defRef.current) defRef.current.parts = parts
      mm.servoJointMap = next
    })
  }

  const handleBindServo = (pin: string, joint: string): void => {
    const next = bindServoJoint(bindingsRef.current, pin, joint, jointLimits[joint])
    setBindings(next)
    void persist((mm) => {
      mm.servoJointMap = next
    })
  }

  // ── Motion timeline (#314, epic #309 Phase 4) ──────────────────────────────
  const [timeline, setTimeline] = useState<MotionTimeline>(EMPTY_TIMELINE)
  const [mirrorPairs, setMirrorPairs] = useState<MirrorPair[]>([])
  const [playing, setPlaying] = useState(false)
  const [playhead, setPlayhead] = useState(0)
  const [selectedKey, setSelectedKey] = useState<{ joint: string; t: number } | null>(null)
  const timelineRef = useRef<MotionTimeline>(EMPTY_TIMELINE)
  const playheadRef = useRef(0)
  const lastPlayheadPush = useRef(0)
  const timelineSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingTimelineSave = useRef<(() => Promise<void>) | null>(null)
  const timelineLoadedFolder = useRef<string | null>(null)
  timelineRef.current = timeline

  // ── Animate mode: live mirror, the joint ring, and undo for poses ──────────
  const mirrorPairsRef = useRef<MirrorPair[]>([])
  mirrorPairsRef.current = mirrorPairs
  const [liveMirror, setLiveMirror] = useState(() =>
    loadLiveMirror(typeof window === 'undefined' ? undefined : window.localStorage)
  )
  const [jointsOpen, setJointsOpen] = useState(() => !isPhoneViewport())
  const [ringJoint, setRingJoint] = useState<string | null>(null)
  const ringApiRef = useRef<JointRingHandle | null>(null)
  const mirrorOn = animating && liveMirror && mirrorPairs.length > 0
  const mirrorOnRef = useRef(false)
  mirrorOnRef.current = mirrorOn
  // Joints currently being driven by their mirror partner (shown in the panel).
  const [mirroredNow, setMirroredNow] = useState<Set<string>>(() => new Set())

  // The posture as the 3-D model has it RIGHT NOW (a drag poses the model first
  // and only syncs React state on release).
  const liveAngles = (): Record<string, number> => {
    const r = robotRef.current
    const out: Record<string, number> = { ...valuesRef.current }
    if (!r) return out
    for (const m of metaRef.current) {
      if (m.isMimic) continue
      const a = (r.joints?.[m.name] as { angle?: number } | undefined)?.angle
      if (typeof a === 'number') out[m.name] = a
    }
    // The body is part of the posture once anything uses it (a pin moved it, or
    // a saved pose stores it) — never for a robot that has always stood still.
    const body = readBodyOf(r)
    if (!isHomeBody(body) || hasBody(valuesRef.current) || posesRef.current.some((p) => hasBody(p.values))) {
      Object.assign(out, withBody({}, body, true))
    }
    return out
  }
  // ── PIN: keep one part still and let the body move ────────────────────────
  const [pinLink, setPinLink] = useState<string | null>(null)
  const [pinPicking, setPinPicking] = useState(false)
  const pinPickRef = useRef<(link: string) => boolean>(() => false)
  const pinAnchor = useRef(new THREE.Matrix4())
  const pinScratch = useRef({ m: new THREE.Matrix4(), inv: new THREE.Matrix4(), s: new THREE.Vector3() })
  pinRef.current.link = animating ? pinLink : null
  pinRef.current.reanchor = () => {
    const r = robotRef.current
    const lo = pinRef.current.link ? r?.links[pinRef.current.link] : null
    if (!r || !lo) return
    r.updateMatrixWorld(true)
    if (pinAnchor.current.equals(lo.matrixWorld)) return
    pinAnchor.current.copy(lo.matrixWorld)
    zoomApiRef.current?.setPinMarker(pinRef.current.link) // the ring follows the part
  }
  pinRef.current.hold = () => {
    const pin = pinRef.current
    const r = robotRef.current
    const lo = pin.link ? r?.links[pin.link] : null
    if (pin.paused || !r || !lo) return
    r.updateMatrixWorld(true)
    const a = pinAnchor.current.elements
    const w = lo.matrixWorld.elements
    let off = 0
    for (let i = 0; i < 16; i++) off = Math.max(off, Math.abs(a[i] - w[i]))
    if (off < 1e-9) return // the part is where it was pinned
    // New root = anchor × (part's place within the robot)⁻¹
    const { m, inv, s } = pinScratch.current
    m.copy(pinAnchor.current).multiply(inv.copy(lo.matrixWorld).invert()).multiply(r.matrix)
    m.decompose(r.position, r.quaternion, s)
    r.quaternion.normalize()
    r.updateMatrixWorld(true)
  }
  const setPin = (link: string | null): void => {
    setPinLink(link)
    setPinPicking(false)
    pinRef.current.link = animatingRef.current ? link : null
    pinRef.current.reanchor()
    zoomApiRef.current?.setPinMarker(link)
    setNextStep(null)
    if (link) setSavingLabel(`pinned ${friendlyJointName(link)}`)
  }
  pinPickRef.current = (link) => {
    if (!pinPicking) return false
    setPin(link)
    return true
  }
  const handleTogglePin = (): void => {
    if (pinLink || pinPicking) {
      setPin(null)
      return
    }
    setPinPicking(true)
    setNextStep({
      title: 'Pick the part to keep still',
      body: 'A foot, for example. It stays planted while you pose the rest, so the body moves over it.',
      actions: [{ label: 'Cancel', onPress: () => setPin(null) }]
    })
  }
  // A pin only makes sense while posing. Leaving Animate also stands the robot
  // back at its origin, so the model is never edited from a shifted body; coming
  // back restores the posture's body.
  useEffect(() => {
    const r = robotRef.current
    if (!r) return
    if (animating) {
      applyBodyTo(r, valuesRef.current)
      pinRef.current.reanchor()
      zoomApiRef.current?.setPinMarker(pinLink)
    } else {
      applyBodyTo(r, withBody({}, HOME_BODY))
      zoomApiRef.current?.setPinMarker(null)
      if (pinPicking) setPinPicking(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animating])
  // A pin on a part that no longer exists (the model was edited) lets go.
  useEffect(() => {
    if (pinLink && !assembly.some((a) => a.link === pinLink)) setPin(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assembly])
  // Left ↔ right in the robot's own frame, measured from a mirrored joint pair
  // (so a robot modelled facing any way still mirrors its body correctly).
  const lateralAxis = (): [number, number, number] | undefined => {
    const r = robotRef.current
    if (!r) return undefined
    r.updateMatrixWorld(true)
    const pa = new THREE.Vector3()
    const pb = new THREE.Vector3()
    for (const pair of mirrorPairsRef.current) {
      const ja = r.joints?.[pair.a]
      const jb = r.joints?.[pair.b]
      if (!ja || !jb) continue
      r.worldToLocal(ja.getWorldPosition(pa))
      r.worldToLocal(jb.getWorldPosition(pb))
      pa.sub(pb)
      if (pa.length() > 1e-4) return [pa.x, pa.y, pa.z]
    }
    return undefined
  }

  // LIVE MIRROR: after `changed` joints moved on the model, move their partners
  // to match. Returns what it set (native units) so callers can sync state.
  mirrorLiveRef.current = (changed) => {
    const r = robotRef.current
    if (!mirrorOnRef.current || !r) return {}
    const travel: Record<string, Travel> = {}
    for (const m of metaRef.current) travel[m.name] = effectiveLimit(m, overridesRef.current[m.name])
    const vals: Record<string, number> = {}
    for (const n of changed) {
      const a = (r.joints?.[n] as { angle?: number } | undefined)?.angle
      if (typeof a === 'number') vals[n] = a
    }
    const patch = mirrorPatch(vals, changed, mirrorPairsRef.current, travel)
    for (const [n, v] of Object.entries(patch)) r.setJointValue(n, v)
    const names = Object.keys(patch)
    setMirroredNow((prev) =>
      prev.size === names.length && names.every((n) => prev.has(n)) ? prev : new Set(names)
    )
    return patch
  }

  // UNDO FOR POSES. Model edits already undo (the URDF history above); a pose is
  // live joint values, not a file edit, so it gets its own stack. A gesture
  // (drag a part, turn a ring, drag a slider, Rest) calls `begin` before and
  // `commit` after. `begin` also folds in anything that moved the robot in
  // between — recalling a pose, scrubbing the timeline — as its own step.
  const poseHistRef = useRef<History<Record<string, number>>>(historyInit({}))
  const [, bumpPoseHist] = useReducer((n: number) => n + 1, 0)
  const poseBegin = (): void => {
    const now = liveAngles()
    const h = poseHistRef.current
    if (Object.keys(h.present).length === 0) poseHistRef.current = historyInit(now)
    else if (posturesDiffer(h.present, now)) poseHistRef.current = historyPush(h, now, 100)
  }
  const poseCommit = (): void => {
    const now = liveAngles()
    setValues(now)
    const h = poseHistRef.current
    if (Object.keys(h.present).length === 0) poseHistRef.current = historyInit(now)
    else if (posturesDiffer(h.present, now)) {
      poseHistRef.current = historyPush(h, now, 100)
      setActivePose(null) // moved off the saved pose
    }
    bumpPoseHist()
  }
  poseGestureRef.current = { begin: poseBegin, commit: poseCommit }
  const applyPosture = (p: Record<string, number>): void => {
    applyToRobot(p)
    setValues((v) => ({ ...v, ...p }))
    setMirroredNow(new Set())
  }
  const undoPose = (): void => {
    poseBegin()
    if (!histCanUndo(poseHistRef.current)) return
    poseHistRef.current = historyUndo(poseHistRef.current)
    applyPosture(poseHistRef.current.present)
    bumpPoseHist()
  }
  const redoPose = (): void => {
    if (!histCanRedo(poseHistRef.current)) return
    poseHistRef.current = historyRedo(poseHistRef.current)
    applyPosture(poseHistRef.current.present)
    bumpPoseHist()
  }
  // While animating, ⌘Z walks back the POSE (the model can't be edited there).
  if (animating) undoRedoRef.current = { undo: undoPose, redo: redoPose }
  // A different file is a different robot: its poses don't undo into this one.
  useEffect(() => {
    poseHistRef.current = historyInit({})
    setMirroredNow(new Set())
    bumpPoseHist()
  }, [activeFile?.id])

  const handleAnimateReset = (): void => {
    poseBegin()
    handleResetPose()
    poseCommit()
  }
  // SAVE POSE in one press: no dialog, no name to type first. It is named
  // "Pose N" and renamed in place on the shelf.
  const savePoses = (next: NamedPoseLike[], label?: string): void => {
    setPoses(next)
    void persist((m) => {
      m.poses = next
    }).then(() => {
      if (label) setSavingLabel((l) => (l === 'saved ✓' ? label : l))
    })
  }
  // A whole-robot pose: every joint, plus where the body is once that matters.
  const captureLivePose = (): Record<string, number> => {
    const live = liveAngles()
    const body = bodyOf(live)
    const joints = capturePoseValues(metaRef.current, live)
    return body ? withBody(joints, body) : joints
  }
  const handleQuickSavePose = (): string => {
    const name = nextPoseName(posesRef.current.map((p) => p.name))
    const next = [...posesRef.current, { name, values: captureLivePose() }]
    posesRef.current = next // so a block added in the same press can find it
    savePoses(next, `saved “${name}”`)
    setActivePose(name)
    return name
  }
  const quickSaveRef = useRef(handleQuickSavePose)
  quickSaveRef.current = handleQuickSavePose
  // ── Pose shelf ───────────────────────────────────────────────────────────
  const shelfPose = (name: string): NamedPoseLike | undefined => posesRef.current.find((p) => p.name === name)
  const handleShelfApply = (name: string): void => {
    const p = shelfPose(name)
    if (!p) return
    poseBegin() // so ⌘Z returns to the posture before the pose was applied
    handleRecallPose(p)
    setActivePose(name)
    setMirroredNow(new Set())
  }
  // Insert `added` right after `after`, so a copy sits beside its original.
  const insertAfter = (after: string, added: NamedPoseLike): NamedPoseLike[] => {
    const list = posesRef.current
    const i = list.findIndex((p) => p.name === after)
    return i < 0 ? [...list, added] : [...list.slice(0, i + 1), added, ...list.slice(i + 1)]
  }
  const handleShelfMirror = (name: string): void => {
    const p = shelfPose(name)
    if (!p) return
    // Travel in the pose's own units (degrees / millimetres).
    const travel: Record<string, Travel> = {}
    for (const m of metaRef.current) {
      const lim = effectiveLimit(m, overridesRef.current[m.name])
      travel[m.name] = { lower: toDisplay(m.type, lim.lower), upper: toDisplay(m.type, lim.upper) }
    }
    const names = posesRef.current.map((x) => x.name)
    const added = {
      name: mirroredPoseName(name, names),
      values: mirrorBodyValues(mirrorPoseValues(p.values, mirrorPairsRef.current, travel), lateralAxis())
    }
    savePoses(insertAfter(name, added), `saved “${added.name}”`)
  }
  const handleShelfDuplicate = (name: string): void => {
    const p = shelfPose(name)
    if (!p) return
    const added = { name: uniquePoseName(name, posesRef.current.map((x) => x.name)), values: { ...p.values } }
    savePoses(insertAfter(name, added), `saved “${added.name}”`)
  }
  const handleShelfUpdate = (name: string): void => {
    if (!shelfPose(name)) return
    const values = captureLivePose()
    savePoses(
      posesRef.current.map((p) => (p.name === name ? { name, values } : p)),
      `updated “${name}”`
    )
    setActivePose(name)
  }
  // THUMBNAILS: one small render per pose, redrawn only when the pose's content
  // changes. Kept in memory (not in robot.yml) — they are a view of the pose.
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const thumbKeysRef = useRef<Record<string, string>>({})
  useEffect(() => {
    if (!animating) return
    const stale = poses.filter((p) => thumbKeysRef.current[p.name] !== poseKey(p))
    const gone = Object.keys(thumbKeysRef.current).filter((n) => !poses.some((p) => p.name === n))
    if (!stale.length && !gone.length) return
    // After the frame that follows a load / mode switch, so the camera has framed.
    const id = window.setTimeout(() => {
      const api = zoomApiRef.current
      if (!api) return
      const drawn: Record<string, string> = {}
      for (const p of stale) {
        const native = poseTargetNative(metaRef.current, liveAngles(), p.values, overridesRef.current)
        const url = api.snapshotPose(native)
        if (!url) continue
        drawn[p.name] = url
        thumbKeysRef.current[p.name] = poseKey(p)
      }
      for (const n of gone) delete thumbKeysRef.current[n]
      setThumbs((t) => {
        const next = { ...t, ...drawn }
        for (const n of gone) delete next[n]
        return next
      })
    }, 250)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poses, animating, jointMeta])
  // S = Save pose, while animating and not typing somewhere.
  useEffect(() => {
    if (!animating) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 's' || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if (document.querySelector('.rrender__scrim')) return // Render movie is open
      const el = document.activeElement as HTMLElement | null
      if (
        el &&
        ((el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable ||
          el.closest('.monaco-editor'))
      )
        return
      e.preventDefault()
      quickSaveRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [animating])
  // The joint that turns a part: the nearest turnable joint at or above its link.
  const turnJointForLink = (link: string): string | null => {
    const byChild = new Map(readAllJoints(contentRef.current).map((j) => [j.child, j]))
    const seen = new Set<string>()
    let cur: string | undefined = link
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const j = byChild.get(cur)
      if (!j) return null
      const m = metaRef.current.find((x) => x.name === j.name)
      if (m && !m.isMimic && (m.type === 'revolute' || m.type === 'continuous')) return j.name
      cur = j.parent
    }
    return null
  }
  const turnJointForLinkRef = useRef(turnJointForLink)
  turnJointForLinkRef.current = turnJointForLink

  const movableNames = jointMeta.filter((m) => !m.isMimic).map((m) => m.name)
  // Poses that actually apply to the DISPLAYED robot — at least one of their joints
  // exists here. Guards the compact dropdown against a robot.yml whose poses belong to
  // a different model (e.g. RobotDockPanel's empty-robot fallback), where recall is a no-op
  // and the list is confusing (#409). Empty ⇒ no dropdown.
  const dockPoses = compact
    ? poses.filter((p) => movableNames.some((n) => typeof p.values[n] === 'number'))
    : []

  // Drive the robot from a DISPLAY-unit pose IMPERATIVELY (mimics auto-follow), the
  // shared inner loop of every motion source — timeline, sequence, and puppet
  // control (#416). `commitState` also pushes the sliders (scrub/stop/drag; never
  // per playback frame). Each joint is clamped to its effective limit.
  const applyDisplayPose = (display: Record<string, number>, commitState = false): void => {
    const r = robotRef.current
    if (!r) return
    const patch: Record<string, number> = {}
    for (const m of metaRef.current) {
      if (m.isMimic) continue
      const disp = display[m.name]
      if (typeof disp !== 'number') continue
      const lim = effectiveLimit(m, overridesRef.current[m.name])
      const native = clamp(toNative(m.type, disp), lim.lower, lim.upper)
      r.setJointValue(m.name, native)
      patch[m.name] = native
    }
    if (animatingRef.current && hasBody(display)) {
      applyBodyTo(r, display)
      for (const k of BODY_KEYS) if (typeof display[k] === 'number') patch[k] = display[k]
    }
    pinRef.current.reanchor()
    if (commitState) setValues((v) => ({ ...v, ...patch }))
  }

  // Apply a sampled timeline frame (`commitState` on scrub/stop only).
  const applyTimelineAt = (t: number, commitState = false): void => {
    applyDisplayPose(sampleTimeline(timelineRef.current, t), commitState)
  }

  // Motion Studio stability strip (#559, epic #535 §3): sample the timeline at N
  // points and classify each pose's static stability, for a green/amber/red
  // heat-strip beside the tracks. Poses the robot to each sample WITHOUT React
  // churn (applyDisplayPose commit=false) and restores the live pose after.
  // Recomputes only when the timeline / contacts / masses change — never per
  // frame. Empty when nothing is weighed (no meaningful stability).
  const [stabilityStrip, setStabilityStrip] = useState<StabilityState[]>([])
  useEffect(() => {
    const r = robotRef.current
    const tl = timelineRef.current
    if (!r || tl.tracks.length === 0 || tl.duration <= 0) {
      setStabilityStrip([])
      return
    }
    const links = parseAssembly(contentRef.current).map((i) => i.link)
    const masses = readLinkMasses(contentRef.current, links)
    if (Object.keys(masses).length === 0) {
      setStabilityStrip([])
      return
    }
    const contactsNow = contactsRef.current
    const matOf = (l: string): THREE.Matrix4 | null => r.links[l]?.matrixWorld ?? null
    const N = 48
    const states: StabilityState[] = []
    for (let i = 0; i < N; i++) {
      applyDisplayPose(sampleTimeline(tl, tl.duration * (i / (N - 1))), false)
      r.updateMatrixWorld(true)
      const balance = poseBalance(matOf, masses, contactsNow)
      states.push(balance ? balance.stability.state : 'none')
    }
    // Restore the live pose (native joint values) the sampling perturbed.
    for (const m of metaRef.current) {
      if (m.isMimic) continue
      const v = valuesRef.current[m.name]
      if (typeof v === 'number') r.setJointValue(m.name, v)
    }
    r.updateMatrixWorld(true)
    setStabilityStrip(states)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeline, contacts, content])

  // Playback: a rAF loop drives setJointValue every frame; the scrubber/playhead
  // React state is throttled to ~20 Hz so it never causes a per-frame re-render.
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const start = performance.now() - playheadRef.current * 1000
    const tick = (): void => {
      const tl = timelineRef.current
      const elapsed = (performance.now() - start) / 1000
      let t: number
      if (tl.loop) {
        t = tl.duration > 0 ? elapsed % tl.duration : 0
      } else {
        t = Math.min(elapsed, tl.duration)
        if (elapsed >= tl.duration) {
          applyTimelineAt(t, true)
          playheadRef.current = t
          setPlayhead(t)
          setPlaying(false)
          return
        }
      }
      applyTimelineAt(t)
      playheadRef.current = t
      const now = performance.now()
      if (now - lastPlayheadPush.current > 50) {
        lastPlayheadPush.current = now
        setPlayhead(t)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs carry the rest
  }, [playing])

  // Persist the motion state (keyframe timeline + pose sequence, #314/#415) with a
  // SINGLE debounced, folder-snapshotting save. Both editors sit together at the
  // bottom of the pose tool, so routing them through one saver (reading the latest
  // refs) means a sequence edit can never clobber a concurrent timeline edit, or
  // vice-versa. A field is written only once its own load-seed has run for this
  // folder, so an early edit can't wipe a not-yet-loaded disk value; loading a
  // FRESH def keeps a fast folder switch from writing into another project. defRef
  // is kept in sync so a later persist() (poses/servos) never reverts motion.
  const scheduleMotionSave = (): void => {
    const folder = currentFolder || undefined
    const folderKey = currentFolder || ''
    pendingTimelineSave.current = async (): Promise<void> => {
      pendingTimelineSave.current = null
      try {
        const def = await window.api.robot.load(folder)
        def.robot = { ...(def.robot ?? {}) }
        if (timelineLoadedFolder.current === folderKey) def.robot.timeline = timelineRef.current
        if (seqLoadedFolder.current === folderKey)
          def.robot.sequences = sequenceRef.current.steps.length ? [sequenceRef.current] : []
        await window.api.robot.save(folder, def)
      } catch {
        // best-effort — a motion save failing is non-fatal
      }
    }
    if (timelineSaveTimer.current) clearTimeout(timelineSaveTimer.current)
    timelineSaveTimer.current = setTimeout(() => void pendingTimelineSave.current?.(), 400)
  }

  const commitTimeline = (next: MotionTimeline): void => {
    timelineRef.current = next
    setTimeline(next)
    if (defRef.current) defRef.current.robot = { ...(defRef.current.robot ?? {}), timeline: next }
    scheduleMotionSave()
  }

  // The project's files are about to be replaced: finish any save on its way, so
  // it isn't written over the new ones.
  useEffect(
    () =>
      onSettleProject(async () => {
        if (timelineSaveTimer.current) clearTimeout(timelineSaveTimer.current)
        await pendingTimelineSave.current?.()
        await savingRef.current
      }),
    []
  )

  // Flush a pending motion save on unmount so the last edit isn't lost (and the
  // timer can't fire after unmount). Runs once.
  useEffect(
    () => () => {
      if (timelineSaveTimer.current) clearTimeout(timelineSaveTimer.current)
      void pendingTimelineSave.current?.()
    },
    []
  )

  const seek = (t: number): void => {
    setPlaying(false)
    const cl = Math.max(0, Math.min(timelineRef.current.duration, t))
    playheadRef.current = cl
    setPlayhead(cl)
    applyTimelineAt(cl, true)
  }

  const handlePlayPause = (): void => {
    setPlaying((p) => {
      if (p) {
        applyTimelineAt(playheadRef.current, true) // pausing → sync the sliders to the pose
        return false
      }
      setSeqPlaying(false) // keyframe + sequence playback are mutually exclusive
      // Starting: rewind a FINISHED one-shot clip so it replays from the top.
      const tl = timelineRef.current
      if (!tl.loop && playheadRef.current >= tl.duration) {
        playheadRef.current = 0
        setPlayhead(0)
      }
      return true
    })
  }

  // ── Pose-step sequences (#415) ─────────────────────────────────────────────
  const [sequence, setSequence] = useState<MotionSequence>(EMPTY_SEQUENCE)
  const [seqPlaying, setSeqPlaying] = useState(false)
  const [seqPlayhead, setSeqPlayhead] = useState(0)
  const [seqLive, setSeqLive] = useState(false)
  const sequenceRef = useRef<MotionSequence>(EMPTY_SEQUENCE)
  const seqPlayheadRef = useRef(0)
  const lastSeqPush = useRef(0)
  const lastLiveSend = useRef(0)
  const seqLoadedFolder = useRef<string | null>(null)
  const seqLiveRef = useRef(false)
  sequenceRef.current = sequence
  seqLiveRef.current = seqLive
  // Pose name → its saved DISPLAY values, for the sampler (kept fresh for rAF).
  const posesByNameRef = useRef<Record<string, Record<string, number>>>({})
  posesByNameRef.current = Object.fromEntries(poses.map((p) => [p.name, p.values]))
  // WALK ON THE SPOT: a looping timeline whose poses carry the body forward
  // (posed with a foot pinned) plays with that travel taken out, so it loops
  // cleanly instead of drifting off and snapping back (robot-body.ts).
  const [onSpot, setOnSpot] = useState(() => {
    try {
      return window.localStorage.getItem('snakie:walkOnSpot') !== '0'
    } catch {
      return true
    }
  })
  const seqMovesBody = useMemo(
    () =>
      sequence.loop &&
      timelineMovesBody(
        sequence.steps.map((st) => st.pose),
        Object.fromEntries(poses.map((p) => [p.name, p.values]))
      ),
    [sequence, poses]
  )
  // What the timeline plays: the saved poses, on the spot when that applies.
  const seqPosesRef = useRef<Record<string, Record<string, number>>>({})
  seqPosesRef.current = useMemo(() => {
    const byName = Object.fromEntries(poses.map((p) => [p.name, p.values]))
    return onSpot && seqMovesBody ? posesOnTheSpot(sequence.steps.map((st) => st.pose), byName) : byName
  }, [sequence, poses, onSpot, seqMovesBody])

  // ── Puppet controls (#416) ────────────────────────────────────────────────
  const [controls, setControls] = useState<PuppetControl[]>([])
  const controlsRef = useRef<PuppetControl[]>([])
  controlsRef.current = controls
  const [controlVals, setControlVals] = useState<Record<string, number>>({}) // id → t (0..1)
  const controlIdSeq = useRef(0) // in-session counter for collision-free control ids
  // Board streaming for puppet controls is EXPLICITLY armed (like the sequencer's
  // Live), so dragging a slider previews on the model without surprising the
  // hardware until the user opts in.
  const [controlsLive, setControlsLive] = useState(false)
  const controlsLiveRef = useRef(false)
  controlsLiveRef.current = controlsLive
  // Trailing-edge flush for streamServos so the final drag position always lands.
  const pendingServoSend = useRef<string | null>(null)
  const servoFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const deviceStatus = useDeviceStatus()
  const canSeqLive = deviceStatus.state === 'connected' && bindings.length > 0
  // Degrade gracefully: if the board disconnects (or its bindings vanish) while Live
  // is on, drop back to preview-only rather than streaming into the void.
  useEffect(() => {
    if (!canSeqLive && seqLive) setSeqLive(false)
    if (!canSeqLive && controlsLive) setControlsLive(false)
  }, [canSeqLive, seqLive, controlsLive])
  // Stop the trailing-flush timer firing after unmount.
  useEffect(() => () => void (servoFlushTimer.current && clearTimeout(servoFlushTimer.current)), [])

  // Stream a DISPLAY-unit pose's servo angles to a connected board over the reverse
  // SNKCMD control channel (#415/#416): one "SNKCMD servos <pin>:<deg> …" line — a
  // program running `inst.control` (its `servos` handler) mirrors it onto the
  // physical servos. Throttled (~25 Hz) + best-effort — a disconnect / write error
  // is swallowed so preview never breaks. Shared by the sequence Live preview and
  // the puppet-control drag.
  const streamServos = (display: Record<string, number>): void => {
    const byPin: Record<string, number> = {}
    for (const b of bindingsRef.current) {
      const disp = display[b.joint]
      if (typeof disp === 'number') byPin[b.pin] = jointToServo(b, disp)
    }
    const payload = buildServosPayload(byPin)
    if (!payload) return
    const send = (p: string): void => void window.api.device.sendControl('servos', p).catch(() => undefined)
    const now = performance.now()
    if (now - lastLiveSend.current >= 40) {
      // Leading edge — send now, cancel any queued trailing flush (it's superseded).
      lastLiveSend.current = now
      if (servoFlushTimer.current) {
        clearTimeout(servoFlushTimer.current)
        servoFlushTimer.current = null
      }
      send(payload)
    } else {
      // Throttled — remember the LATEST and schedule a trailing flush so the final
      // slider position (on drag-release) always lands on the board, never one stale.
      pendingServoSend.current = payload
      if (!servoFlushTimer.current) {
        servoFlushTimer.current = setTimeout(() => {
          servoFlushTimer.current = null
          if (pendingServoSend.current) {
            lastLiveSend.current = performance.now()
            send(pendingServoSend.current)
            pendingServoSend.current = null
          }
        }, 40)
      }
    }
  }
  // Ref so the scene effect (stable deps) can stream the latest bindings/board.
  const streamServosRef = useRef(streamServos)
  streamServosRef.current = streamServos

  // Apply a sampled sequence frame (mirrors auto-follow); `commitState` syncs the
  // sliders (scrub/pause only). Streams to the board when Live.
  const applySequenceAt = (t: number, commitState = false): void => {
    const sampled = samplePoseSequence(sequenceRef.current, seqPosesRef.current, t)
    applyDisplayPose(sampled, commitState)
    if (seqLiveRef.current && robotRef.current) streamServos(sampled)
  }

  // rAF playback loop (mirrors the timeline's at :1410) — drives setJointValue each
  // frame; the scrubber state is throttled to ~20 Hz so it never re-renders per frame.
  useEffect(() => {
    if (!seqPlaying) return
    let raf = 0
    const start = performance.now() - seqPlayheadRef.current * 1000
    const tick = (): void => {
      const seq = sequenceRef.current
      const total = sequenceDuration(seq)
      const elapsed = (performance.now() - start) / 1000
      let t: number
      if (seq.loop) {
        t = total > 0 ? elapsed % total : 0
      } else {
        t = Math.min(elapsed, total)
        if (elapsed >= total) {
          applySequenceAt(t, true)
          seqPlayheadRef.current = t
          setSeqPlayhead(t)
          setSeqPlaying(false)
          return
        }
      }
      applySequenceAt(t)
      seqPlayheadRef.current = t
      const now = performance.now()
      if (now - lastSeqPush.current > 50) {
        lastSeqPush.current = now
        setSeqPlayhead(t)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs carry the rest
  }, [seqPlaying])

  // Update the sequence + persist via the shared motion saver (which also carries
  // the timeline, so the two can't clobber each other). defRef is kept in sync so a
  // later persist() (poses/servos) never reverts the sequence.
  const commitSequence = (next: MotionSequence): void => {
    sequenceRef.current = next
    setSequence(next)
    if (defRef.current)
      defRef.current.robot = { ...(defRef.current.robot ?? {}), sequences: next.steps.length ? [next] : [] }
    scheduleMotionSave()
  }

  const seqSeek = (t: number): void => {
    setSeqPlaying(false)
    const cl = Math.max(0, Math.min(sequenceDuration(sequenceRef.current), t))
    seqPlayheadRef.current = cl
    setSeqPlayhead(cl)
    applySequenceAt(cl, true)
  }
  const handleSeqPlayPause = (): void => {
    setSeqPlaying((p) => {
      if (p) {
        applySequenceAt(seqPlayheadRef.current, true)
        return false
      }
      setPlaying(false) // sequence + keyframe playback are mutually exclusive (both drive setJointValue)
      const seq = sequenceRef.current
      if (!seq.loop && seqPlayheadRef.current >= sequenceDuration(seq)) {
        seqPlayheadRef.current = 0
        setSeqPlayhead(0)
      }
      return true
    })
  }
  // ── The pose timeline (blocks + gaps over the same MotionSequence) ───────
  const [tlSelected, setTlSelected] = useState<number | null>(null)
  const tlSelectedRef = useRef<number | null>(null)
  tlSelectedRef.current = tlSelected
  const [onion, setOnion] = useState(false)
  // Go to a block: the robot takes its pose and the playhead lands on it.
  const handleSelectBlock = (index: number): void => {
    const seq = sequenceRef.current
    if (index < 0 || index >= seq.steps.length) return
    setTlSelected(index)
    seqSeek(blockTimes(seq).starts[index])
    setActivePose(posesByNameRef.current[seq.steps[index].pose] ? seq.steps[index].pose : null)
  }
  // Where a new block goes: after the selected one, else at the end.
  const insertionPoint = (): number => {
    const seq = sequenceRef.current
    const sel = tlSelectedRef.current
    if (sel != null && sel < seq.steps.length) return sel
    return seq.steps.length - 1 // nothing selected: add at the end
  }
  const handleAddBlock = (pose: string): void => {
    setSeqPlaying(false)
    const after = insertionPoint()
    const next = insertBlock(sequenceRef.current, pose, after)
    commitSequence(next)
    setTlSelected(after + 1)
    const at = blockTimes(next).starts[after + 1] ?? 0
    seqPlayheadRef.current = at
    setSeqPlayhead(at)
  }
  // ADD POSE: the pose the robot is in now. If that is a saved pose, use it;
  // otherwise save it first (as "Pose N"), so adding is always one press.
  const activePoseRef = useRef<string | null>(null)
  activePoseRef.current = activePose
  const handleAddCurrentBlock = (): void => {
    const cur = activePoseRef.current
    handleAddBlock(cur && posesRef.current.some((p) => p.name === cur) ? cur : handleQuickSavePose())
  }
  const handleRemoveBlock = (index: number): void => {
    const next = removeBlock(sequenceRef.current, index)
    commitSequence(next)
    setTlSelected(next.steps.length ? Math.min(index, next.steps.length - 1) : null)
  }
  const handleMoveBlock = (from: number, to: number): void => {
    const next = moveBlock(sequenceRef.current, from, to)
    if (next === sequenceRef.current) return
    commitSequence(next)
    setTlSelected(Math.max(0, Math.min(next.steps.length - 1, to)))
  }
  // MAKE WALK CYCLE: follow the blocks with their mirror image. Each pose's
  // mirror is reused when one already exists (or the pose is symmetric), and
  // saved as a new pose otherwise.
  const handleWalkCycle = (): void => {
    const seq = sequenceRef.current
    if (!seq.steps.length || !mirrorPairsRef.current.length) return
    const travel: Record<string, Travel> = {}
    for (const m of metaRef.current) {
      const lim = effectiveLimit(m, overridesRef.current[m.name])
      travel[m.name] = { lower: toDisplay(m.type, lim.lower), upper: toDisplay(m.type, lim.upper) }
    }
    let list = posesRef.current
    const mirrorOf: Record<string, string> = {}
    // How far the body travels over these blocks (posed with a foot pinned).
    const bodies = seq.steps
      .map((st) => list.find((x) => x.name === st.pose))
      .map((p) => (p ? bodyOf(p.values) : null))
      .filter((b): b is BodyPose => !!b)
    const stride: [number, number] | null =
      bodies.length > 1
        ? [bodies[bodies.length - 1].x - bodies[0].x, bodies[bodies.length - 1].y - bodies[0].y]
        : null
    for (const name of new Set(seq.steps.map((st) => st.pose))) {
      const p = list.find((x) => x.name === name)
      if (!p) continue
      let values = mirrorBodyValues(mirrorPoseValues(p.values, mirrorPairsRef.current, travel), lateralAxis())
      // The second half carries on from where the first half's body got to.
      const mb = bodyOf(values)
      if (mb && stride) values = withBody(values, { ...mb, x: mb.x + stride[0], y: mb.y + stride[1] })
      const twin = list.find((x) => !posturesDiffer(x.values, values, 0.011))
      if (twin) {
        mirrorOf[name] = twin.name
        continue
      }
      const added = { name: mirroredPoseName(name, list.map((x) => x.name)), values }
      const i = list.findIndex((x) => x.name === name)
      list = [...list.slice(0, i + 1), added, ...list.slice(i + 1)]
      mirrorOf[name] = added.name
    }
    if (list !== posesRef.current) {
      posesRef.current = list
      savePoses(list)
    }
    commitSequence(makeWalkCycle(seq, (n) => mirrorOf[n]))
    setSavingLabel('walk cycle made')
  }
  // Keyframes → pose blocks: the joint tracks stay as they are; the timeline
  // gets one block per keyed moment.
  const handleKeyframesToBlocks = (): void => {
    const { poses: added, sequence: seq } = keyframesToBlocks(
      timelineRef.current,
      posesRef.current.map((p) => p.name)
    )
    if (!seq.steps.length) return
    const list = [...posesRef.current, ...added]
    posesRef.current = list
    savePoses(list)
    commitSequence({ ...sequenceRef.current, loop: seq.loop, steps: seq.steps })
    setTlSelected(0)
  }
  // ── Render movie ─────────────────────────────────────────────────────────
  // What gets rendered: the timeline when it has a movement on it, else a
  // joint-track clip. `null` = the panel is closed.
  const [renderClip, setRenderClip] = useState<{ source: 'timeline' | 'tracks'; label: string; seconds: number; loop: boolean } | null>(null)
  const openRenderMovie = (): void => {
    const seq = sequenceRef.current
    const tl = timelineRef.current
    const known = seq.steps.filter((st) => posesByNameRef.current[st.pose])
    if (known.length >= 2 && sequenceDuration(seq) > 0) {
      setSeqPlaying(false)
      setPlaying(false)
      setNextStep(null)
      setRenderClip({ source: 'timeline', label: seq.name && seq.name !== 'sequence' ? seq.name : 'Timeline', seconds: sequenceDuration(seq), loop: seq.loop })
    } else if (tl.tracks.some((t) => t.keys.length > 1) && tl.duration > 0) {
      setSeqPlaying(false)
      setPlaying(false)
      setNextStep(null)
      setRenderClip({ source: 'tracks', label: 'Joint tracks', seconds: tl.duration, loop: tl.loop })
    } else {
      setNextStep({
        title: 'Make a movement to render',
        body: 'A movie needs the robot to move. Pose the robot and press Add pose, then pose it differently and press Add pose again. Then Render movie turns that into a video.',
        actions: [{ label: 'Add this pose', primary: true, onPress: () => (setNextStep(null), handleAddCurrentBlock()) }]
      })
    }
  }
  const runRender = async (job: Omit<RenderJob, 'poseAt'>): Promise<RenderResult> => {
    const api = zoomApiRef.current
    const clip = renderClip
    if (!api || !clip) return { blob: null, error: 'no-robot' }
    const live = liveAngles()
    const seq = sequenceRef.current
    const tl = timelineRef.current
    const byName = seqPosesRef.current
    const poseAt = (frame: number): Record<string, number> => {
      const t = frameClipTime(frame, job.plan.fps, clip.seconds, clip.loop)
      const display = clip.source === 'timeline' ? samplePoseSequence(seq, byName, t) : sampleTimeline(tl, t)
      return poseTargetNative(metaRef.current, live, display, overridesRef.current)
    }
    return api.renderMovie({ ...job, poseAt })
  }

  // ONION SKIN: faint copies of the poses before and after the selected block.
  useEffect(() => {
    const api = zoomApiRef.current
    if (!api) return
    const steps = sequence.steps
    const sel = tlSelected
    if (!animating || !onion || seqPlaying || sel == null || sel >= steps.length || steps.length < 2) {
      api.setGhosts([])
      return
    }
    const byName = seqPosesRef.current
    const ghost = (i: number, tone: 'before' | 'after'): { native: Record<string, number>; tone: 'before' | 'after' }[] => {
      const v = i >= 0 && i < steps.length && i !== sel ? byName[steps[i].pose] : undefined
      if (!v || steps[i].pose === steps[sel].pose) return []
      return [{ native: poseTargetNative(metaRef.current, liveAngles(), v, overridesRef.current), tone }]
    }
    const n = steps.length
    const before = sequence.loop ? (sel - 1 + n) % n : sel - 1
    const after = sequence.loop ? (sel + 1) % n : sel + 1
    api.setGhosts([...ghost(before, 'before'), ...(after !== before ? ghost(after, 'after') : [])])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animating, onion, seqPlaying, tlSelected, sequence, poses, jointMeta, onSpot])
  // Timeline keys, while animating and not typing: Space plays, ← → step
  // between blocks, K adds the current pose, Delete removes the selected block.
  const tlKeysRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  tlKeysRef.current = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (document.querySelector('.rrender__scrim')) return // Render movie is open
    const el = document.activeElement as HTMLElement | null
    if (
      el &&
      (el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.isContentEditable ||
        el.closest('.monaco-editor'))
    )
      return
    const seq = sequenceRef.current
    const n = seq.steps.length
    const sel = tlSelectedRef.current
    const key = e.key
    if (key === ' ') {
      if (el && el.tagName === 'BUTTON') return // Space presses the focused button
      if (n < 2) return
      e.preventDefault()
      handleSeqPlayPause()
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (!n || el?.getAttribute('role') === 'slider') return
      e.preventDefault()
      const from = sel ?? blockAt(seq, seqPlayheadRef.current)
      handleSelectBlock(Math.max(0, Math.min(n - 1, from + (key === 'ArrowRight' ? 1 : -1))))
    } else if (key.toLowerCase() === 'k' && !e.repeat) {
      e.preventDefault()
      handleAddCurrentBlock()
    } else if ((key === 'Delete' || key === 'Backspace') && sel != null && sel < n) {
      e.preventDefault()
      handleRemoveBlock(sel)
    }
  }
  useEffect(() => {
    if (!animating) return
    const onKey = (e: KeyboardEvent): void => tlKeysRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [animating])

  // Drive a puppet control at slider position `t` (#416): blend its poses, drive
  // the live model, and stream the servos to a connected board — all in real time.
  const handleControlChange = (id: string, t: number): void => {
    setControlVals((v) => ({ ...v, [id]: t }))
    const c = controlsRef.current.find((x) => x.id === id)
    if (!c) return
    setPlaying(false) // a manual drag is exclusive with timeline / sequence playback
    setSeqPlaying(false)
    const display = sampleControl(c, posesByNameRef.current, t)
    applyDisplayPose(display, true)
    if (controlsLiveRef.current) streamServos(display) // only when board streaming is armed
  }
  const handleCreateControl = (name: string, posesSel: string[]): void => {
    if (!name.trim() || posesSel.length < 2) return
    const id = `ctl-${Date.now().toString(36)}-${controlIdSeq.current++}` // unique across reloads
    const next = [...controlsRef.current, { id, name: name.trim(), poses: posesSel }]
    setControls(next)
    void persist((mm) => {
      mm.controls = next
    })
  }
  const handleRenameControl = (id: string, name: string): void => {
    const next = controlsRef.current.map((c) => (c.id === id ? { ...c, name } : c))
    setControls(next)
    void persist((mm) => {
      mm.controls = next
    })
  }
  const handleDeleteControl = (id: string): void => {
    const next = controlsRef.current.filter((c) => c.id !== id)
    setControls(next)
    void persist((mm) => {
      mm.controls = next
    })
  }

  const handleCapture = (): void => {
    // A keyframe for every movable joint at the playhead, from the live pose.
    let next = timelineRef.current
    for (const m of metaRef.current) {
      if (m.isMimic) continue
      next = upsertKey(next, m.name, playheadRef.current, toDisplay(m.type, valuesRef.current[m.name] ?? 0))
    }
    commitTimeline(next)
  }

  const handleImportPose = (pose: NamedPoseLike): void => {
    commitTimeline(dropPose(timelineRef.current, pose.values, playheadRef.current, movableNames))
  }

  const handleMirror = (halfCycle: boolean): void => {
    // Neutral = each joint's mid-limit (display units) so an inverted mirror
    // reflects about the middle, not a hard 0.
    const neutral: Record<string, number> = {}
    for (const m of metaRef.current) {
      const lim = effectiveLimit(m, overridesRef.current[m.name])
      neutral[m.name] = toDisplay(m.type, (lim.lower + lim.upper) / 2)
    }
    commitTimeline(mirrorTracks(timelineRef.current, mirrorPairs, { phase: halfCycle, neutral }))
    void persist((m) => {
      m.mirror = mirrorPairs
    })
  }

  // The current pose library + servo map + sequence as managed-block data (#413/
  // #415), so an export carries a round-trippable source of truth the app reads
  // back. `sequences` is included when the editor has steps (or a hand-authored
  // block was parsed on open); when there's nothing to write we OMIT the field so
  // writeManagedBlocks leaves any existing SNAKIE_SEQUENCES block untouched.
  const buildManagedMotion = (): ManagedMotion => {
    const m: ManagedMotion = {
      poses: Object.fromEntries(posesRef.current.map((p) => [p.name, p.values])),
      servos: bindingsRef.current.map((b) => {
        const s: ManagedServo = { pin: b.pin, joint: b.joint, jointMin: b.jointMin, jointMax: b.jointMax }
        if (typeof b.servoMin === 'number') s.servoMin = b.servoMin
        if (typeof b.servoMax === 'number') s.servoMax = b.servoMax
        if (b.invert) s.invert = true
        return s
      })
    }
    const seq = sequenceRef.current
    const carried = managedSequencesRef.current
    if (seq.steps.length || Object.keys(carried).length) {
      // Preserve any other hand-authored sequences; the editor's sequence wins on its name.
      m.sequences = { ...carried }
      if (seq.steps.length) m.sequences[seq.name || 'sequence'] = poseSequenceToManagedSteps(seq)
    }
    return m
  }

  const handleExport = (): void => {
    const ex = generateMicroPython(timelineRef.current, bindingsRef.current, {
      robotName: info?.name,
      fps: timelineRef.current.fps
    })
    // Reuse an already-open motion.py from THIS project (never a stale tab from
    // another folder) so a re-export rewrites ONLY our managed blocks — the user's
    // own code + the FRAMES runtime survive; else seed a fresh buffer from the
    // generated scaffold. writeManagedBlocks is byte-exact outside the markers.
    const inProject = (f: { source: string; name: string; path: string }): boolean =>
      f.source === 'local' &&
      f.name === 'motion.py' &&
      (f.path === '' || dirname(f.path) === (currentFolder ?? ''))
    const open = openFiles.find(inProject)
    const { text } = writeManagedBlocks(open ? open.content : ex.code, buildManagedMotion())
    if (open) updateContent(open.id, text)
    else openBuffer('motion.py', text)
    setSavingLabel(
      ex.warnings.length ? `exported (${ex.warnings.length} note${ex.warnings.length > 1 ? 's' : ''})` : 'exported motion.py'
    )
  }

  const handleSelectKey = (joint: string, t: number): void => {
    setSelectedKey({ joint, t })
    seek(t)
  }
  const handleMoveKey = (joint: string, fromT: number, toT: number): void => {
    commitTimeline(moveKey(timelineRef.current, joint, fromT, toT))
    setSelectedKey({ joint, t: Math.max(0, Math.min(timelineRef.current.duration, toT)) })
  }
  const handleDeleteKey = (joint: string, t: number): void => {
    commitTimeline(deleteKey(timelineRef.current, joint, t))
    setSelectedKey(null)
  }
  // Duplicate (#332): the selected keyframe → a nudge later, else the whole pose
  // at the playhead → a nudge later (a visible copy the user can then drag).
  const handleDuplicate = (): void => {
    const tl = timelineRef.current
    const dt = Math.max(0.05, tl.duration * 0.1)
    if (selectedKey) {
      // The copy may land in a gap or extend the clip, so its exact time isn't
      // `t+dt` — leave the selection on the source key rather than guess.
      commitTimeline(duplicateKey(tl, selectedKey.joint, selectedKey.t, dt))
    } else {
      commitTimeline(duplicatePose(tl, playheadRef.current, dt, movableNames))
    }
  }
  // Toggle a mirror pair's invert (#332): reflect the value about neutral for an
  // opposite-facing partner. Persist so the next Mirror uses it.
  const handleToggleInvert = (index: number): void => {
    const next = mirrorPairs.map((p, i) => (i === index ? { ...p, invert: !p.invert } : p))
    setMirrorPairs(next)
    void persist((m) => {
      m.mirror = next
    })
  }
  const handleAddKey = (joint: string, t: number): void => {
    const m = metaRef.current.find((x) => x.name === joint)
    if (!m || m.isMimic) return
    commitTimeline(upsertKey(timelineRef.current, joint, t, toDisplay(m.type, valuesRef.current[joint] ?? 0)))
    setSelectedKey({ joint, t })
  }

  // Export a clean, tidy copy of the current URDF into the project's `urdf/`
  // folder (#315). Re-loads unchanged in the viewer; just consistently formatted.
  const canExport = !!docPath && !!content.trim()
  const [sendingToBettercad, setSendingToBettercad] = useState(false)
  const handleExportUrdf = async (): Promise<void> => {
    if (!docPath) return
    const name = robotNameOf(content)
    const path = urdfExportPath(dirname(docPath), name)
    const dir = path.slice(0, path.lastIndexOf('/'))
    try {
      await window.api.fs.mkdir(dir)
    } catch {
      /* already exists — fine */
    }
    try {
      await window.api.fs.writeFile(path, prettyUrdf(content))
      setSavingLabel(`exported → urdf/${name}.urdf`)
    } catch (err) {
      setSavingLabel(`export failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleImportStl = async (): Promise<void> => {
    if (!docPath) return
    setImporting(true)
    try {
      const res = await window.api.robot.importMesh(docPath)
      if (res.cancelled || !res.rel) {
        if (res.error) setSavingLabel(`import failed: ${res.error}`)
        return
      }
      // A 3MF is unpacked by the parts shelf, which a robot file opened on its
      // own does not have.
      if (/\.3mf$/i.test(res.rel)) {
        await window.api.fs.remove(`${dirname(docPath)}/${res.rel}`).catch(() => undefined)
        setSavingLabel('Open this robot in its project to bring in a 3MF, or save the part as an STL')
        return
      }
      // Normalise scale: the URDF world is metres, but STLs are commonly authored
      // in millimetres (they'd load 1000× too big). Measure the mesh and, if its
      // largest dimension is implausibly large for a metre-scale part, scale mm→m.
      // ONE measurement (#742) and ONE threshold: `meshImportScale` owns the
      // mm→m rule the part-drop bridge already uses, so an imported mesh and a
      // dropped library part can't disagree about the same file.
      const scale = meshImportScale({}, await measureMeshFile(`${dirname(docPath)}/${res.rel}`))
      // Add the mesh attached to the base with a movable joint, staggered so it lands
      // beside the base (not on top of it). Select it + reframe so the user can see it.
      const linkBase = res.name?.replace(/\.(stl|dae)$/i, '') ?? 'part'
      const next = addMeshLink(content, {
        meshRel: res.rel,
        linkBase,
        scale,
        parent: effectiveBaseLink ?? undefined,
        loose: true
      })
      refitNextRef.current = true
      // Route through the choke point so the import is ONE undoable step and the
      // history stays in sync (commitUrdf updates the buffer + schedules the save).
      commitUrdf(next.urdf)
      setSelectedLink(next.link)
      setDialogCtx({ kind: 'link', link: next.link })
      if (!buildOpen) setBuildOpen(true)
      setSavingLabel(
        scale !== 1
          ? `added ${next.link} (scaled mm→m) — drag to place, or Add Joint to articulate`
          : `added ${next.link} — drag to place, or Add Joint to articulate`
      )
    } catch (e) {
      setSavingLabel(`import failed: ${e instanceof Error ? e.message : 'error'}`)
    } finally {
      setImporting(false)
    }
  }

  // Copy the URDF's out-of-project meshes into `<urdf-folder>/meshes/` and rewrite
  // each `<mesh filename>` to the copied path (#407), so the robot is self-contained.
  // One commitUrdf (⇒ one undo step + one save); the banner clears as refs re-resolve.
  const handleCopyExternalMeshes = async (): Promise<void> => {
    if (!docPath || externalMeshRefs.length === 0 || copyingMeshes) return
    setCopyingMeshes(true)
    try {
      const rewrites: { ref: string; rel: string }[] = []
      let failed = 0
      const total = externalMeshRefs.length
      for (const { ref, abs } of externalMeshRefs) {
        setSavingLabel(`copying meshes… ${rewrites.length + failed + 1}/${total}`)
        const res = await window.api.robot.importMesh(docPath, abs)
        if (res.error || !res.rel) {
          failed += 1
          continue
        }
        rewrites.push({ ref, rel: res.rel })
      }
      if (rewrites.length) {
        // Rebase onto the CURRENT buffer (not the click-time snapshot) so an edit that
        // landed during the async copies survives; the rewrites are keyed on the mesh
        // ref, so applying them to the latest text is a no-op for any ref that changed.
        let next = contentRef.current
        for (const { ref, rel } of rewrites) next = rewriteMeshFilename(next, ref, rel)
        commitUrdf(next) // one undoable step; pendingSaveRef → saveFile persists it
      }
      const done = rewrites.length
      setSavingLabel(
        failed === 0
          ? `copied ${done} mesh${done === 1 ? '' : 'es'} into the project ✓`
          : `copied ${done}, ${failed} couldn't be copied`
      )
    } catch (e) {
      setSavingLabel(`copy failed: ${e instanceof Error ? e.message : 'error'}`)
    } finally {
      setCopyingMeshes(false)
    }
  }

  // Toggling measure off clears the markers + readout.
  useEffect(() => {
    measureActiveRef.current = measureActive
    if (!measureActive) {
      measureApiRef.current?.clear()
      setMeasureDist(null)
    }
  }, [measureActive])

  // Bone Mode toggle (#536): ghost/unghost via the overlay api, then re-apply the
  // selection highlight so its tint is cloned from the CURRENT (ghosted or
  // restored) materials rather than a stale swap.
  useEffect(() => {
    boneModeRef.current = boneMode
    boneApiRef.current?.setEnabled(boneMode)
    highlightApiRef.current?.apply(selectedLinkRef.current)
  }, [boneMode])

  // CoM + support-polygon overlay toggle (#558). Live status is pushed to the HUD
  // from the render loop (only when it changes), so just arm/disarm here.
  const comStatusRef = useRef<string>('')
  useEffect(() => {
    comModeRef.current = comMode
    comApiRef.current?.setEnabled(comMode)
    if (!comMode) {
      comStatusRef.current = ''
      setComStatus(null)
    }
  }, [comMode])

  // Arm/disarm the interactive IK goal gizmo (#540).
  useEffect(() => {
    ikGoalRef.current = ikGoal
    ikApiRef.current?.setArmed(ikGoal)
  }, [ikGoal])

  // What the 3-D scene is built from. Part colours are left out, so changing one
  // doesn't tear the whole view down and load every mesh again.
  const sceneContent = useMemo(() => withoutLinkColors(content), [content])

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    if (isEmpty) {
      setError(null)
      setInfo(null)
      setMeshNote(null)
      return
    }

    const scene = new THREE.Scene()
    // Light theme? Decided from the --text luminance (light themes use dark text)
    // so it's robust to any skin. Drives the bg + grid colours.
    const themeIsLight = (): boolean => {
      const text = getComputedStyle(document.documentElement).getPropertyValue('--text').trim()
      const m = /#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(text)
      const lum = m ? 0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16) : 200
      return lum < 128
    }

    // Ground grid: a faint MINOR grid + a slightly stronger MAJOR grid (blueprint
    // style) + red-X / blue-Z origin lines. Colours follow the theme (light + a lot
    // subtler than before). Rebuilt on frame/edit and on theme change.
    let gridGroup: THREE.Group | null = null
    let gridParams: { size: number; minY: number } | null = null
    const disposeGrid = (): void => {
      if (!gridGroup) return
      scene.remove(gridGroup)
      gridGroup.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
        else mat?.dispose()
      })
      gridGroup = null
    }
    const layGrid = (size: number, minY: number): void => {
      disposeGrid()
      gridParams = { size, minY }
      groundYRef.current = minY // feed the CoM overlay's ground plane (#558)
      const light = themeIsLight()
      const minorC = light ? 0xd7d3c6 : 0x2b2d32
      const majorC = light ? 0xbcb6a4 : 0x40434a
      const group = new THREE.Group()
      const minor = new THREE.GridHelper(size, 48, minorC, minorC)
      ;(minor.material as THREE.LineBasicMaterial).transparent = true
      ;(minor.material as THREE.LineBasicMaterial).opacity = light ? 0.6 : 0.5
      const major = new THREE.GridHelper(size, 8, majorC, majorC)
      group.add(minor, major)
      const half = size / 2
      const originLine = (a: THREE.Vector3, b: THREE.Vector3, color: number): THREE.Line => {
        const ln = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([a, b]),
          new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 })
        )
        ln.renderOrder = 1
        return ln
      }
      group.add(originLine(new THREE.Vector3(-half, 0, 0), new THREE.Vector3(half, 0, 0), 0xd0483a)) // X
      group.add(originLine(new THREE.Vector3(0, 0, -half), new THREE.Vector3(0, 0, half), 0x3f78d8)) // Z
      group.position.y = minY
      gridGroup = group
      scene.add(group)
    }

    // Background follows the theme: white in light, black in dark. Also re-lay the
    // grid (its colours are theme-dependent) once one exists.
    const applyBg = (): void => {
      scene.background = new THREE.Color(themeIsLight() ? 0xffffff : 0x000000)
      if (gridParams) layGrid(gridParams.size, gridParams.minY)
    }
    applyBg()
    const themeObserver = new MutationObserver(applyBg)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    // Isometric ORTHOGRAPHIC camera (#320) — the three axes foreshorten equally
    // and there's no perspective distortion, which reads cleaner for poses. Its
    // frustum is sized from the model bounds below.
    const camera: THREE.OrthographicCamera | THREE.PerspectiveCamera =
      projection === 'persp'
        ? new THREE.PerspectiveCamera(45, 1, 0.01, 100)
        : new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100)
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    mount.appendChild(renderer.domElement)

    // PARTS SHELF: a card dragged from the shelf lands where it is let go. A
    // ring on the ground follows the pointer so the landing spot is never a
    // guess; the drop reports that spot in the robot's own frame.
    const dropRay = new THREE.Raycaster()
    const dropNdc = new THREE.Vector2()
    const dropHit = new THREE.Vector3()
    const dropRing = new THREE.Mesh(
      new THREE.RingGeometry(0.008, 0.011, 40),
      new THREE.MeshBasicMaterial({ color: 0x1f8a55, side: THREE.DoubleSide, depthTest: false })
    )
    dropRing.renderOrder = 5
    dropRing.visible = false
    scene.add(dropRing)
    const isShelfDrag = (e: DragEvent): boolean =>
      !!e.dataTransfer && Array.from(e.dataTransfer.types).includes(SHELF_DRAG_TYPE)
    const aimDropRay = (e: DragEvent): boolean => {
      const rect = renderer.domElement.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return false
      dropNdc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      )
      dropRay.setFromCamera(dropNdc, camera)
      return true
    }
    const groundPoint = (e: DragEvent): THREE.Vector3 | null => {
      if (!aimDropRay(e)) return null
      const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(gridParams?.minY ?? 0))
      return dropRay.ray.intersectPlane(ground, dropHit)
    }
    // Holes on the face under the pointer, found once per face of each mesh: a
    // pass over the triangles is too much to repeat on every dragover.
    const dropHoles = new Map<string, SnapCentre[]>()
    const holesOnFace = (mesh: THREE.Mesh, pLocal: THREE.Vector3, nLocal: THREE.Vector3): SnapCentre[] => {
      const geo = mesh.geometry as THREE.BufferGeometry | undefined
      const posAttr = geo?.attributes.position
      if (!geo || !posAttr) return []
      const key = `${mesh.uuid}:${Math.round(nLocal.x * 50)},${Math.round(nLocal.y * 50)},${Math.round(nLocal.z * 50)}:${Math.round(pLocal.dot(nLocal) * 2000)}`
      let holes = dropHoles.get(key)
      if (!holes) {
        if (dropHoles.size > 200) dropHoles.clear()
        // Meshes in millimetres are scaled on the object, so the on-face
        // tolerance has to be in the mesh's own units.
        const sc = mesh.getWorldScale(new THREE.Vector3())
        const perUnit = Math.max(1e-9, (sc.x + sc.y + sc.z) / 3)
        holes = detectSnapCentres(
          posAttr.array as ArrayLike<number>,
          geo.index ? (geo.index.array as ArrayLike<number>) : null,
          { point: [pLocal.x, pLocal.y, pLocal.z], normal: [nLocal.x, nLocal.y, nLocal.z] },
          { planeEps: 5e-4 / perUnit }
        ).filter((c) => c.kind === 'hole')
        dropHoles.set(key, holes)
      }
      return holes
    }
    /** The part under the pointer, with the point on its surface and which way
     *  that surface faces: where a dropped part will join on. Near a hole, the
     *  point is the hole's centre (`onHole`). */
    const partUnder = (
      e: DragEvent
    ): { link: string; point: THREE.Vector3; normal: THREE.Vector3; onHole: boolean } | null => {
      const robot = robotRef.current
      if (!robot || !aimDropRay(e)) return null
      for (const hit of dropRay.intersectObject(robot, true)) {
        if (!(hit.object as THREE.Mesh).isMesh || !hit.object.visible) continue
        const link = ownerLink(hit.object)
        if (!link) continue
        const mesh = hit.object as THREE.Mesh
        const normal = hit.face
          ? hit.face.normal.clone().transformDirection(mesh.matrixWorld)
          : new THREE.Vector3(0, 1, 0)
        const point = hit.point.clone()
        let onHole = false
        if (hit.face) {
          const pLocal = mesh.worldToLocal(hit.point.clone())
          const holes = holesOnFace(mesh, pLocal, hit.face.normal.clone().normalize())
          if (holes.length > 0) {
            // Reach is a real distance; the holes are in the mesh's own units.
            const sc = mesh.getWorldScale(new THREE.Vector3())
            const perUnit = Math.max(1e-9, (sc.x + sc.y + sc.z) / 3)
            const hole = snapToHole(
              [pLocal.x, pLocal.y, pLocal.z],
              holes,
              0.004 / perUnit,
              0.008 / perUnit
            )
            if (hole) {
              point.copy(mesh.localToWorld(new THREE.Vector3(hole.p[0], hole.p[1], hole.p[2])))
              onHole = true
            }
          }
        }
        return { link, point, normal, onHole }
      }
      return null
    }
    const UP = new THREE.Vector3(0, 0, 1)
    const onShelfDragOver = (e: DragEvent): void => {
      if (!isShelfDrag(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      mount.classList.add('is-shelf-drop')
      const on = partUnder(e)
      const hit = on ? on.point : groundPoint(e)
      dropRing.visible = !!hit
      // Say what letting go here will do, by name.
      const target = on
        ? (dropHintRef.current?.(on.link, on.onHole) ??
          `${on.onHole ? 'Snaps to a hole on' : 'Joins on to'} ${on.link.replace(/_/g, ' ')}`)
        : null
      if (dropTargetRef.current !== target) {
        dropTargetRef.current = target
        setDropTarget(target)
      }
      if (hit) {
        dropRing.position.copy(hit)
        // Lie flat on whatever it is over: the part's face, or the ground.
        dropRing.quaternion.setFromUnitVectors(UP, on ? on.normal : new THREE.Vector3(0, 1, 0))
        if (on) dropRing.position.addScaledVector(on.normal, 0.0005)
        // Keep the ring a steady size on screen whatever the zoom.
        const span =
          camera instanceof THREE.OrthographicCamera
            ? (camera.top - camera.bottom) / camera.zoom
            : camera.position.distanceTo(hit)
        dropRing.scale.setScalar(Math.max(0.2, span * 3))
      }
    }
    const endShelfDrag = (): void => {
      mount.classList.remove('is-shelf-drop')
      dropRing.visible = false
      dropTargetRef.current = null
      setDropTarget(null)
    }
    const onShelfDrop = (e: DragEvent): void => {
      if (!isShelfDrag(e)) return
      e.preventDefault()
      const partId = e.dataTransfer?.getData(SHELF_DRAG_TYPE)
      const on = partUnder(e)
      const hit = on ? null : groundPoint(e)
      endShelfDrag()
      if (!partId) return
      const round = (m: number): number => Math.round(m * 1000) / 1000
      let at: [number, number, number] = [0, 0, 0]
      let onto: string | null = null
      let rpy: [number, number, number] | undefined
      const linkObj = on ? robotRef.current?.links[on.link] : null
      if (on && linkObj) {
        // Dropped on a part: join on to it, at that point in ITS frame.
        const local = linkObj.worldToLocal(on.point.clone())
        at = [round(local.x), round(local.y), round(local.z)]
        onto = on.link
        // …and sit flat on the face it landed on, whichever way that points.
        const n = on.normal
          .clone()
          .applyQuaternion(linkObj.getWorldQuaternion(new THREE.Quaternion()).invert())
          .normalize()
        rpy = faceRpy([n.x, n.y, n.z])
      } else if (hit) {
        // Scene → robot frame: the robot is turned so URDF z points up the screen.
        at = [round(hit.x), round(-hit.z), 0]
      }
      void onDropPartRef.current?.(partId, at, onto, rpy)?.then((made) => {
        // Joined on to a part: ask how it moves, straight away.
        if (made && onto) setPendingJoint(made)
      })
    }
    mount.addEventListener('dragover', onShelfDragOver)
    mount.addEventListener('dragleave', endShelfDrag)
    mount.addEventListener('drop', onShelfDrop)

    // Stereoscopic 3-D (#521): an anaglyph effect (red/cyan #622 or red/green #624)
    // and a side-by-side effect, wrapping the plain render. Sized in resize(); every
    // live frame goes through renderFrame() so toggling stereo / mode / depth is just
    // a per-frame branch (no scene rebuild). Only the main scene is stereo — the
    // ViewCube overlay renders normally after.
    const anaglyph = new AnaglyphEffect(renderer)
    const stereoSbs = new StereoEffect(renderer)
    let appliedAnaglyphMode = '' // avoid re-uploading the colour matrices every frame
    const _fullSize = new THREE.Vector2()
    const renderFrame = (): void => {
      const persp = camera instanceof THREE.PerspectiveCamera
      // Side-by-side sets its own scissor/viewport per half.
      if (stereoRef.current && persp && stereoModeRef.current === 'sbs') {
        stereoSbs.setEyeSeparation(stereoDepthRef.current)
        stereoSbs.render(scene, camera)
        return
      }
      // Every other path is full-frame. StereoEffect leaves the viewport clamped to a
      // HALF (it resets scissor-test but not the viewport), so switching AWAY from SBS
      // would draw only half the screen (the rest goes black). Restore the full
      // viewport + scissor first.
      renderer.setScissorTest(false)
      renderer.getSize(_fullSize)
      renderer.setViewport(0, 0, _fullSize.x, _fullSize.y)
      if (!stereoRef.current || !persp) {
        renderer.render(scene, camera) // off, or ortho (no parallax) → plain render
        return
      }
      anaglyph.eyeSep = stereoDepthRef.current // #625 depth
      if (stereoModeRef.current !== appliedAnaglyphMode) {
        appliedAnaglyphMode = stereoModeRef.current
        const rg = appliedAnaglyphMode === 'rg'
        anaglyph.colorMatrixLeft.fromArray(rg ? ANAGLYPH_RG_LEFT : ANAGLYPH_RC_LEFT)
        anaglyph.colorMatrixRight.fromArray(rg ? ANAGLYPH_RG_RIGHT : ANAGLYPH_RC_RIGHT)
      }
      anaglyph.render(scene, camera)
    }

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08

    // Lights: soft ambient + a key + a fill so the coloured links read.
    scene.add(new THREE.HemisphereLight(0xffffff, 0x30333a, 0.9))
    const key = new THREE.DirectionalLight(0xffffff, 1.1)
    key.position.set(1.5, 2.5, 1.5)
    scene.add(key)
    const fill = new THREE.DirectionalLight(0x9fb4d0, 0.35)
    fill.position.set(-1.5, 1, -1.2)
    scene.add(fill)

    // Bone Mode overlay (#536): built once per scene, driven per-frame in tick().
    const boneModeApi = createBoneMode(scene, () => robotRef.current)
    boneApiRef.current = boneModeApi
    boneModeApi.setEnabled(boneModeRef.current)

    // CoM + support-polygon overlay (#558): also built once, driven per-frame.
    // Composes with Bone Mode. getData reads live refs so it tracks every edit.
    const comOverlayApi = createComOverlay(scene, () => robotRef.current, () => ({
      masses: linkMassesRef.current,
      contacts: contactsRef.current,
      groundY: groundYRef.current,
      marginFrac: 0.1
    }))
    comApiRef.current = comOverlayApi
    comOverlayApi.setEnabled(comModeRef.current)

    // Interactive IK goal gizmo (#540): drag a goal, the shared planar solver
    // poses the chain live, streams to a connected board, and feeds Capture Pose.
    const ikGizmoApi = createIkGizmo(scene, {
      getRobot: () => robotRef.current,
      camera,
      controls,
      dom: renderer.domElement,
      getChain: () => ikGoalChainRef.current(selectedLinkRef.current),
      getLimit: (name) => {
        const m = metaRef.current.find((x) => x.name === name)
        return m ? effectiveLimit(m, overridesRef.current[name]) : { lower: -Math.PI, upper: Math.PI }
      },
      // Per drag-frame: mirror the solved angles to a connected board (best-effort;
      // no board / no bindings → a harmless no-op, same channel the puppet uses).
      onLive: (native) => {
        const disp: Record<string, number> = {}
        for (const [name, val] of Object.entries(native)) {
          const m = metaRef.current.find((x) => x.name === name)
          if (m) disp[name] = toDisplay(m.type, val)
        }
        streamServosRef.current(disp)
      },
      // On release: commit the solved angles into React so the sliders + Save Pose
      // reflect the new posture (native units, mirrors the Grab tool's finishGrab).
      onCommit: (native) => setValues((v) => ({ ...v, ...native }))
    })
    ikApiRef.current = ikGizmoApi
    ikGizmoApi.setArmed(ikGoalRef.current)

    // Joint ring (Animate): point at a part, drag the ring to turn just its joint.
    const jointRingApi = createJointRing(scene, {
      getRobot: () => robotRef.current,
      camera,
      controls,
      dom: renderer.domElement,
      isActive: () =>
        animatingRef.current && !ikGoalRef.current && !measureActiveRef.current && !jointPickRef.current.active,
      jointForLink: (link) => turnJointForLinkRef.current(link),
      getLimit: (name) => {
        const m = metaRef.current.find((x) => x.name === name)
        return m ? effectiveLimit(m, overridesRef.current[name]) : { lower: -Math.PI, upper: Math.PI }
      },
      onBegin: () => poseGestureRef.current.begin(),
      onLive: (name) => {
        mirrorLiveRef.current([name])
      },
      onCommit: () => poseGestureRef.current.commit(),
      onReadout: (r) => {
        if (!r) {
          setBuildDim(null)
          return
        }
        const m = metaRef.current.find((x) => x.name === r.joint)
        const rect = renderer.domElement.getBoundingClientRect()
        setBuildDim({
          x: r.clientX - rect.left + 14,
          y: r.clientY - rect.top + 14,
          text: `${friendlyJointName(r.joint)} ${Math.round(toDisplay(m?.type ?? 'revolute', r.native))}°`
        })
      },
      onFocus: (name) => setRingJoint(name)
    })
    ringApiRef.current = jointRingApi

    // Navigation cube (top-right): mirrors the camera; a face-click snaps the
    // view to that orthographic direction. Its own canvas → no OrbitControls clash.
    const snapView = (dir: THREE.Vector3): void => {
      const dist = camera.position.distanceTo(controls.target) || 1
      // Keep "up" sane for straight top/bottom views (else the view is degenerate).
      camera.up.set(0, 1, 0)
      if (Math.abs(dir.y) > 0.9) camera.up.set(0, 0, dir.y > 0 ? -1 : 1)
      const toP = controls.target.clone().addScaledVector(dir, dist)
      flyTo(toP, controls.target.clone(), camera.zoom, halfView, dist)
    }
    // Drag the cube → orbit the camera (spherical around the target), same feel
    // as dragging the viewport.
    const cubeSph = new THREE.Spherical()
    const cubeOffset = new THREE.Vector3()
    const orbitBy = (dxPx: number, dyPx: number): void => {
      cubeOffset.copy(camera.position).sub(controls.target)
      cubeSph.setFromVector3(cubeOffset)
      cubeSph.theta -= dxPx * 0.01
      cubeSph.phi = Math.max(0.01, Math.min(Math.PI - 0.01, cubeSph.phi - dyPx * 0.01))
      cubeOffset.setFromSpherical(cubeSph)
      camera.position.copy(controls.target).add(cubeOffset)
      controls.update()
      viewMoved = true
      recordCamera()
    }
    const viewCube = cubeMountRef.current
      ? createViewCube({ size: 144, onPick: snapView, onOrbit: orbitBy })
      : null
    if (viewCube && cubeMountRef.current) cubeMountRef.current.appendChild(viewCube.dom)

    // Half-height of the ortho frustum (updated by frameModel as bounds change).
    let halfView = 1
    // Camera→target distance at "100%" — perspective zooms by dollying (distance),
    // not camera.zoom, so the % readout is derived from this (set when framing).
    let zoomBase = 1
    const resize = (): void => {
      const w = mount.clientWidth
      const h = mount.clientHeight
      if (w === 0 || h === 0) return
      // updateStyle defaults true → the canvas CSS size fits the container while
      // the drawing buffer scales by the pixel ratio.
      renderer.setSize(w, h)
      anaglyph.setSize(w, h) // keep the stereo effects' render targets in step (#521)
      stereoSbs.setSize(w, h)
      const aspect = w / h
      if (camera instanceof THREE.OrthographicCamera) {
        // Keep `halfView` world units visible vertically, widen by the aspect.
        camera.left = -halfView * aspect
        camera.right = halfView * aspect
        camera.top = halfView
        camera.bottom = -halfView
      } else {
        camera.aspect = aspect
      }
      camera.updateProjectionMatrix()
    }

    // Bracket the near/far planes around the framed model so a large or offset
    // model never gets sliced ("letterbox" clipping). `radius` = model half-size,
    // `d` = camera→target distance. Fixed far=100 clipped big/scaled-off meshes.
    const setClip = (radius: number): void => {
      const d = camera.position.distanceTo(controls.target)
      camera.near = Math.max(0.001, d - radius * 8)
      camera.far = d + radius * 8 + 0.5
      camera.updateProjectionMatrix()
    }
    // The camera-preservation key: the active file (or the base link for the compact
    // dock viewer). Defined early so the orbit/record handlers can key the module cache.
    const frameKey = compact ? effectiveBase : activeFile?.id ?? ''
    // Snapshot the camera as the PRESERVED state so a later re-parse / async mesh-settle
    // restores THIS view instead of re-framing the whole model — and stash it in the
    // MODULE cache so it also survives the view unmounting on an editor-tab switch (#399).
    // Called by manual camera actions (zoom, fit, home, focus, cube) AND on orbit/pan end.
    const recordCamera = (): void => {
      const state: CamState = {
        pos: camera.position.clone(),
        target: controls.target.clone(),
        zoom: camera.zoom,
        halfView
      }
      cameraStateRef.current = state
      if (frameKey) {
        cameraCache.set(frameKey, {
          pos: state.pos.clone(),
          target: state.target.clone(),
          zoom: state.zoom,
          halfView: state.halfView
        })
      }
    }

    // Smoothly FLY the camera to a destination (discrete navigation — cube click,
    // hierarchy focus, home, fit) so the user sees where they came from + went to.
    // The tick loop advances it; frameModel-on-load stays instant.
    let anim: {
      fromP: THREE.Vector3
      toP: THREE.Vector3
      fromT: THREE.Vector3
      toT: THREE.Vector3
      fromZoom: number
      toZoom: number
      fromHV: number
      toHV: number
      t0: number
      dur: number
    } | null = null
    // Has the view been moved since this scene was built? (By hand, or by a button.)
    let viewMoved = false
    const flyTo = (toP: THREE.Vector3, toT: THREE.Vector3, toZoom: number, toHV: number, clipRadius: number): void => {
      viewMoved = true
      // Bracket near/far around BOTH ends of the flight so nothing clips. NEAR must
      // use the CLOSEST distance (min) — using max clipped the model when flying in
      // from a far view (near plane ended up beyond the model → first-fit clipping).
      const dFrom = camera.position.distanceTo(controls.target)
      const dTo = toP.distanceTo(toT)
      camera.near = Math.max(0.001, Math.min(dFrom, dTo) - clipRadius * 4)
      camera.far = Math.max(dFrom, dTo) + clipRadius * 4 + 0.5
      camera.updateProjectionMatrix()
      anim = {
        fromP: camera.position.clone(),
        toP: toP.clone(),
        fromT: controls.target.clone(),
        toT: toT.clone(),
        fromZoom: camera.zoom,
        toZoom,
        fromHV: halfView,
        toHV,
        t0: performance.now(),
        dur: 320
      }
    }
    const stepAnim = (): void => {
      if (!anim) return
      const u = Math.min(1, (performance.now() - anim.t0) / anim.dur)
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2 // easeInOutQuad
      camera.position.lerpVectors(anim.fromP, anim.toP, e)
      controls.target.lerpVectors(anim.fromT, anim.toT, e)
      camera.zoom = anim.fromZoom + (anim.toZoom - anim.fromZoom) * e
      halfView = anim.fromHV + (anim.toHV - anim.fromHV) * e
      resize() // applies halfView (ortho) / aspect + updateProjectionMatrix
      syncZoomPct()
      if (u >= 1) {
        anim = null
        camera.up.set(0, 1, 0) // a top view borrows another "up" for the flight only
        recordCamera()
      }
    }

    // ── Zoom controls (mirrors the node-graph viewport cluster) ──
    const syncZoomPct = (): void => {
      let z = camera.zoom
      if (camera instanceof THREE.PerspectiveCamera) {
        // Perspective "zoom" is dolly distance: closer = bigger. Combine with any
        // camera.zoom (from the +/- buttons) so both scroll and buttons move the %.
        const d = camera.position.distanceTo(controls.target)
        if (d > 0) z *= zoomBase / d
      }
      setZoomPct(Math.round(z * 100))
    }
    const applyZoom = (z: number): void => {
      camera.zoom = Math.min(8, Math.max(0.2, z))
      camera.updateProjectionMatrix()
      syncZoomPct()
      recordCamera()
    }
    // Zoom-to-fit: recentre on the model + size the frustum to its bounds, keeping
    // the current orbit orientation (zoom multiplier back to 1).
    const fitView = (): void => {
      const robot = robotRef.current
      if (!robot) return
      robot.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(robot)
      if (box.isEmpty() || !Number.isFinite(box.min.x)) return
      const size = box.getSize(new THREE.Vector3())
      const centre = box.getCenter(new THREE.Vector3())
      const radius = Math.max(size.x, size.y, size.z, 0.1) * 0.5
      const dir = camera.position.clone().sub(controls.target).normalize()
      const dist =
        camera instanceof THREE.PerspectiveCamera
          ? (radius * 1.4) / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))
          : camera.position.distanceTo(controls.target) || radius * 6
      zoomBase = dist
      flyTo(centre.clone().addScaledVector(dir, dist), centre, 1, radius * 1.35, radius)
    }
    const currentView = (): HomeView =>
      viewFromCamera({
        pos: camera.position.toArray(),
        target: controls.target.toArray(),
        zoom: camera.zoom,
        halfView,
        fov: camera instanceof THREE.PerspectiveCamera ? camera.fov : undefined
      })
    // Show a saved view exactly: same angle, same middle, same amount of robot.
    const applyView = (robot: URDFRobot, saved: HomeView, animate: boolean): void => {
      // The mini viewer can be taller than it is wide: step back so the sides still fit.
      const aspect = mount.clientWidth / (mount.clientHeight || 1)
      const view = compact && aspect > 0 && aspect < 1 ? { ...saved, span: saved.span / aspect } : saved
      robot.updateMatrixWorld(true)
      const target = new THREE.Vector3(...view.target)
      const ball = new THREE.Box3().setFromObject(robot).getBoundingSphere(new THREE.Sphere())
      // Far enough round the middle of the view to hold the whole robot, wherever it is.
      const reach = Math.max(view.span, ball.radius > 0 ? ball.radius + ball.center.distanceTo(target) : 0, 0.05)
      const { pos, dist } = cameraForView(view, {
        fov: camera instanceof THREE.PerspectiveCamera ? camera.fov : undefined,
        orthoDist: reach * 6
      })
      zoomBase = dist
      if (animate) {
        camera.up.set(0, 1, 0)
        flyTo(new THREE.Vector3(...pos), target, 1, view.span, reach)
        return
      }
      halfView = view.span
      camera.position.set(...pos)
      controls.target.copy(target)
      camera.zoom = 1
      controls.update()
      setClip(reach)
      resize()
    }
    // Zoom-to-fit a SINGLE link's bounds (clicking a block in the hierarchy).
    // POSE THUMBNAIL: put the robot in `native`, draw one plain frame, crop it
    // to the robot, and put the robot back. Synchronous, so nothing is ever seen
    // on screen in the borrowed posture. (A WebGL canvas can only be read in the
    // same task it was drawn in — hence render-then-copy here, not later.)
    const THUMB_W = 192
    const THUMB_H = 120
    const thumbBox = new THREE.Box3()
    const thumbPt = new THREE.Vector3()
    // `native` null = the posture on screen (the Share sheet's cover picture).
    const snapshotAt = (
      native: Record<string, number> | null,
      outW: number,
      outH: number,
      ground?: string
    ): string | null => {
      const r = robotRef.current
      const thumbCanvas = document.createElement('canvas')
      thumbCanvas.width = outW
      thumbCanvas.height = outH
      const ctx = thumbCanvas.getContext('2d')
      const src = renderer.domElement
      if (!r || !ctx || src.width < 2 || src.height < 2) return null
      const pinWasShown = pinMarker.visible
      const before: Record<string, number> = withBody({}, readBodyOf(r), true)
      for (const m of metaRef.current) {
        if (m.isMimic) continue
        const a = (r.joints?.[m.name] as { angle?: number } | undefined)?.angle
        if (typeof a === 'number') before[m.name] = a
      }
      const put = (vals: Record<string, number>): void => {
        for (const m of metaRef.current) {
          if (!m.isMimic && typeof vals[m.name] === 'number') r.setJointValue(m.name, vals[m.name])
        }
        applyBodyTo(r, vals)
        r.updateMatrixWorld(true)
      }
      try {
        if (native) put(native)
        ghostGroup.visible = false
        pinMarker.visible = false
        jointRingApi.setSuppressed(true)
        jointRingApi.update()
        renderer.setScissorTest(false)
        renderer.getSize(_fullSize)
        renderer.setViewport(0, 0, _fullSize.x, _fullSize.y)
        renderer.render(scene, camera)
        // The robot's on-screen box, in canvas pixels.
        thumbBox.setFromObject(r)
        const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
        for (let i = 0; i < 8; i++) {
          thumbPt
            .set(
              i & 1 ? thumbBox.max.x : thumbBox.min.x,
              i & 2 ? thumbBox.max.y : thumbBox.min.y,
              i & 4 ? thumbBox.max.z : thumbBox.min.z
            )
            .project(camera)
          const x = ((thumbPt.x + 1) / 2) * src.width
          const y = ((1 - thumbPt.y) / 2) * src.height
          box.minX = Math.min(box.minX, x)
          box.maxX = Math.max(box.maxX, x)
          box.minY = Math.min(box.minY, y)
          box.maxY = Math.max(box.maxY, y)
        }
        if (!Number.isFinite(box.minX + box.maxX + box.minY + box.maxY)) return null
        const c = thumbnailCrop(box, outW / outH)
        ctx.clearRect(0, 0, outW, outH)
        if (ground) {
          ctx.fillStyle = ground
          ctx.fillRect(0, 0, outW, outH)
        }
        ctx.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, outW, outH)
        return thumbCanvas.toDataURL('image/png')
      } catch {
        return null
      } finally {
        put(before)
        ghostGroup.visible = true
        pinMarker.visible = pinWasShown
        jointRingApi.setSuppressed(false)
        renderFrame()
      }
    }
    const snapshotPose = (native: Record<string, number>): string | null => snapshotAt(native, THUMB_W, THUMB_H)
    // The Share sheet's cover: the robot as it stands, at a link-preview size.
    const unregisterCover = compact
      ? () => undefined
      : registerShareCapture('cover', () => snapshotAt(null, 1200, 630, '#f7f3ea'))

    // PIN MARKER: an amber ring on the floor under the pinned part. The part
    // does not move while it is pinned, so the ring is placed once.
    const pinMarker = new THREE.Group()
    pinMarker.name = 'pin-marker'
    pinMarker.visible = false
    {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xd99a1c,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
        side: THREE.DoubleSide
      })
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), mat)
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.16, 24), mat)
      for (const m of [ring, dot]) {
        m.rotation.x = -Math.PI / 2
        m.renderOrder = 6
        m.raycast = () => undefined
        pinMarker.add(m)
      }
    }
    scene.add(pinMarker)
    const setPinMarker = (link: string | null): void => {
      const lo = link ? robotRef.current?.links[link] : null
      if (!lo) {
        pinMarker.visible = false
        return
      }
      robotRef.current!.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(lo)
      if (box.isEmpty()) {
        pinMarker.visible = false
        return
      }
      const size = box.getSize(new THREE.Vector3())
      const c = box.getCenter(new THREE.Vector3())
      pinMarker.position.set(c.x, box.min.y, c.z)
      pinMarker.scale.setScalar(Math.max(size.x, size.z, 0.012) * 0.75)
      pinMarker.visible = true
    }

    // ONION SKIN: each ghost is the robot's meshes frozen in another posture —
    // plain see-through copies that share the real geometry (never disposed
    // here) and are invisible to picking.
    const ghostGroup = new THREE.Group()
    ghostGroup.name = 'onion-skin'
    scene.add(ghostGroup)
    const ghostMats = {
      before: new THREE.MeshBasicMaterial({ color: 0x4a6a8a, transparent: true, opacity: 0.2, depthWrite: false }),
      after: new THREE.MeshBasicMaterial({ color: 0xd99a1c, transparent: true, opacity: 0.2, depthWrite: false })
    }
    const shownDeep = (o: THREE.Object3D, root: THREE.Object3D): boolean => {
      for (let c: THREE.Object3D | null = o; c; c = c.parent) {
        if (!c.visible) return false
        if (c === root) return true
      }
      return false
    }
    const setGhosts = (list: { native: Record<string, number>; tone: 'before' | 'after' }[]): void => {
      const had = ghostGroup.children.length > 0
      ghostGroup.clear()
      const r = robotRef.current
      if (!r || !list.length) {
        if (had) renderFrame()
        return
      }
      const before: Record<string, number> = withBody({}, readBodyOf(r), true)
      for (const m of metaRef.current) {
        if (m.isMimic) continue
        const a = (r.joints?.[m.name] as { angle?: number } | undefined)?.angle
        if (typeof a === 'number') before[m.name] = a
      }
      const put = (vals: Record<string, number>): void => {
        for (const m of metaRef.current) {
          if (!m.isMimic && typeof vals[m.name] === 'number') r.setJointValue(m.name, vals[m.name])
        }
        applyBodyTo(r, vals)
        r.updateMatrixWorld(true)
      }
      try {
        for (const g of list) {
          put(g.native)
          r.traverse((o) => {
            const mesh = o as THREE.Mesh
            if (!mesh.isMesh || !mesh.geometry || !shownDeep(o, r)) return
            const copy = new THREE.Mesh(mesh.geometry, ghostMats[g.tone])
            copy.matrixAutoUpdate = false
            copy.matrix.copy(mesh.matrixWorld)
            copy.raycast = () => undefined
            copy.renderOrder = 2
            ghostGroup.add(copy)
          })
        }
      } finally {
        put(before)
        renderFrame()
      }
    }

    // RENDER MOVIE: every frame is drawn OFFLINE by a second renderer at the
    // output size (the on-screen view is left alone), with the robot put into
    // the posture for exactly that frame's time, then handed to the encoder.
    const renderMovie = async (job: RenderJob): Promise<RenderResult> => {
      const r = robotRef.current
      if (!r) return { blob: null, error: 'no-robot' }
      const { plan, settings, still } = job
      const sink = still ? null : await createFrameSink(settings.format, plan)
      if (!still && !sink) return { blob: null, error: 'unsupported' }
      // A still is a quick look: a small frame is plenty.
      const k = still ? Math.min(1, 720 / Math.max(plan.width, plan.height)) : 1
      const outW = Math.max(2, Math.round((plan.width * k) / 2) * 2)
      const outH = Math.max(2, Math.round((plan.height * k) / 2) * 2)
      const drawW = still ? outW : plan.drawWidth
      const drawH = still ? outH : plan.drawHeight
      let rr: THREE.WebGLRenderer
      try {
        rr = new THREE.WebGLRenderer({ antialias: settings.quality !== 'draft', preserveDrawingBuffer: true })
      } catch {
        sink?.abort()
        return { blob: null, error: 'no-webgl' }
      }
      rr.setPixelRatio(1)
      rr.setSize(drawW, drawH, false)
      rr.outputColorSpace = THREE.SRGBColorSpace

      const before: Record<string, number> = withBody({}, readBodyOf(r), true)
      for (const m of metaRef.current) {
        if (m.isMimic) continue
        const a = (r.joints?.[m.name] as { angle?: number } | undefined)?.angle
        if (typeof a === 'number') before[m.name] = a
      }
      const put = (vals: Record<string, number>): void => {
        for (const m of metaRef.current) {
          if (!m.isMimic && typeof vals[m.name] === 'number') r.setJointValue(m.name, vals[m.name])
        }
        applyBodyTo(r, vals)
        r.updateMatrixWorld(true)
      }

      // The look. Studio = the robot alone on a plain floor with a soft shadow;
      // Editor = the view as it is (grid and all), minus the posing handles.
      const studio = settings.look !== 'editor'
      const dark = settings.look === 'studio-dark' || (settings.look === 'editor' && !themeIsLight())
      const bg = new THREE.Color(settings.look === 'studio-dark' ? 0x1d1f1a : 0xfbf8f1)
      const stage = new THREE.Group()
      const floorMat = new THREE.MeshBasicMaterial({ color: settings.look === 'studio-dark' ? 0x262922 : 0xf1ecdf })
      const floorGeo = new THREE.CircleGeometry(1, 96)
      const floor = new THREE.Mesh(floorGeo, floorMat)
      floor.rotation.x = -Math.PI / 2
      const blobCanvas = document.createElement('canvas')
      blobCanvas.width = blobCanvas.height = 128
      const bctx = blobCanvas.getContext('2d')
      if (bctx) {
        const g = bctx.createRadialGradient(64, 64, 0, 64, 64, 64)
        g.addColorStop(0, 'rgba(0,0,0,0.34)')
        g.addColorStop(0.55, 'rgba(0,0,0,0.14)')
        g.addColorStop(1, 'rgba(0,0,0,0)')
        bctx.fillStyle = g
        bctx.fillRect(0, 0, 128, 128)
      }
      const blobTex = new THREE.CanvasTexture(blobCanvas)
      const blobMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false })
      const blobGeo = new THREE.PlaneGeometry(1, 1)
      const blob = new THREE.Mesh(blobGeo, blobMat)
      blob.rotation.x = -Math.PI / 2
      stage.add(floor, blob)
      stage.visible = false
      scene.add(stage)

      const box = new THREE.Box3()
      const union = new THREE.Box3()
      const size = new THREE.Vector3()
      const centre = new THREE.Vector3()
      const pt = new THREE.Vector3()
      const cam = camera.clone() as THREE.OrthographicCamera | THREE.PerspectiveCamera
      const aspect = outW / outH
      if (cam instanceof THREE.OrthographicCamera) {
        cam.left = cam.bottom * aspect
        cam.right = cam.top * aspect
      } else {
        cam.aspect = aspect
      }
      const startTarget = controls.target.clone()
      const startPos = camera.position.clone()
      const camAt = (frame: number): void => {
        if (settings.camera === 'turntable') {
          const p = orbitPosition(frame / Math.max(1, plan.frames), startPos, startTarget)
          cam.position.set(p.x, p.y, p.z)
        }
        cam.lookAt(startTarget)
        cam.updateProjectionMatrix()
        cam.updateMatrixWorld(true)
      }
      // FRAME THE WHOLE MOTION: centre on everything the robot sweeps through,
      // then zoom so it fits the output shape (a tall phone frame included).
      const samples = still ? 1 : Math.min(plan.frames, 16)
      const sampleFrame = (i: number): number => (samples <= 1 ? 0 : Math.round((i / (samples - 1)) * (plan.frames - 1)))
      for (let i = 0; i < samples; i++) {
        put(job.poseAt(sampleFrame(i)))
        union.union(box.setFromObject(r))
      }
      if (!union.isEmpty()) {
        union.getCenter(centre)
        const delta = centre.clone().sub(startTarget)
        startTarget.add(delta)
        startPos.add(delta)
        cam.position.copy(startPos)
      }
      let extent = 0
      for (let i = 0; i < samples; i++) {
        const f = sampleFrame(i)
        put(job.poseAt(f))
        camAt(f)
        box.setFromObject(r)
        for (let c = 0; c < 8; c++) {
          pt.set(c & 1 ? box.max.x : box.min.x, c & 2 ? box.max.y : box.min.y, c & 4 ? box.max.z : box.min.z).project(cam)
          if (Number.isFinite(pt.x + pt.y)) extent = Math.max(extent, Math.abs(pt.x), Math.abs(pt.y))
        }
      }
      if (extent > 1e-6) cam.zoom = Math.max(0.01, (cam.zoom * 0.88) / extent)
      // Near/far wide enough for the turntable's whole sweep.
      union.getSize(size)
      const radius = Math.max(size.x, size.y, size.z, 0.05)
      const dist = startPos.distanceTo(startTarget)
      cam.near = Math.max(0.001, dist - radius * 8)
      cam.far = dist + radius * 8 + 0.5
      const floorY = Number.isFinite(union.min.y) ? Math.min(groundYRef.current, union.min.y) : groundYRef.current
      floor.position.set(centre.x, floorY - 0.0005, centre.z)
      floor.scale.setScalar(radius * 40)

      const comp = new OffscreenCanvas(outW, outH)
      const cctx = comp.getContext('2d')
      const pctx = job.preview?.getContext('2d') ?? null
      // Draw one frame with the look applied, and put the scene straight back —
      // all in one go, so the on-screen view never shows the studio.
      const draw = (frame: number): void => {
        put(job.poseAt(frame))
        camAt(frame)
        const savedBg = scene.background
        const hidden: THREE.Object3D[] = []
        if (studio) {
          for (const c of scene.children) {
            if (c === r || c === stage || (c as THREE.Light).isLight || !c.visible) continue
            c.visible = false
            hidden.push(c)
          }
          box.setFromObject(r)
          box.getSize(size)
          box.getCenter(pt)
          blob.position.set(pt.x, floorY, pt.z)
          blob.scale.set(Math.max(size.x, 0.02) * 1.9, Math.max(size.z, 0.02) * 1.9, 1)
          stage.visible = true
          scene.background = bg
        } else {
          for (const g of [ghostGroup, pinMarker]) {
            if (g.visible) {
              g.visible = false
              hidden.push(g)
            }
          }
        }
        jointRingApi.setSuppressed(true)
        jointRingApi.update()
        try {
          rr.render(scene, cam)
        } finally {
          for (const c of hidden) c.visible = true
          stage.visible = false
          scene.background = savedBg
          jointRingApi.setSuppressed(false)
        }
        if (!cctx) return
        cctx.imageSmoothingEnabled = true
        cctx.imageSmoothingQuality = 'high'
        cctx.drawImage(rr.domElement, 0, 0, outW, outH)
        if (settings.watermark) drawRenderWatermark(cctx, outW, outH, RENDER_WATERMARK, dark)
        if (pctx && job.preview) {
          if (job.preview.width !== outW || job.preview.height !== outH) {
            // The preview canvas takes the frame's shape; CSS scales it to fit.
            const pk = Math.min(1, 960 / Math.max(outW, outH))
            job.preview.width = Math.round(outW * pk)
            job.preview.height = Math.round(outH * pk)
          }
          pctx.drawImage(comp, 0, 0, job.preview.width, job.preview.height)
        }
      }

      pinRef.current.paused = true // frames are posed from the timeline, not held by the pin
      try {
        if (still) {
          draw(0)
          return { blob: null }
        }
        for (let i = 0; i < plan.frames; i++) {
          if (job.signal?.aborted) {
            sink!.abort()
            return { blob: null, error: 'cancelled' }
          }
          draw(i)
          await sink!.add(comp, i)
          job.onProgress?.(i + 1)
          // Let the page breathe (progress bar, Cancel) between frames.
          await new Promise((res) => window.setTimeout(res, 0))
        }
        const out = await sink!.finish()
        return out && out.size > 0 ? { blob: out } : { blob: null, error: 'encode-failed' }
      } catch (e) {
        sink?.abort()
        return { blob: null, error: 'encode-failed', detail: String(e) }
      } finally {
        put(before)
        pinRef.current.paused = false
        scene.remove(stage)
        floorGeo.dispose()
        floorMat.dispose()
        blobGeo.dispose()
        blobMat.dispose()
        blobTex.dispose()
        rr.dispose()
        rr.forceContextLoss()
        renderFrame()
      }
    }

    const focusLink = (name: string): void => {
      const robot = robotRef.current
      const link = robot?.links[name]
      if (!robot || !link) return
      robot.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(link)
      if (box.isEmpty() || !Number.isFinite(box.min.x)) return
      const size = box.getSize(new THREE.Vector3())
      const centre = box.getCenter(new THREE.Vector3())
      const radius = Math.max(size.x, size.y, size.z, 0.03) * 0.5
      const dir = camera.position.clone().sub(controls.target).normalize()
      const dist =
        camera instanceof THREE.PerspectiveCamera
          ? (radius * 1.6) / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))
          : camera.position.distanceTo(controls.target) || radius * 6
      zoomBase = dist
      // Clip generously around the WHOLE model so focusing one small link doesn't
      // clip the others (e.g. a 2nd imported STL hiding the 1st).
      const whole = new THREE.Box3().setFromObject(robot).getSize(new THREE.Vector3())
      const wholeRadius = Math.max(whole.x, whole.y, whole.z, radius) * 0.5
      flyTo(centre.clone().addScaledVector(dir, dist), centre, 1, radius * 1.6, wholeRadius * 2)
    }
    // ── Exploded view (#499) ──────────────────────────────────────────────
    // Each part backs off the part it is joined to along the joint's normal, and
    // carries whatever is joined to it (the URDF tree nests, so moving a link moves
    // everything below it). f=0 restores the assembled pose exactly.
    type ExplodeEntry = { obj: THREE.Object3D; base: THREE.Vector3; by: THREE.Vector3 }
    let explodeEntries: ExplodeEntry[] | null = null
    let explodeOf: THREE.Object3D | null = null // the robot the entries belong to
    // Every part's box at rest + how far it ends up from there (for framing).
    let explodeReach: { box: Box; offset: Xyz }[] = []
    let explodeRaf = 0
    // Slider position at which every part is just clear of the rest: where the
    // slider starts, so the first look is a clean one. Past it, gaps keep growing.
    const EXPLODE_CLEAR = 0.6
    const buildExplode = (): ExplodeEntry[] => {
      const r = robotRef.current
      const entries: ExplodeEntry[] = []
      explodeReach = []
      explodeOf = r
      if (!r) return entries
      r.updateMatrixWorld(true)
      const xyz = (v: THREE.Vector3): Xyz => ({ x: v.x, y: v.y, z: v.z })
      const links = (r as unknown as { links?: Record<string, THREE.Object3D> }).links ?? {}
      const nameByObj = new Map(Object.entries(links).map(([name, obj]) => [obj, name]))
      // Each link's OWN shape: the parts hung from it are nested inside it.
      const whole = new THREE.Box3()
      const boxes = new Map<string, Box>()
      for (const [name, link] of Object.entries(links)) {
        const own = new THREE.Box3()
        const add = (o: THREE.Object3D): void => {
          if (o !== link && nameByObj.has(o)) return
          if ((o as { isURDFCollider?: boolean }).isURDFCollider) return
          const mesh = o as THREE.Mesh
          const at = mesh.isMesh ? mesh.geometry.getAttribute('position') : undefined
          if (at) {
            const v = new THREE.Vector3()
            for (let i = 0; i < at.count; i++) own.expandByPoint(v.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld))
          }
          o.children.forEach(add)
        }
        add(link)
        if (own.isEmpty() || !Number.isFinite(own.min.x)) continue // a bare frame: its parts hang from the next part up
        whole.union(own)
        boxes.set(name, {
          centre: xyz(own.getCenter(new THREE.Vector3())),
          half: xyz(own.getSize(new THREE.Vector3()).multiplyScalar(0.5))
        })
      }
      if (!boxes.size) return entries
      const centre = xyz(whole.getCenter(new THREE.Vector3()))
      const size = whole.getSize(new THREE.Vector3())
      const parentOf = new Map<string, string | null>()
      for (const name of boxes.keys()) {
        let found: string | null = null
        for (let p = links[name].parent; p && !found; p = p.parent) {
          const pn = nameByObj.get(p)
          if (pn && boxes.has(pn)) found = pn
        }
        parentOf.set(name, found)
      }
      // The base stays put. When it is a bare frame, its biggest part does.
      const bulk = (n: string): number => {
        const h = boxes.get(n)!.half
        return h.x * h.y * h.z
      }
      const anchor = [...boxes.keys()].filter((n) => !parentOf.get(n)).reduce((a, b) => (bulk(b) > bulk(a) ? b : a))
      // A part that is only parked has no joint to speak of, whatever is on record.
      const parked = new Set(readAllJoints(contentRef.current).filter((j) => j.loose).map((j) => j.child))
      const parts: ExplodePart[] = []
      for (const [name, box] of boxes) {
        const parent = name === anchor ? null : (parentOf.get(name) ?? anchor)
        let dir: Xyz = { x: 0, y: 0, z: 0 }
        if (parent) {
          const joint = links[name].parent as
            | (THREE.Object3D & { isURDFJoint?: boolean; jointType?: string; axis?: THREE.Vector3 })
            | null
          const real = joint?.isURDFJoint && !parked.has(name) ? joint : null
          const n = real && jointNormalRef.current[real.name]
          const turns = real?.axis && real.jointType !== 'fixed' && real.jointType !== 'floating'
          // Recorded in the parent's frame; the axis is in the joint's own.
          const q = new THREE.Quaternion()
          dir = explodeDirection({
            box,
            parent: boxes.get(parent)!,
            centre,
            normal: n && real.parent ? xyz(new THREE.Vector3(...n).applyQuaternion(real.parent.getWorldQuaternion(q))) : null,
            point: real ? xyz(real.getWorldPosition(new THREE.Vector3())) : null,
            axis: turns ? xyz(real.axis!.clone().applyQuaternion(real.getWorldQuaternion(q))) : null
          })
        }
        parts.push({ name, parent, box, dir })
      }
      const moves = explodeLayout(parts, Math.max(size.x, size.y, size.z) * 0.12)
      const byName = new Map(parts.map((p) => [p.name, p]))
      for (const p of parts) {
        const total = new THREE.Vector3()
        for (let up: ExplodePart | undefined = p; up; up = up.parent ? byName.get(up.parent) : undefined) {
          const m = moves.get(up.name)!
          total.add(new THREE.Vector3(m.x, m.y, m.z))
        }
        explodeReach.push({ box: p.box, offset: xyz(total.divideScalar(EXPLODE_CLEAR)) })
        const own = moves.get(p.name)!
        const obj = links[p.name]
        const q = obj.parent!.getWorldQuaternion(new THREE.Quaternion()).invert()
        const by = new THREE.Vector3(own.x, own.y, own.z).divideScalar(EXPLODE_CLEAR).applyQuaternion(q)
        if (p.parent) entries.push({ obj, base: obj.position.clone(), by })
      }
      return entries
    }
    const applyExplode = (f: number): void => {
      if (explodeOf !== robotRef.current) explodeEntries = null // the robot was rebuilt by an edit
      if (f > 0 && !explodeEntries) explodeEntries = buildExplode()
      if (!explodeEntries) return
      for (const e of explodeEntries) e.obj.position.copy(e.base).addScaledVector(e.by, f)
      if (f === 0) explodeEntries = null // re-measure next time (pose may change)
    }
    const stopExplodeAnim = (): void => {
      if (explodeRaf) cancelAnimationFrame(explodeRaf)
      explodeRaf = 0
    }
    // One frame of the explode animation at progress t — shared by the LIVE
    // rAF animation and the DETERMINISTIC offline GIF renderer.
    type ExplodeCamCtx = { startPos: THREE.Vector3; startTarget: THREE.Vector3; startZoom: number; k: number }
    const stepExplodeFrame = (t: number, target: number, orbit: boolean, c: ExplodeCamCtx): void => {
      applyExplode(target * explodeProgress(t))
      // Speed-ramped orbit: ease the angle so the camera accelerates out of the
      // start and glides into the finish instead of turning at constant speed.
      // ease(0)=0 and ease(1)=1, so it still ends exactly where it began.
      const orbitT = easeInOutCubic(t)
      // Smooth fit: ease the zoom-out over the first 12% and back over the last
      // 12% — cubic-eased within each leg so the zoom ramps gently, no hard hit.
      const leg = 0.12
      const fitT = easeInOutCubic(t < leg ? t / leg : t > 1 - leg ? (1 - t) / leg : 1)
      const s = 1 + (c.k - 1) * fitT
      if (camera instanceof THREE.PerspectiveCamera) {
        const dir = c.startPos.clone().sub(c.startTarget)
        const base = orbit ? orbitPosition(orbitT, c.startPos, c.startTarget) : null
        if (base) {
          const bp = new THREE.Vector3(base.x, base.y, base.z).sub(c.startTarget).multiplyScalar(s).add(c.startTarget)
          camera.position.copy(bp)
        } else {
          // Read the length BEFORE normalize() — it mutates the vector, which
          // left length()=1 and teleported the camera ~1 unit from the target
          // (the robot vanished when orbit was unticked).
          const dist = dir.length()
          camera.position.copy(c.startTarget).addScaledVector(dir.normalize(), dist * s)
        }
      } else {
        if (orbit) {
          const p = orbitPosition(orbitT, c.startPos, c.startTarget)
          camera.position.set(p.x, p.y, p.z)
        }
        applyZoom(c.startZoom / s)
      }
      camera.lookAt(c.startTarget)
    }
    const explodeCamCtx = (target: number): ExplodeCamCtx => {
      const startPos = camera.position.clone()
      const startTarget = controls.target.clone()
      if (!explodeEntries || explodeOf !== robotRef.current) explodeEntries = buildExplode()
      // Zoom out by how much further from the look-at point the parts will reach.
      const rest = explodedReach(explodeReach, 0, startTarget)
      const k = rest > 0 ? Math.max(1, (explodedReach(explodeReach, target, startTarget) / rest) * 1.12) : 1
      return { startPos, startTarget, startZoom: camera.zoom, k }
    }
    // DETERMINISTIC GIF render (#499): step the animation math at perfectly
    // uniform intervals, render + capture each frame synchronously. Immune to
    // rAF beats / encode stalls, so playback is even — live sampling judders.
    const renderExplodeGif = async (target: number, orbit: boolean): Promise<Blob | null> => {
      stopExplodeAnim()
      anim = null
      const c = explodeCamCtx(target)
      const DELAY_MS = 30 // GIF's practical minimum — browsers clamp <20ms to 100ms
      const n = Math.round(5200 / DELAY_MS)
      const sink = createGifSink(DELAY_MS)
      for (let i = 0; i < n; i++) {
        stepExplodeFrame(i / (n - 1), target, orbit, c)
        renderer.render(scene, camera)
        sink.addCanvasFrame(renderer.domElement)
        // Keep the UI alive — yield between bursts of frames.
        if (i % 6 === 5) await new Promise((res) => window.setTimeout(res, 0))
      }
      applyExplode(0)
      camera.position.copy(c.startPos)
      if (!(camera instanceof THREE.PerspectiveCamera)) applyZoom(c.startZoom)
      camera.lookAt(c.startTarget)
      return sink.finish()
    }
    // Animate 0→f→0 (eased out-and-back). One smooth pre-fit zoom (scaled to the
    // fully-exploded radius) instead of per-frame re-fitting, so there's no
    // zoom jitter; the optional orbit is a full 2π turn ending at the start.
    const animateExplode = (target: number, orbit: boolean, durationMs = 4200, onDone?: () => void): void => {
      stopExplodeAnim()
      anim = null // cancel any in-flight flyTo — we own the camera now
      const ctx = explodeCamCtx(target)
      const { startPos, startTarget, startZoom } = ctx
      const t0 = performance.now()
      const step = (): void => {
        const t = Math.min(1, (performance.now() - t0) / durationMs)
        stepExplodeFrame(t, target, orbit, ctx)
        if (t < 1) {
          explodeRaf = requestAnimationFrame(step)
        } else {
          explodeRaf = 0
          applyExplode(0)
          camera.position.copy(startPos)
          if (!(camera instanceof THREE.PerspectiveCamera)) applyZoom(startZoom)
          camera.lookAt(startTarget)
          onDone?.()
        }
      }
      explodeRaf = requestAnimationFrame(step)
    }
    // Record the animation straight off the WebGL canvas. Prefers a real .mp4
    // (Chromium ≥126 muxes mp4 in MediaRecorder); falls back to .webm.
    const recordExplode = async (target: number, orbit: boolean): Promise<boolean> => {
      const canvas = renderer.domElement as HTMLCanvasElement & {
        captureStream?: (fps?: number) => MediaStream
      }
      const download = (blob: Blob, ext: string): void => {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `robot-explode.${ext}`
        a.click()
        window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      }
      // PRIMARY: a proper progressive mp4 via WebCodecs + mp4-muxer (faststart
      // moov up front — QuickTime/Finder-friendly, unlike MediaRecorder's
      // fragmented mp4 which players report as "not a valid file").
      const mp4 = await recordCanvasMp4(canvas, (onDone) =>
        animateExplode(target, orbit, 5200, () => window.setTimeout(onDone, 150))
      )
      if (mp4 && videoBytesLookValid(new Uint8Array(await mp4.arrayBuffer()), 'video/mp4')) {
        download(mp4, 'mp4')
        return true
      }
      // FALLBACK: animated GIF — renders on ALL four platforms (macOS Quick
      // Time can't open webm; Electron can't encode H.264 for mp4).
      const gif = await renderExplodeGif(target, orbit)
      if (gif && gif.size > 2048) {
        download(gif, 'gif')
        return true
      }
      // LAST RESORT: MediaRecorder, but only
      // with a codec PROVEN to encode here — isTypeSupported alone lies, which
      // produced empty "not a valid file" downloads.
      const mime = await probeRecorderMime(canvas)
      if (!mime || !canvas.captureStream) return false
      return new Promise<boolean>((res) => {
        const stream = canvas.captureStream!(30)
        const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 })
        // Name the file from the recorder's ACTUAL negotiated type, not the ask.
        const actualMime = rec.mimeType || mime
        const chunks: Blob[] = []
        rec.ondataavailable = (e): void => {
          if (e.data.size) chunks.push(e.data)
        }
        rec.onstop = (): void => {
          stream.getTracks().forEach((tr) => tr.stop())
          const blob = new Blob(chunks, { type: actualMime })
          void blob.arrayBuffer().then((buf) => {
            // Final sanity check — never hand the user a broken file.
            if (!videoBytesLookValid(new Uint8Array(buf), actualMime)) {
              res(false)
              return
            }
            download(blob, extForMime(actualMime))
            res(true)
          })
        }
        rec.start()
        animateExplode(target, orbit, 5200, () => window.setTimeout(() => rec.stop(), 150))
      })
    }

    zoomApiRef.current = {
      in: () => applyZoom(camera.zoom * 1.2),
      out: () => applyZoom(camera.zoom / 1.2),
      fit: fitView,
      // Double-clicking the % readout: 100% ↔ fit (keyed on the live zoom).
      toggle: () => (Math.abs(camera.zoom - 1) < 0.005 ? fitView() : applyZoom(1)),
      // Home: fly to the view the user chose, else the default isometric framing.
      home: () => {
        if (robotRef.current) showHome(robotRef.current, true)
      },
      followHome: () => {
        // Arriving just after the scene is part of opening; later on, let it be seen to move.
        if (robotRef.current) followHome(robotRef.current, performance.now() - builtAt > 1500)
      },
      view: currentView,
      focusLink,
      snapshotPose,
      setGhosts,
      renderMovie,
      setPinMarker,
      setExplode: applyExplode,
      animateExplode: (f, orbit, onDone) => animateExplode(f, orbit, undefined, onDone),
      recordExplode
    }
    // Every camera change (orbit / pan / wheel-zoom) updates the % readout AND records
    // the view, so an orbited view survives an editor-tab switch (#399) — not just the
    // discrete zoom/home/fit/cube actions.
    const onControlsChange = (): void => {
      syncZoomPct()
      recordCamera()
    }
    controls.addEventListener('change', onControlsChange)
    // A user grabbing the viewport cancels any in-flight camera animation (else
    // the tween and OrbitControls fight over the camera).
    const onControlsStart = (): void => {
      anim = null
      camera.up.set(0, 1, 0)
      viewMoved = true
    }
    controls.addEventListener('start', onControlsStart)

    // Frame the model isometrically + (re)lay a ground grid under it. Called once
    // up-front (primitives) and again when async meshes arrive and grow the box.
    const frameModel = (robot: URDFRobot, animate = false, attempt = 0): boolean => {
      // Flush world matrices BEFORE measuring — a dirty transform frames stale.
      robot.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(robot)
      if (!Number.isFinite(box.min.x) || box.isEmpty()) {
        if (Object.keys(robot.links ?? {}).length === 0) {
          // A robot with no parts yet (a new robot starts empty — there is no
          // placeholder base block): frame a small patch of ground at the origin,
          // so the space shows its grid from the home view, ready for the first part.
          box.set(new THREE.Vector3(-0.06, 0, -0.06), new THREE.Vector3(0.06, 0.06, 0.06))
        } else {
          // The geometry isn't laid out yet (can happen on the very first frame,
          // notably under Electron) — retry next frame instead of bailing and
          // leaving the camera at its default FRONT position (#…). Bounded so a
          // model with nothing to draw doesn't loop; stops if the robot is swapped out.
          if (attempt < 8 && robotRef.current === robot) {
            requestAnimationFrame(() => frameModel(robot, animate, attempt + 1))
          }
          return false // couldn't frame yet (empty box) — caller must not treat this as done
        }
      }
      const size = box.getSize(new THREE.Vector3())
      const centre = box.getCenter(new THREE.Vector3())
      const radius = Math.max(size.x, size.y, size.z, 0.1) * 0.5
      // Home = the top-LEFT-front corner (−X left, +Y up, +Z front) facing us.
      const isoDir = new THREE.Vector3(-1, 1, 1).normalize()
      // Ortho apparent size is set by halfView, so distance is arbitrary; perspective
      // must sit back far enough that the model fits the vertical fov.
      const dist =
        camera instanceof THREE.PerspectiveCamera
          ? (radius * 1.4) / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))
          : radius * 6
      zoomBase = dist
      const destPos = centre.clone().addScaledVector(isoDir, dist)
      layGrid(Math.max(size.x, size.z) * 3 + 0.4, box.min.y)
      if (animate) {
        flyTo(destPos, centre, 1, radius * 1.35, radius)
        return true
      }
      halfView = radius * 1.35 // a little padding around the model (ortho)
      camera.position.copy(destPos)
      controls.target.copy(centre)
      camera.zoom = 1
      controls.update()
      setClip(radius)
      resize()
      return true
    }

    // Frame a NEW robot isometrically, but PRESERVE the camera when the same file
    // is just re-parsed after a build edit (#315a must-fix — no view jump), or when the
    // view remounts after an editor-tab switch (#399, via the module cache). The grid
    // is refreshed to the new bounds either way. `frameKey` is defined above.
    const relayGrid = (robot: URDFRobot): void => {
      robot.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(robot)
      if (box.isEmpty()) return
      const size = box.getSize(new THREE.Vector3())
      layGrid(Math.max(size.x, size.z) * 3 + 0.4, box.min.y)
    }
    // The Build workspace opens at HOME (fit) rather than the preserved camera
    // (#615): frame the model on the FIRST frame of this mount, then record it so a
    // later async mesh-settle keeps the homed view (not a stale cached camera).
    let homedForMount = false
    // The saved home view this scene opened at, if it has: robot.yml can arrive
    // after the first frame.
    let openedAt: HomeView | null = null
    const openAtSavedHome = (robot: URDFRobot): void => {
      const chosen = homeFor(currentFolder || '')
      if (!homeOnMountRef.current || !homedForMount || viewMoved || !chosen || chosen === openedAt) return
      openedAt = chosen
      applyView(robot, chosen, false)
      recordCamera()
    }
    const showHome = (robot: URDFRobot, animate: boolean): boolean => {
      const chosen = homeFor(currentFolder || '')
      if (chosen) {
        applyView(robot, chosen, animate)
        return true
      }
      camera.up.set(0, 1, 0)
      return frameModel(robot, animate)
    }
    // The viewers that keep their camera (the mini one, and an open .urdf) go to the
    // home view when it is new to them: on first opening, and when it is set or reset
    // in Build. After that the camera is the user's to turn. Build opens at home anyway.
    const builtAt = performance.now()
    const followHome = (robot: URDFRobot, animate: boolean): void => {
      if (homeOnMountRef.current || !frameKey || homeViewRef.current.folder !== (currentFolder || '')) return
      // Another robot's file, opened beside the project's own: this home isn't its.
      const own = defRef.current?.robot?.urdf?.replace(/^[/\\]/, '')
      if (!compact && !(own && docPath?.replace(/\\/g, '/').endsWith(`/${own}`))) return
      const chosen = homeFor(currentFolder || '')
      const key = chosen ? JSON.stringify(chosen) : ''
      if ((homeShown.get(frameKey) ?? '') === key) return
      if (!showHome(robot, animate)) return // nothing to frame yet; asked again once meshes load
      homeShown.set(frameKey, key)
      if (!animate) {
        relayGrid(robot)
        recordCamera()
      }
    }
    const framePreservingCamera = (robot: URDFRobot): void => {
      const carried = carryViewRef.current
      if (carried) {
        carryViewRef.current = null
        homedForMount = true
        viewMoved = true
        framedKeyRef.current = frameKey
        applyView(robot, carried, false)
        relayGrid(robot)
        recordCamera()
        return
      }
      if (homeOnMountRef.current && !homedForMount) {
        // Frame HOME — but only mark it done (and record the camera) if it actually
        // framed. The FIRST call fires before async meshes load, so the box is empty
        // and frameModel bails to FRONT; marking "homed" then would let finalize()
        // restore that front camera. Gating on success means finalize (after the
        // meshes settle + the box is real) re-frames home properly. (#…)
        if (frameModel(robot)) {
          homedForMount = true
          framedKeyRef.current = frameKey
          recordCamera()
          openAtSavedHome(robot)
        }
        return
      }
      const saved = cameraStateRef.current
      if (refitNextRef.current) {
        // A just-added object: reframe so it's actually in view (once).
        refitNextRef.current = false
        frameModel(robot)
        framedKeyRef.current = frameKey
        cameraStateRef.current = null
        return
      }
      // Restore the preserved view — either the in-run snapshot (re-parse/mesh-settle),
      // or, on a fresh mount after a tab switch, the module-cached view for this file.
      const restore = saved && framedKeyRef.current === frameKey ? saved : cameraCache.get(frameKey)
      if (restore) {
        halfView = restore.halfView
        camera.position.copy(restore.pos)
        controls.target.copy(restore.target)
        camera.zoom = restore.zoom
        camera.updateProjectionMatrix()
        controls.update()
        framedKeyRef.current = frameKey
        relayGrid(robot)
        resize()
      } else {
        homeShown.delete(frameKey) // framed afresh, so it has yet to go home
        frameModel(robot)
        framedKeyRef.current = frameKey
        // A genuinely new robot: drop any prior camera so the SECOND call this
        // run (finalize/mesh-settle) re-frames THIS model, not the old one.
        cameraStateRef.current = null
      }
      followHome(robot, false)
    }

    let disposed = false
    let robot: URDFRobot | null = null
    let pending = 0 // async meshes still loading
    let ready = false // parse finished (guards mid-parse settles)
    const failed: string[] = []
    let teardownPose = (): void => {} // set when the pose tool wires up (below)
    robotRef.current = null

    // Once the URDF is parsed and all async meshes have settled: reframe (meshes
    // may have grown the model) and surface any that couldn't load.
    const finalize = (): void => {
      if (disposed || !ready || pending > 0 || !robot) return
      framePreservingCamera(robot)
      // Meshes that finished loading async carry the colours the file had when the
      // load began, and aren't outlined yet: this catches both up.
      paintApiRef.current?.paint(linkPaints(contentRef.current))
      if (failed.length) {
        const shown = failed.slice(0, 3).join(', ')
        const more = failed.length > 3 ? ` +${failed.length - 3} more` : ''
        setMeshNote(
          `${failed.length} mesh${failed.length > 1 ? 'es' : ''} couldn't load (${shown}${more}) — showing placeholders.`
        )
      } else {
        setMeshNote(null)
      }
    }
    paintApiRef.current = {
      paint: (paints) => {
        if (!robot) return
        // The selection tint swaps materials and Bone Mode fades them, so both step
        // aside while the real materials change.
        highlightApiRef.current?.apply(null)
        if (boneModeRef.current) boneApiRef.current?.setEnabled(false)
        for (const { link, hex } of paints) paintLink(robot, link, hex)
        if (boneModeRef.current) boneApiRef.current?.setEnabled(true)
        highlightApiRef.current?.apply(selectedLinkRef.current)
      }
    }
    const settle = (): void => {
      pending -= 1
      finalize()
    }

    // Resolve meshes against the URDF's folder: a `packages` resolver maps every
    // `package://<pkg>/rel` to `<base>/rel`, and `workingPath` handles plain
    // relative refs. We read the file through the app's fs (binary-safe for STL)
    // — no web server, works straight from the workspace.
    const base = effectiveBase ? effectiveBase.replace(/[/\\]+$/, '') : ''
    const loader = new URDFLoader()
    loader.parseVisual = true
    loader.parseCollision = false
    if (base) {
      loader.packages = () => base
      loader.workingPath = base + '/' // resolves plain relative mesh refs
    }
    loader.loadMeshCb = (path, manager, material, done): void => {
      const mat = (material as THREE.Material | null) ?? null
      pending += 1
      const ok = (obj: THREE.Object3D): void => {
        if (disposed) return
        done(obj)
        applyHiddenLayers(robotRef.current, hiddenRef.current)
        settle()
      }
      const fail = (): void => {
        if (disposed) return
        failed.push(baseName(path))
        done(placeholderMesh(mat))
        applyHiddenLayers(robotRef.current, hiddenRef.current)
        settle()
      }
      // One loader for every kind (#742); `null` covers unsupported, unreadable
      // and unparseable alike, and the placeholder + note stay this view's job.
      void loadMeshObject(path, { manager, material: mat })
        .then((obj) => {
          if (disposed) return
          if (obj) ok(obj)
          else fail()
        })
        .catch(fail)
    }

    try {
      // URDF is Z-up; rotate into three's Y-up so it stands. `workingPath` (set
      // above) resolves relative mesh refs; loadMeshCb fires (async) during
      // parse, so meshes populate after this returns.
      robot = loader.parse(content)
      // A `<robot>` with no links yet is a valid robot: a new one starts EMPTY (no
      // placeholder base block) and the first part added becomes its base. Only a
      // document that isn't a robot at all is an error.
      if (!robot || (Object.keys(robot.links).length === 0 && !/<robot[\s>]/i.test(content))) {
        setError('This file has no URDF links to show.')
        setInfo(null)
      } else {
        robot.rotation.x = -Math.PI / 2
        scene.add(robot)
        setError(null)
        setInfo({
          name: robot.robotName || robot.name || 'robot',
          joints: Object.keys(robot.joints).length,
          links: Object.keys(robot.links).length
        })
        framePreservingCamera(robot) // frame a new robot; keep the camera on an edit

        if (!poseUI) {
          // DOCKED MINI VIEWER (#409): the pose-tool seeding below is gated to the full
          // view, so seed the minimum the compact viewer needs to RECALL a saved pose —
          // a live robot handle + movable-joint meta at a neutral rest — then load the
          // saved poses for the dropdown. Preview-only: the compact view never writes
          // robot.yml (create/rename/delete stay in the full pose tool).
          const meta = extractJoints(robot)
          robotRef.current = robot
          const initial: Record<string, number> = {}
          for (const m of meta) {
            if (m.isMimic) continue
            const v = clamp(0, m.lower, m.upper)
            initial[m.name] = v
            robot.setJointValue(m.name, v)
          }
          setJointMeta(meta)
          setValues(initial)
          setPoses([]) // clear synchronously so a model switch can't flash the old list
          void (async () => {
            try {
              const def = await window.api.robot.load(currentFolder || undefined)
              if (disposed || !robotRef.current) return
              const ps = (def.robot ?? {}).poses
              setPoses(Array.isArray(ps) ? ps : [])
            } catch {
              /* no robot.yml — nothing to recall */
            }
          })()
        }

        if (poseUI) {
          // POSE TOOL (#312): expose the movable joints, seed a neutral pose, then
          // overlay the saved KRF overrides / defaultPose / poses from robot.yml.
          const meta = extractJoints(robot)
          robotRef.current = robot
          applyHiddenLayers(robot, hiddenRef.current)
          const initial: Record<string, number> = {}
          for (const m of meta) {
            if (m.isMimic) continue
            const v = clamp(0, m.lower, m.upper)
            initial[m.name] = v
            robot.setJointValue(m.name, v)
          }
          defaultPoseRef.current = { ...initial }
          setJointMeta(meta)
          setValues(initial)
          setOverrides({})
          setPoses([])
          setMeasureDist(null)

          void (async () => {
            try {
              const def = await loadSettled()
              if (disposed || !robotRef.current) return
              defRef.current = def
              rememberHome(def)
              openAtSavedHome(robotRef.current)
              const model = def.robot ?? {}
              setChosenBase(typeof model.baseLink === 'string' ? model.baseLink : null)
              // Limits are edited via the joint dialog now (URDF <limit>); ignore the
              // retired robot.yml `joints` OVERRIDE layer so a legacy override can't
              // silently clamp the sliders below a widened URDF limit (#312).
              const ov = {} as Record<string, { min?: number; max?: number }>
              const dp = model.defaultPose ?? {}
              const nv = { ...initial }
              for (const m of meta) {
                if (m.isMimic) continue
                const lim = effectiveLimit(m, ov[m.name])
                nv[m.name] =
                  typeof dp[m.name] === 'number'
                    ? clamp(toNative(m.type, dp[m.name]), lim.lower, lim.upper)
                    : clamp(nv[m.name], lim.lower, lim.upper)
                robot.setJointValue(m.name, nv[m.name])
              }
              defaultPoseRef.current = { ...nv } // "Reset" returns to the saved default
              jointRollRef.current = { ...(model.jointRoll ?? {}) } // remembered joint rolls
              jointNormalRef.current = { ...(model.jointNormal ?? {}) } // remembered mating normals
              jointMateRef.current = { ...(model.jointMate ?? {}) }
              jointFixingsRef.current = { ...(model.jointFixings ?? {}) }
              startAtRef.current = { ...(model.defaultPose ?? {}) }
              setOverrides(ov)
              setPoses(Array.isArray(model.poses) ? model.poses : [])
              setValues(nv)
              // Motion timeline + mirror pairs (#314) — seed ONCE per folder, so a
              // content-only rerun (e.g. after an STL import) doesn't clobber
              // unsaved timeline edits still inside the save debounce.
              const folderKey = currentFolder || ''
              if (timelineLoadedFolder.current !== folderKey) {
                timelineLoadedFolder.current = folderKey
                const tl = model.timeline
                const loaded = tl && Array.isArray(tl.tracks) ? (tl as MotionTimeline) : EMPTY_TIMELINE
                timelineRef.current = loaded
                setTimeline(loaded)
                const movable = meta.filter((m) => !m.isMimic).map((m) => m.name)
                setMirrorPairs(
                  Array.isArray(model.mirror) && model.mirror.length
                    ? model.mirror
                    : autoMirrorPairs(movable)
                )
              }
              // Pose sequence (#415) — seed once per folder alongside the timeline.
              if (seqLoadedFolder.current !== folderKey) {
                seqLoadedFolder.current = folderKey
                const seq = Array.isArray(model.sequences) ? model.sequences[0] : undefined
                const loadedSeq = seq && Array.isArray(seq.steps) ? (seq as MotionSequence) : EMPTY_SEQUENCE
                sequenceRef.current = loadedSeq
                setSequence(loadedSeq)
                seqPlayheadRef.current = 0
                setSeqPlayhead(0)
                setSeqPlaying(false)
              }
            } catch {
              // No robot.yml (or unreadable) — keep the neutral pose.
            }
          })()

          // MEASURE TOOL (#312): click two points on the model → distance readout.
          const raycaster = new THREE.Raycaster()
          const ndc = new THREE.Vector2()
          const pts: THREE.Vector3[] = []
          const markerMat = new THREE.MeshBasicMaterial({ color: 0xc8a24a, depthTest: false })
          const lineMat = new THREE.LineDashedMaterial({ color: 0xc8a24a, depthTest: false, transparent: true })
          const markers: THREE.Mesh[] = []
          let line: THREE.Line | null = null
          let label: THREE.Sprite | null = null
          const disposeLabel = (): void => {
            if (!label) return
            scene.remove(label)
            const m = label.material as THREE.SpriteMaterial
            m.map?.dispose()
            m.dispose()
            label = null
          }
          // A floating pill showing the distance, centred on the dashed line.
          const showMeasureLabel = (text: string, at: THREE.Vector3): void => {
            disposeLabel()
            const c = document.createElement('canvas')
            c.width = 256
            c.height = 72
            const ctx = c.getContext('2d')!
            ctx.fillStyle = 'rgba(18, 19, 22, 0.86)'
            ctx.fillRect(8, 14, 240, 44)
            ctx.strokeStyle = '#c8a24a'
            ctx.lineWidth = 3
            ctx.strokeRect(8, 14, 240, 44)
            ctx.fillStyle = '#f0e4bf'
            ctx.font = 'bold 34px sans-serif'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(text, 128, 38)
            const tex = new THREE.CanvasTexture(c)
            tex.anisotropy = 4
            label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }))
            const w = halfView * 0.95
            label.scale.set(w, (w * 72) / 256, 1)
            label.position.copy(at)
            label.renderOrder = 1000
            scene.add(label)
          }
          const clearMeasure = (): void => {
            pts.length = 0
            markers.forEach((m) => {
              scene.remove(m)
              m.geometry.dispose()
            })
            markers.length = 0
            if (line) {
              scene.remove(line)
              line.geometry.dispose()
              line = null
            }
            disposeLabel()
          }
          measureApiRef.current = { clear: clearMeasure }
          let downX = 0
          let downY = 0
          const onDown = (e: PointerEvent): void => {
            downX = e.clientX
            downY = e.clientY
          }
          const onUp = (e: PointerEvent): void => {
            if (!measureActiveRef.current || !robotRef.current) return
            // Ignore orbit drags — only a near-stationary click places a point.
            if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return
            const rect = renderer.domElement.getBoundingClientRect()
            ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
            ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
            raycaster.setFromCamera(ndc, camera)
            const hit = raycaster.intersectObject(robotRef.current, true)[0]
            if (!hit) return
            if (pts.length >= 2) clearMeasure()
            const p = hit.point.clone()
            pts.push(p)
            const dot = new THREE.Mesh(new THREE.SphereGeometry(halfView * 0.03 + 0.002, 12, 12), markerMat)
            dot.position.copy(p)
            dot.renderOrder = 999
            scene.add(dot)
            markers.push(dot)
            if (pts.length === 2) {
              lineMat.dashSize = halfView * 0.05
              lineMat.gapSize = halfView * 0.03
              line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat)
              line.computeLineDistances() // required for the dashes to render
              line.renderOrder = 998
              scene.add(line)
              const mm = pts[0].distanceTo(pts[1]) * 1000
              setMeasureDist(mm)
              const text = mm < 1000 ? `${mm.toFixed(1)} mm` : `${(mm / 1000).toFixed(3)} m`
              showMeasureLabel(text, pts[0].clone().add(pts[1]).multiplyScalar(0.5))
            } else {
              setMeasureDist(null)
              disposeLabel()
            }
          }
          // BLOCK BUILDER (#315a): push/pull a primitive face to resize (opposite
          // face stays put) + a selection outline. Active when the build dock is
          // open and NOT measuring — one guarded pointer path on this canvas.
          const buildRay = new THREE.Raycaster()
          const buildNdc = new THREE.Vector2()
          const camDir = new THREE.Vector3()
          // The URDF link an object belongs to (walk up to the marked URDFLink). Declared
          // HERE — before applyHighlight uses it below — so re-selecting on an effect
          // re-run (e.g. after adding a joint) can't hit a temporal-dead-zone crash.
          const ownerLinkName = (obj: THREE.Object3D | null): string | null => {
            let o = obj
            while (o && !(o as unknown as { isURDFLink?: boolean }).isURDFLink) o = o.parent
            return (o as unknown as { urdfName?: string } | null)?.urdfName ?? null
          }
          // Selection highlight: tint the one selected block LIGHT BLUE, keeping the
          // material's shading (so the sides still shade rather than going flat). Only
          // ever ONE block is highlighted — clearHighlight() restores the previous one
          // first — even when blocks are joined into a chain.
          const HL_BLUE = new THREE.Color(0x9db8dd)
          let highlight: {
            entries: { mesh: THREE.Mesh; origMat: THREE.Material | THREE.Material[]; tint: THREE.Material[] }[]
          } | null = null
          const clearHighlight = (): void => {
            if (!highlight) return
            for (const e of highlight.entries) {
              e.mesh.material = e.origMat
              e.tint.forEach((m) => m.dispose())
            }
            highlight = null
          }
          const applyHighlight = (link: string | null): void => {
            clearHighlight()
            const r = robotRef.current
            if (!link || !r || !r.links[link] || link === trueColorLinkRef.current) return
            const entries: {
              mesh: THREE.Mesh
              origMat: THREE.Material | THREE.Material[]
              tint: THREE.Material[]
            }[] = []
            r.links[link].traverse((o) => {
              const mesh = o as THREE.Mesh
              // A joined child link nests under its parent in the scene graph, so only
              // tint meshes this link actually OWNS — never the joined neighbours.
              if (!mesh.isMesh || ownerLinkName(mesh) !== link) return
              const origMat = mesh.material
              const mk = (m: THREE.Material): THREE.Material => {
                const c = m.clone() as THREE.MeshStandardMaterial
                // A real TINT (lerp the block's own colour 60% toward blue), not a flat
                // replace — so a link's custom colour still reads through the highlight.
                // It is truer to "keep the material's shading". A subtle
                // emissive blue glow keeps the selection legible even when the custom
                // colour is ALREADY near HL_BLUE (where the lerp alone barely moves it).
                if ('color' in c && c.color) c.color.lerp(HL_BLUE, 0.6)
                if ('emissive' in c && c.emissive) {
                  c.emissive = HL_BLUE.clone()
                  c.emissiveIntensity = 0.2
                }
                return c
              }
              const tint = Array.isArray(origMat) ? origMat.map(mk) : [mk(origMat)]
              mesh.material = Array.isArray(origMat) ? tint : tint[0]
              entries.push({ mesh, origMat, tint })
            })
            highlight = { entries }
          }
          highlightApiRef.current = { apply: applyHighlight }
          applyHighlight(selectedLinkRef.current) // survive re-parse

          const buildActive = (): boolean => buildToolsRef.current && !measureActiveRef.current
          const buildNdcFrom = (e: PointerEvent): void => {
            const rect = renderer.domElement.getBoundingClientRect()
            buildNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
            buildNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
          }
          const applyPreview = (
            kind: PrimitiveKind,
            m: THREE.Mesh,
            g: THREE.Object3D,
            dims: number[],
            origin: [number, number, number]
          ): void => {
            if (kind === 'box') m.scale.set(dims[0], dims[1], dims[2])
            else if (kind === 'cylinder') m.scale.set(dims[0], dims[1], dims[0])
            else m.scale.set(dims[0], dims[0], dims[0])
            g.position.set(origin[0], origin[1], origin[2])
          }
          const dimText = (kind: PrimitiveKind, face: FaceEdit, dims: number[]): string => {
            const v = (x: number): number => Math.round(x * 1000)
            if (kind === 'sphere') return `⌀ ${v(dims[0] * 2)} mm`
            if (kind === 'cylinder') return face.dim === 1 ? `length ${v(dims[1])} mm` : `⌀ ${v(dims[0] * 2)} mm`
            return `${v(dims[face.dim])} mm`
          }
          type Drag = {
            link: string
            kind: PrimitiveKind
            face: FaceEdit
            dims0: number[]
            origin0: [number, number, number]
            mesh: THREE.Mesh
            group: THREE.Object3D
            nWorld: THREE.Vector3
            plane: THREE.Plane
            anchor: THREE.Vector3
            preview: { dims: number[]; origin: [number, number, number] } | null
          }
          let drag: Drag | null = null
          let bDownX = 0
          let bDownY = 0

          // Snap-handle pool (Fusion-style dots on a hovered/target face) — small
          // TRANSLUCENT discs laid FLAT on the surface (oriented by the face normal) so
          // they read as painted onto the face rather than floating in front of it.
          // Shared geometry/materials; discs never intercept a raycast.
          const zAxis = new THREE.Vector3(0, 0, 1)
          const snapGroup = new THREE.Group()
          scene.add(snapGroup)
          const discGeo = new THREE.CircleGeometry(1, 28) // unit disc in XY, +Z normal
          // Role-distinct glyph geometries (#411), all unit-sized in the XY plane so
          // they orient to the face normal + scale by `r` like the disc: a square for a
          // corner, a diamond (square baked at 45°) for an edge, a ring for a hole.
          const squareGeo = new THREE.PlaneGeometry(1.6, 1.6)
          const diamondGeo = new THREE.PlaneGeometry(1.6, 1.6)
          diamondGeo.rotateZ(Math.PI / 4)
          const boxGeo = new THREE.BufferGeometry().setFromPoints(
            [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => new THREE.Vector3(x, y, 0))
          )
          const ringPts: THREE.Vector3[] = []
          for (let a = 0; a < 32; a++) {
            const t = (a / 32) * Math.PI * 2
            ringPts.push(new THREE.Vector3(Math.cos(t), Math.sin(t), 0))
          }
          const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts)
          const handleMat = new THREE.MeshBasicMaterial({
            color: 0xbfe0ff,
            transparent: true,
            opacity: 0.4,
            side: THREE.DoubleSide,
            depthTest: false,
            depthWrite: false
          })
          const handleMatOn = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            depthTest: false,
            depthWrite: false
          })
          const ringMat = new THREE.LineBasicMaterial({
            color: 0xbfe0ff,
            transparent: true,
            opacity: 0.6,
            depthTest: false,
            depthWrite: false
          })
          const ringMatOn = new THREE.LineBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.95,
            depthTest: false,
            depthWrite: false
          })
          // Build the glyph for a snap role (#411). Meshes for filled glyphs, a line
          // loop for the hole ring; the caller positions/orients/scales it.
          const glyphFor = (role: string, active: boolean): THREE.Object3D => {
            const fill = active ? handleMatOn : handleMat
            switch (role) {
              case 'hole':
                return new THREE.LineLoop(ringGeo, active ? ringMatOn : ringMat)
              case 'corner':
                return new THREE.Mesh(squareGeo, fill)
              case 'edge':
                return new THREE.Mesh(diamondGeo, fill)
              default: // 'centre' → small dot, 'outline'/fallback → disc
                return new THREE.Mesh(discGeo, fill)
            }
          }
          const clearHandles = (): void => {
            snapGroup.clear()
          }
          const showHandles = (
            pts: THREE.Vector3[],
            roles: string[],
            activeIdx: number,
            normal?: THREE.Vector3 | THREE.Vector3[]
          ): void => {
            snapGroup.clear()
            // Pale blue shows on the dark view and disappears on the white one.
            const light = themeIsLight()
            for (const m of [handleMat, ringMat]) m.color.set(light ? 0x2f6db5 : 0xbfe0ff)
            for (const m of [handleMatOn, ringMatOn]) m.color.set(light ? 0x174a86 : 0xffffff)
            const r = halfView * 0.025
            pts.forEach((p, i) => {
              const n = Array.isArray(normal) ? normal[i] : normal
              const q = n ? new THREE.Quaternion().setFromUnitVectors(zAxis, n.clone().normalize()) : null
              const role = roles[i] ?? 'point'
              const active = i === activeIdx
              const g = glyphFor(role, active)
              g.position.copy(p)
              if (q) g.quaternion.copy(q) // lie flat on the face
              else g.quaternion.copy(camera.quaternion) // billboard fallback
              // A centre 'dot' is smaller so it doesn't read like the 'outline' disc.
              const base = role === 'centre' || isBoxRole(role) ? r * 0.6 : r
              g.scale.setScalar(active ? base * 1.8 : base)
              g.renderOrder = 998
              g.raycast = () => {}
              snapGroup.add(g)
            })
          }
          const mmv = (m: number): number => Math.round(m * 1000)
          // Classify the hovered face + return its world snap handles.
          const hitToHandles = (
            hit: THREE.Intersection,
            link: string,
            geom: PrimitiveGeom
          ): { pts: THREE.Vector3[]; roles: string[]; face: FaceEdit } => {
            const linkObj = robotRef.current!.links[link]
            const mesh = hit.object as THREE.Mesh
            const nW = hit.face!.normal.clone().transformDirection(mesh.matrixWorld).normalize()
            const q = new THREE.Quaternion()
            linkObj.getWorldQuaternion(q)
            const nL = nW.clone().applyQuaternion(q.invert())
            const face = classifyFace([nL.x, nL.y, nL.z], geom.kind)
            const sp = faceSnapPoints(geom, face)
            const m = linkObj.matrixWorld
            return {
              pts: sp.map((s) => new THREE.Vector3(s.p[0], s.p[1], s.p[2]).applyMatrix4(m)),
              roles: sp.map((s) => s.role),
              face
            }
          }
          const nearestScreen = (pts: THREE.Vector3[], e: PointerEvent): { index: number; distPx: number } => {
            const rect = renderer.domElement.getBoundingClientRect()
            const px = e.clientX - rect.left
            const py = e.clientY - rect.top
            let index = -1
            let best = Infinity
            pts.forEach((p, i) => {
              const v = p.clone().project(camera)
              // Reject points behind the camera / outside the depth frustum: their
              // mirrored NDC would otherwise masquerade as a nearby on-screen snap.
              if (!(v.z >= -1 && v.z <= 1)) return
              const sx = (v.x * 0.5 + 0.5) * rect.width
              const sy = (-v.y * 0.5 + 0.5) * rect.height
              if (!Number.isFinite(sx) || !Number.isFinite(sy)) return
              const d = Math.hypot(sx - px, sy - py)
              if (d < best) {
                best = d
                index = i
              }
            })
            return { index, distPx: best }
          }
          // A HOLE centre is a joint's natural target but hard to hit dead-on (it sits
          // over empty space). Bias toward one within a generous radius so it STICKS even
          // when an edge midpoint is marginally closer — otherwise the target flicks off
          // the hole as you move to click it. Only role 'hole' is magnetised (NOT the
          // 'outline' = face centroid every mesh face has, which would swallow edge picks
          // on small faces). Falls back to the plain nearest.
          const nearestSnap = (
            pts: THREE.Vector3[],
            roles: string[],
            e: PointerEvent
          ): { index: number; distPx: number } => {
            const rect = renderer.domElement.getBoundingClientRect()
            const px = e.clientX - rect.left
            const py = e.clientY - rect.top
            let best = { index: -1, distPx: Infinity }
            let hole = { index: -1, distPx: Infinity }
            pts.forEach((p, i) => {
              const v = p.clone().project(camera)
              if (!(v.z >= -1 && v.z <= 1)) return
              const sx = (v.x * 0.5 + 0.5) * rect.width
              const sy = (-v.y * 0.5 + 0.5) * rect.height
              if (!Number.isFinite(sx) || !Number.isFinite(sy)) return
              const d = Math.hypot(sx - px, sy - py)
              if (d < best.distPx) best = { index: i, distPx: d }
              if (roles[i] === 'hole' && d < hole.distPx) hole = { index: i, distPx: d }
            })
            // Pointing right at another point still means that one.
            return hole.index >= 0 && hole.distPx <= SNAP_PX.hole && best.distPx > SNAP_PX.move / 2 ? hole : best
          }

          // ── Resize (push/pull tool) ──
          const startResize = (e: PointerEvent): void => {
            const editName = selectedLinkRef.current ?? editLinkRef.current
            if (!editName || !robotRef.current) return
            const linkObj = robotRef.current.links[editName]
            const geom = readPrimitive(contentRef.current, editName)
            if (!linkObj || !geom) return
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)
            const hit = buildRay.intersectObject(linkObj, true).find((h) => h.face)
            if (!hit || !hit.face || ownerLinkName(hit.object) !== editName) return
            const mesh = hit.object as THREE.Mesh
            const group = mesh.parent
            if (!group) return
            const nWorld = hit.face.normal.clone().transformDirection(mesh.matrixWorld).normalize()
            const q = new THREE.Quaternion()
            linkObj.getWorldQuaternion(q)
            const nLink = nWorld.clone().applyQuaternion(q.invert())
            const face = classifyFace([nLink.x, nLink.y, nLink.z], geom.kind)
            camera.getWorldDirection(camDir)
            drag = {
              link: editName,
              kind: geom.kind,
              face,
              dims0: geom.dims,
              origin0: geom.origin,
              mesh,
              group,
              nWorld,
              plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, hit.point),
              anchor: hit.point.clone(),
              preview: null
            }
            controls.enabled = false
            ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
          }

          // ── Move tool ──
          type Move = {
            link: string
            group: Set<string> // the link and everything it carries
            jointObj: THREE.Object3D
            oldXyz: THREE.Vector3
            parentBasis: number[]
            grab: THREE.Vector3
            anchor: THREE.Vector3
            plane: THREE.Plane
            newXyz: THREE.Vector3
          }
          let move: Move | null = null
          // A press on a part that can't move because it is joined to the base:
          // explained once it turns into a drag (a plain press only selects).
          let held: JointFull | null = null
          const startMove = (e: PointerEvent): void => {
            const robot = robotRef.current
            if (!robot) return
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)
            const hit = buildRay.intersectObject(robot, true).find((h) => h.face)
            if (!hit || !hit.face) return
            const pressed = ownerLinkName(hit.object)
            if (!pressed) return
            setSelectedLink(pressed)
            // Parts joined with the Join tool move as one: find the part of the
            // group whose own joint is free to slide (jointNormal marks a joint
            // the Join tool made).
            const target = moveTarget(contentRef.current, pressed, (j) => !!jointNormalRef.current[j.name])
            if (!target) return // the base: everything else moves around it
            if ('heldBy' in target) {
              held = target.heldBy
              controls.enabled = false
              ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
              return
            }
            const { link } = target
            const joint = readJoint(contentRef.current, link)
            const linkObj = robot.links[link]
            const jointObj = linkObj?.parent
            const geom = readPrimitive(contentRef.current, pressed) // null for mesh links
            const parentLink = jointObj?.parent
            // A mesh has no primitive geometry → no face snap points, but it can
            // still be moved (grab the hit point). Only the ROOT (no joint) is barred.
            if (!joint || !jointObj || !linkObj || !parentLink) return
            robot.updateMatrixWorld(true)
            const parentBasis = [...new THREE.Matrix3().setFromMatrix4(parentLink.matrixWorld).elements]
            let grab = hit.point.clone()
            if (geom) {
              const { pts } = hitToHandles(hit, pressed, geom)
              const near = nearestScreen(pts, e)
              if (near.index >= 0) grab = pts[near.index].clone()
            }
            camera.getWorldDirection(camDir)
            move = {
              link,
              group: subtreeOf(contentRef.current, link),
              jointObj,
              oldXyz: jointObj.position.clone(),
              parentBasis,
              grab,
              anchor: hit.point.clone(),
              plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, hit.point),
              newXyz: jointObj.position.clone()
            }
            controls.enabled = false
            ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
          }

          // ── Grab / IK tool (#410): grab a link + drag; the movable-joint chain from
          // the base to it re-poses (CCD) so the grabbed point follows the cursor. ──
          type Grab = {
            link: string // the grabbed (end-effector) link
            localOffset: THREE.Vector3 // grabbed point in that link's LOCAL frame
            plane: THREE.Plane // camera-facing drag plane
            joints: string[] // participating movable joints, NEAREST-to-effector first
            reversed: Set<string> // joints on the PINNED side: turning them moves the body
          }
          let grab: Grab | null = null
          // The non-mimic revolute/continuous joints on the chain from `endLink` up to
          // the root, nearest-to-effector first — the joints IK is allowed to turn.
          const ikChainJoints = (endLink: string): { joint: string; reversed: boolean }[] => {
            const byChild = new Map(readAllJoints(contentRef.current).map((j) => [j.child, j]))
            // With a part pinned the chain runs to THAT part instead of the root
            // (robot-body.ts ▸ pinChain), so dragging the body bends the planted leg.
            return pinChain(endLink, pinRef.current.link, (l) => {
              const j = byChild.get(l) // the joint whose child is `l` (its parent joint)
              return j ? { joint: j.name, parent: j.parent } : undefined
            }).filter((c) => {
              const m = metaRef.current.find((x) => x.name === c.joint)
              return !!m && !m.isMimic && (m.type === 'revolute' || m.type === 'continuous')
            })
          }
          const startGrab = (e: PointerEvent): void => {
            const robot = robotRef.current
            if (!robot) return
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)
            const hit = buildRay.intersectObject(robot, true).find((h) => h.face)
            if (!hit || !hit.face) return
            const link = ownerLinkName(hit.object)
            if (!link || !robot.links[link]) return
            if (pinPickRef.current(link)) return // Pin was waiting for a part: this is it
            const chain = ikChainJoints(link)
            const joints = chain.map((c) => c.joint)
            if (!joints.length) return // the base, or no movable ancestor joint → no-op
            poseGestureRef.current.begin() // undo checkpoint (Animate)
            setSelectedLink(link)
            robot.updateMatrixWorld(true)
            camera.getWorldDirection(camDir)
            grab = {
              link,
              localOffset: robot.links[link].worldToLocal(hit.point.clone()),
              plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, hit.point),
              joints,
              reversed: new Set(chain.filter((c) => c.reversed).map((c) => c.joint))
            }
            controls.enabled = false
            ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
          }
          // Solve one drag frame: move the grabbed point toward the cursor's plane target.
          const dragGrab = (e: PointerEvent): void => {
            const robot = robotRef.current
            if (!grab || !robot) return
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)
            const target = new THREE.Vector3()
            if (!buildRay.ray.intersectPlane(grab.plane, target)) return
            robot.updateMatrixWorld(true)
            const eff = robot.links[grab.link].localToWorld(grab.localOffset.clone())
            const p = new THREE.Vector3()
            const ax = new THREE.Vector3()
            const ikJoints: IkJoint[] = grab.joints.map((name) => {
              const j = robot.joints[name]
              j.getWorldPosition(p)
              ax.copy(j.axis).transformDirection(j.matrixWorld).normalize()
              // With the far end pinned, this joint swings the dragged side the other way.
              if (grab!.reversed.has(name)) ax.negate()
              const m = metaRef.current.find((x) => x.name === name)
              const lim = m
                ? effectiveLimit(m, overridesRef.current[name])
                : { lower: -Math.PI, upper: Math.PI }
              return {
                pivot: [p.x, p.y, p.z],
                axis: [ax.x, ax.y, ax.z],
                angle: j.angle,
                lower: lim.lower,
                upper: lim.upper
              }
            })
            const solved = solveCCD(ikJoints, [eff.x, eff.y, eff.z], [target.x, target.y, target.z], {
              iterations: 6
            })
            grab.joints.forEach((name, i) => robot.setJointValue(name, solved[i]))
            mirrorLiveRef.current(grab.joints) // Animate + Mirror: the other side follows
            pinRef.current.hold() // the pinned part stays; the body moves now, not a frame late
            robot.updateMatrixWorld(true)
          }
          // Push the grabbed chain's final joint angles into React `values` so the pose
          // sliders reflect the new pose and it's savable via Save Pose. No URDF write.
          const finishGrab = (): void => {
            const robot = robotRef.current
            if (!grab) return
            const joints = grab.joints
            grab = null
            controls.enabled = true
            if (!robot) return
            setValues((v) => {
              const next = { ...v }
              for (const name of joints) {
                const a = robot.joints[name]?.angle
                if (typeof a === 'number') next[name] = a
              }
              return next
            })
            // Sync every joint the drag moved (mirror partners too) + undo step.
            poseGestureRef.current.commit()
          }

          // ── Join tool (#354): click a point on two blocks to connect them ──
          // Markers are a CIRCLE laid flat on the picked face + an X/Y/Z axis triad
          // (Z = the face normal) so the pick reads accurately in 3-D from any angle.
          // Committed pick markers: component 1 (parent) = GREEN, component 2 (child)
          // = BLUE — a filled translucent disc laid on the face + a bright ring, both
          // drawn on top of the geometry (depthTest off) so they're always visible.
          const jointMatParent = new THREE.LineBasicMaterial({ color: 0x2f6fd0, depthTest: false })
          const jointMatChild = new THREE.LineBasicMaterial({ color: 0xd8602a, depthTest: false })
          const mkDisc = (color: number): THREE.MeshBasicMaterial =>
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: 0.3,
              side: THREE.DoubleSide,
              depthTest: false,
              depthWrite: false
            })
          const jointDiscParent = mkDisc(0x2f6fd0)
          const jointDiscChild = mkDisc(0xd8602a)
          const axisMatX = new THREE.LineBasicMaterial({ color: 0xff5566, depthTest: false })
          const axisMatY = new THREE.LineBasicMaterial({ color: 0x55dd66, depthTest: false })
          const axisMatZ = new THREE.LineBasicMaterial({ color: 0x5599ff, depthTest: false })
          const circlePts = (r: number): THREE.Vector3[] => {
            const a: THREE.Vector3[] = []
            for (let i = 0; i <= 40; i++) {
              const t = (i / 40) * Math.PI * 2
              a.push(new THREE.Vector3(Math.cos(t) * r, Math.sin(t) * r, 0))
            }
            return a
          }
          let parentMarker: THREE.Group | null = null
          let childMarker: THREE.Group | null = null
          const disposeMarker = (g: THREE.Group | null): void => {
            if (!g) return
            scene.remove(g)
            g.traverse((o) => {
              const l = o as THREE.Line
              // Dispose per-marker line geometries; never the shared disc geometry.
              if (l.geometry && l.geometry !== discGeo) l.geometry.dispose()
            })
          }
          // Fusion-style: fade ONLY the first-picked block (so it's obviously chosen
          // and can't be re-picked as the second). The block's material is usually
          // SHARED across links (e.g. everything uses "steel"), so editing it in place
          // would fade the whole robot — instead we swap in a transparent CLONE for
          // just this link's mesh and restore (+ dispose the clone) on un-dim.
          type DimMat = THREE.Material & { transparent: boolean; opacity: number }
          let dimmed: {
            mesh: THREE.Mesh
            orig: THREE.Material | THREE.Material[]
            clones: THREE.Material[]
          }[] = []
          const dimLink = (link: string | null): void => {
            for (const d of dimmed) {
              d.mesh.material = d.orig
              d.clones.forEach((c) => c.dispose())
            }
            dimmed = []
            const lo = link && robotRef.current?.links[link]
            if (!lo) return
            lo.traverse((o) => {
              const mesh = o as THREE.Mesh
              if (!mesh.isMesh || ownerLinkName(mesh) !== link) return
              const orig = mesh.material
              const mk = (m: THREE.Material): THREE.Material => {
                const c = m.clone() as DimMat
                c.transparent = true
                c.opacity = 0.28
                return c
              }
              const clones = Array.isArray(orig) ? orig.map(mk) : [mk(orig)]
              mesh.material = Array.isArray(orig) ? clones : clones[0]
              dimmed.push({ mesh, orig, clones })
            })
          }
          const clearJointMarkers = (): void => {
            disposeMarker(parentMarker)
            disposeMarker(childMarker)
            parentMarker = null
            childMarker = null
            dimLink(null) // un-fade the first block
            clearHoverMarker() // drop the on-surface hover target
            hoverSnaps = null
            lockedIndex = null // a fresh Join session must not inherit a stale snap-lock
          }
          // Callouts for the open joint's two parts: each name clear of the robot, with a
          // thin line to its part. A few times a second (and only when the view changed)
          // the robot is drawn small, one flat colour per part, to see where each part
          // shows and where there is free space; in between, the callouts follow the camera.
          const MASK_CELL = 8
          const maskScene = new THREE.Scene()
          maskScene.background = new THREE.Color(0x000000)
          maskScene.matrixWorldAutoUpdate = false
          const maskMats = [0x0000ff, 0xff0000, 0x00ff00].map(
            (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false })
          )
          const maskTarget = new THREE.WebGLRenderTarget(1, 1)
          let maskPixels = new Uint8Array(4)
          const drawMask = (moves: string | null, stays: string | null, w: number, h: number): PartMask => {
            const mw = Math.max(1, Math.ceil(w / MASK_CELL))
            const mh = Math.max(1, Math.ceil(h / MASK_CELL))
            if (maskTarget.width !== mw || maskTarget.height !== mh) {
              maskTarget.setSize(mw, mh)
              maskPixels = new Uint8Array(mw * mh * 4)
            }
            // Stand-ins that share each mesh's shape: the robot's own materials (tints,
            // fades) are never touched.
            maskScene.clear()
            robotRef.current?.traverseVisible((o) => {
              const mesh = o as THREE.Mesh
              if (!mesh.isMesh) return
              const link = ownerLinkName(mesh)
              const stand = new THREE.Mesh(mesh.geometry, maskMats[link === moves ? 1 : link === stays ? 2 : 0])
              stand.matrixWorld.copy(mesh.matrixWorld)
              stand.matrixAutoUpdate = false
              maskScene.add(stand)
            })
            const was = renderer.getRenderTarget()
            renderer.setRenderTarget(maskTarget)
            renderer.clear()
            renderer.render(maskScene, camera)
            renderer.readRenderTargetPixels(maskTarget, 0, 0, mw, mh, maskPixels)
            renderer.setRenderTarget(was)
            maskScene.clear()
            const cells = new Uint8Array(mw * mh)
            for (let y = 0; y < mh; y++) {
              for (let x = 0; x < mw; x++) {
                const i = ((mh - 1 - y) * mw + x) * 4 // GL rows run bottom to top
                cells[y * mw + x] =
                  maskPixels[i] > 127 ? MOVES : maskPixels[i + 1] > 127 ? STAYS : maskPixels[i + 2] > 127 ? OTHER : EMPTY
              }
            }
            return { w: mw, h: mh, cell: MASK_CELL, cells }
          }
          // Where a part's line ends when none of the part can be seen: its middle.
          const middleOf = (link: string): THREE.Vector3 | null => {
            const lo = robotRef.current?.links[link]
            if (!lo) return null
            const box = new THREE.Box3()
            lo.traverse((o) => {
              if ((o as THREE.Mesh).isMesh && ownerLinkName(o) === link) box.expandByObject(o)
            })
            return box.isEmpty() ? null : lo.worldToLocal(box.getCenter(new THREE.Vector3()))
          }
          /** A callout on screen. `local` is its line's end, in the part's own frame. */
          interface CalloutState {
            link: string | null
            local: THREE.Vector3 | null
            seen: boolean
            size: { w: number; h: number }
            /** Label centre from the anchor: where it is going, and where it is now. */
            goal: Pt | null
            now: Pt | null
          }
          const fresh = (link: string | null): CalloutState => ({
            link,
            local: null,
            seen: false,
            size: { w: 0, h: 0 },
            goal: null,
            now: null
          })
          const callouts: [CalloutState, CalloutState] = [fresh(null), fresh(null)]
          const calloutRay = new THREE.Raycaster()
          const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
          let laidOutFor = ''
          let laidOutAt = 0
          const anchorOnScreen = (c: CalloutState, w: number, h: number): Pt | null => {
            const lo = c.link ? robotRef.current?.links[c.link] : null
            if (!lo || !c.local) return null
            const v = lo.localToWorld(c.local.clone()).project(camera)
            if (v.z > 1) return null // behind the camera
            return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h }
          }
          const layOut = (els: readonly (HTMLElement | null)[], w: number, h: number): void => {
            const mask = drawMask(callouts[0].link, callouts[1].link, w, h)
            const from = mount.getBoundingClientRect()
            // The panels and tool rows lying over the view.
            const blocked: Rect[] = []
            // Buttons in the dock around it too: Sync floats over the view on a phone.
            const over = [
              ...(mount.parentElement?.children ?? []),
              ...(mount.closest('.robotdock')?.querySelectorAll('button') ?? [])
            ]
            for (const el of over) {
              if (el === mount || el === calloutLinesRef.current || els.includes(el as HTMLElement)) continue
              const r = el.getBoundingClientRect()
              const rect = { x: r.left - from.left, y: r.top - from.top, w: r.width, h: r.height }
              if (!r.width || !r.height || r.width * r.height > w * h * 0.8) continue
              if (overlaps(rect, { x: 0, y: 0, w, h })) blocked.push(rect)
            }
            coverMask(mask, blocked)
            let other: { anchor: Pt; label: Rect } | null = null
            callouts.forEach((c, i) => {
              const el = els[i]
              const lo = c.link ? robotRef.current?.links[c.link] : null
              if (!el || !c.link || !lo) return
              const last = c.seen ? anchorOnScreen(c, w, h) : null
              const keep = last && { x: Math.floor(last.x / MASK_CELL), y: Math.floor(last.y / MASK_CELL) }
              const cell = anchorCell(mask, i === 0 ? MOVES : STAYS, keep)
              if (!cell) {
                c.local = middleOf(c.link)
                c.seen = false
              } else if (cell !== keep) {
                calloutRay.setFromCamera(
                  new THREE.Vector2(((cell.x + 0.5) / mask.w) * 2 - 1, 1 - ((cell.y + 0.5) / mask.h) * 2),
                  camera
                )
                const own: THREE.Mesh[] = []
                lo.traverseVisible((o) => {
                  if ((o as THREE.Mesh).isMesh && ownerLinkName(o) === c.link) own.push(o as THREE.Mesh)
                })
                const hit = calloutRay.intersectObjects(own, false)[0]
                c.local = hit ? lo.worldToLocal(hit.point.clone()) : middleOf(c.link)
                c.seen = !!hit
              }
              const anchor = anchorOnScreen(c, w, h)
              if (!anchor) return
              c.size = { w: el.offsetWidth, h: el.offsetHeight }
              const label = placeLabel({ anchor, size: c.size, mask, blocked, other, prev: c.goal })
              c.goal = { x: label.x + label.w / 2 - anchor.x, y: label.y + label.h / 2 - anchor.y }
              other = { anchor, label }
            })
          }
          const placeTags = (): void => {
            const els = [movesTagRef.current, staysTagRef.current] as const
            const lines = calloutLinesRef.current
            if (!lines || !els[0] || !els[1]) return
            const tags = jointTagsRef.current
            const w = mount.clientWidth
            const h = mount.clientHeight
            ;[tags.moves, tags.stays].forEach((link, i) => {
              if (callouts[i].link !== link) {
                callouts[i] = fresh(link)
                laidOutFor = ''
              }
            })
            if ((tags.moves || tags.stays) && w && h) {
              // Lay out again when the camera, a part or the space has changed. The last
              // look comes after things settle, because each one compares with the one before.
              const t = performance.now()
              if (!laidOutFor || t - laidOutAt > 150) {
                const poses = [camera, ...Object.values(robotRef.current?.links ?? {})].map((o) =>
                  o.matrixWorld.elements.map((n) => n.toFixed(4)).join()
                )
                let meshes = 0
                robotRef.current?.traverseVisible((o) => {
                  if ((o as THREE.Mesh).isMesh) meshes++
                })
                const panels = [...(mount.parentElement?.children ?? [])]
                  .filter((el) => el !== lines && !els.includes(el as HTMLSpanElement))
                  .map((el) => `${(el as HTMLElement).offsetWidth}x${(el as HTMLElement).offsetHeight}`)
                const key = [w, h, meshes, camera.projectionMatrix.elements.join(), panels.join(), ...poses].join('|')
                laidOutAt = t
                if (key !== laidOutFor) {
                  laidOutFor = key
                  layOut(els, w, h)
                }
              }
            }
            callouts.forEach((c, i) => {
              const el = els[i]!
              const line = lines.children[i] as SVGGElement
              const at = c.goal ? anchorOnScreen(c, w, h) : null
              const show = !!at && at.x >= 0 && at.y >= 0 && at.x <= w && at.y <= h
              el.style.visibility = show ? 'visible' : 'hidden'
              line.style.visibility = show ? 'visible' : 'hidden'
              if (!at || !show || !c.goal) return
              // Glide to a new place rather than jump there.
              const ease = !c.now || calm.matches ? 1 : 0.2
              const was = c.now ?? c.goal
              c.now = { x: was.x + (c.goal.x - was.x) * ease, y: was.y + (c.goal.y - was.y) * ease }
              const label = { x: at.x + c.now.x - c.size.w / 2, y: at.y + c.now.y - c.size.h / 2, ...c.size }
              const end = labelEnd(at, label)
              const ox = mount.offsetLeft
              const oy = mount.offsetTop
              el.style.transform = `translate(${Math.round(label.x + ox)}px, ${Math.round(label.y + oy)}px)`
              line.classList.toggle('is-behind', !c.seen)
              for (const l of line.querySelectorAll('line')) {
                l.setAttribute('x1', String(at.x + ox))
                l.setAttribute('y1', String(at.y + oy))
                l.setAttribute('x2', String(end.x + ox))
                l.setAttribute('y2', String(end.y + oy))
              }
              const dot = line.querySelector('circle')
              dot?.setAttribute('cx', String(at.x + ox))
              dot?.setAttribute('cy', String(at.y + oy))
            })
          }
          jointPickApiRef.current = { clear: clearJointMarkers, dim: dimLink, placeTags }
          const setJointMarker = (world: THREE.Vector3, normal: THREE.Vector3, isChild: boolean): void => {
            disposeMarker(isChild ? childMarker : parentMarker)
            const g = new THREE.Group()
            const r = halfView * 0.11
            const ax = halfView * 0.16
            // A filled translucent disc laid on the face + a bright ring on its rim.
            const disc = new THREE.Mesh(discGeo, isChild ? jointDiscChild : jointDiscParent)
            disc.scale.setScalar(r)
            disc.renderOrder = 998
            disc.raycast = () => {}
            const circle = new THREE.LineLoop(
              new THREE.BufferGeometry().setFromPoints(circlePts(r)),
              isChild ? jointMatChild : jointMatParent
            )
            const line = (dir: THREE.Vector3, mat: THREE.LineBasicMaterial): THREE.Line => {
              const l = new THREE.Line(
                new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(ax)]),
                mat
              )
              l.renderOrder = 999
              l.raycast = () => {}
              return l
            }
            circle.renderOrder = 999
            circle.raycast = () => {}
            g.add(
              disc,
              circle,
              line(new THREE.Vector3(1, 0, 0), axisMatX),
              line(new THREE.Vector3(0, 1, 0), axisMatY),
              line(new THREE.Vector3(0, 0, 1), axisMatZ)
            )
            g.position.copy(world)
            // Orient so the marker's +Z (the triad's blue axis + circle normal) points
            // along the picked face normal — the circle then lies flat on the face.
            g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize())
            scene.add(g)
            if (isChild) childMarker = g
            else parentMarker = g
          }
          // Redraw markers for any picks that survived an effect rebuild mid-pick
          // (the state persists in jointPickStateRef; the old scene objects didn't).
          {
            const jp = jointPickStateRef.current
            robotRef.current?.updateMatrixWorld(true)
            const drawFrom = (p: JointPickPt | null, child: boolean): void => {
              const lo = p && robotRef.current?.links[p.link]
              if (!p || !lo) return
              const q = new THREE.Quaternion()
              lo.getWorldQuaternion(q)
              const wn = new THREE.Vector3(p.normal[0], p.normal[1], p.normal[2]).applyQuaternion(q)
              setJointMarker(lo.localToWorld(new THREE.Vector3(p.local[0], p.local[1], p.local[2])), wn, child)
            }
            drawFrom(jp?.parent ?? null, false)
            drawFrom(jp?.child ?? null, true)
          }
          // Detect hole / loop / edge snap centres on the face of a MESH the pointer
          // hit (an STL has no primitive face handles). Cached per mesh+plane — a
          // pass over the triangles is cheap but not per-hover-pixel cheap.
          type FaceSnaps = { pts: THREE.Vector3[]; roles: string[]; box: FaceBox | null }
          const holeCache = new Map<string, SnapCentre[]>()
          const boxCache = new Map<string, FaceBox | null>()
          const meshSnapCentres = (hit: THREE.Intersection): FaceSnaps => {
            const mesh = hit.object as THREE.Mesh
            const geo = mesh.geometry as THREE.BufferGeometry
            const posAttr = geo.attributes.position
            if (!hit.face || !posAttr) return { pts: [], roles: [], box: null }
            const nLocal = hit.face.normal.clone().normalize()
            const pLocal = mesh.worldToLocal(hit.point.clone())
            const positions = posAttr.array as ArrayLike<number>
            const index = geo.index ? (geo.index.array as ArrayLike<number>) : null
            const normal: Vec3 = [nLocal.x, nLocal.y, nLocal.z]
            // Millimetre meshes are scaled on the object: keep tolerances real-sized.
            const sc = mesh.getWorldScale(new THREE.Vector3())
            const perUnit = Math.max(1e-9, (Math.abs(sc.x) + Math.abs(sc.y) + Math.abs(sc.z)) / 3)
            const planeEps = 5e-5 / perUnit
            const key = `${mesh.uuid}:${Math.round(nLocal.x * 50)},${Math.round(nLocal.y * 50)},${Math.round(nLocal.z * 50)}:${Math.round(pLocal.dot(nLocal) * perUnit * 20000)}`
            let centres = holeCache.get(key)
            if (!centres) {
              centres = detectSnapCentres(positions, index, { point: [pLocal.x, pLocal.y, pLocal.z], normal }, { planeEps })
              holeCache.set(key, centres)
            }
            // The box is named for the way the part sits now, so posing it renews it.
            const toLocal = mesh.getWorldQuaternion(new THREE.Quaternion()).invert()
            const dir = (x: number, y: number, z: number): Vec3 => {
              const d = new THREE.Vector3(x, y, z).applyQuaternion(toLocal)
              return [d.x, d.y, d.z]
            }
            const tri = hit.faceIndex ?? -1
            const boxKey = `${mesh.uuid}:${tri}:${toLocal.toArray().map((q) => q.toFixed(3)).join()}`
            let box = boxCache.get(boxKey)
            if (box === undefined) {
              if (boxCache.size > 500) boxCache.clear()
              const view = { up: dir(0, 1, 0), right: dir(1, 0, 0), front: dir(0, 0, 1) }
              box = faceBox(positions, index, tri, normal, view, { planeEps, minSize: 2e-3 / perUnit })
              boxCache.set(boxKey, box)
            }
            const all = withBoxPoints(centres, box, 2e-4 / perUnit)
            return {
              pts: all.map((c) => mesh.localToWorld(new THREE.Vector3(c.p[0], c.p[1], c.p[2]))),
              roles: all.map((c) => c.role),
              box
            }
          }

          // The snap candidates on the surface under a hit: primitive face handles
          // or mesh hole/loop/edge centres and the points of the box around the face,
          // each with its part and the (world) way its face looks. Used by hover +
          // pick + the SHIFT-lock.
          type Snaps = { pts: THREE.Vector3[]; roles: string[]; links: string[]; normals: THREE.Vector3[] }
          /** A face whose box is still open to pick from, and where that box is. */
          type HeldFace = Snaps & { centre: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3 }
          const computeSnaps = (hit: THREE.Intersection): { snaps: Snaps; held: HeldFace | null } | null => {
            const link = ownerLinkName(hit.object)
            if (!link || !robotRef.current?.links[link] || !hit.face) return null
            const mesh = hit.object as THREE.Mesh
            const worldNormal = hit.face.normal.clone().transformDirection(mesh.matrixWorld).normalize()
            const geom = readPrimitive(contentRef.current, link)
            const th = geom ? { ...hitToHandles(hit, link, geom), box: null } : meshSnapCentres(hit)
            const snaps: Snaps = {
              pts: th.pts,
              roles: th.roles,
              links: th.pts.map(() => link),
              normals: th.pts.map(() => worldNormal)
            }
            if (!th.box) return { snaps, held: null }
            const { centre, u, v } = th.box
            const c = mesh.localToWorld(new THREE.Vector3(...centre))
            const side = (d: Vec3): THREE.Vector3 =>
              mesh.localToWorld(new THREE.Vector3(centre[0] + d[0], centre[1] + d[1], centre[2] + d[2])).sub(c)
            return { snaps, held: { ...snaps, centre: c, u: side(u), v: side(v) } }
          }
          // The face last pointed at. Its box stays on offer while the cursor crosses
          // the opening it surrounds, even with something else showing through behind.
          let heldFace: HeldFace | null = null
          /** How far along the cursor's ray the held face's box is, or null when the
           *  cursor isn't over it (or near enough to one of its points). */
          const overHeldFace = (e: PointerEvent): number | null => {
            if (!heldFace) return null
            const { centre, u, v, normals } = heldFace
            const at = buildRay.ray.intersectPlane(
              new THREE.Plane().setFromNormalAndCoplanarPoint(normals[0], centre),
              new THREE.Vector3()
            )
            if (!at) return null
            const d = at.clone().sub(centre)
            const inside = Math.abs(d.dot(u)) <= u.lengthSq() && Math.abs(d.dot(v)) <= v.lengthSq()
            if (!inside && nearestScreen(heldFace.pts, e).distPx > SNAP_PX.keepAlive / 2) return null
            return at.distanceTo(buildRay.ray.origin)
          }
          /** What a fingertip is on. It covers a thin rim and the walls beside it, so a
           *  face at least twice the size right next to the exact spot wins. */
          const fingerHit = (e: PointerEvent): THREE.Intersection | undefined => {
            const reach = 10
            let best: THREE.Intersection | undefined
            let bestSize = 0
            for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
              buildNdcFrom({ clientX: e.clientX + dx * reach, clientY: e.clientY + dy * reach } as PointerEvent)
              buildRay.setFromCamera(buildNdc, camera)
              const hit = jointRayHit()
              if (!hit) continue
              const held = computeSnaps(hit)?.held
              const size = held ? held.u.length() * held.v.length() : 0
              if (!best || size > bestSize * 2) {
                best = hit
                bestSize = size
              }
            }
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)
            return best
          }
          /** Work out what the pointer can snap to from here. */
          const aimSnaps = (e: PointerEvent, keepFar: boolean): void => {
            const hit = e.pointerType === 'touch' ? fingerHit(e) : jointRayHit() // never the already-picked block
            const heldAt = overHeldFace(e)
            if (hit) {
              const s = computeSnaps(hit)
              if (!s) return
              if (heldFace && heldAt !== null && heldAt < hit.distance - 1e-4) {
                // Looking through the held face's opening: offer both, its box first.
                const add = s.snaps
                const keep = heldFace.roles.map((role, i) => ({ role, i })).filter(({ role }) => isBoxRole(role))
                const inner = add.roles.map((role, i) => ({ role, i })).filter(({ role }) => !isBoxRole(role))
                const join = <T,>(a: T[], b: T[]): T[] => [...keep.map((k) => a[k.i]), ...inner.map((k) => b[k.i])]
                hoverSnaps = {
                  pts: join(heldFace.pts, add.pts),
                  roles: join(heldFace.roles, add.roles),
                  links: join(heldFace.links, add.links),
                  normals: join(heldFace.normals, add.normals)
                }
              } else {
                heldFace = s.held
                hoverSnaps = s.snaps
              }
            } else if (heldFace && heldAt !== null) {
              hoverSnaps = heldFace
            } else if (hoverSnaps && hoverSnaps.pts.length) {
              // Over empty space (e.g. inside a hole). Keep the last surface's snaps
              // while one is still near the cursor so the target stays put — and stays
              // clickable — as you move onto it. SHIFT keeps them at any distance.
              const near = nearestScreen(hoverSnaps.pts, e)
              if (!keepFar && (near.index < 0 || near.distPx > SNAP_PX.keepAlive)) dropSnaps()
            }
          }
          const dropSnaps = (): void => {
            hoverSnaps = null
            heldFace = null
            lockedIndex = null
          }
          /** Draw the points on offer, with the armed one marked. */
          const showAim = (s: Snaps, armed: number): void => {
            showHandles(s.pts, s.roles, armed, s.normals)
            if (heldFace && isBoxRole(s.roles[armed] ?? '')) {
              // The box itself, so a point in empty space has something to belong to.
              const { centre, u, v } = heldFace
              const frame = new THREE.LineLoop(boxGeo, ringMat)
              frame.matrixAutoUpdate = false
              frame.matrix.makeBasis(u, v, s.normals[armed]).setPosition(centre)
              frame.renderOrder = 997
              frame.raycast = () => {}
              snapGroup.add(frame)
            }
            if (armed >= 0) setHoverMarker(s.pts[armed], s.normals[armed], s.roles[armed])
            else clearHoverMarker()
          }
          // The last surface snaps — kept so SHIFT can LOCK them, letting the pick
          // land on a hole centre (empty space, no surface to raycast).
          let hoverSnaps: Snaps | null = null
          // Fusion-style SHIFT snap-lock: the index (into hoverSnaps) frozen while SHIFT
          // is held, so you can arm a snap (e.g. the centre of a holed face), then slide
          // the cursor OVER the hole and click it without the target following the cursor.
          let lockedIndex: number | null = null

          // A faded part still hit-tests, so if it sits in front it would steal the ray:
          // look through every part the point can't be on. (A joined child link is a
          // scene-graph descendant, but ownerLinkName resolves each mesh to the link it
          // belongs to.)
          const jointRayHit = (): THREE.Intersection | undefined => {
            const robot = robotRef.current
            if (!robot) return undefined
            return buildRay
              .intersectObject(robot, true)
              .find((h) => h.face && jointPickRef.current.allows(ownerLinkName(h.object)))
          }

          // The hover TARGET drawn on the surface (where the next click will land): a
          // TRANSPARENT BLUE disc laid flat on the face + a blue ring + an X/Y/Z axis
          // triad (Z = face normal), plus a cross-hair over a hole / loop centre.
          const hoverMat = new THREE.LineBasicMaterial({ color: 0x4ea1ff, depthTest: false })
          const hoverDiscMat = new THREE.MeshBasicMaterial({
            color: 0x4ea1ff,
            transparent: true,
            opacity: 0.28,
            side: THREE.DoubleSide,
            depthTest: false,
            depthWrite: false
          })
          let hoverMarker: THREE.Group | null = null
          const clearHoverMarker = (): void => {
            if (!hoverMarker) return
            scene.remove(hoverMarker)
            hoverMarker.traverse((o) => {
              const m = o as THREE.Mesh
              // Dispose the per-marker line geometries; never the shared disc geometry.
              if (m.geometry && m.geometry !== discGeo) m.geometry.dispose()
            })
            hoverMarker = null
          }
          const seg = (a: THREE.Vector3, b: THREE.Vector3, mat: THREE.LineBasicMaterial): THREE.Line => {
            const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), mat)
            l.renderOrder = 1000
            l.raycast = () => {}
            return l
          }
          const setHoverMarker = (world: THREE.Vector3, normal: THREE.Vector3, role: string): void => {
            clearHoverMarker()
            const g = new THREE.Group()
            const r = halfView * 0.09
            const ax = halfView * 0.14
            const disc = new THREE.Mesh(discGeo, hoverDiscMat)
            disc.scale.setScalar(r)
            disc.renderOrder = 999
            disc.raycast = () => {}
            const circle = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(circlePts(r)), hoverMat)
            circle.renderOrder = 1000
            circle.raycast = () => {}
            g.add(
              disc,
              circle,
              seg(new THREE.Vector3(), new THREE.Vector3(ax, 0, 0), axisMatX),
              seg(new THREE.Vector3(), new THREE.Vector3(0, ax, 0), axisMatY),
              seg(new THREE.Vector3(), new THREE.Vector3(0, 0, ax), axisMatZ)
            )
            if (role === 'hole' || role === 'outline' || isBoxRole(role)) {
              // Cross-hair through a hole / loop centre (in the face plane).
              const c = r * 1.5
              g.add(
                seg(new THREE.Vector3(-c, 0, 0), new THREE.Vector3(c, 0, 0), hoverMat),
                seg(new THREE.Vector3(0, -c, 0), new THREE.Vector3(0, c, 0), hoverMat)
              )
            }
            g.position.copy(world)
            g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize())
            scene.add(g)
            hoverMarker = g
          }

          /** Name a tapped point beside it: there is no cursor to put the name at. */
          const labelPoint = (s: Snaps, i: number): void => {
            const rect = mount.getBoundingClientRect()
            const v = s.pts[i].clone().project(camera)
            setBuildDim({
              x: Math.max(8, Math.min((v.x * 0.5 + 0.5) * rect.width + 14, rect.width - 220)), // room for the words
              y: (-v.y * 0.5 + 0.5) * rect.height + 14,
              text: `${snapRoleLabel(s.roles[i])}, tap it to use it`
            })
          }

          const pickJointPoint = (e: PointerEvent): void => {
            const robot = robotRef.current
            if (!robot) return
            const jr = jointPickRef.current
            let link: string | null = null
            let world: THREE.Vector3 | null = null
            let worldNormal: THREE.Vector3 | null = null
            let role = 'point'
            // WYSIWYG: a click lands on exactly the snap the hover cross-hair is
            // showing (its nearest snap on the last-hovered surface). This makes the
            // on-surface target — including a hole centre drawn over empty space —
            // directly clickable, with no pixel-threshold gap. Holding SHIFT commits the
            // LOCKED snap regardless of where the cursor now sits (e.g. over the hole).
            // A finger can't hover, so its first tap shows the points and the next one
            // on a point takes it.
            let touchAt = -1
            if (e.pointerType === 'touch') {
              const near = hoverSnaps ? nearestSnap(hoverSnaps.pts, hoverSnaps.roles, e) : null
              if (near && near.index >= 0 && near.distPx <= SNAP_PX.touch) touchAt = near.index
              else {
                buildNdcFrom(e)
                buildRay.setFromCamera(buildNdc, camera)
                aimSnaps(e, false)
                if (hoverSnaps?.pts.length) {
                  const aim = nearestSnap(hoverSnaps.pts, hoverSnaps.roles, e).index
                  showAim(hoverSnaps, aim)
                  if (aim >= 0) labelPoint(hoverSnaps, aim)
                  return
                }
                clearHandles()
                clearHoverMarker()
                setBuildDim(null)
              }
            }
            if (hoverSnaps && hoverSnaps.pts.length) {
              const locked =
                touchAt >= 0
                  ? touchAt
                  : e.shiftKey && lockedIndex !== null && lockedIndex < hoverSnaps.pts.length
                  ? lockedIndex
                  : nearestSnap(hoverSnaps.pts, hoverSnaps.roles, e).index
              if (locked >= 0) {
                link = hoverSnaps.links[locked]
                world = hoverSnaps.pts[locked].clone()
                worldNormal = hoverSnaps.normals[locked].clone()
                role = hoverSnaps.roles[locked]
              }
            }
            if (!world) {
              // Fallback (no live hover target, e.g. a mesh face with no detectable
              // snaps): raycast the surface under the cursor and snap if close.
              buildNdcFrom(e)
              buildRay.setFromCamera(buildNdc, camera)
              const hit = jointRayHit() // never the already-picked block
              if (!hit) return
              link = ownerLinkName(hit.object)
              if (!link || !robot.links[link]) return
              const mesh = hit.object as THREE.Mesh
              worldNormal = hit.face!.normal.clone().transformDirection(mesh.matrixWorld).normalize()
              world = hit.point.clone()
              const geom = readPrimitive(contentRef.current, link)
              const th = geom ? hitToHandles(hit, link, geom) : meshSnapCentres(hit)
              const near = nearestSnap(th.pts, th.roles, e)
              if (near.index >= 0 && near.distPx < catchPx(th.roles[near.index], !geom)) {
                world = th.pts[near.index].clone()
                role = th.roles[near.index]
              }
            }
            if (!link || !world || !worldNormal) return
            if (!jr.allows(link)) return // marker/state desync
            const linkObj = robot.links[link]
            const local = linkObj.worldToLocal(world.clone())
            const lq = new THREE.Quaternion()
            linkObj.getWorldQuaternion(lq)
            const linkNormal = worldNormal.clone().applyQuaternion(lq.invert()) // face normal, link-local
            setJointMarker(world, worldNormal, jr.step === 'child')
            clearHoverMarker()
            if (e.pointerType === 'touch') clearHandles() // no hover will come to redraw them
            setBuildDim(null) // the pick consumed the armed target — drop its "snap ✓" label (#411)
            // Drop the consumed snaps so the NEXT pick (e.g. the child after the
            // parent) can't reuse this surface's stale snap without a fresh hover —
            // absent a new hover it falls through to the raycast under the cursor.
            dropSnaps()
            onJointPickRef.current?.(
              link,
              [local.x, local.y, local.z],
              [linkNormal.x, linkNormal.y, linkNormal.z],
              role
            )
          }

          const onBuildDown = (e: PointerEvent): void => {
            bDownX = e.clientX
            bDownY = e.clientY
            if (jointPickRef.current.active) return // pick mode owns clicks (no move/resize)
            if (!buildActive() || !robotRef.current) return
            // The Grab/IK tool only POSES (live joint values), so it needs a loaded robot
            // but NOT a saved project file — unlike the geometry-editing tools below.
            if (buildToolRef.current === 'ik') {
              startGrab(e)
              return
            }
            if (!canEditRef.current) return
            if (buildToolRef.current === 'pushpull') startResize(e)
            else if (buildToolRef.current === 'move') startMove(e)
          }

          const onBuildMove = (e: PointerEvent): void => {
            if (held) {
              if (Math.hypot(e.clientX - bDownX, e.clientY - bDownY) <= 4) return
              explainHeldRef.current(held)
              held = null
              return
            }
            if (grab) {
              dragGrab(e)
              return
            }
            if (drag) {
              buildNdcFrom(e)
              buildRay.setFromCamera(buildNdc, camera)
              const p = new THREE.Vector3()
              if (!buildRay.ray.intersectPlane(drag.plane, p)) return
              const delta = p.sub(drag.anchor).dot(drag.nWorld)
              const res = resizeFromDrag(drag.dims0, drag.origin0, drag.face, delta, {
                step: e.shiftKey ? 0.001 : 0.005
              })
              applyPreview(drag.kind, drag.mesh, drag.group, res.dims, res.origin)
              drag.preview = res
              const rect = mount.getBoundingClientRect()
              setBuildDim({ x: e.clientX - rect.left + 14, y: e.clientY - rect.top + 14, text: dimText(drag.kind, drag.face, res.dims) })
              return
            }
            if (!move || !robotRef.current) return
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)
            const p = new THREE.Vector3()
            if (!buildRay.ray.intersectPlane(move.plane, p)) return
            const freeDelta = p.clone().sub(move.anchor)
            const movedGrab = move.grab.clone().add(freeDelta)
            // Snap the moved grab point to a handle on ANOTHER block under the cursor.
            let snapWorld: THREE.Vector3 | null = null
            let snapRole: string | null = null
            let handles: THREE.Vector3[] = []
            let handleRoles: string[] = []
            let handleNormal: THREE.Vector3 | undefined
            let activeIdx = -1
            const tHit = buildRay
              .intersectObject(robotRef.current, true)
              .filter((h) => h.face && !move!.group.has(ownerLinkName(h.object) ?? ''))
              .find((h) => h.face)
            if (tHit) {
              handleNormal = tHit
                .face!.normal.clone()
                .transformDirection((tHit.object as THREE.Mesh).matrixWorld)
                .normalize()
              const tLink = ownerLinkName(tHit.object)!
              const tGeom = readPrimitive(contentRef.current, tLink)
              if (tGeom) {
                const th = hitToHandles(tHit, tLink, tGeom)
                handles = th.pts
                handleRoles = th.roles
                const near = nearestScreen(handles, e)
                const gp = movedGrab.clone().project(camera)
                const hp = near.index >= 0 ? handles[near.index].clone().project(camera) : gp
                const rect = renderer.domElement.getBoundingClientRect()
                const dpx = Math.hypot(((hp.x - gp.x) * rect.width) / 2, ((hp.y - gp.y) * rect.height) / 2)
                if (near.index >= 0 && dpx < SNAP_PX.move) {
                  snapWorld = handles[near.index]
                  snapRole = th.roles[near.index]
                  activeIdx = near.index
                }
              }
            }
            const worldDelta = snapWorld ? snapWorld.clone().sub(move.grab) : freeDelta
            const nx = movedJointOrigin(
              [move.oldXyz.x, move.oldXyz.y, move.oldXyz.z],
              [worldDelta.x, worldDelta.y, worldDelta.z] as Vec3,
              move.parentBasis,
              snapWorld ? {} : { step: e.shiftKey ? 0.001 : 0.005 }
            )
            move.newXyz.set(nx[0], nx[1], nx[2])
            move.jointObj.position.copy(move.newXyz)
            showHandles(handles, handleRoles, activeIdx, handleNormal)
            const rect = mount.getBoundingClientRect()
            setBuildDim({
              x: e.clientX - rect.left + 14,
              y: e.clientY - rect.top + 14,
              text: snapRole
                ? `snap ✓ ${snapRoleLabel(snapRole)}`
                : `${mmv(nx[0])} · ${mmv(nx[1])} · ${mmv(nx[2])} mm`
            })
          }

          const onBuildUp = (e: PointerEvent): void => {
            // Join tool: a near-stationary click picks a point (drags orbit). Skip
            // if measuring (that tool consumes the click via its own handler).
            if (jointPickRef.current.active) {
              if (!measureActiveRef.current && Math.hypot(e.clientX - bDownX, e.clientY - bDownY) <= 4) {
                // The joint panel opens under the finger that made the last pick, and the
                // click the browser sends after a tap would land on whatever is there.
                // (On its own listener: the pick can rebuild the view before `touchend`.)
                if (e.pointerType === 'touch') {
                  const noClick = (t: TouchEvent): void => {
                    if (t.cancelable) t.preventDefault()
                  }
                  renderer.domElement.addEventListener('touchend', noClick, { once: true, passive: false })
                }
                pickJointPoint(e)
              }
              return
            }
            held = null
            if (!grab && !drag && !move) controls.enabled = true
            if (grab) {
              finishGrab() // write the posed joint angles into `values`; restore controls
              return
            }
            if (drag) {
              const d = drag
              drag = null
              controls.enabled = true
              setBuildDim(null)
              if (d.preview) {
                let next = setPrimitiveSize(contentRef.current, d.link, d.preview.dims)
                next = setVisualOrigin(next, d.link, d.preview.origin)
                commitUrdfRef.current?.(next)
              }
              return
            }
            if (move) {
              const mv = move
              move = null
              controls.enabled = true
              setBuildDim(null)
              clearHandles()
              if (!mv.newXyz.equals(mv.oldXyz)) {
                commitUrdfRef.current?.(
                  setJointOrigin(contentRef.current, mv.link, [mv.newXyz.x, mv.newXyz.y, mv.newXyz.z])
                )
              }
              return
            }
            // Select tool / plain click → pick the block under the cursor.
            if (!buildActive() || !robotRef.current) return
            if (Math.hypot(e.clientX - bDownX, e.clientY - bDownY) > 4) return
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)
            const name = ownerLinkName(buildRay.intersectObject(robotRef.current, true)[0]?.object ?? null)
            if (name) setSelectedLink(name)
          }

          // Hover: reveal a face's snap points. The Move tool shows primitive face
          // handles; the Join picker shows all snaps + a TARGET marker on the surface
          // (circle + axis, cross-hair over holes), and holding SHIFT LOCKS the snaps
          // so you can slide onto a hole centre (empty space) and click it.
          const onBuildHover = (e: PointerEvent): void => {
            if (drag || move || grab) return
            const jointActive = jointPickRef.current.active
            const wantHandles = buildToolRef.current === 'move' || jointActive
            if (!buildActive() || !wantHandles || !robotRef.current) {
              clearHandles()
              clearHoverMarker()
              dropSnaps()
              setBuildDim(null)
              return
            }
            if (jointActive && e.pointerType === 'touch') {
              // A finger dragging turns the view: its points stay, but the name beside
              // one would be left behind.
              if (Math.hypot(e.clientX - bDownX, e.clientY - bDownY) > 4) setBuildDim(null)
              return
            }
            buildNdcFrom(e)
            buildRay.setFromCamera(buildNdc, camera)

            if (jointActive) {
              const shift = e.shiftKey
              // SHIFT snap-LOCK (Fusion-style): once a snap is armed, holding SHIFT
              // freezes THAT point — the surface + snaps aren't recomputed, so you can
              // slide the cursor over the hole (empty space) and click the locked centre.
              if (shift && lockedIndex !== null && hoverSnaps && lockedIndex < hoverSnaps.pts.length) {
                const role = hoverSnaps.roles[lockedIndex]
                showAim(hoverSnaps, lockedIndex)
                const rect = mount.getBoundingClientRect()
                setBuildDim({
                  x: e.clientX - rect.left + 14,
                  y: e.clientY - rect.top + 14,
                  text: (
                    <>
                      <LockIcon size={11} /> locked {snapRoleLabel(role)}
                    </>
                  )
                })
                return
              }
              if (!shift) lockedIndex = null // released → the target follows the cursor again

              aimSnaps(e, shift)
              if (!hoverSnaps || !hoverSnaps.pts.length) {
                clearHandles()
                clearHoverMarker()
                setBuildDim(null)
                lockedIndex = null
                return
              }
              const near = nearestSnap(hoverSnaps.pts, hoverSnaps.roles, e)
              // Pressing SHIFT with a candidate armed locks it; from the next move the
              // branch above freezes it.
              if (shift && near.index >= 0) lockedIndex = near.index
              const armed =
                lockedIndex !== null && lockedIndex < hoverSnaps.pts.length ? lockedIndex : near.index
              showAim(hoverSnaps, armed)
              if (armed >= 0) {
                const role = hoverSnaps.roles[armed]
                // Name the armed target BEFORE the click (WYSIWYG); SHIFT shows it's locked.
                const rect = mount.getBoundingClientRect()
                setBuildDim({
                  x: e.clientX - rect.left + 14,
                  y: e.clientY - rect.top + 14,
                  text:
                    lockedIndex !== null ? (
                      <>
                        <LockIcon size={11} /> locked {snapRoleLabel(role)}
                      </>
                    ) : (
                      `snap ✓ ${snapRoleLabel(role)}`
                    )
                })
              } else {
                setBuildDim(null)
              }
              return
            }

            setBuildDim(null) // move-tool hover shows no snap-role label
            // Move tool: primitive face handles only.
            const hit = buildRay.intersectObject(robotRef.current, true).find((h) => h.face)
            const link = hit ? ownerLinkName(hit.object) : null
            const geom = link ? readPrimitive(contentRef.current, link) : null
            if (!hit || !link || !geom) {
              clearHandles()
              return
            }
            const th = hitToHandles(hit, link, geom)
            const near = nearestScreen(th.pts, e)
            const nW = hit.face!.normal
              .clone()
              .transformDirection((hit.object as THREE.Mesh).matrixWorld)
              .normalize()
            showHandles(th.pts, th.roles, near.distPx < SNAP_PX.move ? near.index : -1, nW)
          }

          // A cancelled/interrupted drag must never strand OrbitControls disabled
          // or leave a half-applied preview.
          const onBuildCancel = (e?: PointerEvent): void => {
            held = null
            controls.enabled = true
            // Every tap ends by giving up its pointer. While picking there is nothing
            // to undo, and the points it just brought up are there for the next tap.
            if (!(e?.type === 'lostpointercapture' && jointPickRef.current.active)) {
              setBuildDim(null)
              clearHandles()
            }
            if (grab) finishGrab() // keep the live pose; sync it into `values` + restore controls
            if (drag) {
              applyPreview(drag.kind, drag.mesh, drag.group, drag.dims0, drag.origin0)
              drag = null
            }
            if (move) {
              move.jointObj.position.copy(move.oldXyz)
              move = null
            }
          }
          // A PART'S MENU, from the view itself: right-click with a mouse, press
          // and hold with a finger (iOS sends no `contextmenu` for a hold — it
          // started a text selection instead). Same menu as the part's row in the
          // Build panel, which is where Delete lives.
          const openPartMenu = (x: number, y: number): boolean => {
            if (!canEditRef.current || !robotRef.current) return false
            if (measureActiveRef.current || jointPickRef.current.active) return false
            buildNdcFrom({ clientX: x, clientY: y } as PointerEvent)
            buildRay.setFromCamera(buildNdc, camera)
            const name = ownerLinkName(buildRay.intersectObject(robotRef.current, true)[0]?.object ?? null)
            if (!name) return false
            onBuildCancel() // the hold began as a grab / move / resize: drop it
            setSelectedLink(name)
            setPartMenuReq({ x, y, link: name })
            return true
          }
          let holdTimer: ReturnType<typeof setTimeout> | null = null
          let holdAt: { x: number; y: number } | null = null
          let fingers = 0
          const cancelHold = (): void => {
            if (holdTimer) clearTimeout(holdTimer)
            holdTimer = null
            holdAt = null
          }
          const onHoldDown = (e: PointerEvent): void => {
            if (e.pointerType === 'mouse') return
            fingers += 1
            cancelHold()
            if (fingers !== 1) return // a second finger is a pinch or a pan
            const at = { x: e.clientX, y: e.clientY }
            holdAt = at
            holdTimer = setTimeout(() => {
              cancelHold()
              openPartMenu(at.x, at.y)
            }, LONG_PRESS_MS)
          }
          const onHoldMove = (e: PointerEvent): void => {
            if (holdAt && Math.hypot(e.clientX - holdAt.x, e.clientY - holdAt.y) > LONG_PRESS_SLOP) cancelHold()
          }
          const onHoldEnd = (e: PointerEvent): void => {
            if (e.pointerType !== 'mouse') fingers = Math.max(0, fingers - 1)
            cancelHold()
          }
          const onPartContextMenu = (e: MouseEvent): void => {
            e.preventDefault()
            // A right-DRAG pans the view; only a click that stayed put is a menu.
            if (Math.hypot(e.clientX - bDownX, e.clientY - bDownY) > 4) return
            openPartMenu(e.clientX, e.clientY)
          }
          renderer.domElement.addEventListener('pointerdown', onHoldDown)
          renderer.domElement.addEventListener('pointermove', onHoldMove)
          renderer.domElement.addEventListener('pointerup', onHoldEnd)
          renderer.domElement.addEventListener('pointercancel', onHoldEnd)
          renderer.domElement.addEventListener('contextmenu', onPartContextMenu)
          renderer.domElement.addEventListener('pointerdown', onDown)
          renderer.domElement.addEventListener('pointerup', onUp)
          renderer.domElement.addEventListener('pointerdown', onBuildDown)
          renderer.domElement.addEventListener('pointermove', onBuildMove)
          const onHoverLeave = (e: PointerEvent): void => {
            // Lifting a finger "leaves" too: keep the points it just brought up.
            if (e.pointerType === 'touch' && jointPickRef.current.active) return
            clearHandles()
            clearHoverMarker()
            setBuildDim(null) // don't strand an armed "snap ✓ …" label off-canvas (#411)
          }
          renderer.domElement.addEventListener('pointermove', onBuildHover)
          renderer.domElement.addEventListener('pointerup', onBuildUp)
          renderer.domElement.addEventListener('pointercancel', onBuildCancel)
          renderer.domElement.addEventListener('lostpointercapture', onBuildCancel)
          renderer.domElement.addEventListener('pointerleave', onHoverLeave)
          // Releasing SHIFT drops the snap-lock at once — keyup fires no pointermove, so
          // without this the frozen "🔒 locked" marker would linger (and a click with no
          // intervening move would commit the nearest snap, not the shown one) (#411).
          const onPickKeyUp = (ev: KeyboardEvent): void => {
            if (ev.key !== 'Shift' || lockedIndex === null) return
            lockedIndex = null
            clearHandles()
            clearHoverMarker()
            setBuildDim(null)
          }
          window.addEventListener('keyup', onPickKeyUp)
          teardownPose = () => {
            cancelHold()
            renderer.domElement.removeEventListener('pointerdown', onHoldDown)
            renderer.domElement.removeEventListener('pointermove', onHoldMove)
            renderer.domElement.removeEventListener('pointerup', onHoldEnd)
            renderer.domElement.removeEventListener('pointercancel', onHoldEnd)
            renderer.domElement.removeEventListener('contextmenu', onPartContextMenu)
            renderer.domElement.removeEventListener('pointerdown', onDown)
            renderer.domElement.removeEventListener('pointerup', onUp)
            renderer.domElement.removeEventListener('pointerdown', onBuildDown)
            renderer.domElement.removeEventListener('pointermove', onBuildMove)
            renderer.domElement.removeEventListener('pointermove', onBuildHover)
            renderer.domElement.removeEventListener('pointerup', onBuildUp)
            renderer.domElement.removeEventListener('pointercancel', onBuildCancel)
            renderer.domElement.removeEventListener('lostpointercapture', onBuildCancel)
            renderer.domElement.removeEventListener('pointerleave', onHoverLeave)
            window.removeEventListener('keyup', onPickKeyUp)
            // Remove everything that references the shared discGeo / materials FIRST,
            // then dispose those shared resources.
            clearMeasure()
            clearHighlight()
            clearJointMarkers() // disposes the pick + hover markers
            maskTarget.dispose()
            maskMats.forEach((m) => m.dispose())
            scene.remove(snapGroup)
            discGeo.dispose()
            boxGeo.dispose()
            squareGeo.dispose()
            diamondGeo.dispose()
            ringGeo.dispose()
            handleMat.dispose()
            handleMatOn.dispose()
            ringMat.dispose()
            ringMatOn.dispose()
            markerMat.dispose()
            lineMat.dispose()
            jointMatParent.dispose()
            jointMatChild.dispose()
            jointDiscParent.dispose()
            jointDiscChild.dispose()
            axisMatX.dispose()
            axisMatY.dispose()
            axisMatZ.dispose()
            hoverMat.dispose()
            hoverDiscMat.dispose()
            measureApiRef.current = null
            highlightApiRef.current = null
            jointPickApiRef.current = null
          }
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not parse this URDF.')
      setInfo(null)
      if (poseUI) {
        setJointMeta([])
        setValues({})
      }
    }
    ready = true
    finalize() // no meshes (or all failed synchronously) → settle the note now

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(mount)

    let raf = 0
    const tick = (): void => {
      stepAnim()
      pinRef.current.hold() // a pinned part stays put; the body moves instead
      controls.update()
      boneModeApi.update() // live skeleton overlay (#536) — follows every joint drive
      ikGizmoApi.update() // interactive IK goal gizmo (#540) — composes with Bone Mode
      jointPickApiRef.current?.placeTags()
      jointRingApi.update() // Animate's joint ring — follows the hovered part's joint
      const cs = comOverlayApi.update() // CoM + support polygon (#558)
      if (comModeRef.current) {
        // Push to the HUD only when the readout actually changes — no per-frame renders.
        const key = cs ? `${cs.state}:${cs.marginMm}:${Math.round(cs.massKg * 1000)}` : ''
        if (key !== comStatusRef.current) {
          comStatusRef.current = key
          setComStatus(cs)
        }
      }
      renderFrame()
      if (viewCube) {
        viewCube.sync(camera.quaternion)
        viewCube.render()
      }
      raf = requestAnimationFrame(tick)
    }
    tick()

    return () => {
      disposed = true
      mount.removeEventListener('dragover', onShelfDragOver)
      mount.removeEventListener('dragleave', endShelfDrag)
      mount.removeEventListener('drop', onShelfDrop)
      mount.classList.remove('is-shelf-drop')
      unregisterCover()
      // Snapshot the camera so the next rebuild (after a build edit) restores it
      // instead of re-framing (#315a). Cleared by a NEW file via framedKeyRef.
      cameraStateRef.current = {
        pos: camera.position.clone(),
        target: controls.target.clone(),
        zoom: camera.zoom,
        halfView
      }
      robotRef.current = null
      teardownPose()
      cancelAnimationFrame(raf)
      ro.disconnect()
      themeObserver.disconnect()
      controls.removeEventListener('change', onControlsChange)
      controls.removeEventListener('start', onControlsStart)
      stopExplodeAnim()
      zoomApiRef.current = null
      boneApiRef.current = null
      paintApiRef.current = null
      boneModeApi.dispose()
      comOverlayApi.dispose()
      ikApiRef.current = null
      ringApiRef.current = null
      jointRingApi.dispose()
      ikGizmoApi.dispose()
      if (viewCube) {
        viewCube.dom.remove()
        viewCube.dispose()
      }
      controls.dispose()
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
        else mat?.dispose()
      })
      anaglyph.dispose()
      // StereoEffect allocates no GPU resources (just wraps a StereoCamera) — nothing
      // to dispose.
      releaseRenderer(renderer)
      if (renderer.domElement.parentNode === mount) mount.removeChild(renderer.domElement)
    }
  }, [sceneContent, effectiveBase, isEmpty, poseUI, compact, currentFolder, activeFile?.id, projection]) // eslint-disable-line react-hooks/exhaustive-deps -- loadSettled only reads refs and currentFolder; a change to `content` that leaves `sceneContent` alone is only colours, repainted below

  // Colours changed (picked, undone, redone or typed in the file): repaint in place.
  useEffect(() => {
    paintApiRef.current?.paint(linkPaints(content))
  }, [content])

  // Not while a point is being picked: a tag would sit on what needs clicking.
  jointTagsRef.current =
    dialogCtx?.kind === 'joint' && !jointPick
      ? { moves: dialogCtx.child, stays: editJoint?.parent ?? null }
      : { moves: null, stays: null }
  const jointEditor: JointEditorProps | null =
    dialogCtx?.kind === 'joint' && editJoint
      ? {
          joint: editJoint,
          child: dialogCtx.child,
          links: assembly.map((i) => i.link),
          below: subtreeOf(content, dialogCtx.child),
          picking: jointPick && { step: jointPick.step, parent: null, child: null },
          mate: jointMateRef.current[editJoint.name] ?? null,
          turn: jointRollRef.current[editJoint.name] ?? 0,
          startAt: startAtRef.current[editJoint.name] ?? 0,
          fixing: jointFixingsRef.current[editJoint.name] ?? null,
          otherJoints: allJoints.filter((j) => j.type !== 'fixed' && j.name !== editJoint.name).map((j) => j.name),
          servos: servoList,
          drivenBy: bindings.find((b) => b.joint === editJoint.name)?.pin ?? null,
          note: jointNote,
          onSetPart: handleSetJointPart,
          onPickPoint: handlePickPoint,
          onSwap: handleSwapJoint,
          onSetJoint: (spec) => {
            setJointNote(null)
            handleSetJoint(dialogCtx.child, spec)
          },
          onTry: () => handleTryJoint(editJoint.name),
          onDrivenBy: (pin) => handleDrivenBy(editJoint.name, pin),
          onSetFixing: (f) => handleSetFixing(editJoint.name, f),
          onSetTurn: (deg) => setJointRoll(dialogCtx.child, deg),
          onSetGap: (mm) => handleSetGap(dialogCtx.child, mm),
          onFlip: () => handleFlipJoint(dialogCtx.child),
          onSetOrigin: (xyz) => handleSetJointOrigin(dialogCtx.child, xyz),
          onSetStart: (v) => handleSetStart(editJoint.name, v)
        }
      : dialogCtx?.kind === 'addjoint'
        ? {
            joint: null,
            child: '',
            links: [],
            below: new Set(),
            picking: jointPick,
            mate: null,
            turn: 0,
            startAt: 0,
            fixing: null,
            otherJoints: [],
            servos: [],
            drivenBy: null,
            note: null,
            onSetPart: () => {},
            onPickPoint: handlePickPoint,
            onSwap: () => {},
            onSetJoint: () => {},
            onTry: () => {},
            onDrivenBy: () => {},
            onSetFixing: () => {},
            onSetTurn: () => {},
            onSetGap: () => {},
            onFlip: () => {},
            onSetOrigin: () => {},
            onSetStart: () => {}
          }
        : null

  // Re-apply the selection outline when the picked block changes (no re-parse).
  useEffect(() => {
    trueColorLinkRef.current = null
    highlightApiRef.current?.apply(selectedLink)
  }, [selectedLink])

  const showPanel = poseUI && !error && !isEmpty
  // Motion tools belong to Animate: Assemble gets the whole stage for the model.
  const showTimeline = poseUI && !error && !isEmpty && movableNames.length > 0 && animating

  return (
    <div className={`robotview${compact ? ' robotview--compact' : ''}${poseUI ? ' robotview--pose' : ''}${showPanel ? ' robotview--bar' : ''}`}>
      <div className="robotview__main">
      <div className="robotview__stage">
        <div className="robotview__canvas" ref={mountRef} />
        {dropTarget && (
          <div className="robotview__droptip" role="status">
            {dropTarget}
          </div>
        )}
        {error ? (
          <div className="robotview__overlay robotview__overlay--error" role="alert">
            <p className="robotview__overlay-title">Couldn&apos;t show this robot</p>
            <p className="robotview__overlay-msg">{error}</p>
          </div>
        ) : isEmpty ? (
          <div className="robotview__overlay">
            <p className="robotview__overlay-title">Robot View</p>
            <p className="robotview__overlay-msg">Open a .urdf file to see the 3D model.</p>
          </div>
        ) : info && info.links === 0 ? (
          /* An empty robot. With no file (no project robot yet) the Build
             workspace's own "Start your robot" card says what to do. */
          !compact && docPath ? (
            <div className="robotview__overlay">
              <p className="robotview__overlay-title">Drag your first part here</p>
              <p className="robotview__overlay-msg">
                It becomes the base, the part everything else joins on to. The board is a good
                one to start with, and you can make another part the base at any time.
              </p>
            </div>
          ) : null
        ) : (
          info && (
            <div className="robotview__hud" aria-hidden="true">
              <strong>{info.name}</strong> · {info.joints - parkedCount} joints ·{' '}
              {info.links} links{parkedCount > 0 ? ` · ${parkedCount} not joined` : ''}
              {/* How to move the camera, for a first session only: after that it is noise. */}
              {!compact && SESSION.firstSession && (
                <span className="robotview__hud-hint">Drag to orbit, scroll to zoom</span>
              )}
            </div>
          )
        )}
        {!error && (meshNote || externalMeshRefs.length > 0 || (boneMode && dupJointNames.length > 0)) && (
          <div className="robotview__notes">
            {meshNote && (
              <div className="robotview__note" role="status">
                {meshNote}
              </div>
            )}
            {boneMode && dupJointNames.length > 0 && (
              <div className="robotview__note" role="alert">
                Bone Mode needs every joint to have its own name, but{' '}
                {dupJointNames.map((n) => `“${n}”`).join(', ')}{' '}
                {dupJointNames.length === 1 ? 'is' : 'are'} used more than once — rename the
                duplicate joint{dupJointNames.length === 1 ? '' : 's'} in the Build panel.
              </div>
            )}
            {externalMeshRefs.length > 0 && (
              <div className="robotview__note robotview__note--offer" role="status">
                <span>
                  {externalMeshRefs.length} mesh{externalMeshRefs.length === 1 ? '' : 'es'} live
                  outside this project and will go missing if it&apos;s moved.
                </span>
                <button
                  type="button"
                  className="robotview__note-action"
                  onClick={handleCopyExternalMeshes}
                  disabled={copyingMeshes}
                >
                  {copyingMeshes
                    ? 'Copying…'
                    : `Copy ${externalMeshRefs.length} mesh${externalMeshRefs.length === 1 ? '' : 'es'} into project`}
                </button>
              </div>
            )}
          </div>
        )}
        {!isEmpty && !error && compact && (
          <button
            type="button"
            className="robotview__minihome"
            onClick={() => zoomApiRef.current?.home()}
            title="Go home"
            aria-label="Home view"
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path
                d="M2 7.5L8 2.5l6 5M3.5 6.6V13h9V6.6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
        {/* 3-D glasses toggle in the mini-viewer, right of Home (#521 / #623). */}
        {!isEmpty && !error && compact && (
          <button
            type="button"
            className={`robotview__miniglasses${stereo3d ? ' is-on' : ''}`}
            aria-pressed={stereo3d}
            onClick={toggleStereo}
            title={stereo3d ? '3-D glasses ON (red/cyan) — click to turn off' : 'View in 3-D with red/cyan glasses'}
            aria-label="Toggle 3-D glasses view"
          >
            <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
              <path
                d="M3 8h18M3 8v3.5a3 3 0 0 0 6 0V8M15 8v3.5a3 3 0 0 0 6 0V8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        {!isEmpty && !error && compact && dockPoses.length > 0 && (
          // Saved-pose preview dropdown (#409). Controlled to "" so it resets to the
          // placeholder after a pick — re-selecting the same pose re-applies it.
          <select
            className="robotview__minipose"
            value=""
            onChange={(e) => {
              const p = dockPoses.find((x) => x.name === e.target.value)
              if (p) handleRecallPose(p)
            }}
            title="Preview a saved pose"
            aria-label="Preview a saved pose"
          >
            <option value="" disabled>
              Pose…
            </option>
            {dockPoses.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {!isEmpty && !error && !compact && (
          <div className={`robotview__navzone${cubeMenu ? ' is-open' : ''}`}>
            <button
              type="button"
              className="robotview__navbtn robotview__home"
              onClick={() => zoomApiRef.current?.home()}
              title="Go home"
              aria-label="Home view"
            >
              <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                <path d="M2 7.5L8 2.5l6 5M3.5 6.6V13h9V6.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" />
              </svg>
            </button>
            <div
              className="robotview__viewcube"
              ref={cubeMountRef}
              title="Click a face / edge / corner to snap · drag to orbit"
            />
            <button
              type="button"
              className="robotview__navbtn robotview__cubefit"
              onClick={() => zoomApiRef.current?.fit()}
              title="Zoom to fit"
              aria-label="Zoom to fit"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              ref={cubeMenuBtnRef}
              type="button"
              className="robotview__navbtn robotview__cubemenu"
              // Pressing it while open closes the menu (an outside press does that);
              // the click that follows must not open it again.
              onPointerDown={() => {
                cubeMenuWasOpen.current = cubeMenu !== null
              }}
              onClick={(e) => {
                const wasOpen = cubeMenuWasOpen.current
                cubeMenuWasOpen.current = false
                if (wasOpen) return
                const r = e.currentTarget.getBoundingClientRect()
                setCubeMenu({ x: r.right, y: r.bottom + 4, align: 'right' })
              }}
              title="View options"
              aria-label="View options"
              aria-haspopup="menu"
              aria-expanded={cubeMenu !== null}
            >
              <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
              </svg>
            </button>
            {/* On the page itself, so a phone's sheets can't cover it. */}
            {cubeMenu &&
              createPortal(
                <ContextMenu
                  position={cubeMenu}
                  onClose={closeCubeMenu}
                  items={[
                    { key: 'home', label: 'Go home', onSelect: () => zoomApiRef.current?.home() },
                    { key: 'set-home', label: 'Set as home view', onSelect: setHomeHere },
                    { key: 'reset-home', label: 'Reset home view', onSelect: resetHome },
                    { key: 'fit', label: 'Zoom to fit', onSelect: () => zoomApiRef.current?.fit() },
                    {
                      key: 'persp',
                      label: 'Perspective',
                      divider: true,
                      checked: projection === 'persp',
                      onSelect: () => switchProjection('persp')
                    },
                    {
                      key: 'ortho',
                      label: 'Orthographic',
                      checked: projection === 'ortho',
                      onSelect: () => switchProjection('ortho')
                    },
                    // Red/cyan glasses (#521 / #622). Depth needs perspective, so turning
                    // it on switches to that.
                    { key: 'stereo', label: '3-D glasses', divider: true, checked: stereo3d, onSelect: toggleStereo }
                  ]}
                />,
                document.body
              )}
          </div>
        )}
        {/* 3-D glasses settings (#624 mode + #625 depth) — shown when 3-D is on. */}
        {!isEmpty && !error && !compact && stereo3d && (
          <div className="robotview__stereo-ctl" role="group" aria-label="3-D glasses settings">
            <select
              className="robotview__stereo-mode"
              value={stereoMode}
              onChange={(e) => setStereoMode(e.target.value as StereoMode)}
              title="3-D glasses type"
              aria-label="3-D glasses type"
            >
              {STEREO_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <label className="robotview__stereo-depth" title="3-D depth (eye separation)">
              <span aria-hidden="true">Depth</span>
              <input
                type="range"
                min={STEREO_DEPTH_MIN}
                max={STEREO_DEPTH_MAX}
                step={0.002}
                value={stereoDepth}
                onChange={(e) => setStereoDepth(Number(e.target.value))}
                aria-label="3-D depth"
              />
            </label>
          </div>
        )}
        {!isEmpty && !error && !compact && (
          <div className="robotview__zoom" role="toolbar" aria-label="Zoom controls">
            <button
              type="button"
              className="robotview__zbtn"
              onClick={() => zoomApiRef.current?.out()}
              title="Zoom out"
              aria-label="Zoom out"
            >
              −
            </button>
            <button
              type="button"
              className="robotview__zbtn robotview__zbtn--pct"
              onDoubleClick={() => zoomApiRef.current?.toggle()}
              title="Double-click: 100% ↔ zoom to fit"
              aria-label={`Zoom ${zoomPct}% — double-click to toggle 100% / fit`}
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              className="robotview__zbtn"
              onClick={() => zoomApiRef.current?.in()}
              title="Zoom in"
              aria-label="Zoom in"
            >
              +
            </button>
            <span className="robotview__zsep" aria-hidden="true" />
            <button
              type="button"
              className="robotview__zbtn"
              onClick={() => zoomApiRef.current?.fit()}
              title="Zoom to fit"
              aria-label="Zoom to fit"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <span className="robotview__zsep" aria-hidden="true" />
            {/* Exploded view (#499): separation slider + eased animation + video. */}
            <button
              type="button"
              className={`robotview__zbtn${explodeOpen ? ' is-active' : ''}`}
              onClick={() =>
                setExplodeOpen((v) => {
                  if (v) zoomApiRef.current?.setExplode(0) // closing re-assembles
                  return !v
                })
              }
              title="Exploded view"
              aria-label="Exploded view"
              aria-pressed={explodeOpen}
            >
              <ExplodeIcon />
            </button>
            {explodeOpen && (
              <div className="robotview__explode" role="group" aria-label="Exploded view controls">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={explodeF}
                  disabled={explodeBusy}
                  onChange={(e) => {
                    const f = Number(e.target.value)
                    setExplodeF(f)
                    zoomApiRef.current?.setExplode(f)
                  }}
                  onPointerUp={() => zoomApiRef.current?.fit()}
                  aria-label="Explosion separation"
                  title="Separation"
                />
                <label className="robotview__explode-orbit" title="Orbit the camera during the animation">
                  <input
                    type="checkbox"
                    checked={explodeOrbit}
                    disabled={explodeBusy}
                    onChange={(e) => setExplodeOrbit(e.target.checked)}
                  />
                  orbit
                </label>
                <button
                  type="button"
                  className="robotview__zbtn"
                  disabled={explodeBusy}
                  onClick={() => {
                    setExplodeBusy(true)
                    zoomApiRef.current?.animateExplode(explodeF || 0.6, explodeOrbit, () => setExplodeBusy(false))
                  }}
                  title="Animate the explosion (eased, out and back)"
                  aria-label="Animate explosion"
                >
                  ▶
                </button>
                <button
                  type="button"
                  className="robotview__zbtn"
                  disabled={explodeBusy}
                  onClick={() => {
                    setExplodeBusy(true)
                    void zoomApiRef.current
                      ?.recordExplode(explodeF || 0.6, explodeOrbit)
                      .then((ok) => {
                        setExplodeBusy(false)
                        setSavingLabel(ok ? 'explosion video saved' : "couldn't record a video here")
                      })
                  }}
                  title="Save the explosion animation as a video (mp4/webm)"
                  aria-label="Save explosion video"
                >
                  <ClapperIcon />
                </button>
              </div>
            )}
            <span className="robotview__zsep" aria-hidden="true" />
            {/* Bone Mode (#536): ghost mesh + skeleton/compass overlay. */}
            <button
              type="button"
              className={`robotview__zbtn${boneMode ? ' is-active' : ''}`}
              onClick={() => setBoneMode((v) => !v)}
              title="Bone Mode — see the skeleton: bones, lengths and joint compasses"
              aria-label="Bone Mode"
              aria-pressed={boneMode}
            >
              <BoneIcon />
            </button>
            {/* CoM + support-polygon overlay (#558): balance point + stability. */}
            <button
              type="button"
              className={`robotview__zbtn${comMode ? ' is-active' : ''}`}
              onClick={() => setComMode((v) => !v)}
              title="Balance — centre of mass, ground projection and support polygon"
              aria-label="Centre of mass overlay"
              aria-pressed={comMode}
            >
              <BalanceIcon />
            </button>
            {/* Interactive IK goal gizmo (#540): drag a goal, the chain follows. */}
            <button
              type="button"
              className={`robotview__zbtn${ikGoal ? ' is-active' : ''}`}
              disabled={
                !jointMeta.some((m) => !m.isMimic && (m.type === 'revolute' || m.type === 'continuous'))
              }
              onClick={() => setIkGoal((v) => !v)}
              title="IK goal — pick a part, then drag its goal and the chain solves to reach it"
              aria-label="Interactive IK goal"
              aria-pressed={ikGoal}
            >
              <TargetIcon />
            </button>
            {ikGoal && (
              <button
                type="button"
                className="robotview__zbtn"
                disabled={!ikGoalChain(selectedLink)}
                onClick={() => void handleCaptureIkPose()}
                title="Capture Pose — save the current IK-solved position as a Motion Studio pose"
                aria-label="Capture IK pose"
              >
                <CameraIcon />
              </button>
            )}
          </div>
        )}
        {/* The build toolbar stays available even when the hierarchy panel is
            hidden (#…) — its tools (add primitive/joint, measure, undo/redo) act on
            the viewport, not the tree. */}
        {sendingToBettercad && (
          <SendToBettercadDialog
            folder={currentFolder || null}
            urdf={content}
            base={effectiveBase}
            onClose={() => setSendingToBettercad(false)}
          />
        )}
        {showPanel && nextStep && (
          <RobotNextStep
            step={nextStep}
            onClose={() => {
              setNextStep(null)
              setPinPicking(false) // closing "click the part to keep still" stops the pick
            }}
          />
        )}
        {renderClip && (
          <RobotRenderPanel
            clip={renderClip}
            fileBase={robotNameOf(content) || 'robot'}
            onRender={runRender}
            onClose={() => setRenderClip(null)}
          />
        )}
        {showPanel && (
          <RobotToolbar
            tool={buildTool}
            onSetTool={onSetTool}
            canEdit={canEdit}
            canPose={canPose}
            onAdd={handleAddPrimitive}
            measureActive={measureActive}
            onToggleMeasure={() => setMeasureActive((a) => !a)}
            canUndo={animating ? histCanUndo(poseHistRef.current) : histCanUndo(histRef.current)}
            canRedo={animating ? histCanRedo(poseHistRef.current) : histCanRedo(histRef.current)}
            onUndo={animating ? undoPose : undoUrdf}
            onRedo={animating ? redoPose : redoUrdf}
            onAddJoint={handleAddJoint}
            onNeedsFile={explainNeedsFile}
            onNeedsJoints={() =>
              setSavingLabel('Nothing moves yet. Drag a part on to a servo, or join two parts with a hinge')
            }
            onNothingToUndo={(which) => setSavingLabel(`Nothing to ${which} yet`)}
            onAddPrinted={
              onAddPrinted ??
              (() => (canImport ? void handleImportStl() : explainNeedsFile('import a 3-D shape')))
            }
            onOpenRobot={() => void handleOpenRobotFile()}
            onExportUrdf={() => (canExport ? void handleExportUrdf() : explainNeedsFile('export it'))}
            onSendToBettercad={() => setSendingToBettercad(true)}
            onOpenElectronics={onOpenElectronics}
            mode={animating ? 'animate' : 'assemble'}
            onSetMode={onSetMode}
            animate={{
              mirror: mirrorOn,
              canMirror: mirrorPairs.length > 0,
              onToggleMirror: () => {
                const next = !liveMirror
                setLiveMirror(next)
                saveLiveMirror(window.localStorage, next)
                if (!next) setMirroredNow(new Set())
              },
              pinned: pinLink ? friendlyJointName(pinLink) : null,
              pinPicking,
              onTogglePin: handleTogglePin,
              onExplainMirror: () =>
                setNextStep({
                  title: 'Mirror needs a left and a right',
                  body: 'Mirror copies what you do on one side to the other. It finds the two sides by name, so call matching joints things like hip_left and hip_right, then press Mirror again.',
                  actions: []
                }),
              onReset: handleAnimateReset,
              jointsOpen,
              onToggleJoints: () => setJointsOpen((o) => !o)
            }}
          />
        )}
        {showPanel && (
          <RobotBuildPanel
            menuRequest={partMenuReq}
            open={buildOpen}
            pinned={buildPinned}
            onSetOpen={setBuildOpen}
            onSetPinned={setBuildPinnedPersist}
            assembly={assembly}
            hierarchy={hierarchy}
            coverage={massCoverageInfo}
            joints={joints}
            servos={bindings}
            bindableServos={servoList}
            jointOptions={movableNames}
            onBindServo={handleBindServo}
            onSetBusId={handleSetBusId}
            onRemoveMesh={handleDeleteLink}
            poses={poses}
            selectedKey={hierarchyKey}
            onSelectNode={(node) => {
              // Same behaviour as Electronics' row click, in THIS workspace:
              // share the selection, then zoom-fit the thing that was clicked.
              setHierarchyKey(node.key)
              if (node.link) {
                setSelectedLink(node.link)
                zoomApiRef.current?.focusLink(node.link)
              }
            }}
            active={dialogCtx}
            onEdit={handleOpenProps}
            onOpenJoint={handleOpenJoint}
            onRenameJoint={handleRenameJoint}
            onOpenServo={handleOpenServo}
            onNewServo={handleNewServo}
            onOpenPose={handleOpenPose}
            onNewPose={handleNewPose}
            rootLink={effectiveBaseLink}
            onMakeBase={handleMakeBase}
            onRename={handleRenameLink}
            onRenamePart={(id, label) => void handleRenamePart(id, label)}
            hidden={hiddenLinks}
            onSetHidden={setHiddenLinks}
            onDelete={handleDeleteLink}
            onDeleteMany={handleDeleteLinks}
            onAddJoint={handleAddJoint}
            onMakeCode={handleExport}
            canEdit={canEdit}
          />
        )}
        {showPanel && dialogCtx && (
          <RobotPropertiesDialog
            key={`${dialogCtx.kind}:${
              dialogCtx.kind === 'link'
                ? dialogCtx.link
                : dialogCtx.kind === 'joint'
                  ? dialogCtx.joint
                  : dialogCtx.kind === 'servo'
                    ? dialogCtx.pin
                    : dialogCtx.kind === 'pose'
                      ? dialogCtx.name
                      : 'addjoint'
            }`}
            context={dialogCtx}
            geom={editGeom}
            joints={allJoints}
            jointEditor={jointEditor}
            onSetSize={handleSetSize}
            massEditor={massEditor}
            contactsEditor={contactsEditor}
            linkColor={editLinkColor}
            colorable={editColorable}
            usedColors={usedLinkColors}
            onSetColor={handleSetColor}
            onPreviewColor={handlePreviewColor}
            onRenameJoint={handleRenameJoint}
            isBase={editLink === effectiveBaseLink}
            onOpenJoint={handleOpenJoint}
            onAddJoint={() => (canEdit ? handleAddJoint() : explainNeedsFile('join parts'))}
            onDeleteLink={handleDeleteLink}
            onDeleteJoint={handleDeleteJoint}
            servo={dialogCtx.kind === 'servo' ? bindings.find((b) => b.pin === dialogCtx.pin) ?? null : null}
            movableJoints={movableNames}
            onSetServo={handleUpdateBinding}
            onDeleteServo={handleDeleteBinding}
            pose={dialogCtx.kind === 'pose' ? poses.find((p) => p.name === dialogCtx.name) ?? null : null}
            poseNames={poses.map((p) => p.name)}
            onRecallPose={handleRecallPose}
            onRenamePose={handleRenamePose}
            onDeletePose={handleDeletePose}
            onDuplicatePose={handleDuplicatePose}
            poseLive={poseLive}
            jointMeta={jointMeta}
            values={values}
            overrides={overrides}
            onJointChange={handleJointChange}
            onSavePose={handleSavePose}
            onResetPose={handleResetPose}
            onOk={handlePropsOk}
            onCancel={handlePropsCancel}
          />
        )}
        {jointEditor && (
          <>
            <svg ref={calloutLinesRef} className="robotview__callouts" aria-hidden="true">
              {(['moves', 'stays'] as const).map((end) => (
                <g key={end} className={`robotview__callout robotview__callout--${end}`}>
                  <line className="robotview__callout-halo" />
                  <line />
                  <circle r="4" />
                </g>
              ))}
            </svg>
            <span ref={movesTagRef} className="robotview__tag robotview__tag--moves">
              {friendlyJointName(jointTagsRef.current.moves ?? '')}
            </span>
            <span ref={staysTagRef} className="robotview__tag">
              {friendlyJointName(jointTagsRef.current.stays ?? '')}
            </span>
          </>
        )}
        {jointPick && jointEditor && (
          <div className="robotview__picktip" role="status">
            <span>
              {pickTitle(jointPick.step, jointPick.edit ?? jointPick.child?.link ?? null)}
              <small>
                <span className="robotview__picktip-touch">Tap a face to see its points, then tap one.</span>
                <span className="robotview__picktip-keys">
                  Points snap to holes, edges, and the middle, sides and corners of a face, even where it&apos;s open.
                </span>
                <span className="robotview__picktip-keys"> Hold Shift to keep one.</span>
              </small>
            </span>
            <button type="button" className="robotprops__btn" onClick={jointPick.edit ? disarmPick : handlePropsCancel}>
              {jointPick.edit ? 'Leave it where it is' : 'Cancel'}
            </button>
          </div>
        )}
        {buildDim && (
          <div className="robotbuild__dim" style={{ left: buildDim.x, top: buildDim.y }}>
            {buildDim.text}
          </div>
        )}
        {/* Floating status pills (formerly hosted in the retired pose sidebar): the
            save state, and the measure tool's live readout. */}
        {showPanel &&
          (savingLabel || viewNote || (measureActive && measureDist != null) || (comMode && comStatus)) && (
            <div className="robotview__hud-status">
              {measureActive && measureDist != null && (
                <span className="robotview__hud-pill">
                  <RulerIcon size={13} /> {Math.round(measureDist)} mm
                </span>
              )}
              {comMode && comStatus && (
                <span className={`robotview__hud-pill robotview__hud-com robotview__hud-com--${comStatus.state}`}>
                  <BalanceIcon size={13} />{' '}
                  {comStatus.state === 'none'
                    ? `${Math.round(comStatus.massKg * 1000)} g · tag feet for stability`
                    : `${Math.round(comStatus.massKg * 1000)} g · ${comStatus.state} · ${comStatus.marginMm} mm`}
                  {/* PARTIAL COVERAGE (#719): the CoM and its balance verdict are
                      computed from the weighed parts ONLY. Say so on the readout —
                      a "stable" from 4 of 12 parts must not read as authoritative. */}
                  {!massCoverageInfo.complete && (
                    <span
                      className="robotview__hud-partial"
                      title={`Only ${massCoverageInfo.known} of ${massCoverageInfo.total} parts have a known mass. The rest are LEFT OUT of this balance point — not estimated. Weigh them for a verdict you can trust.`}
                    >
                      {' '}
                      · {massCoverageInfo.known}/{massCoverageInfo.total} weighed
                    </span>
                  )}
                </span>
              )}
              {savingLabel && <span className="robotview__hud-pill">{savingLabel}</span>}
              {viewNote && (
                <span className="robotview__hud-pill robotview__hud-pill--note" role="status">
                  {viewNote}
                </span>
              )}
            </div>
          )}
      </div>
      {showPanel && animating && jointsOpen && (
        <RobotJointsPanel
          jointMeta={jointMeta}
          values={values}
          overrides={overrides}
          activeJoint={ringJoint}
          mirrored={mirroredNow}
          onChange={handleJointChange}
          onBegin={poseBegin}
          onCommit={poseCommit}
          onHoverJoint={(name) => ringApiRef.current?.setJoint(name)}
          onClose={() => setJointsOpen(false)}
        />
      )}
      </div>
      {shelf && !animating && !error && shelf}
      {showTimeline && (
        <RobotPoseShelf
          poses={poses}
          thumbs={thumbs}
          active={activePose}
          canMirror={mirrorPairs.length > 0}
          onSave={handleQuickSavePose}
          onApply={handleShelfApply}
          onRename={handleRenamePose}
          onMirror={handleShelfMirror}
          onDuplicate={handleShelfDuplicate}
          onUpdate={handleShelfUpdate}
          onAddToTimeline={handleAddBlock}
          onDelete={handleDeletePose}
        />
      )}
      {showTimeline && (
        <RobotMotionDock
          tabs={[
            {
              id: 'timeline',
              label: 'Timeline',
              badge: sequence.steps.length > 0,
              content: (
                <RobotPoseTimeline
                  sequence={sequence}
                  poses={poses}
                  thumbs={thumbs}
                  playing={seqPlaying}
                  playhead={seqPlayhead}
                  selected={tlSelected}
                  live={seqLive}
                  canLive={canSeqLive}
                  canExport={bindings.length > 0}
                  canMirror={mirrorPairs.length > 0}
                  onion={onion}
                  onSpot={seqMovesBody ? onSpot : null}
                  onToggleSpot={() => {
                    const next = !onSpot
                    setOnSpot(next)
                    try {
                      window.localStorage.setItem('snakie:walkOnSpot', next ? '1' : '0')
                    } catch {
                      /* private mode: the choice lasts for this visit */
                    }
                    // Show the change straight away on the block being looked at.
                    window.setTimeout(() => seqSeek(seqPlayheadRef.current), 0)
                  }}
                  hasKeyframes={timeline.tracks.some((t) => t.keys.length > 0)}
                  onPlayPause={() => {
                    if (sequence.steps.length < 2 && !seqPlaying) {
                      setNextStep({
                        title: 'Add two poses to play',
                        body: 'Play moves the robot from one pose to the next, so the timeline needs at least two. Pose the robot, press Add pose, then pose it differently and press Add pose again.',
                        actions: [{ label: 'Add this pose', primary: true, onPress: () => (setNextStep(null), handleAddCurrentBlock()) }]
                      })
                      return
                    }
                    setNextStep(null)
                    handleSeqPlayPause()
                  }}
                  onStop={() => seqSeek(0)}
                  onSeek={seqSeek}
                  onSelect={handleSelectBlock}
                  onToggleLoop={() => commitSequence({ ...sequenceRef.current, loop: !sequenceRef.current.loop })}
                  onToggleLive={() => {
                    if (!canSeqLive) {
                      setNextStep({
                        title: 'Live needs your robot connected',
                        body:
                          bindings.length === 0
                            ? 'Live makes the real robot follow along. First tell Snakie which servo moves which joint: in Assemble, open Build, then Servos, and bind a servo to a joint. Then connect your board.'
                            : 'Live makes the real robot follow along. Connect your board, then press Live again.'
                      })
                      return
                    }
                    setNextStep(null)
                    setSeqLive((v) => !v)
                  }}
                  onToggleOnion={() => setOnion((v) => !v)}
                  onAddCurrent={handleAddCurrentBlock}
                  onRemove={handleRemoveBlock}
                  onMove={handleMoveBlock}
                  onSetGap={(i, seconds) => commitSequence(setGap(sequenceRef.current, i, seconds))}
                  onSetGapEasing={(i, easing) => commitSequence(setGapEasing(sequenceRef.current, i, easing))}
                  onWalkCycle={() => {
                    if (sequence.steps.length === 0) {
                      setNextStep({
                        title: 'Make one step first',
                        body: 'Make walk cycle copies your poses to the other side. Add the poses for a step with one leg, then press it again to get the full stride.',
                        actions: [{ label: 'Add this pose', primary: true, onPress: () => (setNextStep(null), handleAddCurrentBlock()) }]
                      })
                    } else if (mirrorPairs.length === 0) {
                      setNextStep({
                        title: 'No left and right joints found',
                        body: 'Make walk cycle mirrors the left side onto the right. It finds the pairs by name, so name your joints like hip_left and hip_right (select a part in Assemble to rename its joint).'
                      })
                    } else {
                      setNextStep(null)
                      handleWalkCycle()
                    }
                  }}
                  onConvertKeyframes={handleKeyframesToBlocks}
                  onRenderMovie={openRenderMovie}
                  onExport={() => {
                    if (bindings.length === 0) {
                      setNextStep({
                        title: 'Bind a servo to export',
                        body: 'Export writes MicroPython that moves your servos, so Snakie needs to know which servo moves which joint. In Assemble, open Build, then Servos, and bind a servo to a joint.',
                        actions: [{ label: 'Go to Assemble', primary: true, onPress: () => onSetMode('assemble') }]
                      })
                      return
                    }
                    setNextStep(null)
                    handleExport()
                  }}
                />
              )
            },
            {
              id: 'keyframes',
              label: 'Joint tracks',
              badge: timeline.tracks.some((t) => t.keys.length > 0),
              content: (
                <RobotTimeline
                  timeline={timeline}
                  movableJoints={movableNames}
                  stabilityStrip={stabilityStrip}
                  playhead={playhead}
                  playing={playing}
                  selected={selectedKey}
                  poses={poses}
                  canExport={bindings.length > 0}
                  canMirror={mirrorPairs.length > 0}
                  onPlayPause={handlePlayPause}
                  onStop={() => seek(0)}
                  onToggleLoop={() =>
                    commitTimeline({ ...timelineRef.current, loop: !timelineRef.current.loop })
                  }
                  onScrub={seek}
                  onSetDuration={(d) =>
                    commitTimeline({ ...timelineRef.current, duration: Math.max(0.1, d) })
                  }
                  onSetEasing={(e: MotionEasing) => commitTimeline({ ...timelineRef.current, easing: e })}
                  onSetFps={(f) =>
                    commitTimeline({ ...timelineRef.current, fps: Math.max(1, Math.min(60, Math.round(f))) })
                  }
                  onCapture={handleCapture}
                  onImportPose={handleImportPose}
                  onMirror={handleMirror}
                  mirrorPairs={mirrorPairs}
                  onToggleInvert={handleToggleInvert}
                  onDuplicate={handleDuplicate}
                  onExport={handleExport}
                  onSelectKey={handleSelectKey}
                  onMoveKey={handleMoveKey}
                  onDeleteKey={handleDeleteKey}
                  onAddKey={handleAddKey}
                />
              )
            },
            {
              id: 'controls',
              label: 'Perform',
              badge: controls.length > 0,
              content: (
                <RobotControls
                  controls={controls}
                  poses={poses}
                  values={controlVals}
                  live={controlsLive}
                  canLive={canSeqLive}
                  onToggleLive={() => setControlsLive((v) => !v)}
                  onChange={handleControlChange}
                  onCreate={handleCreateControl}
                  onRename={handleRenameControl}
                  onDelete={handleDeleteControl}
                />
              )
            }
          ]}
        />
      )}
    </div>
  )
}

export default RobotView
