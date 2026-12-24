import { describe, it, expect } from 'vitest'
import {
  addPrimitive,
  connectJoint,
  jointNames,
  markLoose,
  moveTarget,
  readAllJoints,
  readJoint,
  removeJoint,
  setJoint,
  setJointOrigin,
  type JointFull
} from '../src/renderer/src/components/robot-assembly'
import { reRoot } from '../src/renderer/src/components/robot-reroot'
import { flattenHierarchy, unifiedTree } from '../src/renderer/src/components/hierarchy-tree'
import { baseLinkUrdf } from './helpers/base-link-urdf'

/** A base with two parked parts, as placing them leaves it. */
function robot(): string {
  let u = baseLinkUrdf('bot')
  for (const linkBase of ['body', 'foot']) {
    u = addPrimitive(u, { kind: 'box', linkBase, parent: 'base_link', loose: true }).urdf
  }
  return u
}
/** What deleting a joint does: detach, park on the base, say so. */
const free = (u: string, child: string): string =>
  markLoose(connectJoint(removeJoint(u, child), { parent: 'base_link', child }), child)

describe('a part that is only parked on the base', () => {
  it('reads as not joined until it is joined, even when it is joined to the base', () => {
    const u = robot()
    expect(readJoint(u, 'foot')!.loose).toBe(true)
    const joined = connectJoint(u, { parent: 'base_link', child: 'foot' })
    expect(joined).not.toBe(u)
    expect(readJoint(joined, 'foot')!.loose).toBeUndefined()
  })

  it('can be freed and joined back to the same part', () => {
    const joined = connectJoint(robot(), { parent: 'base_link', child: 'foot' })
    const freed = free(joined, 'foot')
    expect(readJoint(freed, 'foot')).toMatchObject({ parent: 'base_link', loose: true })
    expect(readJoint(freed, 'body')!.loose).toBe(true)
    const again = connectJoint(freed, { parent: 'base_link', child: 'foot' })
    expect(readJoint(again, 'foot')!.loose).toBeUndefined()
  })

  it('stays not joined when moved or when another part becomes the base', () => {
    const moved = setJointOrigin(robot(), 'foot', [0.1, 0, 0])
    expect(readJoint(moved, 'foot')!.loose).toBe(true)
    const rerooted = reRoot(moved, 'body')
    expect(readJoint(rerooted, 'foot')!.loose).toBe(true)
    expect(readJoint(rerooted, 'base_link')!.loose).toBe(true)
  })

  it('counts as joined once the user says how it moves', () => {
    expect(readJoint(setJoint(robot(), 'foot', { type: 'revolute' }), 'foot')!.loose).toBeUndefined()
  })

  it('shows in the hierarchy as not joined', () => {
    const rows = flattenHierarchy(unifiedTree({ urdf: free(robot(), 'foot') }))
    expect(rows.find((r) => r.link === 'foot')!.joint!.loose).toBe(true)
    const joined = connectJoint(robot(), { parent: 'base_link', child: 'foot' })
    const after = flattenHierarchy(unifiedTree({ urdf: joined }))
    expect(after.find((r) => r.link === 'foot')!.joint!.loose).toBeUndefined()
  })
})

describe('moveTarget: joined parts move together', () => {
  const all = (): boolean => true
  it('a parked part moves on its own', () => {
    expect(moveTarget(robot(), 'foot', all)).toEqual({ link: 'foot' })
  })
  it('a part joined to a parked part moves that part, and so both', () => {
    const u = connectJoint(robot(), { parent: 'body', child: 'foot' })
    expect(moveTarget(u, 'foot', all)).toEqual({ link: 'body' })
  })
  it('a part joined to the base is held by that joint', () => {
    const u = connectJoint(robot(), { parent: 'base_link', child: 'foot' })
    const t = moveTarget(u, 'foot', all) as { heldBy: JointFull }
    expect(t.heldBy).toMatchObject({ child: 'foot', parent: 'base_link' })
  })
  it('a joint the Join tool did not make still slides, and the base never moves', () => {
    const u = connectJoint(robot(), { parent: 'base_link', child: 'foot' })
    expect(moveTarget(u, 'foot', () => false)).toEqual({ link: 'foot' })
    expect(moveTarget(u, 'base_link', all)).toBeNull()
  })
})

it('a new part never reuses the joint name of a joint that was turned round', () => {
  // Making `foot` the base turns foot_joint round, so its child is base_link; a
  // new part that takes the name `foot` must not get a second foot_joint.
  let u = reRoot(robot(), 'foot').replace(/"foot"/g, '"sole"')
  u = addPrimitive(u, { kind: 'box', linkBase: 'foot', parent: 'sole' }).urdf
  expect(new Set(jointNames(u)).size).toBe(readAllJoints(u).length)
})
