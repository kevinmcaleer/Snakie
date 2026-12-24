/**
 * ROBOT BUILD CHECKLIST (#436) — pure detection logic for the Learn panel's
 * "Build a robot" completion checklist.
 * =============================================================================
 *
 * Eight steps walk a maker from an empty project to a simulated, animated
 * robot. Six are LIVE-detected from project state (the `robot.yml` definition +
 * the linked URDF text + the parts library), so they tick themselves as the
 * build progresses and un-tick if the thing is removed. The last two ("write
 * the app", "run it on the simulator") are OBSERVED: we latch them ON when we
 * see the evidence (an open Python file that drives servos; a connection to the
 * Simulated device) and remember that per-project, with a manual checkbox as
 * the fallback.
 *
 * Dependency-light (shared types + the pure `servo-bind` helpers only) so the
 * detection functions unit-test in node — see `test/buildChecklist.test.ts`.
 */
import type { PartDefinition } from '../../../shared/part'
import type { RobotDefinition } from '../../../shared/robot'
import { isServoPart } from './servo-bind'

/** The checklist step ids, in build order. */
export type BuildStepId =
  | 'board'
  | 'servos'
  | 'place'
  | 'joints'
  | 'bind'
  | 'poses'
  | 'code'

export interface BuildStepDef {
  id: BuildStepId
  /** Short row title. */
  title: string
  /** One line of child-friendly guidance: what to do, and why. */
  hint: string
  /** The workspace where this step happens (the list's "In …" line). */
  where: string
  /** The next-step button: names what pressing it does. */
  action: string
  /**
   * 'live'     — recomputed from project state on every change (no checkbox).
   * 'observed' — latched ON when detected, with a manual "I've done this" fallback.
   */
  mode: 'live' | 'observed'
}

/** The eight steps of the robot build, in order (issue #436). */
export const BUILD_STEPS: readonly BuildStepDef[] = [
  {
    id: 'board',
    title: 'Pick your board',
    hint: 'Choose the brain of your robot, like a Pico, in Electronics.',
    where: 'Electronics',
    action: 'Open Electronics',
    mode: 'live'
  },
  {
    id: 'servos',
    title: 'Add a servo',
    hint: 'Drag a servo, like the SG90, from the Library onto the breadboard.',
    where: 'Electronics',
    action: 'Open Electronics',
    mode: 'live'
  },
  {
    id: 'place',
    title: 'Place your first part',
    hint: 'Drag a part from the parts shelf into the space. The first one becomes the base, and the board is a good one to start with.',
    where: 'Build',
    action: 'Show the parts shelf',
    mode: 'live'
  },
  {
    id: 'joints',
    title: 'Make a part move',
    hint: 'Drag a part on to a servo and it becomes a hinge the servo turns. Or join two parts and choose Hinge.',
    where: 'Build',
    action: 'Join two parts',
    mode: 'live'
  },
  {
    id: 'bind',
    title: 'Connect a servo to a joint',
    hint: 'Choose which joint each servo moves, so the wires and the 3-D robot match.',
    where: 'Build',
    action: 'Connect servos',
    mode: 'live'
  },
  {
    id: 'poses',
    title: 'Save some poses',
    hint: 'Move the joints until your robot looks right, then save the pose with a name.',
    where: 'Build',
    action: 'Save a pose',
    mode: 'live'
  },
  {
    id: 'code',
    title: 'Write and run your robot app',
    hint: 'Turn your poses into a Python file, then press Run to watch your robot move. No hardware needed.',
    where: 'Code',
    action: 'Make the code',
    mode: 'observed'
  }
]

/** Everything the detectors read — a cheap snapshot of live project state. */
export interface BuildSnapshot {
  /** The project's robot.yml definition (parts, wires, robot model). */
  def?: RobotDefinition | null
  /** The linked URDF's text (open editor buffer preferred, else disk). */
  urdfText?: string | null
  /** Lowercased `"<lib>/<part>"` keys of library parts known to be servos. */
  servoPartKeys?: ReadonlySet<string>
  /** Open editor Python files (name + live content), for app detection. */
  openPython?: readonly { name: string; content: string }[]
  /** True while connected to the Simulated device (`snakie://virtual`). */
  simulatorConnected?: boolean
}

