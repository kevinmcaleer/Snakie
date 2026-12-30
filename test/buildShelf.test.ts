import { describe, expect, it } from 'vitest'
import type { PartLibraryWithParts } from '../src/shared/part'
import type { RobotDefinition } from '../src/shared/robot'
import { hornUnder, nextShelfStop, shelfItems, shelfRestAt, shelfSummary, takeOffPlan, type ShelfItem } from '../src/renderer/src/components/build-shelf'
import { resolvePartLink } from '../src/renderer/src/components/sync-plan'
import { basicBoardFile } from '../src/shared/basic-model'
import { addMeshLink, blankUrdf, removeLink, setJoint } from '../src/renderer/src/components/robot-assembly'

const libs = [
  {
    id: 'std',
    name: 'Standard',
    parts: [
      { id: 'pico', name: 'Pico 2 W', pins: [] },
      {
        id: 'sg90',
        name: 'SG90 Micro Servo',
        tags: ['servo'],
        pins: [],
        horn: { xyz: [6.1, 3.5, 6.1], axis: [0, 1, 0], range: [-90, 90] }
      }
    ]
  }
] as unknown as PartLibraryWithParts[]

const robot = {
  name: 'Walker',
  board: 'pico',
  parts: [
    { id: 'servo1', lib: 'std', part: 'sg90', label: 'Left hip' },
    { id: 'servo2', lib: 'std', part: 'sg90', label: 'Right hip' },
    { id: 'mystery', lib: 'gone', part: 'nope' }
  ],
  connections: []
} as unknown as RobotDefinition

