import { describe, it, expect } from 'vitest'
import {
  parseAssembly,
  meshFiles,
  externalMeshes,
  rewriteMeshFilename,
  rootLink,
  uniqueLinkName,
  addMeshLink,
  looseLinks,
  renameLink,
  renameJoint,
  blankUrdf,
  connectJoint,
  orientJoint,
  buildChainTree,
  meshImportScale,
  jointDisplayLimits,
  setLinkColor,
  readLinkColor,
  collectLinkColors,
  linkPaints,
  withoutLinkColors,
  subtreeOf,
  readAllJoints,
  removeJoint,
  readVisualOrigin,
  setVisualOrigin,
  meshVisualOrigin,
  swapLinkVisualToMesh,
  effectiveBaseLink,
  addPrimitive,
  addBoxLink
} from '../src/renderer/src/components/robot-assembly'

const URDF = `<?xml version="1.0"?>
<robot name="arm">
  <link name="base_link">
    <visual><geometry><box size="0.1 0.1 0.04"/></geometry></visual>
  </link>
  <link name="upper">
    <visual><geometry><mesh filename="meshes/upper.stl"/></geometry></visual>
  </link>
  <link name="tip"/>
  <joint name="j1" type="revolute">
    <parent link="base_link"/><child link="upper"/>
  </joint>
  <joint name="j2" type="fixed">
    <parent link="upper"/><child link="tip"/>
  </joint>
</robot>`

describe('parseAssembly + meshFiles (#309)', () => {
  it('lists links with their geometry kind', () => {
    const a = parseAssembly(URDF)
    expect(a).toEqual([
      { link: 'base_link', kind: 'box' },
      { link: 'upper', kind: 'mesh', mesh: 'meshes/upper.stl' },
      { link: 'tip', kind: 'none' }
    ])
  })
  it('collects distinct mesh files', () => {
    expect(meshFiles(URDF)).toEqual(['meshes/upper.stl'])
  })
})

describe('rootLink + uniqueLinkName (#309)', () => {
  it('finds the link that is never a child', () => {
    expect(rootLink(URDF)).toBe('base_link')
  })
  it('makes a safe, unique link name', () => {
    expect(uniqueLinkName(URDF, 'wheel')).toBe('wheel')
    expect(uniqueLinkName(URDF, 'upper')).toBe('upper_2')
    expect(uniqueLinkName(URDF, 'left wheel!')).toBe('left_wheel')
  })
})

describe('addMeshLink (#354 — attach to base, staggered)', () => {
  it('appends a link + a movable fixed joint to the base, staggered off the origin', () => {
    const { urdf, link } = addMeshLink(URDF, { meshRel: 'meshes/wheel.stl', linkBase: 'wheel' })
    expect(link).toBe('wheel')
    expect(urdf).toContain('<mesh filename="meshes/wheel.stl"/>')
    // A per-part joint gives it its OWN scene identity (else urdf-loader collapses
    // rootless links into one node → they co-select). Attached to the root base_link.
    expect(urdf).toContain('<joint name="wheel_joint" type="fixed">')
    expect(urdf).toContain('<parent link="base_link"/>')
    // Staggered origin (URDF has 3 links → 0.08 * 3 = 0.24 m) so it doesn't stack.
    expect(urdf).toContain('xyz="0.24 0 0"')
    expect(parseAssembly(urdf).some((i) => i.link === 'wheel' && i.mesh === 'meshes/wheel.stl')).toBe(
      true
    )
    // It's a joint child now → NOT a loose root.
    expect(looseLinks(urdf)).not.toContain('wheel')
  })
  it('attaches under an explicit parent (the chosen base) when given', () => {
    const { urdf } = addMeshLink(URDF, { meshRel: 'meshes/w.stl', linkBase: 'w', parent: 'tip' })
    expect(urdf).toContain('<parent link="tip"/>')
  })
  it('avoids a name collision', () => {
    const { link } = addMeshLink(URDF, { meshRel: 'meshes/upper.stl', linkBase: 'upper' })
    expect(link).toBe('upper_2')
  })
  it('adds just a link (no joint) to an empty robot — the first link is the root', () => {
    const empty = `<robot name="e"></robot>`
    const { urdf, link } = addMeshLink(empty, { meshRel: 'meshes/x.stl', linkBase: 'x' })
    expect(link).toBe('x')
    expect(urdf).toContain('<link name="x">')
    expect(urdf).not.toContain('<joint')
  })
})

/**
 * The part's stored mesh orientation reaching the URDF (#741).
 *
 * "Store, don't bake" only works if every consumer honours the stored rotation —
 * a `meshRotation` nothing applies is worse than none at all, because the part
 * then LOOKS corrected in the editor and lands wrong in Build. This is the
 * boundary where the correction leaves Snakie's own code.
 */
