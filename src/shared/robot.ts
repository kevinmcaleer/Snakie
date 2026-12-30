/**
 * Robot definition file (#128) — the structured project spec that lists the
 * parts placed in a build and the pin-to-pin wiring between them. Stored as a
 * human-readable `robot.yml` in the project folder (see `src/shared/robot-yaml.ts`).
 *
 * It is the data the Board Viewer's **Wiring** mode reads/writes: the chosen
 * microcontroller, the parts dropped onto the canvas (each a placed instance of a
 * library part), and the wires connecting their pins. Dependency-free so the
 * renderer (the wiring canvas), the preload (the `robot.*` DTOs) and the main
 * process (disk IO) can all import it.
 */

/** A placed part instance on the wiring canvas. */
export interface RobotPart {
  /** Unique instance id within the project (e.g. `dist1`). The wire endpoints
   *  reference pins as `"<id>.<PinName>"`. */
  id: string
  /** The library the part comes from (its folder id). */
  lib: string
  /** The part id within that library. */
  part: string
  /** Optional human label shown on the canvas (defaults to the part name). */
  label?: string
  /** Canvas position in viewBox units (where the box's top-left sits). */
  x?: number
  y?: number
  /** Clockwise rotation on the breadboard, in degrees (0/90/180/270). */
  rotation?: number
  /**
   * The instance id of the CARRIER this part is seated in (#166) — a XIAO plugged
   * into a XIAO expansion base, a Pico pushed into a Pico Explorer. A seated part
   * has no position of its own: it's drawn at its mount on the carrier and moves
   * with it, and its pins bond to the carrier's same-named pins.
   */
  mountedOn?: string
  /**
   * A bus servo's ID on its serial bus (1 to 253): how the board addresses it,
   * since it has no signal pin of its own. Build connects it to a joint by
   * this ID. Absent ⇒ the servos are numbered 1, 2, 3… in the order placed.
   */
  busId?: number
  /** Which mount of the carrier it's seated in (that `PartMount.id`). Only
   *  meaningful alongside {@link mountedOn}. */
  mount?: string
  /**
   * The URDF link this part's Build-workspace body lives in (#716, epic #720) —
   * the explicit part↔link reference #626 asked for. Recorded by the placement
   * bridge when it appends the link (the part's mesh, or its footprint-box
   * stand-in); absent on legacy projects, where consumers fall back to the old
   * sanitised-name match. The link name is the identity used by servoJointMap /
   * linkMass / contacts, so this field is what lets a part deletion find its 3-D
   * counterpart instead of stranding it.
   *
   * MAY DANGLE: a Build-side link rename doesn't cascade here (the same
   * staleness class as servoJointMap/linkMass keys). Consumers must treat a
   * urdfLink that names no existing link exactly like an ABSENT one — fall back
   * to the name match, or let the #717 sync flag it — never as proof of a body.
   */
  urdfLink?: string
  /**
   * Which catalogue copy of the part this project was made with (#1448, epic
   * #1445): its folder fingerprint, the commit it came from and its version.
   * When the catalogue's copy changes, Snakie offers the update and says what
   * changed; until the user agrees the project keeps the wiring it had. `keep`
   * is a newer fingerprint the user chose not to take, so it isn't offered again.
   */
  catalogue?: RobotPartPin
}

/** A placed part's pinned catalogue copy ({@link RobotPart.catalogue}). */
export interface RobotPartPin {
  hash: string
  commit?: string
  version?: string
  keep?: string
}

/** The electrical net of a wire — drives its colour. */
export type RobotNet = 'vcc' | 'gnd' | 'signal'

/** A point a wire is PINNED through on the canvas (#1173), in viewBox units —
 *  the same coordinate space as {@link RobotPart.x}/`y`. */
export interface RobotWaypoint {
  x: number
  y: number
}

/** One wire between two pins. Endpoints are `"<partId>.<Pin>"`, or
 *  `"board.<Pin>"` for the microcontroller. */
export interface RobotConnection {
  id: string
  from: string
  to: string
  /** Electrical net (vcc/gnd/signal); drives the default colour. */
  net?: RobotNet
  /** Explicit colour override (any CSS colour). Falls back to the net colour. */
  color?: string
  /** Cable id — the wires of a QWIIC/I2C cable share one id so they render as a
   *  tight bundle and select/delete together (#…). */
  cable?: string
  /**
   * Points the user PINNED the wire through (#1173), in canvas order from
   * {@link from} to {@link to}. Absent / empty ⇒ the wire is routed
   * automatically, exactly as it was before pinning existed.
   *
   * They are ABSOLUTE canvas coordinates, not offsets from either pad: a pin is
   * a place on the board you routed the wire around (a gap between two parts,
   * the clear edge of the mat), so it stays put when a part at either end moves.
   */
  waypoints?: RobotWaypoint[]
}

