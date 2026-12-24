import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  changeChild,
  changeParent,
  firstAxis,
  flipJoint,
  joinAt,
  matingNormal,
  nudgeGap,
  pickChildPoint,
  pickParentPoint,
  restPose,
  swapJoint
} from '../src/renderer/src/components/joint-edit'
import {
  readAllJoints,
  readInertial,
  readJoint,
  readVisualOrigin,
  rootLink
} from '../src/renderer/src/components/robot-assembly'
import { sanitiseRobotModel } from '../src/shared/krf'

const link = (n: string): string =>
  `  <link name="${n}">\n    <inertial>\n      <origin xyz="0.01 0 0" rpy="0 0 0"/>\n      <mass value="0.1"/>\n    </inertial>\n` +
  `    <visual>\n      <origin xyz="0.02 0 0" rpy="0 0.5 0"/>\n      <geometry><box size="0.1 0.1 0.1"/></geometry>\n    </visual>\n  </link>\n`
const joint = (n: string, type: string, p: string, c: string, xyz: string, rpy: string): string =>
  `  <joint name="${n}" type="${type}">\n    <parent link="${p}"/>\n    <child link="${c}"/>\n    <origin xyz="${xyz}" rpy="${rpy}"/>\n` +
  (type === 'fixed' ? '' : `    <axis xyz="0 1 0"/>\n    <limit lower="-1" upper="0.5" effort="1" velocity="1"/>\n`) +
  '  </joint>\n'

/** base ─waist→ body ─elbow→ arm ─mount→ hand, plus a lamp on the base. */
const URDF =
  '<?xml version="1.0"?>\n<robot name="r">\n' +
  ['base', 'body', 'arm', 'hand', 'lamp'].map(link).join('') +
  joint('waist', 'revolute', 'base', 'body', '0.1 0 0.05', '0 0 0.7') +
  joint('elbow', 'revolute', 'body', 'arm', '0 0.03 0.2', '0.4 0 0') +
  joint('mount', 'fixed', 'arm', 'hand', '0.15 0 0', '0 1.1 0') +
  joint('lamp_joint', 'fixed', 'base', 'lamp', '-0.1 0 0', '0 0 0') +
  '</robot>\n'
const LINKS = ['base', 'body', 'arm', 'hand', 'lamp']

/** Where each part's SHAPE is, which is what the user sees (frames may move). */
const shapes = (u: string): number[][] => {
  const root = restPose(u, 'lamp').invert()
  return LINKS.map((l) => {
    const v = readVisualOrigin(u, l)!
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...v.xyz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...v.rpy, 'ZYX')),
      new THREE.Vector3(1, 1, 1)
    )
    return root.clone().multiply(restPose(u, l)).multiply(m).elements
  })
}
const expectSameShapes = (a: string, b: string): void => {
  const x = shapes(a)
  const y = shapes(b)
  x.forEach((m, i) => m.forEach((n, k) => expect(Math.abs(n - y[i][k]), LINKS[i]).toBeLessThan(6e-4)))
}
/** A valid tree: one root, one joint per other part. */
const expectTree = (u: string): void => {
  const js = readAllJoints(u)
  expect(js).toHaveLength(LINKS.length - 1)
  expect(new Set(js.map((j) => j.child)).size).toBe(js.length)
  expect(new Set(js.map((j) => j.name)).size).toBe(js.length)
}