describe('the mesh orientation reaches the URDF (#741)', () => {
  it('writes the rotation as the VISUAL origin rpy, in radians', () => {
    const { urdf, link } = addMeshLink(URDF, {
      meshRel: 'meshes/w.stl',
      linkBase: 'w',
      rotation: [90, 0, 0]
    })
    const origin = readVisualOrigin(urdf, link)!
    expect(origin.rpy[0]).toBeCloseTo(Math.PI / 2, 6)
    expect(origin.rpy[1]).toBeCloseTo(0, 9)
    expect(origin.rpy[2]).toBeCloseTo(0, 9)
    expect(origin.xyz).toEqual([0, 0, 0])
  })

  // The rotation describes the MESH, so it must not ride on the placement joint:
  // re-jointing the part in Build would then fight it, and rebuilding the joint
  // would lose it.
  it('leaves the placement JOINT square — the correction belongs to the mesh', () => {
    const { urdf } = addMeshLink(URDF, {
      meshRel: 'meshes/w.stl',
      linkBase: 'w',
      rotation: [90, 0, -90],
      at: [0.1, -0.2, 0]
    })
    expect(urdf).toContain('xyz="0.1 -0.2 0" rpy="0 0 0"')
  })

  it('emits nothing at all without one, so existing URDFs are byte-identical', () => {
    const plain = addMeshLink(URDF, { meshRel: 'meshes/w.stl', linkBase: 'w' })
    for (const rotation of [undefined, null, [0, 0, 0] as [number, number, number]]) {
      expect(addMeshLink(URDF, { meshRel: 'meshes/w.stl', linkBase: 'w', rotation }).urdf).toBe(
        plain.urdf
      )
    }
  })

  it('a placeholder upgraded to the real mesh brings the correction with it', () => {
    // The footprint box it replaces never needed an orientation, so the swap is
    // the first moment the part's own rotation can be applied (#717 + #741).
    const boxed = `<?xml version="1.0"?>
<robot name="r">
  <link name="base_link"><visual><geometry><box size="0.04 0.02 0.01"/></geometry></visual></link>
</robot>`
    const swapped = swapLinkVisualToMesh(boxed, 'base_link', 'meshes/real.stl', 0.001, [0, -90, 0])
    expect(swapped).toContain('<mesh filename="meshes/real.stl"')
    expect(readVisualOrigin(swapped, 'base_link')!.rpy[1]).toBeCloseTo(-Math.PI / 2, 6)
    // …and still nothing when the part declares no correction.
    const square = swapLinkVisualToMesh(boxed, 'base_link', 'meshes/real.stl', 0.001)
    expect(square).not.toContain('<origin')
  })

  it('meshVisualOrigin is the single place the line is formed', () => {
    expect(meshVisualOrigin(undefined)).toBe('')
    expect(meshVisualOrigin([0, 0, 0])).toBe('')
    expect(meshVisualOrigin([0, 0, 180]).trim()).toBe('<origin xyz="0 0 0" rpy="0 0 3.141593"/>')
  })
})

/**
 * The part's stored mesh POSITION reaching the URDF (#788).
 *
 * Same bargain as the rotation: a `meshOffset` that only the editor honours is
 * worse than none, because the part then looks right where it was tuned and
 * lands wrong in Build.
 *
 * The thing worth pinning is the ORDER. URDF defines `<origin xyz rpy>` as
 * rotate-then-translate in the link frame, which is the order `mesh-offset.ts`
 * specifies and both three.js views apply. Writing the stored millimetres out
 * ÷1000 with no compensation term is only correct BECAUSE of that agreement —
 * so it is asserted here, at the boundary, rather than assumed.
 */
describe('the mesh position reaches the URDF (#788)', () => {
  it('writes the offset as the VISUAL origin xyz, in metres', () => {
    const { urdf, link } = addMeshLink(URDF, {
      meshRel: 'meshes/w.stl',
      linkBase: 'w',
      offset: [-13.25, -24.25, 0]
    })
    const origin = readVisualOrigin(urdf, link)!
    expect(origin.xyz[0]).toBeCloseTo(-0.01325, 9)
    expect(origin.xyz[1]).toBeCloseTo(-0.02425, 9)
    expect(origin.xyz[2]).toBeCloseTo(0, 9)
    expect(origin.rpy).toEqual([0, 0, 0])
  })

  it('carries BOTH corrections on one origin, uncompensated', () => {
    // The offset is emitted as-is (÷1000), NOT as `R · t`. That is only valid
    // because URDF applies rpy first and xyz second — the same order the editor
    // stage and the catalog turntable use. A rotated part whose xyz came out
    // pre-multiplied here would sit right in the editor and wrong in Build.
    const { urdf, link } = addMeshLink(URDF, {
      meshRel: 'meshes/w.stl',
      linkBase: 'w',
      rotation: [0, 0, 90],
      offset: [10, 0, 0]
    })
    const origin = readVisualOrigin(urdf, link)!
    expect(origin.rpy[2]).toBeCloseTo(Math.PI / 2, 6)
    expect(origin.xyz[0]).toBeCloseTo(0.01, 9)
    expect(origin.xyz[1]).toBeCloseTo(0, 9)
  })

  it('leaves the placement JOINT square — the correction belongs to the mesh', () => {
    const { urdf } = addMeshLink(URDF, {
      meshRel: 'meshes/w.stl',
      linkBase: 'w',
      offset: [10, -5, 2],
      at: [0.1, -0.2, 0]
    })
    expect(urdf).toContain('xyz="0.1 -0.2 0" rpy="0 0 0"')
  })

  it('emits nothing at all without one, so existing URDFs are byte-identical', () => {
    const plain = addMeshLink(URDF, { meshRel: 'meshes/w.stl', linkBase: 'w' })
    for (const offset of [undefined, null, [0, 0, 0] as [number, number, number]]) {
      expect(addMeshLink(URDF, { meshRel: 'meshes/w.stl', linkBase: 'w', offset }).urdf).toBe(
        plain.urdf
      )
    }
  })

  it('a placeholder upgraded to the real mesh brings the position with it', () => {
    const boxed = `<?xml version="1.0"?>
<robot name="r">
  <link name="base_link"><visual><geometry><box size="0.04 0.02 0.01"/></geometry></visual></link>
</robot>`
    const swapped = swapLinkVisualToMesh(boxed, 'base_link', 'meshes/real.stl', 0.001, [0, -90, 0], [0, 0, 8.5])
    const origin = readVisualOrigin(swapped, 'base_link')!
    expect(origin.rpy[1]).toBeCloseTo(-Math.PI / 2, 6)
    expect(origin.xyz[2]).toBeCloseTo(0.0085, 9)
  })

  it('meshVisualOrigin forms the line for an offset alone', () => {
    expect(meshVisualOrigin(undefined, '      ', undefined)).toBe('')
    expect(meshVisualOrigin(undefined, '      ', [0, 0, 0])).toBe('')
    expect(meshVisualOrigin(undefined, '      ', [0, 0, 8.5]).trim()).toBe(
      '<origin xyz="0 0 0.0085" rpy="0 0 0"/>'
    )
  })
})

