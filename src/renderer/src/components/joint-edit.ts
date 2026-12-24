/**
 * EDITING AN EXISTING JOINT — change which part moves, what it hangs from, and
 * the point on either part, without deleting the joint and starting again.
 *
 * Everything here is PURE (URDF text in, URDF text out) and works from the
 * authored rest pose, never the posed scene. Two ideas carry it:
 *
 *  - A joint's origin IS the point on the parent, and the child's own frame sits
 *    on the point on the child. So picking a new child point moves the child's
 *    FRAME ({@link reframeLink}), and picking a new parent point moves the origin.
 *  - A change of part alone never moves anything on screen. Parts only move when
 *    a point is picked, because that is when the user has said where to.
 */
import * as THREE from 'three'
import {
  mapLinkOrigins,
  putJoint,
  readAllJoints,
  removeJoint,
  rootLink,
  setJointOrigin,
  subtreeOf,
  uniqueJointName,
  type JointFull
} from './robot-assembly'
import type { Vec3 } from './robot-build'

const ONE = new THREE.Vector3(1, 1, 1)
/** URDF rpy is fixed-axis XYZ, which is three's intrinsic 'ZYX'. */
const quat = (rpy: Vec3): THREE.Quaternion =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(rpy[0], rpy[1], rpy[2], 'ZYX'))
const mat = (xyz: Vec3, rpy: Vec3): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(...xyz), quat(rpy), ONE)
const clean = (n: number): number => (Math.abs(n) < 1e-9 ? 0 : n)
const vec = (v: THREE.Vector3): Vec3 => [clean(v.x), clean(v.y), clean(v.z)]
const rpyOf = (q: THREE.Quaternion): Vec3 => {
  const e = new THREE.Euler().setFromQuaternion(q, 'ZYX')
  return [clean(e.x), clean(e.y), clean(e.z)]
}
const parts = (m: THREE.Matrix4): { xyz: Vec3; rpy: Vec3 } => {
  const p = new THREE.Vector3()
  const q = new THREE.Quaternion()
  m.decompose(p, q, new THREE.Vector3())
  return { xyz: vec(p), rpy: rpyOf(q) }
}
const unit = (v: Vec3): THREE.Vector3 => {
  const out = new THREE.Vector3(...v)
  return out.lengthSq() > 1e-12 ? out.normalize() : out.set(0, 0, 1)
}

/** A link whose own frame moved: a point in the OLD frame, put through `map`,
 *  is the same point in the new one. For data keyed by link outside the URDF. */
export interface Reframed {
  link: string
  map: (p: Vec3) => Vec3
}

/** Joint name → the way the parent's picked face looks, in the PARENT's frame
 *  (`jointNormal` in robot.yml). Kept right as frames move and joints turn about. */
export type Normals = Record<string, Vec3>

export interface JointEdit {
  urdf: string
  normals: Normals
  /** Frames that moved, in the order they did. */
  reframed: Reframed[]
  /** The joint the edit left holding the part that moves. */
  child: string
  /** A joint that no longer exists, because its part was given this one. */
  removed?: string
}

const jointOf = (urdf: string, child: string): JointFull | undefined =>
  readAllJoints(urdf).find((j) => j.child === child)

/** A link's rest pose relative to its root. */
export function restPose(urdf: string, link: string): THREE.Matrix4 {
  const byChild = new Map(readAllJoints(urdf).map((j) => [j.child, j]))
  const m = new THREE.Matrix4()
  const seen = new Set<string>()
  for (let j = byChild.get(link); j && !seen.has(j.child); j = byChild.get(j.parent)) {
    seen.add(j.child)
    m.premultiply(mat(j.xyz, j.rpy))
  }
  return m
}

/** `child`'s rest pose seen from `parent`. */
const poseFrom = (urdf: string, parent: string, child: string): { xyz: Vec3; rpy: Vec3 } =>
  parts(restPose(urdf, parent).invert().multiply(restPose(urdf, child)))

/** Move a link's own frame to `m` (given in its old frame), leaving every shape
 *  and every part hung from it exactly where it is. */
