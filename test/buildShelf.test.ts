import { describe, expect, it } from 'vitest'
import type { PartLibraryWithParts } from '../src/shared/part'
import type { RobotDefinition } from '../src/shared/robot'
import { shelfItems, shelfSummary } from '../src/renderer/src/components/build-shelf'
import { resolvePartLink } from '../src/renderer/src/components/sync-plan'
import { addMeshLink, blankUrdf } from '../src/renderer/src/components/robot-assembly'

const libs = [
  {
    id: 'std',
    name: 'Standard',
    parts: [
      { id: 'pico', name: 'Pico 2 W', pins: [] },
      { id: 'sg90', name: 'SG90 Micro Servo', pins: [] }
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
})