describe('parts shelf', () => {
  it('lists the board first, then every part, all waiting when there is no robot yet', () => {
    const items = shelfItems(robot, null, libs)
    expect(items.map((i) => i.id)).toEqual(['board', 'servo1', 'servo2', 'mystery'])
    expect(items.map((i) => i.label)).toEqual(['Pico 2 W', 'Left hip', 'Right hip', 'nope'])
    expect(items.every((i) => !i.placed)).toBe(true)
    expect(shelfSummary(items)).toBe('0 of 4 on the robot')
  })

  it('keeps a part with no library entry on the shelf, without a shape', () => {
    const mystery = shelfItems(robot, null, libs).find((i) => i.id === 'mystery')
    expect(mystery?.def).toBeUndefined()
    expect(mystery?.placed).toBe(false)
  })

  it('ticks a part once its body is on the robot', () => {
    let urdf = blankUrdf('walker')
    urdf = addMeshLink(urdf, { meshRel: 'meshes/pico.stl', linkBase: 'Pico 2 W', scale: 1 }).urdf
    const hip = addMeshLink(urdf, { meshRel: 'meshes/sg90.stl', linkBase: 'Left hip', scale: 1 })
    const placedRobot = {
      ...robot,
      parts: robot.parts.map((p) => (p.id === 'servo1' ? { ...p, urdfLink: hip.link } : p))
    } as RobotDefinition
    const items = shelfItems(placedRobot, hip.urdf, libs)
    expect(items.filter((i) => i.placed).map((i) => i.id)).toEqual(['board', 'servo1'])
    expect(shelfSummary(items)).toBe('2 of 4 on the robot')
  })

  it('re-finds a body named for the part label when its record is lost', () => {
    const links = new Set(['Pico_2_W', 'Left_hip'])
    const found = resolvePartLink(links, new Set(['Pico_2_W']), libs[0].parts![1], robot.parts[0])
    expect(found.link).toBe('Left_hip')
  })

  it('lists the 3-D files in meshes/ as printed parts, but not a library part\'s own model', () => {
    let urdf = blankUrdf('walker')
    urdf = addMeshLink(urdf, { meshRel: 'meshes/pico.stl', linkBase: 'Pico 2 W', scale: 1 }).urdf
    const leg = addMeshLink(urdf, { meshRel: 'meshes/left_leg.stl', linkBase: 'left leg', scale: 1 })
    const items = shelfItems(robot, leg.urdf, libs, ['pico.stl', 'left_leg.stl', 'foot-v2.STL', 'notes.txt'])
    const printed = items.filter((i) => i.kind === 'printed')
    expect(printed.map((i) => [i.label, i.placed])).toEqual([
      ['left leg', true],
      ['foot v2', false]
    ])
    expect(printed[0].link).toBe(leg.link)
  })

  it('leaves spare copies of a part\'s own model off the shelf', () => {
    // The project's parts keep their models as model.stl; copies no body uses
    // (model-1.stl, MODEL-2.STL) are not printed parts. A file of the user's is.
    const withModels = libs.map((l) => ({
      ...l,
      parts: l.parts!.map((p) => ({ ...p, mesh: p.id === 'sg90' ? 'model.stl' : '3d/pico.stl' }))
    }))
    const items = shelfItems(robot, blankUrdf('walker'), withModels, [
      'model.stl',
      'model-1.stl',
      'MODEL-2.STL',
      'pico.stl',
      'pico-duck.stl',
      'model-leg.stl'
    ])
    expect(items.filter((i) => i.kind === 'printed').map((i) => i.label)).toEqual([
      'pico duck',
      'model leg'
    ])
    // One the user placed themselves stays, whatever it is called.
    const placed = addMeshLink(blankUrdf('walker'), { meshRel: 'meshes/model-1.stl', linkBase: 'my model', scale: 1 })
    const again = shelfItems(robot, placed.urdf, withModels, ['model.stl', 'model-1.stl'])
    expect(again.filter((i) => i.kind === 'printed').map((i) => [i.label, i.placed])).toEqual([
      ['model 1', true]
    ])
  })

  it('leaves the model of a part taken out of the project off the shelf too', () => {
    // The Modulino was removed in Electronics; its model copies stay in meshes/.
    const withGone = [
      ...libs,
      { ...libs[0], id: 'other', parts: [{ ...libs[0].parts![0], id: 'modulino', mesh: 'modulino.stl' }] }
    ]
    const items = shelfItems(robot, blankUrdf('walker'), withGone, [
      'modulino.stl',
      'modulino-1.stl',
      'pico-duck.stl'
    ])
    expect(items.filter((i) => i.kind === 'printed').map((i) => i.label)).toEqual(['pico duck'])
  })

  it('drops the card of a removed part whose 3-D board Snakie drew', () => {
    const file = basicBoardFile('snakie-standard', 'grove-red-led')
    const led = addMeshLink(blankUrdf('walker'), { meshRel: `meshes/${file}`, linkBase: 'Grove Red LED', scale: 1 })
    const printed = (urdf: string): string[] =>
      shelfItems({ ...robot, parts: [] } as RobotDefinition, urdf, libs, [file, 'pico-duck.stl'])
        .filter((i) => i.kind === 'printed')
        .map((i) => i.id)
    // Still on the robot: it keeps a card, so it can be taken off from the shelf.
    expect(printed(led.urdf)).toContain(`mesh:meshes/${file}`)
    // Taken off: the drawn file left in meshes/ is not a printed part.
    expect(printed(removeLink(led.urdf, led.link))).toEqual(['mesh:meshes/pico-duck.stl'])
  })

  it('rests the shelf sheet folded, on one row, or where it was let go', () => {
    expect(shelfRestAt(30, 120, 400)).toEqual({ open: false, tall: null })
    expect(shelfRestAt(100, 120, 400)).toEqual({ open: true, tall: null })
    expect(shelfRestAt(140, 120, 400)).toEqual({ open: true, tall: null })
    expect(shelfRestAt(260.4, 120, 400)).toEqual({ open: true, tall: 260 })
    expect(shelfRestAt(900, 120, 400)).toEqual({ open: true, tall: 400 })
    // No room above one row: it never goes tall.
    expect(shelfRestAt(300, 120, 120)).toEqual({ open: true, tall: null })
  })

  it('steps the shelf sheet from its grip: folded, one row, tall, folded', () => {
    const folded = { open: false, tall: null }
    const row = nextShelfStop(folded, 120, 400)
    expect(row).toEqual({ open: true, tall: null })
    const tall = nextShelfStop(row, 120, 400)
    expect(tall).toEqual({ open: true, tall: 400 })
    expect(nextShelfStop(tall, 120, 400)).toEqual(folded)
    expect(nextShelfStop(row, 120, 130)).toEqual(folded)
  })

  it('plans what comes off the robot: every body of a printed part, never the base alone', () => {
    let urdf = blankUrdf('walker')
    urdf = addMeshLink(urdf, { meshRel: 'meshes/pico.stl', linkBase: 'Pico 2 W', scale: 1 }).urdf
    // The same printed part placed three times by mistake.
    for (let i = 0; i < 3; i++) urdf = addMeshLink(urdf, { meshRel: 'meshes/leg.stl', linkBase: 'leg', scale: 1 }).urdf
    urdf = addMeshLink(urdf, { meshRel: 'meshes/arm.stl', linkBase: 'arm', scale: 1 }).urdf
    const printed = (file: string, link?: string): ShelfItem => ({
      kind: 'printed', id: `mesh:meshes/${file}`, label: file, libraryId: '', def: undefined,
      meshRel: `meshes/${file}`, link, placed: !!link
    })
    expect(takeOffPlan(urdf, [printed('leg.stl', 'leg')])).toEqual({
      links: ['leg', 'leg_2', 'leg_3'],
      keptBase: null
    })
    // The base stays while anything else would remain...
    const base = printed('pico.stl', 'Pico_2_W')
    expect(takeOffPlan(urdf, [base, printed('arm.stl', 'arm')])).toEqual({ links: ['arm'], keptBase: 'Pico_2_W' })
    // ...and goes when everything goes.
    const all = takeOffPlan(urdf, [base, printed('leg.stl', 'leg'), printed('arm.stl', 'arm')])
    expect(all.keptBase).toBeNull()
    expect(all.links).toContain('Pico_2_W')
    // A part with no body has nothing to take off.
    expect(takeOffPlan(urdf, [printed('spare.stl')])).toEqual({ links: [], keptBase: null })
  })

  it('offers a servo\'s shaft to a dropped part until something turns on it', () => {
    let urdf = blankUrdf('walker')
    urdf = addMeshLink(urdf, { meshRel: 'meshes/pico.stl', linkBase: 'Pico 2 W', scale: 1 }).urdf
    const hip = addMeshLink(urdf, { meshRel: 'meshes/sg90.stl', linkBase: 'Left hip', scale: 1 })
    const withHip = {
      ...robot,
      parts: robot.parts.map((p) => (p.id === 'servo1' ? { ...p, urdfLink: hip.link } : p))
    } as RobotDefinition
    const items = shelfItems(withHip, hip.urdf, libs)
    expect(hornUnder(items, hip.urdf, hip.link)?.id).toBe('servo1')
    expect(hornUnder(items, hip.urdf, 'Pico_2_W')).toBeNull() // the board has no shaft
    // A leg already hinged on the shaft: the next drop is a plain join.
    const leg = addMeshLink(hip.urdf, { meshRel: 'meshes/leg.stl', linkBase: 'leg', scale: 1, parent: hip.link })
    const hinged = setJoint(leg.urdf, leg.link, { type: 'revolute', axis: [0, 1, 0], lower: -1, upper: 1 })
    expect(hornUnder(shelfItems(withHip, hinged, libs), hinged, hip.link)).toBeNull()
  })
})