/** Lowercased `"<lib>/<part>"` keys for every servo part across libraries. */
export function servoPartKeysOf(
  libraries: readonly { id: string; parts: readonly PartDefinition[] }[]
): Set<string> {
  const keys = new Set<string>()
  for (const lib of libraries) {
    for (const p of lib.parts) {
      if (isServoPart(p)) keys.add(`${lib.id}/${p.id}`.toLowerCase())
    }
  }
  return keys
}

/** Count the named `<joint …>` elements in a URDF document. */
export function countUrdfJoints(urdf: string): number {
  return (urdf.match(/<joint\b[^>]*\bname\s*=/gi) ?? []).length
}

/** Whether the URDF references at least one mesh file (an imported STL/DAE/OBJ). */
/** Joints that move (anything but `fixed`). */
export function countMovableJoints(urdf: string): number {
  let n = 0
  for (const m of urdf.matchAll(/<joint\b([^>]*)>/gi)) {
    const type = /\btype\s*=\s*"([^"]+)"/i.exec(m[1])?.[1]
    if (type && type.toLowerCase() !== 'fixed') n++
  }
  return n
}

/** Parts placed in the space: the robot's links. */
export function countUrdfLinks(urdf: string): number {
  return (urdf.match(/<link\b[^>]*\bname\s*=/gi) ?? []).length
}

export function urdfHasMesh(urdf: string): boolean {
  return /<mesh\b[^>]*\bfilename\s*=\s*"[^"]+"/i.test(urdf)
}

/** Heuristic: an open Python file that looks like it animates the robot. */
export function looksLikeRobotApp(name: string, content: string): boolean {
  if (!/\.py$/i.test(name)) return false
  return /\bservo\b|SNAKIE_POSES|SNAKIE_SEQUENCES/i.test(content)
}

/** Whether a placed robot.yml part is a servo — library lookup, then a name match. */
function placedPartIsServo(
  part: { lib: string; part: string; label?: string },
  servoPartKeys: ReadonlySet<string> | undefined
): boolean {
  if (servoPartKeys?.has(`${part.lib}/${part.part}`.toLowerCase())) return true
  // Fallback when the library isn't loaded (e.g. detached/web): match the id/label.
  return /servo|sg90/i.test(`${part.part} ${part.label ?? ''}`)
}

/** Run every step's detector over the snapshot. Pure. */
export function detectSteps(snap: BuildSnapshot): Record<BuildStepId, boolean> {
  const def = snap.def ?? null
  const urdf = snap.urdfText ?? ''
  return {
    board: Boolean(def?.board),
    servos: (def?.parts ?? []).some((p) => placedPartIsServo(p, snap.servoPartKeys)),
    place: urdf ? countUrdfLinks(urdf) > 0 : false,
    // Only joints that MOVE: every placed part has a fixed joint holding it on,
    // and counting those ticked this step before the user had made anything move.
    joints: urdf ? countMovableJoints(urdf) > 0 : false,
    bind: (def?.robot?.servoJointMap ?? []).some((b) => Boolean(b.pin && b.joint)),
    poses: (def?.robot?.poses ?? []).length > 0,
    code: (snap.openPython ?? []).some((f) => looksLikeRobotApp(f.name, f.content))
  }
}

/** Per-project remembered state: which OBSERVED steps have been achieved. */
export type StickyRecord = Partial<Record<BuildStepId, boolean>>

/**
 * Latch newly-observed steps into the sticky record. Returns the SAME reference
 * when nothing changed (so callers can persist/set-state only on real change).
 */
export function latchSticky(
  detected: Record<BuildStepId, boolean>,
  sticky: StickyRecord
): StickyRecord {
  let next: StickyRecord | null = null
  for (const step of BUILD_STEPS) {
    if (step.mode === 'observed' && detected[step.id] && !sticky[step.id]) {
      next = next ?? { ...sticky }
      next[step.id] = true
    }
  }
  return next ?? sticky
}

