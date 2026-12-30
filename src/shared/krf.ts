/**
 * KRF — Kev's Robot File (epic #309 / #310).
 * =============================================================================
 *
 * A standard folder layout + a versioned robot-model section of `robot.yml`
 * for robot projects:
 *
 *   my-robot/
 *   ├── robot.yml      # manifest (wiring + the robot MODEL below)
 *   ├── code/          # MicroPython source
 *   ├── urdf/          # .urdf + meshes/
 *   └── stl/           # 3D-printable files
 *
 * The robot MODEL ({@link RobotModel}) extends the existing wiring `robot.yml`
 * with a URDF path, the servo↔joint map + calibration, per-joint limits and
 * saved poses. This module holds the PURE, unit-tested helpers: validation
 * (corruption-safe + version-migrating), the servo→joint mapping maths, and the
 * "New Robot Project" scaffold plan. No DOM / fs — the main process does the I/O.
 */
import {
  blankRobot,
  FIXING_HEADS,
  type FixingHead,
  type JointConfig,
  type JointFixing,
  type HomeView,
  type JointMate,
  type LinkMassSpec,
  type MassSource,
  type MirrorPair,
  type MotionEasing,
  type MotionKey,
  type MotionSequence,
  type MotionTimeline,
  type MotionTrack,
  type NamedPose,
  type PoseStep,
  type PuppetControl,
  type RobotDefinition,
  type RobotModel,
  type ServoJointBinding
} from './robot'

/** Current KRF schema version. */
export const KRF_VERSION = 1

/** Default servo input sweep (degrees) when a binding doesn't override it. */
export const DEFAULT_SERVO_MIN = 0
export const DEFAULT_SERVO_MAX = 180

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string'

/**
 * Map a servo angle (degrees) onto its bound joint value via the calibration.
 * Clamps to the servo range, honours `invert`, and lerps onto the joint range.
 */
export function servoToJoint(b: ServoJointBinding, servoAngle: number): number {
  const sMin = b.servoMin ?? DEFAULT_SERVO_MIN
  const sMax = b.servoMax ?? DEFAULT_SERVO_MAX
  const span = sMax - sMin
  let t = span === 0 ? 0 : (servoAngle - sMin) / span
  t = Math.max(0, Math.min(1, t))
  if (b.invert) t = 1 - t
  return b.jointMin + t * (b.jointMax - b.jointMin)
}

/**
 * Map a joint value BACK to its servo angle (degrees) — the exact inverse of
 * {@link servoToJoint}. Zero-span-safe (jointMin===jointMax → 0), honours
 * `invert`, and rounds + clamps to a whole servo degree in 0..180 (what the
 * on-device `Servo.angle` accepts). Used by the motion-timeline export (#314).
 */
export function jointToServo(b: ServoJointBinding, jointValue: number): number {
  const jSpan = b.jointMax - b.jointMin
  let t = jSpan === 0 ? 0 : (jointValue - b.jointMin) / jSpan
  t = Math.max(0, Math.min(1, t))
  if (b.invert) t = 1 - t
  const sMin = b.servoMin ?? DEFAULT_SERVO_MIN
  const sMax = b.servoMax ?? DEFAULT_SERVO_MAX
  // A hobby servo takes 0..180; a bus servo (`bus<ID>`) turns a full circle.
  const top = /^bus\d+$/i.test(b.pin.trim()) ? 360 : 180
  return Math.max(0, Math.min(top, Math.round(sMin + t * (sMax - sMin))))
}

/** Validate one motion keyframe; null if unusable. `t` clamped ≥ 0. */
function sanitiseKey(raw: unknown): MotionKey | null {
  const r = (raw ?? {}) as Record<string, unknown>
  if (!isFiniteNum(r.t) || !isFiniteNum(r.value)) return null
  return { t: Math.max(0, r.t), value: r.value }
}

/**
 * Validate the motion timeline, corruption-safe: drops bad keys/tracks, sorts
 * keys by `t`, defaults duration (>0 else 2), easing (whitelist else easeInOut),
 * loop (`!== false`), optional fps (1..60). Returns `undefined` when there are no
 * usable tracks (so a pose-only / wiring-only robot.yml gains no `timeline:`).
 */
