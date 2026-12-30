import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeSyncPlan, withBoardId } from '../src/renderer/src/components/sync-plan'
import { shelfItems } from '../src/renderer/src/components/build-shelf'
import { installWebBoardMain } from '../src/renderer/src/web/web-board'
import { swapPartBody } from '../src/renderer/src/components/robot-part-mesh'
import {
  addMeshLink,
  blankUrdf,
  linkGeometryKind,
  linkMeshRef,
  readInertial,
  readJoint,
  setInertial
} from '../src/renderer/src/components/robot-assembly'
import type { RobotDefinition, RobotModel } from '../src/shared/robot'
import type { PartDefinition, PartLibraryWithParts } from '../src/shared/part'

vi.mock('../src/renderer/src/components/board-photo', () => ({ basicBoardDae: async () => '<dae/>' }))

/** Changing the microcontroller changes its 3-D body in Build. */
const board = (id: string, name: string, extra: Partial<PartDefinition> = {}): PartDefinition =>
  ({ id, name, description: '', family: 'Microcontroller', mcu: 'RP2350', dimensions: { width: 60, height: 34 }, ...extra }) as PartDefinition

const pico = board('pico2w', 'Raspberry Pi Pico 2 W', { mesh: 'model.stl' })
const mighty = board('mighty-fx', 'Pimoroni Mighty FX')
const uno = board('uno', 'Uno', { mesh: 'uno.stl' })
const libs = [{ id: 'std', name: 'Std', parts: [pico, mighty, uno] }] as PartLibraryWithParts[]
const PICO = 'Raspberry_Pi_Pico_2_W'

/** A Pico as the base with an LED parked beside it. */
function picoRobot(): string {
  let urdf = addMeshLink(blankUrdf('bot'), { meshRel: 'meshes/model.stl', linkBase: pico.name, scale: 0.001 }).urdf
  urdf = addMeshLink(urdf, { meshRel: 'meshes/led.dae', linkBase: 'LED', parent: PICO, at: [0.05, 0, 0] }).urdf
  return setInertial(urdf, PICO, { mass: 0.003, com: [0, 0, 0] })
}
const robot = (id: string, model: Partial<RobotModel> = {}): RobotDefinition => ({
  board: id,
  parts: [],
  connections: [],
  robot: { version: 1, urdf: 'robot.urdf', boardLink: PICO, ...model }
})
const changed = (r: RobotDefinition, urdf = picoRobot()): boolean =>
  computeSyncPlan(r, urdf, libs).some((i) => i.kind === 'board-changed')

describe('spotting a body that shows the old board', () => {
  it('goes by the recorded board', () => {
    expect(changed(robot('mighty-fx', { boardPart: 'pico2w' }))).toBe(true)
    expect(changed(robot('mighty-fx', { boardPart: 'mighty-fx' }))).toBe(false)
  })
  it('goes by the name on a project with no record', () => {
    expect(changed(robot('mighty-fx'))).toBe(true)
    expect(changed(robot('pico2w'))).toBe(false)
  })
  it('leaves a body the user named alone', () => {
    const urdf = picoRobot().split(PICO).join('brain')
    expect(changed(robot('mighty-fx', { boardLink: 'brain' }), urdf)).toBe(false)
  })
  it('a change of board records the old one, so a renamed body is seen too', () => {
    const next = withBoardId(robot('pico2w', { boardLink: 'brain' }), 'mighty-fx')
    expect(next.robot?.boardPart).toBe('pico2w')
    expect(changed(next, picoRobot().split(PICO).join('brain'))).toBe(true)
  })
  it('never overwrites a record: it says what the body shows, not what was picked last', () => {
    expect(withBoardId(robot('uno', { boardPart: 'pico2w' }), 'mighty-fx').robot?.boardPart).toBe('pico2w')
  })
})

describe('the parts shelf after a change of board', () => {
  it("doesn't offer the old board's drawn model as a printed part", () => {
    const items = shelfItems(robot('pico2w'), picoRobot(), libs, ['std-mighty-fx-basic-board.dae', 'leg.stl'])
    expect(items.map((i) => i.id)).toEqual(['board', 'mesh:meshes/leg.stl'])
  })
})

describe('swapPartBody', () => {
  let files: Record<string, string>
  let copy: () => Promise<{ rel?: string; maxDim?: number; error?: string }>
  beforeEach(() => {
    files = { '/p/robot.urdf': picoRobot() }
    copy = async () => ({ rel: 'meshes/uno.stl', maxDim: 68 })
    vi.stubGlobal('window', {
      api: {
        fs: {
          readFile: async (p: string) => files[p],
          writeFile: async (p: string, t: string) => void (files[p] = t),
          mkdir: async () => undefined
        },
        robot: { importPartMesh: () => copy(), notifyUrdfChanged: () => undefined }
      }
    })
  })
  afterEach(() => vi.unstubAllGlobals())
  const urdf = (): string => files['/p/robot.urdf']

  it('shows the new board in place, with everything still joined to it', async () => {
    const led = readJoint(urdf(), 'LED')
    expect(await swapPartBody('/p', 'robot.urdf', 'std', mighty, PICO, false)).toBeUndefined()
    expect(linkMeshRef(urdf(), PICO)).toBe('meshes/std-mighty-fx-basic-board.dae')
    expect(files['/p/meshes/std-mighty-fx-basic-board.dae']).toBe('<dae/>')
    expect(readJoint(urdf(), 'LED')).toEqual(led)
    // The Pico's weight went with the Pico.
    expect(readInertial(urdf(), PICO)).toBeNull()
  })
  it('keeps a mass the user measured', async () => {
    await swapPartBody('/p', 'robot.urdf', 'std', mighty, PICO, true)
    expect(readInertial(urdf(), PICO)?.mass).toBe(0.003)
  })
  it("uses the new board's own model when it has one", async () => {
    await swapPartBody('/p', 'robot.urdf', 'std', uno, PICO, false)
    expect(linkMeshRef(urdf(), PICO)).toBe('meshes/uno.stl')
  })
  it('falls back to a plain block, and says so, rather than keep the old board', async () => {
    copy = async () => ({ error: 'missing' })
    expect(await swapPartBody('/p', 'robot.urdf', 'std', uno, PICO, false)).toContain('uno.stl')
    expect(linkGeometryKind(urdf(), PICO)).toBe('box')
  })
  it('says when the body is gone', async () => {
    await expect(swapPartBody('/p', 'robot.urdf', 'std', mighty, 'nope', false)).rejects.toThrow('nope')
  })
})

describe('the browser version', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('tells open views when a targeted robot.yml write lands', async () => {
    const ok = async (): Promise<{ ok: boolean }> => ({ ok: true })
    const robot = { save: ok, patchModel: ok, patchPartLinks: ok } as Record<string, (...a: unknown[]) => unknown>
    vi.stubGlobal('window', { api: { robot } })
    installWebBoardMain()
    const heard = vi.fn()
    robot.onChanged(heard)
    await robot.patchModel('/p', { boardPart: 'mighty-fx' })
    await robot.patchPartLinks('/p', [])
    expect(heard).toHaveBeenCalledTimes(2)
  })
})