/** One resolved checklist row. */
export interface BuildStepState {
  step: BuildStepDef
  /** The step counts as complete (live detection, or the sticky/manual tick). */
  done: boolean
  /** What the detector said right now (drives the latch). */
  detected: boolean
}

/** Combine live detection + the sticky record into the rendered rows. Pure. */
export function resolveChecklist(
  detected: Record<BuildStepId, boolean>,
  sticky: StickyRecord
): BuildStepState[] {
  return BUILD_STEPS.map((step) => ({
    step,
    detected: detected[step.id],
    done: detected[step.id] || (step.mode === 'observed' && sticky[step.id] === true)
  }))
}

/** The first step still to do, or null once every step is done. */
export function nextStep(items: readonly BuildStepState[]): BuildStepState | null {
  return items.find((i) => !i.done) ?? null
}

/** Progress summary ("3 of 8"). */
export function checklistProgress(items: readonly BuildStepState[]): { done: number; total: number } {
  return { done: items.filter((i) => i.done).length, total: items.length }
}

// ── Per-project persistence (localStorage, keyed by the project folder) ──────

/** Minimal storage shape (mirrors the session-restore store's StorageLike). */
export interface ChecklistStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const KEY_PREFIX = 'snakie.buildChecklist.v1'

/** The storage key for a project folder (a keyless scratch bucket when none). */
export function checklistKey(folder: string | null | undefined): string {
  return folder ? `${KEY_PREFIX}:${folder}` : KEY_PREFIX
}

/** Load the per-project sticky record ({} on missing/corrupt storage). */
export function loadSticky(storage: ChecklistStorage, folder: string | null | undefined): StickyRecord {
  try {
    const raw = storage.getItem(checklistKey(folder))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const out: StickyRecord = {}
    for (const step of BUILD_STEPS) {
      if ((parsed as Record<string, unknown>)[step.id] === true) out[step.id] = true
    }
    return out
  } catch {
    return {}
  }
}

/** Persist the sticky record (best-effort — storage may be unavailable). */
export function saveSticky(
  storage: ChecklistStorage,
  folder: string | null | undefined,
  sticky: StickyRecord
): void {
  try {
    storage.setItem(checklistKey(folder), JSON.stringify(sticky))
  } catch {
    /* best-effort — a checklist tick not persisting is non-fatal */
  }
}

// ── The guide card's own visibility, per project ────────────────────────────

/**
 * 'shown'  — the card is on (the default).
 * 'hidden' — the maker closed it (×); only the command palette brings it back.
 * 'done'   — the robot was finished and the maker pressed Done. It stays away
 *            while the robot is complete, and comes back if a step stops being
 *            true (a servo removed, say), because then there is a next step again.
 */
export type GuideState = 'shown' | 'hidden' | 'done'

const GUIDE_PREFIX = 'snakie.buildGuide.v1'

/** The storage key for the guide's state in a project folder. */
export function guideKey(folder: string | null | undefined): string {
  return folder ? `${GUIDE_PREFIX}:${folder}` : GUIDE_PREFIX
}

export function loadGuideState(
  storage: ChecklistStorage,
  folder: string | null | undefined
): GuideState {
  try {
    const raw = storage.getItem(guideKey(folder))
    return raw === 'hidden' || raw === 'done' ? raw : 'shown'
  } catch {
    return 'shown'
  }
}

export function saveGuideState(
  storage: ChecklistStorage,
  folder: string | null | undefined,
  state: GuideState
): void {
  try {
    storage.setItem(guideKey(folder), state)
  } catch {
    /* best-effort */
  }
}

/** Whether the guide card shows, given its state and whether the robot is complete. */
export function guideVisible(state: GuideState, complete: boolean): boolean {
  if (state === 'hidden') return false
  if (state === 'done') return !complete
  return true
}