function sanitiseTimeline(raw: unknown): MotionTimeline | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const tracks: MotionTrack[] = []
  if (Array.isArray(r.tracks)) {
    for (const t of r.tracks) {
      const tr = (t ?? {}) as Record<string, unknown>
      if (!isStr(tr.joint)) continue
      const keys = (Array.isArray(tr.keys) ? tr.keys : [])
        .map(sanitiseKey)
        .filter((k): k is MotionKey => k !== null)
        .sort((a, b) => a.t - b.t)
      if (keys.length) tracks.push({ joint: tr.joint, keys })
    }
  }
  if (!tracks.length) return undefined
  const easing: MotionEasing = r.easing === 'linear' ? 'linear' : 'easeInOut'
  const tl: MotionTimeline = {
    duration: isFiniteNum(r.duration) && r.duration > 0 ? r.duration : 2,
    easing,
    loop: r.loop !== false,
    tracks
  }
  if (isFiniteNum(r.fps)) tl.fps = Math.max(1, Math.min(60, Math.round(r.fps)))
  return tl
}

/** Validate the pose-step sequences (#415); `undefined` when none are usable. A
 *  step needs a pose name + a finite non-negative duration; a bad easing falls to
 *  easeInOut; a step-less sequence is dropped. */
function sanitiseSequences(raw: unknown): MotionSequence[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: MotionSequence[] = []
  for (const s of raw) {
    const r = (s ?? {}) as Record<string, unknown>
    const steps: PoseStep[] = []
    if (Array.isArray(r.steps)) {
      for (const st of r.steps) {
        const sr = (st ?? {}) as Record<string, unknown>
        if (!isStr(sr.pose) || !sr.pose.trim()) continue
        const duration = isFiniteNum(sr.duration) && sr.duration >= 0 ? sr.duration : 0
        const step: PoseStep = { pose: sr.pose, duration }
        step.easing = sr.easing === 'linear' ? 'linear' : 'easeInOut'
        steps.push(step)
      }
    }
    if (!steps.length) continue
    const seq: MotionSequence = { loop: r.loop !== false, steps }
    if (isStr(r.name) && r.name.trim()) seq.name = r.name.trim()
    if (isFiniteNum(r.fps)) seq.fps = Math.max(1, Math.min(60, Math.round(r.fps)))
    out.push(seq)
  }
  return out.length ? out : undefined
}

/** Validate the puppet controls (#416); `undefined` when none are usable. A
 *  control needs an id/name and ≥2 pose names (fewer can't blend). */
function sanitiseControls(raw: unknown): PuppetControl[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: PuppetControl[] = []
  for (const c of raw) {
    const r = (c ?? {}) as Record<string, unknown>
    if (!isStr(r.id) || !r.id.trim()) continue
    const poses = Array.isArray(r.poses)
      ? r.poses.filter((p): p is string => isStr(p) && !!p.trim()).map((p) => p.trim())
      : []
    if (poses.length < 2) continue
    out.push({ id: r.id.trim(), name: isStr(r.name) && r.name.trim() ? r.name.trim() : r.id.trim(), poses })
  }
  return out.length ? out : undefined
}

/** Validate the mirror pairs; `undefined` when none are usable. */
function sanitiseMirror(raw: unknown): MirrorPair[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: MirrorPair[] = []
  for (const p of raw) {
    const r = (p ?? {}) as Record<string, unknown>
    if (!isStr(r.a) || !isStr(r.b)) continue
    const pair: MirrorPair = { a: r.a, b: r.b }
    if (r.invert === true) pair.invert = true
    out.push(pair)
  }
  return out.length ? out : undefined
}

/** Validate one servo↔joint binding; null if it can't be salvaged. */
function sanitiseBinding(raw: unknown): ServoJointBinding | null {
  const r = (raw ?? {}) as Record<string, unknown>
  if (!isStr(r.pin) || !isStr(r.joint)) return null
  if (!isFiniteNum(r.jointMin) || !isFiniteNum(r.jointMax)) return null
  const b: ServoJointBinding = { pin: r.pin, joint: r.joint, jointMin: r.jointMin, jointMax: r.jointMax }
  if (isFiniteNum(r.servoMin)) b.servoMin = r.servoMin
  if (isFiniteNum(r.servoMax)) b.servoMax = r.servoMax
  if (r.invert === true) b.invert = true
  return b
}

/** A numeric-valued record (joint name → number), dropping bad entries. */
function sanitiseNumberMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (isFiniteNum(v)) out[k] = v
    }
  }
  return out
}

/** A map of joint name → a finite 3-vector (drops anything malformed). */
function sanitiseVec3Map(raw: unknown): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {}
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(v) && v.length === 3 && v.every(isFiniteNum)) {
        out[k] = [v[0], v[1], v[2]]
      }
    }
  }
  return out
}