function reframeLink(
  urdf: string,
  link: string,
  m: THREE.Matrix4,
  normals: Normals
): { urdf: string; normals: Normals; moved: Reframed } {
  const inv = m.clone().invert()
  const through = (xyz: Vec3, rpy: Vec3): { xyz: Vec3; rpy: Vec3 } =>
    parts(inv.clone().multiply(mat(xyz, rpy)))
  const turn = new THREE.Quaternion().setFromRotationMatrix(inv)
  const turned = { ...normals }
  let next = mapLinkOrigins(urdf, link, through)
  for (const j of readAllJoints(urdf)) {
    if (j.parent !== link) continue
    const o = through(j.xyz, j.rpy)
    next = setJointOrigin(next, j.child, o.xyz, o.rpy)
    const n = normals[j.name]
    if (n) turned[j.name] = vec(new THREE.Vector3(...n).applyQuaternion(turn))
  }
  const own = jointOf(next, link)
  if (own) {
    const o = parts(mat(own.xyz, own.rpy).multiply(m))
    const axis = own.axis && vec(new THREE.Vector3(...own.axis).applyQuaternion(turn))
    next = putJoint(next, { ...own, ...o, axis })
  }
  return { urdf: next, normals: turned, moved: { link, map: (p) => vec(new THREE.Vector3(...p).applyMatrix4(inv)) } }
}

/** Hang `child` from `parent` without moving it. Null when that would be a loop. */
function reparentInPlace(urdf: string, child: string, parent: string): string | null {
  if (subtreeOf(urdf, child).has(parent)) return null
  const o = poseFrom(urdf, parent, child)
  const j = jointOf(urdf, child)
  return putJoint(
    urdf,
    j
      ? { ...j, ...o, parent, loose: false }
      : {
          name: uniqueJointName(urdf, `${child}_joint`),
          type: 'fixed',
          parent,
          child,
          ...o,
          axis: null,
          limit: null,
          mimic: null
        }
  )
}

/**
 * Turn a joint about: the part that stayed put now moves, and the other takes its
 * place on the rest of the robot (or as the base). The pivot, the limits and the
 * joint's name stay; nothing moves on screen.
 */
export function swapJoint(urdf: string, child: string, normals: Normals = {}): JointEdit | null {
  const b = jointOf(urdf, child)
  if (!b) return null
  const parent = b.parent
  const above = jointOf(urdf, parent)
  const B = mat(b.xyz, b.rpy)
  // The two parts trade frames, so each joint keeps its own pivot and axis.
  const c = reframeLink(urdf, child, B.clone().invert(), normals)
  const p = reframeLink(c.urdf, parent, B, c.normals)
  const carried = { ...p.normals }
  // The frames now coincide with the ones they replaced, so the face that looked
  // out of the old parent is met by one looking the other way out of the new.
  const n = normals[b.name]
  if (n) carried[b.name] = vec(new THREE.Vector3(...n).negate())
  let next = dropJoint(p.urdf, child)
  if (above) next = dropJoint(next, parent)
  if (above) next = putJoint(next, { ...above, child })
  // Seen from the other side, the same turn goes the other way.
  const axis = b.axis && (b.axis.map((v) => clean(-v)) as Vec3)
  next = putJoint(next, { ...b, parent: child, child: parent, axis })
  return { urdf: next, normals: carried, reframed: [c.moved, p.moved], child: parent }
}

/** Take out the joint that holds `child`, and nothing else (mimics keep their
 *  master's name: the caller writes the joint back). */
function dropJoint(urdf: string, child: string): string {
  return urdf.replace(/\s*<joint\b[^>]*>[\s\S]*?<\/joint>/gi, (block) =>
    readAllJoints(block)[0]?.child === child ? '\n' : block
  )
}

/** Bring `link` up the chain until it no longer hangs from `target`. */
function raiseAbove(
  urdf: string,
  link: string,
  target: string,
  normals: Normals
): { urdf: string; normals: Normals; reframed: Reframed[] } {
  const reframed: Reframed[] = []
  let next = urdf
  let carried = normals
  for (let guard = 0; guard < 200 && subtreeOf(next, target).has(link); guard++) {
    const s = swapJoint(next, link, carried)
    if (!s) break
    next = s.urdf
    carried = s.normals
    reframed.push(...s.reframed)
  }
  return { urdf: next, normals: carried, reframed }
}

/** "Joined to": hang the joint's part from another one. A part further down the
 *  same chain is allowed, and turns the chain about. */