/** How a joint was lined up ({@link RobotModel.jointMate}). */
export interface JointMate {
  /** The kind of point picked on the part that stays put (`hole`, `corner`…). */
  parent?: string
  /** The kind of point picked on the part that moves. */
  child?: string
  /** Space left between the two faces, mm. */
  gap?: number
}

/** Heads the Projects screw tool knows, by the ids it uses. */
export const FIXING_HEADS = ['socket', 'button', 'countersunk', 'pan', 'insert'] as const
export type FixingHead = (typeof FIXING_HEADS)[number]

/** The view the navigation cube's Home button goes to ({@link RobotModel.homeView}).
 *  Angles and a span rather than a camera, so it holds in any window size and in
 *  perspective or orthographic. */
export interface HomeView {
  /** Which way round we look from, degrees: 0 is the front, 90 the right side. */
  azimuth: number
  /** How far down from straight above, degrees: 0 is the top, 90 level. */
  polar: number
  /** The point in the middle of the view, metres (Y up). */
  target: [number, number, number]
  /** Metres shown above (and below) the middle. */
  span: number
}

/** The screws holding one joint ({@link RobotModel.jointFixings}). `d`, `length`
 *  and `head` match a screw in kevsrobots Projects, so it can read them as they are. */
export interface JointFixing {
  count: number
  /** Thread size, mm: 2 for M2. */
  d: number
  /** Length, mm. */
  length: number
  head: FixingHead
}

/**
 * The robot-MODEL section of a KRF `robot.yml` (epic #309 / #310). All fields
 * are optional so a legacy wiring-only robot.yml still loads. Pure helpers to
 * read/validate this live in {@link ./krf}.
 */
export interface RobotModel {
  /** KRF schema version (bumped on breaking changes). */
  version?: number
  /** Path to the `.urdf` file, relative to the project root (e.g. `urdf/arm.urdf`). */
  urdf?: string
  /** The link the user designated as the base (root) of the kinematic tree — the
   *  anchor every other part hangs off. Distinguishes the intended base from other
   *  as-yet-unconnected imported parts (#354). */
  baseLink?: string
  /** Servo pin ↔ URDF joint bindings with angle calibration (Phase 3). */
  servoJointMap?: ServoJointBinding[]
  /** Per-joint limit / calibration overrides edited in-app (Phase 2). */
  joints?: Record<string, JointConfig>
  /** Per-link mass AUTHORING metadata (#555, epic #535 §1). The physical value
   *  lives in the URDF `<inertial>` (portable); this remembers HOW it was set —
   *  the active source, and the material/infill an estimate used so it stays
   *  reproducible. Keyed by link name. Absent ⇒ the link has no authored mass. */
  linkMass?: Record<string, LinkMassSpec>
  /** Per-link GROUND-CONTACT points (#557, epic #535 §2), in the link's own
   *  frame, METRES — the feet/wheels the support-polygon hull is built from.
   *  Keyed by link name; a link with none doesn't touch the ground. */
  contacts?: Record<string, [number, number, number][]>
  /** Per-joint absolute roll about its own normal axis, in DEGREES (#354). The URDF
   *  `<origin rpy>` already bakes this in; it's remembered here so the joint editor
   *  can show the current roll and edit it absolutely (deltas re-applied to the rpy),
   *  instead of the field resetting to 0 each time the dialog reopens. */
  jointRoll?: Record<string, number>
  /** Per-joint mating normal (the parent's picked face normal, in the PARENT frame)
   *  captured when the joint was mated (#354). It's the axis the roll turns about —
   *  it can't be recovered from a finished joint's `rpy`, so it's stored here so the
   *  editor's Roll rotates the child about the same axis the Add-Joint mate used. */
  jointNormal?: Record<string, [number, number, number]>
  /** What the joint editor shows about how each joint was lined up: the names of
   *  the two points picked, and the gap left between the faces (mm). Neither can be
   *  read back from a finished `<origin>`. */
  jointMate?: Record<string, JointMate>
  /** The screws (or inserts) that hold each joint together, keyed by joint name.
   *  Build only records them; placing them is the job of kevsrobots Projects. */
  jointFixings?: Record<string, JointFixing>
  /** The home view the user chose for this robot. Absent: the standard corner
   *  view, fitted to the robot. */
  homeView?: HomeView
  /** The default pose applied on load: joint name → value (deg / mm). */
  defaultPose?: Record<string, number>
  /** Saved named poses (Phase 2). */
  poses?: NamedPose[]
  /** The choreographed motion timeline (Phase 4, #314). */
  timeline?: MotionTimeline
  /** Pose-to-pose sequences / walk cycles (#415) — sit beside `timeline`. */
  sequences?: MotionSequence[]
  /** Puppet controls — sliders that blend 2+ poses live (#416). */
  controls?: PuppetControl[]
  /** Left↔right joint mirror pairs, for symmetric gaits (Phase 4). */
  mirror?: MirrorPair[]
  /**
   * URDF links whose Electronics part was DELETED (#717, epic #720) — recorded
   * at delete time, because afterwards nothing else remembers the link was a
   * part's body (the `urdfLink` reference lived on the deleted part). The sync
   * reconcile surfaces each one (red tint + keep / remove / re-add, per #626's
   * "flag, don't auto-delete") and removes it from this list once resolved. A
   * name that no longer matches a link is stale and ignored.
   */
  orphanedLinks?: string[]
  /**
   * The URDF link holding the MCU board's Build body (#717) — the board is
   * `RobotDefinition.board`, not a placed part, so its link reference can't
   * live on a `RobotPart.urdfLink`. Same dangling rules as that field.
   */
  boardLink?: string
  /**
   * The library part (`RobotDefinition.board`'s id) whose shape `boardLink`
   * shows. When the project moves to another board this still names the old one,
   * which is how Build knows to change the model. Absent on older projects.
   */
  boardPart?: string
}

