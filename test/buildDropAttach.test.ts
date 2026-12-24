import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PartDefinition } from '../src/shared/part'
import { attachPartBody } from '../src/renderer/src/components/robot-part-mesh'
import { readJoint } from '../src/renderer/src/components/robot-assembly'

/** A one-file disk behind the fs bridge `attachPartBody` writes through. */
let disk: Record<string, string>
const part = (name: string): PartDefinition =>
  ({ id: name.toLowerCase(), name, pins: [], dimensions: { width: 20, height: 10 } }) as unknown as PartDefinition

beforeEach(() => {
  disk = {}
  ;(globalThis as unknown as { window: unknown }).window = {
    api: {
      fs: {
        readFile: async (p: string) => {
          if (!(p in disk)) throw new Error('ENOENT')
          return disk[p]
        },
        writeFile: async (p: string, text: string) => {
          disk[p] = text
        }
      },
      robot: { notifyUrdfChanged: () => undefined }
    }
  }
})
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('dropping a part on to another part', () => {
  it('joins it to that part, at the dropped point, fixed until the user says otherwise', async () => {
    const board = await attachPartBody('/p', 'robot.urdf', 'std', part('Board'), null)
    const plate = await attachPartBody('/p', 'robot.urdf', 'std', part('Plate'), [0.05, 0, 0])
    const arm = await attachPartBody('/p', 'robot.urdf', 'std', part('Arm'), [0.01, 0.02, 0.03], plate.link)
    const urdf = disk['/p/robot.urdf']
    expect(readJoint(urdf, board.link!)).toBeNull() // the first part is the base
    expect(readJoint(urdf, plate.link!)?.parent).toBe(board.link)
    const j = readJoint(urdf, arm.link!)
    expect(j?.parent).toBe(plate.link)
    expect(j?.type).toBe('fixed')
    expect(j?.xyz).toEqual([0.01, 0.02, 0.03])
  })

  it('falls back to the base when the named part is not on the robot', async () => {
    const board = await attachPartBody('/p', 'robot.urdf', 'std', part('Board'), null)
    const arm = await attachPartBody('/p', 'robot.urdf', 'std', part('Arm'), [0, 0, 0], 'no_such_link')
    expect(readJoint(disk['/p/robot.urdf'], arm.link!)?.parent).toBe(board.link)
  })
})
