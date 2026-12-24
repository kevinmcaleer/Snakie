import { describe, expect, it } from 'vitest'
import type { PartDefinition } from '../src/shared/part'
import type { RobotPart } from '../src/shared/robot'
import { jointToServo, servoToJoint } from '../src/shared/krf'
import { robotFromYaml, robotToYaml } from '../src/shared/robot-yaml'
import {
  bindableServos,
  bindServoJoint,
  busPin,
  busPinId,
  busServoIds,
  gpioServoAngles,
  isBusServoPart,
  isServoPart,
  poseServoAngles,
  servoPinFor,
  servoPinLabel
} from '../src/renderer/src/components/servo-bind'
import { servoToJointNative } from '../src/renderer/src/components/robot-pose'

const def = (id: string, tags: string[]): PartDefinition =>
  ({ id, name: id, family: 'Motor', tags }) as unknown as PartDefinition
const DEFS: Record<string, PartDefinition> = {
  sg90: def('sg90', ['servo', 'pwm']),
  sts: def('sts3215-bus-servo', ['servo', 'bus', 'sts3215']),
  adapter: def('waveshare-bus-servo-adapter', ['servo', 'bus', 'driver', 'uart'])
}
const part = (id: string, kind: string, extra: Partial<RobotPart> = {}): RobotPart => ({
  id,
  lib: 'snakie-standard',
  part: kind,
  ...extra
})
const resolve = (p: RobotPart): PartDefinition | undefined => DEFS[p.part]

describe('telling bus servos apart', () => {
  it('a bus servo is a servo, and a bus servo', () => {
    expect(isServoPart(DEFS.sts)).toBe(true)
    expect(isBusServoPart(DEFS.sts)).toBe(true)
  })

  it('a hobby servo is not a bus servo', () => {
    expect(isServoPart(DEFS.sg90)).toBe(true)
    expect(isBusServoPart(DEFS.sg90)).toBe(false)
  })

  it('the adapter the bus plugs in to is not a servo at all', () => {
    expect(isServoPart(DEFS.adapter)).toBe(false)
    expect(isBusServoPart(DEFS.adapter)).toBe(false)
  })
})

describe('bus servo IDs', () => {
  it('number the servos 1, 2, 3 in the order placed', () => {
    const ids = busServoIds([part('a', 'sts'), part('s', 'sg90'), part('b', 'sts')], resolve)
    expect([...ids]).toEqual([
      ['a', 1],
      ['b', 2]
    ])
  })

  it('keep an ID that was set, and number the rest around it', () => {
    const ids = busServoIds(
      [part('a', 'sts'), part('b', 'sts', { busId: 1 }), part('c', 'sts', { busId: 7 }), part('d', 'sts')],
      resolve
    )
    expect(Object.fromEntries(ids)).toEqual({ a: 2, b: 1, c: 7, d: 3 })
  })

  it('write the key the driver reports', () => {
    expect(busPin(3)).toBe('bus3')
    expect(busPinId('bus3')).toBe(3)
    expect(busPinId('16')).toBeNull()
    expect(busPinId('GP16')).toBeNull()
    expect(servoPinLabel('bus3')).toBe('ID 3')
    expect(servoPinLabel('GP16')).toBe('GP16')
    expect(servoPinLabel('16')).toBe('GP16')
  })

  it('survive a save and a load of robot.yml', () => {
    const text = robotToYaml({
      parts: [part('a', 'sts', { busId: 5 }), part('b', 'sts')],
      connections: []
    })
    const back = robotFromYaml(text)
    expect(back.parts.map((p) => p.busId)).toEqual([5, undefined])
  })
})

describe('connecting a bus servo to a joint', () => {
  const parts = [part('hip', 'sts'), part('knee', 'sts'), part('tail', 'sg90'), part('adp', 'adapter')]
  const wires = [{ from: 'tail.Signal#0', to: 'board.GP16#3' }] as never[]

  it('lists a bus servo ready to connect with no wire to the board', () => {
    expect(bindableServos(parts, wires, resolve)).toEqual([
      { id: 'hip', label: 'sts3215-bus-servo', pin: 'bus1', busId: 1 },
      { id: 'knee', label: 'sts3215-bus-servo', pin: 'bus2', busId: 2 },
      { id: 'tail', label: 'sg90', pin: '16' }
    ])
    expect(servoPinFor('knee', parts, wires, resolve)).toBe('bus2')
    expect(servoPinFor('tail', parts, wires, resolve)).toBe('16')
  })

  it('maps its full turn on to the joint, centre to centre', () => {
    const [b] = bindServoJoint([], 'bus2', 'knee_joint', { min: -180, max: 180 })
    expect(b).toMatchObject({ pin: 'bus2', servoMin: 0, servoMax: 360, jointMin: -180, jointMax: 180 })
    expect(servoToJoint(b, 180)).toBe(0)
    expect(servoToJoint(b, 270)).toBe(90)
    expect(jointToServo(b, 90)).toBe(270)
    expect(jointToServo(b, 180)).toBe(360)
  })

  it('still gives a hobby servo its half turn', () => {
    const [b] = bindServoJoint([], '16', 'tail_joint', { min: -90, max: 90 })
    expect(b).toMatchObject({ servoMin: 0, servoMax: 180 })
    expect(jointToServo(b, 90)).toBe(180)
  })

  it("moves the joint when the driver reports the servo's move", () => {
    const map = bindServoJoint([], 'bus2', 'knee_joint', { min: -180, max: 180 })
    const meta = [{ name: 'knee_joint', type: 'revolute' }] as never[]
    const res = servoToJointNative(map, meta, 'bus2', 270)
    expect(res?.joint).toBe('knee_joint')
    expect(res?.native).toBeCloseTo(Math.PI / 2, 5)
  })

  it('poses the model by ID, and leaves bus servos out of what the board is sent', () => {
    let map = bindServoJoint([], 'bus2', 'knee_joint', { min: -180, max: 180 })
    map = bindServoJoint(map, '16', 'tail_joint', { min: -90, max: 90 })
    const byPin = poseServoAngles(map, { knee_joint: 90, tail_joint: 0 })
    expect(byPin).toEqual({ bus2: 270, '16': 90 })
    expect(gpioServoAngles(byPin)).toEqual({ '16': 90 })
  })
})