describe('looseLinks (#354)', () => {
  it('returns roots that are not the base', () => {
    const u = `<robot name="r"><link name="base"/><link name="p1"/><link name="p2"/><joint name="j" type="fixed"><parent link="base"/><child link="p1"/></joint></robot>`
    // roots = base, p2 (p1 is a joint child). Excluding the base → [p2].
    expect(looseLinks(u, 'base')).toEqual(['p2'])
  })
  it('with no base, every root is returned', () => {
    const u = `<robot name="r"><link name="p1"/><link name="p2"/></robot>`
    expect(looseLinks(u).sort()).toEqual(['p1', 'p2'])
  })
})

describe('renameLink (#354)', () => {
  it('renames the link + every joint parent/child reference', () => {
    const { urdf, name } = renameLink(URDF, 'upper', 'arm')
    expect(name).toBe('arm')
    expect(urdf).toContain('<link name="arm">')
    expect(urdf).not.toContain('<link name="upper">')
    expect(urdf).toContain('<child link="arm"/>') // j1's child
    expect(urdf).toContain('<parent link="arm"/>') // j2's parent
    expect(urdf).not.toContain('link="upper"')
  })
  it('sanitises + de-collides the new name; same-name is a no-op', () => {
    expect(renameLink(URDF, 'tip', 'my tip!').name).toBe('my_tip') // XML-safe
    expect(renameLink(URDF, 'tip', 'base_link').name).toBe('base_link_2') // collision bump
    expect(renameLink(URDF, 'tip', 'tip')).toEqual({ urdf: URDF, name: 'tip' }) // no-op
  })
})

describe('renameJoint (#)', () => {
  const MIMIC = `<?xml version="1.0"?>
<robot name="m">
  <joint name="shoulder" type="revolute"><parent link="a"/><child link="b"/></joint>
  <joint name="finger" type="revolute"><parent link="b"/><child link="c"/>
    <mimic joint="shoulder" multiplier="0.5"/>
  </joint>
</robot>`

  it('renames the joint name attribute only (link refs untouched)', () => {
    const { urdf, name } = renameJoint(URDF, 'j1', 'shoulder')
    expect(name).toBe('shoulder')
    expect(urdf).toContain('<joint name="shoulder" type="revolute">')
    expect(urdf).not.toContain('name="j1"')
    expect(urdf).toContain('<child link="upper"/>') // link refs preserved
  })

  it('follows a <mimic joint="…"> reference to the renamed master', () => {
    const { urdf } = renameJoint(MIMIC, 'shoulder', 'sh')
    expect(urdf).toContain('<joint name="sh" type="revolute">')
    expect(urdf).toContain('<mimic joint="sh" multiplier="0.5"/>')
    expect(urdf).not.toContain('joint="shoulder"')
  })

  it('sanitises + de-collides; same-name is a no-op', () => {
    expect(renameJoint(URDF, 'j1', 'my joint!').name).toBe('my_joint')
    expect(renameJoint(URDF, 'j1', 'j2').name).toBe('j2_2') // collides with the other joint
    expect(renameJoint(URDF, 'j1', 'j1')).toEqual({ urdf: URDF, name: 'j1' })
  })
})