describe('changing the parts of a joint', () => {
  it('swaps which part moves, without moving anything', () => {
    const e = swapJoint(URDF, 'arm')!
    expectTree(e.urdf)
    expectSameShapes(URDF, e.urdf)
    const elbow = readJoint(e.urdf, 'body')!
    expect(elbow).toMatchObject({ name: 'elbow', parent: 'arm', type: 'revolute' })
    expect(elbow.axis).toEqual([0, -1, 0])
    expect(elbow.limit).toEqual({ lower: -1, upper: 0.5 })
    expect(readJoint(e.urdf, 'arm')).toMatchObject({ name: 'waist', parent: 'base' })
    expectSameShapes(URDF, swapJoint(e.urdf, 'body')!.urdf)
  })

  it('turns the same way round after a swap', () => {
    // Bend the elbow by hand, before and after: the arm seen from the body must match.
    const bent = (u: string, child: string, from: string, to: string): THREE.Matrix4 => {
      const j = readJoint(u, child)!
      const q = new THREE.Quaternion()
        .setFromEuler(new THREE.Euler(...j.rpy, 'ZYX'))
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...j.axis!), 0.4))
      const r = new THREE.Euler().setFromQuaternion(q, 'ZYX')
      const v = u.replace(
        new RegExp(`(name="${j.name}"[\\s\\S]*?rpy=")[^"]*`),
        `$1${r.x} ${r.y} ${r.z}`
      )
      const shape = (l: string): THREE.Matrix4 => {
        const o = readVisualOrigin(v, l)!
        return restPose(v, l).multiply(
          new THREE.Matrix4().compose(
            new THREE.Vector3(...o.xyz),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rpy, 'ZYX')),
            new THREE.Vector3(1, 1, 1)
          )
        )
      }
      return shape(from).invert().multiply(shape(to))
    }
    const a = bent(URDF, 'arm', 'body', 'arm').elements
    const b = bent(swapJoint(URDF, 'arm')!.urdf, 'body', 'body', 'arm').elements
    a.forEach((n, i) => expect(Math.abs(n - b[i])).toBeLessThan(6e-4))
  })

  it('makes the other part the base when the base is swapped', () => {
    const e = swapJoint(URDF, 'body')!
    expectTree(e.urdf)
    expect(rootLink(e.urdf)).toBe('body')
    expectSameShapes(URDF, e.urdf)
  })

  it('hangs a part from another one where it stands', () => {
    const e = changeParent(URDF, 'arm', 'lamp')!
    expectTree(e.urdf)
    expectSameShapes(URDF, e.urdf)
    expect(readJoint(e.urdf, 'arm')).toMatchObject({ name: 'elbow', parent: 'lamp', type: 'revolute' })
  })

  it('turns the chain about when the new parent hangs from the part', () => {
    const e = changeParent(URDF, 'body', 'hand')!
    expectTree(e.urdf)
    expectSameShapes(URDF, e.urdf)
    expect(readJoint(e.urdf, 'body')!.parent).toBe('hand')
  })

  it('gives the joint to another part and leaves the old one where it was', () => {
    const e = changeChild(URDF, 'arm', 'lamp')!
    expectTree(e.urdf)
    expectSameShapes(URDF, e.urdf)
    expect(e.removed).toBe('lamp_joint')
    expect(readJoint(e.urdf, 'lamp')).toMatchObject({ name: 'elbow', parent: 'body', type: 'revolute' })
    expect(readJoint(e.urdf, 'arm')).toMatchObject({ parent: 'base', type: 'fixed', loose: true })
  })

  it.each(['body', 'base', 'hand'])('can give the elbow to %s, wherever it is in the chain', (who) => {
    const e = changeChild(URDF, 'arm', who)!
    expectTree(e.urdf)
    expectSameShapes(URDF, e.urdf)
    expect(readAllJoints(e.urdf).find((j) => j.name === 'elbow')!.child).toBe(e.child)
  })
})

describe('changing the points of a joint', () => {
  it('moves the joint to a new point on the part that stays put', () => {
    const e = pickParentPoint(URDF, 'arm', { link: 'base', local: [0.02, 0.01, 0.05], normal: [0, 0, 1] })!
    expectTree(e.urdf)
    const j = readJoint(e.urdf, 'arm')!
    expect(j.parent).toBe('base')
    expect(j.xyz).toEqual([0.02, 0.01, 0.05])
    // The axis on the arm now lies along the picked face's direction, facing it.
    const a = new THREE.Vector3(...j.axis!).applyEuler(new THREE.Euler(...j.rpy, 'ZYX'))
    expect(a.z).toBeCloseTo(-1, 3)
  })

  it('keeps the angle when the new point is on the same face', () => {
    const face: [number, number, number] = [0, 0, 1]
    const one = pickParentPoint(URDF, 'arm', { link: 'body', local: [0, 0, 0.1], normal: face })!
    const two = pickParentPoint(one.urdf, 'arm', { link: 'body', local: [0.01, 0, 0.1], normal: face }, one.normals)!
    readJoint(two.urdf, 'arm')!.rpy.forEach((n, i) =>
      expect(n).toBeCloseTo(readJoint(one.urdf, 'arm')!.rpy[i], 3)
    )
  })

  it('brings a new point on the moving part to the joint, with its shapes and hand', () => {
    const at: [number, number, number] = [0.05, 0, 0.05]
    const e = pickChildPoint(URDF, 'arm', { link: 'arm', local: at, normal: [0, 0, 1] })!
    expectTree(e.urdf)
    const j = readJoint(e.urdf, 'arm')!
    expect(j.xyz).toEqual([0, 0.03, 0.2])
    expect(j.axis).toEqual([0, 0, 1])
    expect(readVisualOrigin(e.urdf, 'arm')!.xyz).toEqual([-0.03, 0, -0.05])
    expect(readInertial(e.urdf, 'arm')!.com).toEqual([-0.04, 0, -0.05])
    expect(readJoint(e.urdf, 'hand')!.xyz).toEqual([0.1, 0, -0.05])
    expect(e.reframed[0].map(at)).toEqual([0, 0, 0])
  })

  it('flips over and back, and opens a gap along the facing', () => {
    const there = flipJoint(URDF, 'arm')
    expect(there).not.toBe(URDF)
    expectSameShapes(URDF, flipJoint(there, 'arm'))
    const p = pickParentPoint(URDF, 'arm', { link: 'body', local: [0, 0, 0.1], normal: [0, 0, 1] })!
    expect(readJoint(nudgeGap(p.urdf, 'arm', 5, p.normals.elbow), 'arm')!.xyz).toEqual([0, 0, 0.105])
  })
})

