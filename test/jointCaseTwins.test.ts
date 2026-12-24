import { describe, expect, it } from 'vitest'
import { joinAt, pickChildPoint, restPose } from '../src/renderer/src/components/joint-edit'
import {
  dropDoubleJoints,
  markLoose,
  putJoint,
  readAllJoints,
  readJoint,
  removeJoint,
  setJoint,
  setJointOrigin
} from '../src/renderer/src/components/robot-assembly'
import { reRoot } from '../src/renderer/src/components/robot-reroot'

const link = (n: string): string =>
  `  <link name="${n}">\n    <visual>\n      <origin xyz="0 0 0" rpy="0 0 0"/>\n      <geometry><box size="0.1 0.1 0.1"/></geometry>\n    </visual>\n  </link>\n`
const joint = (type: string, p: string, c: string, xyz: string, rpy: string, note = ''): string =>
  `  <joint name="${c}_joint" type="${type}">\n${note}    <parent link="${p}"/>\n    <child link="${c}"/>\n    <origin xyz="${xyz}" rpy="${rpy}"/>\n` +
  (type === 'fixed' ? '' : '    <axis xyz="0 0 1"/>\n    <limit lower="-1" upper="1" effort="1" velocity="1"/>\n') +
  '  </joint>\n'

/** A duck with a printed `Right_Foot` and a servo labelled "right foot". */
const DUCK =
  '<?xml version="1.0"?>\n<robot name="duck">\n' +
  ['Base', 'Neck', 'Right_Foot', 'right_foot'].map(link).join('') +
  joint('revolute', 'Base', 'Neck', '0 0 0.1', '0 0 0.4') +
  joint('fixed', 'Base', 'Right_Foot', '0.03 0.02 0', '0 0 1.2') +
  joint('fixed', 'Base', 'right_foot', '0.2 0 0', '0 0 0', '    <!-- snakie: not joined -->\n') +
  '</robot>\n'

const other = (urdf: string): unknown => readAllJoints(urdf).filter((j) => j.child === 'Right_Foot')

describe('two parts whose names differ only in capitals', () => {
  it('joining one puts it on the picked point and leaves the other alone', () => {
    const e = joinAt(
      DUCK,
      { link: 'Neck', local: [0.01, 0.02, 0.05], normal: [0, 0, 1] },
      { link: 'right_foot', local: [0.03, 0, -0.05], normal: [0, 0, -1] }
    )!
    expect(other(e.urdf)).toEqual(other(DUCK))
    const own = readAllJoints(e.urdf).filter((j) => j.child === 'right_foot')
    expect(own).toHaveLength(1)
    expect(own[0].parent).toBe('Neck')
    expect(own[0].xyz).toEqual([0.01, 0.02, 0.05])
    // Joints keep a name each, so what robot.yml notes about one can't reach the other.
    expect(new Set(readAllJoints(e.urdf).map((j) => j.name)).size).toBe(3)
  })

  it('reads and edits the joint of the part that was named', () => {
    expect(readJoint(DUCK, 'right_foot')?.loose).toBe(true)
    const own = readAllJoints(DUCK).find((j) => j.child === 'right_foot')!
    for (const next of [
      setJointOrigin(DUCK, 'right_foot', [1, 2, 3]),
      setJoint(DUCK, 'right_foot', { type: 'revolute' }),
      putJoint(DUCK, { ...own, xyz: [1, 2, 3] }),
      removeJoint(DUCK, 'right_foot'),
      pickChildPoint(DUCK, 'right_foot', { link: 'right_foot', local: [0, 0, 0.05], normal: [0, 0, 1] })!.urdf
    ]) {
      expect(next).not.toBe(DUCK)
      expect(other(next)).toEqual(other(DUCK))
    }
    expect(readAllJoints(markLoose(DUCK, 'Right_Foot')).filter((j) => j.loose)).toHaveLength(2)
  })

  it('joins a parked part to the base it is parked on', () => {
    const e = joinAt(
      DUCK,
      { link: 'Base', local: [0, 0, 0.05], normal: [0, 0, 1] },
      { link: 'right_foot', local: [0, 0, -0.05], normal: [0, 0, -1] }
    )!
    expect(readJoint(e.urdf, 'right_foot')).toMatchObject({ parent: 'Base', xyz: [0, 0, 0.05] })
    expect(readJoint(e.urdf, 'right_foot')?.loose).toBeUndefined()
  })

  it('makes the right one the base', () => {
    const next = reRoot(DUCK, 'right_foot')
    expect(other(next)).toEqual(other(DUCK))
    const between = (u: string): number[] =>
      restPose(u, 'right_foot').invert().multiply(restPose(u, 'Right_Foot')).elements
    between(next).forEach((v, i) => expect(v).toBeCloseTo(between(DUCK)[i], 3))
  })

  it('repairs a robot that was saved with a part held twice', () => {
    expect(dropDoubleJoints(DUCK)).toBe(DUCK)
    const joined = joint('fixed', 'Neck', 'right_foot', '0.01 0.02 0.05', '0 0 0')
    const parkedLast = DUCK.replace(joint('fixed', 'Base', 'Right_Foot', '0.03 0.02 0', '0 0 1.2'), joined)
    const parkedFirst = DUCK.replace('</robot>', joined + '</robot>')
    for (const broken of [parkedLast, parkedFirst]) {
      const own = readAllJoints(dropDoubleJoints(broken)).filter((j) => j.child === 'right_foot')
      expect(own.map((j) => j.parent)).toEqual(['Neck'])
    }
    // The namesake lost its joint, so it waits beside the robot to be joined again.
    const fixed = dropDoubleJoints(parkedLast)
    expect(readJoint(fixed, 'Right_Foot')).toMatchObject({ parent: 'Base', loose: true, xyz: [0.08, 0, 0] })
    expect(dropDoubleJoints(fixed)).toBe(fixed)
  })
})