describe('connectJoint — the Join tool (#354)', () => {
  // base_link → upper → tip. Re-parent `tip` under `base_link`.
  it('re-parents an existing child, rewriting parent + origin, keeping type', () => {
    const out = connectJoint(URDF, { parent: 'base_link', child: 'tip', xyz: [0.01, 0, 0.02] })
    const tipJoint = readAllJoints(out).find((j) => j.child === 'tip')!
    expect(tipJoint.parent).toBe('base_link')
    expect(tipJoint.type).toBe('fixed') // preserved
    expect(tipJoint.xyz).toEqual([0.01, 0, 0.02])
    // The other joint (base_link → upper) is untouched.
    expect(readAllJoints(out).find((j) => j.child === 'upper')!.parent).toBe('base_link')
  })

  it('preserves a revolute joint type when re-parenting to a sibling', () => {
    // base → armA (revolute), base → armB (fixed). Re-home armA under armB.
    const branched = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/>
  <link name="armA"/>
  <link name="armB"/>
  <joint name="jA" type="revolute"><parent link="base"/><child link="armA"/><axis xyz="0 0 1"/><limit lower="-1" upper="1" effort="1" velocity="1"/></joint>
  <joint name="jB" type="fixed"><parent link="base"/><child link="armB"/></joint>
</robot>`
    const out = connectJoint(branched, { parent: 'armB', child: 'armA' })
    const j = readAllJoints(out).find((x) => x.child === 'armA')!
    expect(j.parent).toBe('armB')
    expect(j.type).toBe('revolute')
  })

  it('refuses a cycle (parent inside the child subtree) — returns unchanged', () => {
    // `tip` is a descendant of `upper`; attaching upper under tip would loop.
    expect(connectJoint(URDF, { parent: 'tip', child: 'base_link' })).toBe(URDF)
    expect(connectJoint(URDF, { parent: 'upper', child: 'base_link' })).toBe(URDF)
  })

  it('refuses a no-op (same link / empty)', () => {
    expect(connectJoint(URDF, { parent: 'upper', child: 'upper' })).toBe(URDF)
    expect(connectJoint(URDF, { parent: '', child: 'tip' })).toBe(URDF)
  })

  it('creates a fixed joint for an orphan child that has none', () => {
    // Two unconnected links (no joints) — `b` is an orphan. Join it under `a`.
    const twoRoots = `<?xml version="1.0"?>
<robot name="r">
  <link name="a"><visual><geometry><box size="0.1 0.1 0.1"/></geometry></visual></link>
  <link name="b"><visual><geometry><box size="0.1 0.1 0.1"/></geometry></visual></link>
</robot>`
    const out = connectJoint(twoRoots, { parent: 'a', child: 'b', xyz: [0, 0, 0.05] })
    const j = readAllJoints(out).find((x) => x.child === 'b')!
    expect(j.parent).toBe('a')
    expect(j.type).toBe('fixed')
    expect(j.xyz).toEqual([0, 0, 0.05])
  })

  it('re-parents a joint authored with the OPEN <parent></parent> form (#354 review)', () => {
    // The self-closing-only regex used to leave this parent untouched.
    const openForm = `<?xml version="1.0"?>
<robot name="r">
  <link name="base_link"/>
  <link name="arm"/>
  <link name="wheel"/>
  <joint name="j_arm" type="fixed"><parent link="base_link"/><child link="arm"/></joint>
  <joint name="j_wheel" type="fixed">
    <parent link="base_link"></parent>
    <child link="wheel"></child>
    <origin xyz="0 0 0" rpy="0 0 0"></origin>
  </joint>
</robot>`
    const out = connectJoint(openForm, { parent: 'arm', child: 'wheel', xyz: [0.01, 0, 0] })
    const j = readAllJoints(out).find((x) => x.child === 'wheel')!
    expect(j.parent).toBe('arm') // actually re-parented, not just moved
    expect(j.xyz).toEqual([0.01, 0, 0])
    // Exactly one origin in the wheel joint (no duplicate).
    const wheelBlock = /<joint name="j_wheel"[\s\S]*?<\/joint>/.exec(out)![0]
    expect((wheelBlock.match(/<origin\b/g) || []).length).toBe(1)
    expect((wheelBlock.match(/<child\b/g) || []).length).toBe(1)
  })

  it('orientJoint swaps parent/child ONLY when the chosen order would loop', () => {
    // base → upper → tip. Making `tip` the parent of `upper` would loop → swap.
    expect(orientJoint(URDF, 'tip', 'upper')).toEqual({ parent: 'upper', child: 'tip' })
    // The already-valid order is kept as-is.
    expect(orientJoint(URDF, 'base_link', 'tip')).toEqual({ parent: 'base_link', child: 'tip' })
    // Two unrelated siblings: `a` (Component 1) is the parent — pick order stands.
    const branched = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/><link name="l"/><link name="r"/>
  <joint name="jl" type="fixed"><parent link="base"/><child link="l"/></joint>
  <joint name="jr" type="fixed"><parent link="base"/><child link="r"/></joint>
</robot>`
    expect(orientJoint(branched, 'l', 'r')).toEqual({ parent: 'l', child: 'r' })
    expect(orientJoint(branched, 'r', 'l')).toEqual({ parent: 'r', child: 'l' }) // predictable
  })

  it('orientJoint honours pick order — Component 1 is the parent, no inversion (#354)', () => {
    // The reported bug: base → shoulder, base → arm → servo (the arm has the servo
    // attached). Extending the chain by joining the arm onto the shoulder must NOT be
    // inverted just because the arm has a descendant (the OLD heuristic made the arm the
    // parent here, so you could never build base → shoulder → arm → servo).
    const rig = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/><link name="shoulder"/><link name="arm"/><link name="servo"/>
  <joint name="js" type="fixed"><parent link="base"/><child link="shoulder"/></joint>
  <joint name="ja" type="fixed"><parent link="base"/><child link="arm"/></joint>
  <joint name="jv" type="fixed"><parent link="arm"/><child link="servo"/></joint>
</robot>`
    // Pick the shoulder first (parent): it stays put; the arm (+servo) attaches under it.
    expect(orientJoint(rig, 'shoulder', 'arm')).toEqual({ parent: 'shoulder', child: 'arm' })
    // Pick the arm first (parent): the exact reverse — the user drives it, no re-flip.
    expect(orientJoint(rig, 'arm', 'shoulder')).toEqual({ parent: 'arm', child: 'shoulder' })
    // A cycle would still be prevented: servo is arm's child, so arm stays the parent.
    expect(orientJoint(rig, 'servo', 'arm')).toEqual({ parent: 'arm', child: 'servo' })
  })

  it('supports a CHAIN of joints — a second connect keeps the first (#354 IK chains)', () => {
    // base → a, base → b, base → c (all fixed to base).
    const flat = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/>
  <link name="a"/>
  <link name="b"/>
  <link name="c"/>
  <joint name="ja" type="fixed"><parent link="base"/><child link="a"/></joint>
  <joint name="jb" type="fixed"><parent link="base"/><child link="b"/></joint>
  <joint name="jc" type="fixed"><parent link="base"/><child link="c"/></joint>
</robot>`
    let out = connectJoint(flat, { parent: 'a', child: 'b' }) // b under a
    out = connectJoint(out, { parent: 'b', child: 'c' }) // c under b (chain a→b→c)
    const js = readAllJoints(out)
    expect(js.find((x) => x.child === 'b')!.parent).toBe('a') // first join intact
    expect(js.find((x) => x.child === 'c')!.parent).toBe('b') // second join
    expect(js.find((x) => x.child === 'a')!.parent).toBe('base') // untouched
    // Still exactly 3 joints (no dupes / drops).
    expect(js.length).toBe(3)
  })

  it('removeJoint removes the joint whose child matches — incl. a TOP-LEVEL joint', () => {
    // The reported bug: a joint straight off the base couldn't be deleted.
    const flat = `<?xml version="1.0"?>
<robot name="r">
  <link name="base_link"/>
  <link name="partA"/>
  <link name="partB"/>
  <joint name="jA" type="fixed"><parent link="base_link"/><child link="partA"/><origin xyz="0 0 0.1"/></joint>
  <joint name="jB" type="fixed"><parent link="base_link"/><child link="partB"/></joint>
</robot>`
    const out = removeJoint(flat, 'partA')
    expect(out).not.toContain('name="jA"') // the joint is gone
    expect(readAllJoints(out).map((j) => j.child)).toEqual(['partB']) // only jB remains
    expect(out).toContain('<link name="partA"/>') // the link itself is kept (now a root)
  })

  it('removeJoint is a no-op when no joint has that child', () => {
    expect(removeJoint(URDF, 'base_link')).toBe(URDF) // the root has no parent joint
    expect(removeJoint(URDF, 'nope')).toBe(URDF)
  })

  it('removeJoint strips a dangling <mimic> reference to the removed joint', () => {
    const withMimic = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/><link name="a"/><link name="b"/>
  <joint name="j_master" type="revolute"><parent link="base"/><child link="a"/><axis xyz="0 0 1"/><limit lower="-1" upper="1" effort="1" velocity="1"/></joint>
  <joint name="j_follow" type="revolute"><parent link="base"/><child link="b"/><axis xyz="0 0 1"/><limit lower="-1" upper="1" effort="1" velocity="1"/><mimic joint="j_master" multiplier="1" offset="0"/></joint>
</robot>`
    const out = removeJoint(withMimic, 'a') // removes j_master
    expect(out).not.toContain('name="j_master"')
    expect(out).not.toContain('<mimic') // the follower's dangling mimic is gone
    expect(readAllJoints(out).map((j) => j.child)).toEqual(['b'])
  })

  it('readVisualOrigin reads a mesh link visual origin (xyz + rpy)', () => {
    const u = `<?xml version="1.0"?>
<robot name="r">
  <link name="m"><visual><origin xyz="0.02 0 0.01" rpy="0 1.5708 0"/><geometry><mesh filename="x.stl"/></geometry></visual></link>
</robot>`
    const vo = readVisualOrigin(u, 'm')!
    expect(vo.xyz).toEqual([0.02, 0, 0.01])
    expect(vo.rpy.map((v) => Math.round(v * 1e4) / 1e4)).toEqual([0, 1.5708, 0])
    // setVisualOrigin round-trips xyz + rpy.
    const w = setVisualOrigin(u, 'm', [0.1, 0.2, 0.3], [0.5, 0, 0])
    const vo2 = readVisualOrigin(w, 'm')!
    expect(vo2.xyz).toEqual([0.1, 0.2, 0.3])
    expect(vo2.rpy).toEqual([0.5, 0, 0])
  })

  it('subtreeOf collects a link + its descendants', () => {
    expect([...subtreeOf(URDF, 'base_link')].sort()).toEqual(['base_link', 'tip', 'upper'])
    expect([...subtreeOf(URDF, 'upper')].sort()).toEqual(['tip', 'upper'])
    expect([...subtreeOf(URDF, 'tip')]).toEqual(['tip'])
  })
})

describe('blankUrdf — new robot starter', () => {
  it('is an EMPTY robot: no placeholder base block', () => {
    const u = blankUrdf('My Robot!')
    expect(u).toContain('<robot name="My_Robot">') // sanitised name
    expect(parseAssembly(u)).toEqual([])
    expect(rootLink(u)).toBeUndefined()
    expect(u).not.toContain('base_link')
  })
  it('the first part added is the base: a root with no joint', () => {
    const { urdf, link } = addMeshLink(blankUrdf(), { meshRel: 'meshes/pico.stl', linkBase: 'pico', at: [0.1, -0.05, 0] })
    expect(link).toBe('pico')
    expect(urdf).not.toContain('<joint')
    expect(rootLink(urdf)).toBe('pico')
    expect(effectiveBaseLink(urdf)).toBe('pico')
  })
  it('every later part is joined to that first part', () => {
    const first = addMeshLink(blankUrdf(), { meshRel: 'meshes/pico.stl', linkBase: 'pico' }).urdf
    const { urdf, link } = addMeshLink(first, { meshRel: 'meshes/w.stl', linkBase: 'w' })
    expect(link).toBe('w')
    expect(urdf).toContain('<joint name="w_joint" type="fixed">')
    expect(urdf).toContain('<parent link="pico"/>')
    expect(looseLinks(urdf, 'pico')).toEqual([]) // it's a joint child, not a loose root
    expect(effectiveBaseLink(urdf)).toBe('pico')
  })
  it('a simple shape or a footprint box can be the first part too', () => {
    expect(rootLink(addPrimitive(blankUrdf(), { kind: 'box' }).urdf)).toBe('box')
    const box = addBoxLink(blankUrdf(), { linkBase: 'pico', size: [0.05, 0.02, 0.01] })
    expect(box.urdf).not.toContain('<joint')
    expect(rootLink(box.urdf)).toBe('pico')
  })
})

describe('buildChainTree — the explicit chain view (#354)', () => {
  const parse = (urdf: string) => ({ a: parseAssembly(urdf), j: readAllJoints(urdf) })
  it('flattens a linear chain with increasing depth', () => {
    const urdf = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/><link name="shoulder"/><link name="arm"/><link name="servo"/>
  <joint name="js" type="revolute"><parent link="base"/><child link="shoulder"/></joint>
  <joint name="ja" type="fixed"><parent link="shoulder"/><child link="arm"/></joint>
  <joint name="jv" type="fixed"><parent link="arm"/><child link="servo"/></joint>
</robot>`
    const { a, j } = parse(urdf)
    const tree = buildChainTree(a, j, 'base')
    expect(tree.map((n) => [n.link, n.depth])).toEqual([
      ['base', 0],
      ['shoulder', 1],
      ['arm', 2],
      ['servo', 3]
    ])
    expect(tree[0].isBase).toBe(true)
    expect(tree.every((n) => !n.loose)).toBe(true)
    // The connecting joint rides on each row (base has none).
    expect(tree[0].joint).toBeNull()
    expect(tree[1].joint?.name).toBe('js')
  })
  it('makes the "servo is a parent of arm" mistake visible (nested under servo)', () => {
    // base -> shoulder, base -> servo -> arm (the reported tangle).
    const urdf = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/><link name="shoulder"/><link name="servo"/><link name="arm"/>
  <joint name="js" type="revolute"><parent link="base"/><child link="shoulder"/></joint>
  <joint name="jv" type="fixed"><parent link="base"/><child link="servo"/></joint>
  <joint name="ja" type="fixed"><parent link="servo"/><child link="arm"/></joint>
</robot>`
    const { a, j } = parse(urdf)
    const tree = buildChainTree(a, j, 'base')
    const byLink = Object.fromEntries(tree.map((n) => [n.link, n]))
    expect(byLink.servo.depth).toBe(1)
    expect(byLink.arm.depth).toBe(2) // arm nested UNDER servo — the bug is now visible
    expect(byLink.servo.childCount).toBe(1)
  })
  it('lists a stray imported mesh as a loose depth-0 node', () => {
    const urdf = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/><link name="arm"/><link name="stray"/>
  <joint name="ja" type="fixed"><parent link="base"/><child link="arm"/></joint>
</robot>`
    const { a, j } = parse(urdf)
    const tree = buildChainTree(a, j, 'base')
    const stray = tree.find((n) => n.link === 'stray')!
    expect(stray.loose).toBe(true)
    expect(stray.depth).toBe(0)
    expect(stray.joint).toBeNull()
    expect(tree.find((n) => n.link === 'arm')!.loose).toBe(false)
  })
  it('puts everything in the loose group when no base is chosen', () => {
    const urdf = `<?xml version="1.0"?>
<robot name="r">
  <link name="a"/><link name="b"/>
</robot>`
    const { a, j } = parse(urdf)
    const tree = buildChainTree(a, j, null)
    expect(tree.every((n) => n.loose)).toBe(true)
  })
})