/** How a link's mass was authored (#555). The number itself is in the URDF. */
export interface LinkMassSpec {
  /** Which source is active: measured / library / estimated (or none). */
  source: MassSource
  /** Material preset name for the estimate (e.g. `PLA`), when source-relevant. */
  material?: string
  /** Infill fraction 0…1 the estimate used, when source-relevant. */
  infill?: number
}

/** Where a link's mass came from — mirrors the union in `robot-mass.ts`, kept
 *  here so the shared model type has no renderer dependency. */
export type MassSource = 'measured' | 'library' | 'estimated' | 'none'

/** A servo(pin) ↔ URDF joint binding with angle-range calibration (Phase 3). */
export interface ServoJointBinding {
  /** The board pin the servo signal is on (e.g. `GP0`, or a bare pin number). */
  pin: string
  /** The URDF joint this servo drives. */
  joint: string
  /** Servo input range in degrees (default 0…180). */
  servoMin?: number
  servoMax?: number
  /** Joint output range the servo maps onto (revolute = degrees, prismatic = mm). */
  jointMin: number
  jointMax: number
  /** Reverse the mapping (servo min → joint max). */
  invert?: boolean
}

/** Per-joint limit overrides (edited in the pose tool, written back here). */
export interface JointConfig {
  min?: number
  max?: number
}

/** A saved pose: joint name → value (degrees for revolute, mm for prismatic). */
export interface NamedPose {
  name: string
  values: Record<string, number>
}

/** Interpolation between motion keyframes (Phase 4). */
export type MotionEasing = 'linear' | 'easeInOut'

/** One keyframe on a joint's track: time `t` (seconds) → `value` (deg / mm). */
export interface MotionKey {
  t: number
  value: number
}

/** A per-joint keyframe track (`joint` is a movable, non-mimic joint). */
export interface MotionTrack {
  joint: string
  /** Keyframes, sorted ascending by `t`. */
  keys: MotionKey[]
}

/** A choreographed motion clip — the timeline (Phase 4, #314). Values are in
 *  DISPLAY units (deg / mm) like {@link NamedPose}. */
export interface MotionTimeline {
  /** Loop length in seconds. */
  duration: number
  /** Interpolation between keys. */
  easing: MotionEasing
  /** Preview loop + exported `while True`. */
  loop: boolean
  /** Preview / export sample rate (default 20). */
  fps?: number
  /** One track per animated joint. */
  tracks: MotionTrack[]
}

/**
 * One step of a pose-to-pose sequence (#415): the model eases FROM this step's
 * pose TO the next step's pose (wrapping to the first step on a loop) over
 * `duration` seconds, using `easing`. `pose` names a {@link NamedPose} in
 * `RobotModel.poses`.
 */
export interface PoseStep {
  /** The saved pose this step starts on (a `NamedPose.name`). */
  pose: string
  /** Seconds to transition to the NEXT step's pose (the loop seam uses the last). */
  duration: number
  /** Interpolation into the next pose (default easeInOut). */
  easing?: MotionEasing
}

