/**
 * JOINT NAMES FOLLOW THEIR PARTS (Build). Pure.
 *
 * Snakie names a joint for the part it moves: joining `Neck` makes `Neck_joint`.
 * Rename the part and that name went stale, so the servo's joint picker, the
 * joint panel and the poses kept showing `pico_duck_1_6_joint` for a part now
 * called Neck. A joint that still carries the name it was given automatically
 * follows its part; a name somebody typed is left exactly as typed.
 */
import { parseAssembly, renameJoint } from './robot-assembly'
import { printedLabel } from './build-shelf'

/** One joint changing its name. */
export interface JointRename {
  from: string
  to: string
}

interface JointRef {
  name: string
  child: string
}

/** Every joint with the body it moves, in document order. */
export function jointChildren(urdf: string): JointRef[] {
  const out: JointRef[] = []
  const re = /<joint\b([^>]*)>([\s\S]*?)<\/joint>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    const name = /\bname\s*=\s*"([^"]+)"/.exec(m[1])?.[1]
    const child = /<child\b[^>]*\blink\s*=\s*"([^"]+)"/.exec(m[2])?.[1]
    if (name && child) out.push({ name, child })
  }
  return out
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Is `joint` the automatic name for a body called `link`: `link_joint`, or
 *  `link_joint_2` when that was taken? */
export function isAutoJointName(joint: string, link: string): boolean {
  return new RegExp(`^${escapeRe(link)}_joint(_\\d+)?$`).test(joint)
}

/** A body name as Snakie makes one from a label or a file name. */
const asLinkName = (label: string): string =>
  label.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')

/** Apply renames to the URDF, each kept unique. Returns what actually changed. */
function applyRenames(urdf: string, wanted: JointRename[]): { urdf: string; renames: JointRename[] } {
  let next = urdf
  const renames: JointRename[] = []
  for (const w of wanted) {
    const res = renameJoint(next, w.from, w.to)
    if (res.name === w.from) continue
    next = res.urdf
    renames.push({ from: w.from, to: res.name })
  }
  return { urdf: next, renames }
}

/**
 * After the body `from` has been renamed `to` (in `urdf`, already renamed):
 * give the joint that moves it the matching name, when its name was still the
 * automatic one for `from`.
 */
export function followLinkRename(
  urdf: string,
  from: string,
  to: string
): { urdf: string; renames: JointRename[] } {
  const wanted = jointChildren(urdf)
    .filter((j) => j.child === to && isAutoJointName(j.name, from))
    .map((j) => ({ from: j.name, to: `${to}_joint` }))
  return applyRenames(urdf, wanted)
}

/**
 * Joints left behind by a rename made before names followed: the joint is named
 * for a body that no longer exists, and that name is the one its part was first
 * given from its 3-D file (`pico-duck-1.stl` came in as `pico_duck_1`, or
 * `pico_duck_1_6` when that was taken). Only that evidence counts: a joint
 * called `hip_joint` on a part called `left_leg` was typed, and stays.
 */
export function staleJointNames(urdf: string): JointRename[] {
  const items = parseAssembly(urdf)
  const links = new Set(items.map((i) => i.link))
  const meshOf = new Map(items.map((i) => [i.link, i.mesh]))
  const out: JointRename[] = []
  for (const j of jointChildren(urdf)) {
    const stem = /^(.+)_joint(?:_\d+)?$/.exec(j.name)?.[1]
    if (!stem || stem === j.child || links.has(stem)) continue
    const mesh = meshOf.get(j.child)
    if (!mesh) continue
    const first = asLinkName(printedLabel(mesh.replace(/^.*[/\\]/, '')))
    if (!first || !new RegExp(`^${escapeRe(first)}(_\\d+)?$`).test(stem)) continue
    out.push({ from: j.name, to: `${j.child}_joint` })
  }
  return out
}

/** Rename every stale joint (see {@link staleJointNames}). */
export function followStaleJoints(urdf: string): { urdf: string; renames: JointRename[] } {
  return applyRenames(urdf, staleJointNames(urdf))
}

/**
 * The joints renamed between two versions of a robot, for undo and redo: a
 * name that is gone, at the place in the file where a new name appeared. Steps
 * that add, delete or re-order joints give no pairs.
 */
export function jointRenamesBetween(prev: string, next: string): JointRename[] {
  const a = jointChildren(prev).map((j) => j.name)
  const b = jointChildren(next).map((j) => j.name)
  if (a.length !== b.length) return []
  const inA = new Set(a)
  const inB = new Set(b)
  const out: JointRename[] = []
  for (let i = 0; i < a.length; i++) {
    const gone = !inB.has(a[i])
    const born = !inA.has(b[i])
    if (gone !== born) return []
    if (gone) out.push({ from: a[i], to: b[i] })
  }
  return out
}