describe('link colour — setLinkColor / readLinkColor / collectLinkColors (#405)', () => {
  const U = `<?xml version="1.0"?>
<robot name="r">
  <material name="steel"><color rgba="0.62 0.65 0.69 1"/></material>
  <link name="a"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="steel"/></visual></link>
  <link name="b"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="steel"/></visual></link>
</robot>`
  it('resolves a robot-scope <material name> reference to its hex', () => {
    expect(readLinkColor(U, 'a')).toBe('#9ea6b0') // steel 0.62/0.65/0.69
    expect(readLinkColor(U, 'nope')).toBeNull()
  })
  it('sets an inline colour that round-trips, touching ONLY that link', () => {
    const out = setLinkColor(U, 'a', '#ff8800')
    expect(readLinkColor(out, 'a')).toBe('#ff8800')
    expect(readLinkColor(out, 'b')).toBe('#9ea6b0') // b untouched (still steel)
    expect(out).toContain('<color rgba="1 0.5333 0 1"/>')
  })
  it('re-colouring REPLACES the material (no duplicate <material> in the visual)', () => {
    let out = setLinkColor(U, 'a', '#ff8800')
    out = setLinkColor(out, 'a', '#00ff00')
    expect(readLinkColor(out, 'a')).toBe('#00ff00')
    const aVisual = /<link name="a">[\s\S]*?<\/link>/.exec(out)![0]
    expect((aVisual.match(/<material\b/g) || []).length).toBe(1)
  })
  it('collects the distinct colours in use (for the swatch palette)', () => {
    const out = setLinkColor(U, 'a', '#ff8800')
    expect(collectLinkColors(out).sort()).toEqual(['#9ea6b0', '#ff8800'])
  })
})