/** Per-joint line-up notes; a record with nothing usable in it is dropped. */
function sanitiseMates(raw: unknown): Record<string, JointMate> {
  const out: Record<string, JointMate> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const m = (v ?? {}) as Record<string, unknown>
    const mate: JointMate = {}
    if (isStr(m.parent) && m.parent) mate.parent = m.parent
    if (isStr(m.child) && m.child) mate.child = m.child
    if (isFiniteNum(m.gap) && m.gap !== 0) mate.gap = m.gap
    if (Object.keys(mate).length) out[k] = mate
  }
  return out
}

/** The saved home view, or undefined when any of it can't be used. */
function sanitiseHomeView(raw: unknown): HomeView | undefined {
  const v = (raw ?? {}) as Record<string, unknown>
  if (!isFiniteNum(v.azimuth) || !isFiniteNum(v.polar) || !isFiniteNum(v.span) || v.span <= 0) return undefined
  const { target } = sanitiseVec3Map({ target: v.target })
  if (!target) return undefined
  return { azimuth: v.azimuth, polar: Math.min(180, Math.max(0, v.polar)), target, span: v.span }
}

/** Per-joint screws; anything without a sensible count, size and length is dropped. */
function sanitiseFixings(raw: unknown): Record<string, JointFixing> {
  const out: Record<string, JointFixing> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const f = (v ?? {}) as Record<string, unknown>
    if (!isFiniteNum(f.count) || !isFiniteNum(f.d) || !isFiniteNum(f.length)) continue
    const count = Math.round(f.count)
    if (count < 1 || f.d <= 0 || f.length <= 0) continue
    const head = FIXING_HEADS.includes(f.head as FixingHead) ? (f.head as FixingHead) : 'socket'
    out[k] = { count, d: f.d, length: f.length, head }
  }
  return out
}

/** A map of key → LIST of vec3s (e.g. per-link ground-contact points, #557).
 *  Drops malformed points, and keys whose list ends up empty. */
function sanitiseVec3ListMap(raw: unknown): Record<string, [number, number, number][]> {
  const out: Record<string, [number, number, number][]> = {}
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(v)) continue
      const pts = v
        .filter(
          (p): p is [number, number, number] =>
            Array.isArray(p) && p.length === 3 && p.every(isFiniteNum)
        )
        .map((p) => [p[0], p[1], p[2]] as [number, number, number])
      if (pts.length) out[k] = pts
    }
  }
  return out
}

/**
 * Validate the robot-model section, corruption-safe: unknown/legacy shapes and
 * bad fields are dropped, never thrown. Returns `undefined` when there's no
 * meaningful model (so a wiring-only robot.yml stays wiring-only).
 */