/**
 * A pose-to-pose motion clip (#415) — how makers author a walk cycle: an ordered
 * list of saved poses, each held for a duration. Sits BESIDE the per-joint
 * keyframe {@link MotionTimeline}; a robot may have either, both, or neither.
 */
export interface MotionSequence {
  /** Display name (also the key of its exported `SNAKIE_SEQUENCES` entry). */
  name?: string
  /** Loop the sequence (the last step eases back to the first). */
  loop: boolean
  /** Preview / export sample rate (default 20). */
  fps?: number
  /** The ordered pose steps. */
  steps: PoseStep[]
}

/**
 * A puppet control (#416): a named slider that blends 2+ saved poses. The poses
 * sit at even parameter stops `i/(N-1)`; dragging the slider (0..1) linearly
 * interpolates between the bracketing pair and drives the model + board live.
 */
export interface PuppetControl {
  /** Stable id within the project. */
  id: string
  /** Display name (the slider label). */
  name: string
  /** The ordered saved-pose names to blend (≥2 to be usable). */
  poses: string[]
}

/** A left↔right mirror pairing (`a` copies onto `b`), for symmetric gaits. */
export interface MirrorPair {
  a: string
  b: string
  /** Reflect the value about the joint's neutral (opposite-axis partner). */
  invert?: boolean
}

/** A full robot/project definition. */
export interface RobotDefinition {
  /** Project name. */
  name?: string
  /** Free-text project / robot description. */
  description?: string
  /** The microcontroller board id (a built-in or user board, e.g. `pico2w`). */
  board?: string
  /** The language the project's blocks are shown in, e.g. `de` or `pt-br`
   *  (see `shared/languages.ts`). Presentation only — the generated Python and
   *  everything sent to the board stay English. Absent = the viewer's own. */
  language?: string
  /** Optional canvas position for the microcontroller box. */
  boardX?: number
  boardY?: number
  /** Board stacking (#166): when the microcontroller is seated into a placed
   *  carrier's mount, the carrier's part id — the board then draws at that mount
   *  (its `boardX/boardY` are ignored) and moves with the carrier. */
  boardMountedOn?: string
  /** Which mount of the carrier the board is seated in (that `PartMount.id`).
   *  Only meaningful alongside {@link boardMountedOn}. */
  boardMount?: string
  /** The placed parts. */
  parts: RobotPart[]
  /** The pin-to-pin wires. */
  connections: RobotConnection[]
  /** The KRF robot-model section (URDF, servo↔joint map, poses) — optional so a
   *  legacy wiring-only robot.yml is unaffected (epic #309). */
  robot?: RobotModel
  /** The wiring canvas's background where the host lets it be chosen (the
   *  kevsrobots project editor): transparent, or blueprint paper in black or
   *  blue. Saved with the wiring so its exported picture is drawn the same
   *  way. Absent = black blueprint. The desktop app ignores it (its mat is
   *  Settings → Appearance). */
  wiringBackground?: WiringBackground
}

/** See {@link RobotDefinition.wiringBackground}. */
export type WiringBackground = 'transparent' | 'blueprint-dark' | 'blueprint'

/** A fresh, empty robot definition. */
export function blankRobot(): RobotDefinition {
  return { parts: [], connections: [] }
}

/** Power/ground wire colours (signal wires get an explicit/assigned colour). */
export const VCC_COLOR = '#c0392b'
export const GND_COLOR_LIGHT = '#16191d'
export const GND_COLOR_DARK = '#e9edf1'

/** A palette of distinct signal-wire colours, assigned round-robin on connect. */
export const SIGNAL_COLORS = [
  '#4ea1ff',
  '#46e06a',
  '#d6a531',
  '#b06af0',
  '#ef6f9b',
  '#3ec8c8',
  '#e8843c',
  '#8a9bff'
]

/** Pick a signal colour for the Nth signal wire (round-robins the palette). */
export function signalColor(n: number): string {
  return SIGNAL_COLORS[((n % SIGNAL_COLORS.length) + SIGNAL_COLORS.length) % SIGNAL_COLORS.length]
}

/**
 * The render colour for a connection: an explicit `color` wins; otherwise
 * `vcc` is red, `gnd` is black (or white in dark mode), and `signal` falls back
 * to a neutral grey when it has no stored colour.
 */
export function connectionColor(conn: RobotConnection, isDark: boolean): string {
  if (conn.color) return conn.color
  if (conn.net === 'vcc') return VCC_COLOR
  if (conn.net === 'gnd') return isDark ? GND_COLOR_DARK : GND_COLOR_LIGHT
  return '#8a8f96'
}

/** Stable id for a connection between two endpoints (order-independent-ish). */
export function connectionId(from: string, to: string): string {
  return `${from}__${to}`
}