describe('link colour — hardened edge cases (#405 review)', () => {
  it('readLinkColor returns null for an unresolved / self-closing material ref (no colour of its own)', () => {
    // link a references a material that is never defined; link b later carries red.
    // The ref search must NOT jump forward and grab b's colour.
    const u = `<?xml version="1.0"?>
<robot name="r">
  <link name="a"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="ghost"/></visual></link>
  <link name="b"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="b__col"><color rgba="1 0 0 1"/></material></visual></link>
</robot>`
    expect(readLinkColor(u, 'a')).toBeNull()
    expect(readLinkColor(u, 'b')).toBe('#ff0000')
  })
  it('readLinkColor returns null for a referenced-but-colourless material definition', () => {
    const u = `<?xml version="1.0"?>
<robot name="r">
  <material name="plastic"></material>
  <link name="a"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="plastic"/></visual></link>
  <link name="b"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="b__col"><color rgba="1 0 0 1"/></material></visual></link>
</robot>`
    expect(readLinkColor(u, 'a')).toBeNull()
  })
  it('collectLinkColors(exclude) omits the given link, offering only the OTHER links’ colours', () => {
    const u = `<?xml version="1.0"?>
<robot name="r">
  <link name="a"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="a__col"><color rgba="1 0 0 1"/></material></visual></link>
  <link name="b"><visual><geometry><box size="0.1 0.1 0.1"/></geometry><material name="b__col"><color rgba="0 1 0 1"/></material></visual></link>
</robot>`
    expect(collectLinkColors(u).sort()).toEqual(['#00ff00', '#ff0000'])
    expect(collectLinkColors(u, 'a')).toEqual(['#00ff00']) // a's own red excluded
  })
})