export function changeParent(
  urdf: string,
  child: string,
  parent: string,
  normals: Normals = {}
): JointEdit | null {
  if (child === parent) return null
  const cur = jointOf(urdf, child)
  if (cur?.parent === parent) {
    // A parked part already hangs from the base, so joining it there only drops the note.
    return { urdf: cur.loose ? putJoint(urdf, { ...cur, loose: false }) : urdf, normals, reframed: [], child }
  }
  if (subtreeOf(urdf, child).has(parent)) {
    const r = raiseAbove(urdf, parent, child, normals)
    return { ...r, child }
  }
  const next = reparentInPlace(urdf, child, parent)
  if (next === null) return null
  const n = cur && normals[cur.name]
  const carried = { ...normals }
  const hung = jointOf(next, child)
  // Having a direction is also what says the user joined these two.
  if (hung && !n) carried[hung.name] = matingNormal(hung)
  if (cur && n) {
    // The same direction in space, now as the new parent sees it.
    const turn = quat(poseFrom(urdf, parent, cur.parent).rpy)
    carried[cur.name] = vec(new THREE.Vector3(...n).applyQuaternion(turn))
  }
  return { urdf: next, normals: carried, reframed: [], child }
}

/**
 * "Part that moves": give this joint to another part. The new part keeps its place
 * until a point on it is picked; the old one is left where it was, parked on the
 * base and joined to nothing. A joint the new part already had is replaced (reported as `removed`).
 */
export function changeChild(
  urdf: string,
  oldChild: string,
  newChild: string,
  normals: Normals = {}
): JointEdit | null {
  const j0 = jointOf(urdf, oldChild)
  if (!j0 || oldChild === newChild) return null
  if (newChild === j0.parent) return swapJoint(urdf, oldChild, normals)
  // The new part holds up the one it is to hang from: turn that chain about first.
  const r = raiseAbove(urdf, j0.parent, newChild, normals)
  let next = r.urdf
  const j = jointOf(next, oldChild)
  const base = rootLink(next)
  if (!j || !base) return null
  const had = jointOf(next, newChild)
  const at = poseFrom(next, j.parent, newChild)
  const loose = poseFrom(next, base, oldChild)
  // Keep turning about the same line in space, now in the new part's own frame.
  const axis =
    j.axis &&
    vec(new THREE.Vector3(...j.axis).applyQuaternion(quat(j.rpy)).applyQuaternion(quat(at.rpy).invert()))
  next = dropJoint(next, oldChild)
  if (had) next = removeJoint(next, newChild)
  const given = { ...j, child: newChild, ...at, axis, loose: false }
  next = putJoint(next, given)
  next = putJoint(next, {
    name: uniqueJointName(next, `${oldChild}_joint`),
    type: 'fixed',
    parent: base,
    child: oldChild,
    ...loose,
    axis: null,
    limit: null,
    mimic: null,
    loose: true
  })
  const carried = { [j.name]: matingNormal(given), ...r.normals }
  return { urdf: next, normals: carried, reframed: r.reframed, child: newChild, removed: had?.name }
}

/** The direction the parent's face looks at the joint, in the parent's frame:
 *  the one recorded when it was picked, else worked out from the joint. */
export function matingNormal(j: Pick<JointFull, 'rpy' | 'axis'>, stored?: Vec3): Vec3 {
  if (stored) return vec(unit(stored))
  return vec(unit(j.axis ?? [0, 0, 1]).applyQuaternion(quat(j.rpy)).negate())
}

/** Turn `now` as little as possible so that `cn` (on the child) faces `pn` (on the
 *  parent). A point re-picked on the same face therefore keeps the part's angle. */
function faceTo(now: THREE.Quaternion, cn: THREE.Vector3, pn: THREE.Vector3): THREE.Quaternion {
  const q0 = new THREE.Quaternion().setFromUnitVectors(cn, pn.clone().negate())
  const d = now.clone().multiply(q0.clone().invert())
  const along = d.x * pn.x + d.y * pn.y + d.z * pn.z
  // Half a turn either way is equally near when both parts vanish: leave it be.
  if (Math.abs(along) < 1e-9 && Math.abs(d.w) < 1e-9) return q0
  return new THREE.Quaternion().setFromAxisAngle(pn, 2 * Math.atan2(along, d.w)).multiply(q0)
}

/** What a joint moves about, given the way the moving part's face looks. A hinge or
 *  wheel turns about it; a slider goes the other way, out of the part it is on. */
const axisFor = (type: JointFull['type'], facing: THREE.Vector3): Vec3 | null =>
  type === 'fixed' ? null : vec(type === 'prismatic' ? facing.clone().negate() : facing)

/** A point picked on a part, in that part's own frame. */
export interface PickedPoint {
  link: string
  local: Vec3
  normal: Vec3
}

