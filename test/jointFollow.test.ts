import { describe, expect, it } from 'vitest'
import {
  followLinkRename,
  followStaleJoints,
  isAutoJointName,
  jointChildren,
  jointRenamesBetween,
  staleJointNames
} from '../src/renderer/src/components/joint-follow'
import { renameLink } from '../src/renderer/src/components/robot-assembly'

const link = (name: string, mesh?: string): string =>
  mesh
    ? `  <link name="${name}"><visual><geometry><mesh filename="meshes/${mesh}"/></geometry></visual></link>\n`
    : `  <link name="${name}"><visual><geometry><box size="0.02 0.02 0.02"/></geometry></visual></link>\n`
const joint = (name: string, parent: string, child: string): string =>
  `  <joint name="${name}" type="revolute">\n    <parent link="${parent}"/>\n    <child link="${child}"/>\n    <axis xyz="0 0 1"/>\n    <limit lower="-1" upper="1" effort="1" velocity="1"/>\n  </joint>\n`
const robot = (...parts: string[]): string => `<robot name="r">\n${parts.join('')}</robot>\n`

describe('joint names follow their parts', () => {
  it('knows the name Snakie gives a joint, with its tie-break number', () => {
    expect(isAutoJointName('Neck_joint', 'Neck')).toBe(true)
    expect(isAutoJointName('Neck_joint_2', 'Neck')).toBe(true)
    expect(isAutoJointName('neck_joint', 'Neck')).toBe(false)
    expect(isAutoJointName('Neck_tilt', 'Neck')).toBe(false)
    expect(isAutoJointName('a.b_joint', 'a.b')).toBe(true)
    expect(isAutoJointName('axb_joint', 'a.b')).toBe(false)
  })

  it('renames an automatic joint when its part is renamed', () => {
    const urdf = robot(link('Body'), link('pico_duck_1_6'), joint('pico_duck_1_6_joint', 'Body', 'pico_duck_1_6'))
    const renamed = renameLink(urdf, 'pico_duck_1_6', 'Neck')
    const out = followLinkRename(renamed.urdf, 'pico_duck_1_6', renamed.name)
    expect(out.renames).toEqual([{ from: 'pico_duck_1_6_joint', to: 'Neck_joint' }])
    expect(jointChildren(out.urdf)).toEqual([{ name: 'Neck_joint', child: 'Neck' }])
  })

  it('leaves a typed joint name, and other parts’ joints, alone', () => {
    const urdf = robot(
      link('Body'),
      link('leg'),
      link('arm'),
      joint('hip', 'Body', 'leg'),
      joint('arm_joint', 'Body', 'arm')
    )
    const renamed = renameLink(urdf, 'leg', 'left_leg')
    const out = followLinkRename(renamed.urdf, 'leg', renamed.name)
    expect(out.renames).toEqual([])
    expect(out.urdf).toBe(renamed.urdf)
  })

  it('keeps the new joint name unique', () => {
    const urdf = robot(
      link('Body'),
      link('a'),
      link('b'),
      joint('Neck_joint', 'Body', 'a'),
      joint('b_joint', 'Body', 'b')
    )
    const renamed = renameLink(urdf, 'b', 'Neck')
    // `Neck` is free as a link name; the joint name is taken by a typed joint.
    const out = followLinkRename(renamed.urdf, 'b', renamed.name)
    expect(out.renames).toEqual([{ from: 'b_joint', to: 'Neck_joint_2' }])
  })

  it('finds joints left behind by an earlier rename of a printed part', () => {
    const urdf = robot(
      link('Body', 'pico-duck-2.stl'),
      link('Neck', 'pico-duck-1.stl'),
      link('Mouth', 'pico-duck-1-5.stl'),
      link('left_leg', 'leg.stl'),
      link('box_arm'),
      joint('pico_duck_1_6_joint', 'Body', 'Neck'),
      joint('pico_duck_1_5_joint', 'Neck', 'Mouth'),
      // Typed names, and a shape with no file to go by: left as they are.
      joint('hip_joint', 'Body', 'left_leg'),
      joint('old_box_joint', 'Body', 'box_arm')
    )
    expect(staleJointNames(urdf)).toEqual([
      { from: 'pico_duck_1_6_joint', to: 'Neck_joint' },
      { from: 'pico_duck_1_5_joint', to: 'Mouth_joint' }
    ])
    const out = followStaleJoints(urdf)
    expect(jointChildren(out.urdf).map((j) => j.name)).toEqual([
      'Neck_joint',
      'Mouth_joint',
      'hip_joint',
      'old_box_joint'
    ])
    expect(staleJointNames(out.urdf)).toEqual([])
  })

  it('does not take a joint named for a part that still exists', () => {
    const urdf = robot(
      link('Body'),
      link('pico_duck_1', 'pico-duck-1.stl'),
      link('Neck', 'pico-duck-1.stl'),
      joint('pico_duck_1_joint', 'Body', 'Neck')
    )
    expect(staleJointNames(urdf)).toEqual([])
  })

  it('pairs renamed joints between two versions, for undo and redo', () => {
    const a = robot(link('Body'), link('x'), link('y'), joint('x_joint', 'Body', 'x'), joint('y_joint', 'Body', 'y'))
    const b = a.replace('"x_joint"', '"Neck_joint"')
    expect(jointRenamesBetween(a, b)).toEqual([{ from: 'x_joint', to: 'Neck_joint' }])
    expect(jointRenamesBetween(b, a)).toEqual([{ from: 'Neck_joint', to: 'x_joint' }])
    expect(jointRenamesBetween(a, a)).toEqual([])
    // A joint added or removed is not a rename.
    const fewer = robot(link('Body'), link('x'), joint('x_joint', 'Body', 'x'))
    expect(jointRenamesBetween(a, fewer)).toEqual([])
    // Nor is one joint swapped for a different one somewhere else in the file.
    const swapped = robot(link('Body'), link('x'), link('y'), joint('y_joint', 'Body', 'y'), joint('z_joint', 'Body', 'x'))
    expect(jointRenamesBetween(a, swapped)).toEqual([])
  })
})