describe('external meshes — copy-into-project helpers (#407)', () => {
  const BASE = '/home/kev/proj'
  const U = `<?xml version="1.0"?>
<robot name="r">
  <link name="a"><visual><geometry><mesh filename="meshes/inside.stl"/></geometry></visual></link>
  <link name="b"><visual><geometry><mesh filename="../shared/arm.stl"/></geometry></visual></link>
  <link name="c"><visual><geometry><mesh filename="/opt/parts/servo.dae"/></geometry></visual></link>
  <link name="d"><visual><geometry><mesh filename="package://r/meshes/x.stl"/></geometry></visual></link>
  <link name="e"><visual><geometry><mesh filename="../weird/body.obj"/></geometry></visual></link>
</robot>`
  it('externalMeshes returns only the out-of-folder stl/dae refs, with resolved abs paths', () => {
    expect(externalMeshes(U, BASE)).toEqual([
      { ref: '../shared/arm.stl', abs: '/home/kev/shared/arm.stl' },
      { ref: '/opt/parts/servo.dae', abs: '/opt/parts/servo.dae' }
      // meshes/inside.stl (in-folder), package:// and .obj are all excluded
    ])
  })
  it('externalMeshes is empty when every mesh is already in-folder', () => {
    const inFolder = `<robot name="r"><link name="a"><visual><geometry><mesh filename="meshes/x.stl"/></geometry></visual></link></robot>`
    expect(externalMeshes(inFolder, BASE)).toEqual([])
  })
  it('rewriteMeshFilename swaps every matching <mesh filename>, leaving others', () => {
    const out = rewriteMeshFilename(U, '../shared/arm.stl', 'meshes/arm.stl')
    expect(out).toContain('<mesh filename="meshes/arm.stl"/>')
    expect(out).not.toContain('../shared/arm.stl')
    // untouched refs stay put
    expect(out).toContain('<mesh filename="meshes/inside.stl"/>')
    expect(out).toContain('<mesh filename="/opt/parts/servo.dae"/>')
  })
  it('rewriteMeshFilename replaces ALL occurrences of a shared ref (collision-safe copy → one rel)', () => {
    const dup = `<robot name="r">
  <link name="a"><visual><geometry><mesh filename="../m/x.stl"/></geometry></visual></link>
  <link name="b"><visual><geometry><mesh filename="../m/x.stl"/></geometry></visual></link>
</robot>`
    const out = rewriteMeshFilename(dup, '../m/x.stl', 'meshes/x.stl')
    expect((out.match(/meshes\/x\.stl/g) || []).length).toBe(2)
    expect(out).not.toContain('../m/x.stl')
  })
})