/** Move the joint to a point on the part that stays put (which may be another part). */
export function pickParentPoint(
  urdf: string,
  child: string,
  pt: PickedPoint,
  normals: Normals = {}
): JointEdit | null {
  const before = jointOf(urdf, child)
  if (!before) return null
  const cn = unit(matingNormal(before, normals[before.name])).negate().applyQuaternion(quat(before.rpy).invert())
  // Re-homing may move the picked part's own frame, so carry the point with it.
  const e = changeParent(urdf, child, pt.link, normals)
  const j = e && jointOf(e.urdf, child)
  if (!e || !j) return null
  const at = e.reframed.filter((r) => r.link === pt.link)
  const local = at.reduce((p, r) => r.map(p), pt.local)
  const tip = at.reduce<Vec3>((p, r) => r.map(p), [
    pt.local[0] + pt.normal[0],
    pt.local[1] + pt.normal[1],
    pt.local[2] + pt.normal[2]
  ])
  const pn = unit([tip[0] - local[0], tip[1] - local[1], tip[2] - local[2]])
  return {
    ...e,
    urdf: setJointOrigin(e.urdf, child, local, rpyOf(faceTo(quat(j.rpy), cn, pn))),
    normals: { ...e.normals, [j.name]: vec(pn) }
  }
}

/** Bring a different point on the moving part to the joint. A joint that moves
 *  then turns (or slides) about the face that was picked. */
export function pickChildPoint(
  urdf: string,
  child: string,
  pt: PickedPoint,
  normals: Normals = {}
): JointEdit | null {
  const before = jointOf(urdf, child)
  if (!before || pt.link !== child) return null
  const pn = unit(matingNormal(before, normals[before.name]))
  const cn = unit(pt.normal)
  const r = reframeLink(urdf, child, mat(pt.local, [0, 0, 0]), normals)
  const j = jointOf(r.urdf, child)!
  return {
    urdf: putJoint(r.urdf, {
      ...j,
      xyz: before.xyz,
      rpy: rpyOf(faceTo(quat(before.rpy), cn, pn)),
      axis: axisFor(j.type, cn)
    }),
    reframed: [r.moved],
    child,
    normals: { ...r.normals, [j.name]: vec(pn) }
  }
}

/**
 * Join two parts at a point on each. The first stays put and the second is brought
 * to it, unless the second is what holds the first up: then they trade places.
 */
export function joinAt(
  urdf: string,
  stays: PickedPoint,
  moves: PickedPoint,
  normals: Normals = {}
): (JointEdit & { turnedAbout: boolean }) | null {
  if (stays.link === moves.link) return null
  const turnedAbout = subtreeOf(urdf, moves.link).has(stays.link)
  const [parent, child] = turnedAbout ? [moves, stays] : [stays, moves]
  const hung = changeParent(urdf, child.link, parent.link, normals)
  const c = hung && pickChildPoint(hung.urdf, child.link, child, hung.normals)
  const p = c && pickParentPoint(c.urdf, child.link, parent, c.normals)
  return p && { ...p, reframed: [...c.reframed, ...p.reframed], turnedAbout }
}

/** Turn the part over, on to the other side of the point. Doing it twice puts it back. */
export function flipJoint(urdf: string, child: string, storedNormal?: Vec3): string {
  const j = jointOf(urdf, child)
  if (!j) return urdf
  const now = quat(j.rpy)
  const pn = unit(matingNormal(j, storedNormal))
  const cn = pn.clone().applyQuaternion(now.clone().invert())
  // An axis fixed to the part and square to the joint, so a second flip undoes this one.
  const side = new THREE.Vector3(1, 0, 0)
  if (Math.abs(cn.x) > 0.9) side.set(0, 1, 0)
  side.addScaledVector(cn, -side.dot(cn)).normalize().applyQuaternion(now)
  const q = new THREE.Quaternion().setFromAxisAngle(side, Math.PI).multiply(now)
  return setJointOrigin(urdf, child, j.xyz, rpyOf(q))
}

/** Slide the part along the joint's facing by `mm` more than it is now. */
export function nudgeGap(urdf: string, child: string, mm: number, storedNormal?: Vec3): string {
  const j = jointOf(urdf, child)
  if (!j || !mm) return urdf
  const by = unit(matingNormal(j, storedNormal)).multiplyScalar(mm / 1000)
  return setJointOrigin(urdf, child, [j.xyz[0] + by.x, j.xyz[1] + by.y, j.xyz[2] + by.z], j.rpy)
}

/** The axis a fixed joint gets when it is first told to move. */
export function firstAxis(j: Pick<JointFull, 'rpy' | 'axis'>, type: JointFull['type'], stored?: Vec3): Vec3 {
  const facing = unit(matingNormal(j, stored)).negate().applyQuaternion(quat(j.rpy).invert())
  return axisFor(type, facing) ?? vec(facing)
}