describe('the direction each joint faces', () => {
  // With an axis along the face, the direction can be worked out from the joint
  // alone. So a carried direction must always agree with the worked-out one.
  const own = (u: string): Record<string, [number, number, number]> =>
    Object.fromEntries(
      readAllJoints(u)
        .filter((j) => j.axis)
        .map((j) => [j.name, matingNormal(j)])
    )
  it.each([
    ['swap', (n: ReturnType<typeof own>) => swapJoint(URDF, 'arm', n)],
    ['swap with the base', (n: ReturnType<typeof own>) => swapJoint(URDF, 'body', n)],
    ['new parent', (n: ReturnType<typeof own>) => changeParent(URDF, 'arm', 'lamp', n)],
    ['parent from further down', (n: ReturnType<typeof own>) => changeParent(URDF, 'body', 'hand', n)],
    ['new point', (n: ReturnType<typeof own>) =>
      pickChildPoint(URDF, 'body', { link: 'body', local: [0, 0, 0.01], normal: [1, 0, 0] }, n)]
  ])('is carried through a %s', (_what, run) => {
    const e = run(own(URDF))!
    const now = own(e.urdf)
    for (const name of Object.keys(now)) {
      now[name].forEach((v, i) => expect(e.normals[name][i], name).toBeCloseTo(v, 2))
    }
  })
})

describe('joining two parts', () => {
  const at = (l: string): { link: string; local: [number, number, number]; normal: [number, number, number] } => ({
    link: l,
    local: [0, 0, 0.05],
    normal: [0, 0, 1]
  })
  it('brings the second part to the first, face to face', () => {
    const e = joinAt(URDF, at('hand'), at('lamp'))!
    expectTree(e.urdf)
    expect(e).toMatchObject({ child: 'lamp', turnedAbout: false })
    expect(readJoint(e.urdf, 'lamp')).toMatchObject({ parent: 'hand', xyz: [0, 0, 0.05] })
    expect(Math.abs(readJoint(e.urdf, 'lamp')!.rpy[0])).toBeCloseTo(Math.PI, 3)
  })
  it('keeps the robot whole when the second part holds the first up', () => {
    const e = joinAt(URDF, at('hand'), at('base'))!
    expectTree(e.urdf)
    expect(e).toMatchObject({ child: 'hand', turnedAbout: true })
    expect(readJoint(e.urdf, 'hand')!.parent).toBe('base')
    expect(joinAt(URDF, at('hand'), at('hand'))).toBeNull()
  })
})

describe('telling a fixed joint to move', () => {
  it('turns about the picked face, and slides away from the part it is on', () => {
    const e = joinAt(
      URDF,
      { link: 'body', local: [0, 0, 0.1], normal: [0, 0, 1] },
      { link: 'lamp', local: [0, 0, -0.05], normal: [0, 0, -1] }
    )!
    const j = readJoint(e.urdf, 'lamp')!
    expect(firstAxis(j, 'revolute', e.normals.lamp_joint)).toEqual([0, 0, -1])
    expect(firstAxis(j, 'prismatic', e.normals.lamp_joint)).toEqual([0, 0, 1])
  })
})

describe('what robot.yml remembers about a joint', () => {
  it('keeps good screws and line-up notes, and drops the rest', () => {
    const m = sanitiseRobotModel({
      jointFixings: {
        elbow: { count: 2, d: 2, length: 8, head: 'pan' },
        waist: { count: 1, d: 3, length: 10, head: 'glue' },
        bad: { count: 0, d: 2, length: 8 },
        worse: 'four screws'
      },
      jointMate: { elbow: { parent: 'hole', child: 7, gap: 1.5 }, waist: { gap: 0 } }
    })!
    expect(m.jointFixings).toEqual({
      elbow: { count: 2, d: 2, length: 8, head: 'pan' },
      waist: { count: 1, d: 3, length: 10, head: 'socket' }
    })
    expect(m.jointMate).toEqual({ elbow: { parent: 'hole', gap: 1.5 } })
  })
})