describe('meshImportScale — declared units vs bbox heuristic (#406)', () => {
  it('an explicit meshScale wins over everything', () => {
    expect(meshImportScale({ meshScale: 0.05, meshUnits: 'mm' }, 100)).toBe(0.05)
    expect(meshImportScale({ meshScale: 0 }, 100)).toBe(0.001) // 0 is ignored → bbox
  })
  it('declared units map mm→0.001, m→1', () => {
    expect(meshImportScale({ meshUnits: 'mm' })).toBe(0.001)
    expect(meshImportScale({ meshUnits: 'm' }, 100)).toBe(1) // declared m beats the bbox
  })
  it('falls back to the bbox heuristic (>3 URDF-metres ⇒ authored in mm)', () => {
    expect(meshImportScale({}, 40)).toBe(0.001)
    expect(meshImportScale({}, 0.5)).toBe(1)
    expect(meshImportScale({})).toBe(1) // nothing known ⇒ leave at 1
  })
})

describe('jointDisplayLimits (#)', () => {
  const urdf = `
    <robot name="r">
      <link name="base"/><link name="arm"/><link name="slide"/><link name="tip"/>
      <joint name="shoulder" type="revolute">
        <parent link="base"/><child link="arm"/>
        <limit lower="-1.5708" upper="1.5708" effort="1" velocity="1"/>
      </joint>
      <joint name="lift" type="prismatic">
        <parent link="arm"/><child link="slide"/>
        <limit lower="0" upper="0.05" effort="1" velocity="1"/>
      </joint>
      <joint name="weld" type="fixed">
        <parent link="slide"/><child link="tip"/>
      </joint>
    </robot>`

  it('converts revolute limits rad → deg (rounded) and prismatic m → mm', () => {
    const lim = jointDisplayLimits(urdf)
    expect(lim.shoulder).toEqual({ min: -90, max: 90 }) // ±1.5708 rad → ±90° (not ±89.9954)
    expect(lim.lift).toEqual({ min: 0, max: 50 }) // 0…0.05 m → 0…50 mm
  })
  it('skips joints without a <limit> (a fixed joint has no travel)', () => {
    expect(jointDisplayLimits(urdf).weld).toBeUndefined()
  })
})

describe('repainting instead of reloading — linkPaints / withoutLinkColors', () => {
  const doc = (visualA: string): string => `<?xml version="1.0"?>
<robot name="r">
  <material name="steel"><color rgba="0.62 0.65 0.69 1"/></material>
  <material name="glass"><color rgba="0.5 0.5 1 0.3"/></material>
  <link name="a">
    <visual>
      <geometry><box size="0.1 0.1 0.1"/></geometry>${visualA}
    </visual>
  </link>
  <link name="empty"/>
  <link name="b"><visual><geometry><mesh filename="meshes/b.stl"/></geometry><material name="steel"/></visual></link>
  <link name="c"><visual><geometry><mesh filename="meshes/c.dae"/></geometry><material name="steel"/></visual></link>
</robot>`

  it.each([
    ['a part with no colour yet', ''],
    ['a part using a shared material', '\n      <material name="steel"/>'],
    ['a part with its own colour', '\n      <material name="a__col"><color rgba="1 0 0 1"/></material>']
  ])('gives the same scene before and after colouring %s', (_name, mat) => {
    const before = doc(mat)
    const after = setLinkColor(before, 'a', '#00ff00')
    expect(after).not.toBe(before)
    expect(withoutLinkColors(after)).toBe(withoutLinkColors(before))
  })
  it('still sees changes that are not colours', () => {
    const before = doc('')
    expect(withoutLinkColors(before.replace('0.1 0.1 0.1', '0.2 0.1 0.1'))).not.toBe(withoutLinkColors(before))
    expect(withoutLinkColors(before.replace('b.stl', 'd.stl'))).not.toBe(withoutLinkColors(before))
  })
  it('reloads for a see-through material, which a repaint would not reproduce', () => {
    const glass = doc('\n      <material name="glass"/>')
    expect(withoutLinkColors(setLinkColor(glass, 'a', '#00ff00'))).not.toBe(withoutLinkColors(glass))
  })
  it('lists the colour of each part that takes one, leaving Collada parts alone', () => {
    expect(linkPaints(doc(''))).toEqual([
      { link: 'a', hex: null },
      { link: 'b', hex: '#9ea6b0' }
    ])
    expect(linkPaints(setLinkColor(doc(''), 'a', '#00ff00'))[0]).toEqual({ link: 'a', hex: '#00ff00' })
  })
})