export function sanitiseRobotModel(raw: unknown): RobotModel | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  // `urdf` first (before version) so the linked model file is the first, most
  // prominent field in the robot block when robot.yml is read/edited by hand.
  const model: RobotModel = {}
  if (isStr(r.urdf) && r.urdf.trim()) model.urdf = r.urdf.trim()
  model.version = KRF_VERSION
  if (isStr(r.baseLink) && r.baseLink.trim()) model.baseLink = r.baseLink.trim()

  if (Array.isArray(r.servoJointMap)) {
    const map = r.servoJointMap.map(sanitiseBinding).filter((b): b is ServoJointBinding => b !== null)
    if (map.length) model.servoJointMap = map
  }

  if (r.joints && typeof r.joints === 'object') {
    const joints: Record<string, JointConfig> = {}
    for (const [name, jc] of Object.entries(r.joints as Record<string, unknown>)) {
      const j = (jc ?? {}) as Record<string, unknown>
      const cfg: JointConfig = {}
      if (isFiniteNum(j.min)) cfg.min = j.min
      if (isFiniteNum(j.max)) cfg.max = j.max
      if (cfg.min !== undefined || cfg.max !== undefined) joints[name] = cfg
    }
    if (Object.keys(joints).length) model.joints = joints
  }

  const def = sanitiseNumberMap(r.defaultPose)
  if (Object.keys(def).length) model.defaultPose = def

  const homeView = sanitiseHomeView(r.homeView)
  if (homeView) model.homeView = homeView

  const roll = sanitiseNumberMap(r.jointRoll)
  if (Object.keys(roll).length) model.jointRoll = roll

  const normals = sanitiseVec3Map(r.jointNormal)
  if (Object.keys(normals).length) model.jointNormal = normals

  const mates = sanitiseMates(r.jointMate)
  if (Object.keys(mates).length) model.jointMate = mates

  const fixings = sanitiseFixings(r.jointFixings)
  if (Object.keys(fixings).length) model.jointFixings = fixings

  if (r.linkMass && typeof r.linkMass === 'object') {
    const SOURCES: readonly MassSource[] = ['measured', 'library', 'estimated', 'none']
    const linkMass: Record<string, LinkMassSpec> = {}
    for (const [link, raw] of Object.entries(r.linkMass as Record<string, unknown>)) {
      const lm = (raw ?? {}) as Record<string, unknown>
      const source = SOURCES.includes(lm.source as MassSource) ? (lm.source as MassSource) : 'none'
      const spec: LinkMassSpec = { source }
      if (isStr(lm.material) && lm.material) spec.material = lm.material
      // Infill is a fraction; clamp a hand-edited value into 0…1.
      if (isFiniteNum(lm.infill)) spec.infill = Math.min(1, Math.max(0, lm.infill))
      linkMass[link] = spec
    }
    if (Object.keys(linkMass).length) model.linkMass = linkMass
  }

  const contacts = sanitiseVec3ListMap(r.contacts)
  if (Object.keys(contacts).length) model.contacts = contacts

  if (Array.isArray(r.poses)) {
    const poses = r.poses
      .map((p): NamedPose | null => {
        const pr = (p ?? {}) as Record<string, unknown>
        if (!isStr(pr.name)) return null
        return { name: pr.name, values: sanitiseNumberMap(pr.values) }
      })
      .filter((p): p is NamedPose => p !== null)
    if (poses.length) model.poses = poses
  }

  const tl = sanitiseTimeline(r.timeline)
  if (tl) model.timeline = tl

  const sequences = sanitiseSequences(r.sequences)
  if (sequences) model.sequences = sequences

  const controls = sanitiseControls(r.controls)
  if (controls) model.controls = controls

  const mirror = sanitiseMirror(r.mirror)
  if (mirror) model.mirror = mirror

  // #717: links stranded by a part deletion, awaiting the sync reconcile.
  if (Array.isArray(r.orphanedLinks)) {
    const orphans = [...new Set(r.orphanedLinks.filter((l): l is string => isStr(l) && !!l.trim()))]
    if (orphans.length) model.orphanedLinks = orphans.map((l) => l.trim())
  }
  if (isStr(r.boardLink) && r.boardLink.trim()) model.boardLink = r.boardLink.trim()
  if (isStr(r.boardPart) && r.boardPart.trim()) model.boardPart = r.boardPart.trim()

  // Nothing but the version stamp → treat as "no model".
  const keys = Object.keys(model)
  return keys.length === 1 && keys[0] === 'version' ? undefined : model
}

/** Read + validate the robot model off a parsed robot.yml object. */
export function readRobotModel(robot: RobotDefinition | null | undefined): RobotModel | undefined {
  return sanitiseRobotModel(robot?.robot)
}

/** One file the scaffold should create (path relative to the project root). */
export interface ScaffoldFile {
  path: string
  content: string
}

/** The plan for a "New Robot Project" (KRF) — the manifest object + the other
 *  files. The caller serialises `robotYml` (YAML) and writes everything. Pure. */
export interface ScaffoldPlan {
  /** The `robot.yml` manifest to serialise + write at the project root. */
  robotYml: RobotDefinition
  /** The remaining files/dirs to create. */
  files: ScaffoldFile[]
}

/** Build the KRF scaffold plan for a new project named `name`. */
export function scaffoldKrf(name: string): ScaffoldPlan {
  const clean = name.trim() || 'My Robot'
  const robotYml: RobotDefinition = {
    ...blankRobot(),
    name: clean,
    robot: { version: KRF_VERSION, urdf: 'urdf/robot.urdf', servoJointMap: [], defaultPose: {} }
  }
  const main = [
    '# ' + clean,
    'import time',
    '',
    '# Your robot code. Bind servos to URDF joints in Robot View, then the',
    '# 3D model follows your servo writes — no board required.',
    '',
    'while True:',
    '    time.sleep(1)',
    ''
  ].join('\n')
  return {
    robotYml,
    files: [
      { path: 'code/main.py', content: main },
      { path: 'urdf/.gitkeep', content: '' },
      { path: 'stl/.gitkeep', content: '' }
    ]
  }
}
