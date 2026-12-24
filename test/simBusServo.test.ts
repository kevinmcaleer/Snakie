import { describe, expect, it, beforeAll } from 'vitest'
import { createRequire } from 'module'
import { readFileSync } from 'fs'
import { join } from 'path'
import { SIM_MACHINE_PY } from '../src/shared/sim-machine'
import { parseTelemetry } from '../src/renderer/src/components/instrument-telemetry'

/**
 * The bundled bus-servo driver, run for real on the virtual board: the
 * simulated UART has virtual STS servos on it, so a program that moves bus
 * servos runs to the end and says where each one went.
 */
type MP = { runPython: (code: string) => unknown }
const require = createRequire(import.meta.url)
const DRIVER = readFileSync(
  join(__dirname, '../examples/parts/snakie-standard/sts3215-bus-servo/sts_servo.py'),
  'utf8'
)

let mp: MP
let out = ''

beforeAll(async () => {
  const { loadMicroPython } = await import(
    require.resolve('@micropython/micropython-webassembly-pyscript/micropython.mjs')
  )
  const collect = (b: Uint8Array): void => {
    out += new TextDecoder().decode(b)
  }
  mp = await loadMicroPython({ stdout: collect, stderr: collect, linebuffer: false })
  mp.runPython(SIM_MACHINE_PY)
  mp.runPython(DRIVER)
}, 30000)

const run = (code: string): string[] => {
  out = ''
  mp.runPython(code)
  return out.split(/\r?\n/).filter(Boolean)
}

describe('bus servos on the virtual board', () => {
  it('answer a ping, move, and read back where they were sent', () => {
    const lines = run(`
bus = ServoBus(0, tx=0, rx=1)
hip = STS3215(bus, 3)
print(hip.ping(), hip.position())
hip.move_to(1024)
print(hip.position(), hip.angle(), hip.moving(), hip.voltage())
`)
    expect(lines[0]).toBe('True 2048')
    expect(lines[1]).toBe('SNK SERVO bus3 90')
    expect(lines[2].startsWith('1024 90.0 False')).toBe(true)
  })

  it('report every servo of a group move', () => {
    const lines = run(`
bus = ServoBus(0, tx=0, rx=1)
bus.sync_move({1: 2048, 2: 3072})
print(STS3215(bus, 2).position())
`)
    // A MicroPython dict has no fixed order, so neither do the two reports.
    expect(lines.slice(0, 2).sort()).toEqual(['SNK SERVO bus1 180', 'SNK SERVO bus2 270'])
    expect(lines[2]).toBe('3072')
  })

  it('only the virtual servos answer: IDs 1 to 32', () => {
    const lines = run(`
bus = ServoBus(0, tx=0, rx=1)
print(bus.ping(32), bus.ping(33), bus.find_one())
`)
    expect(lines).toEqual(['True False 1'])
  })

  it('reports moves in the words the Build view reads', () => {
    expect(parseTelemetry('SNK SERVO bus3 90')).toEqual({ kind: 'servo', pin: 'bus3', angle: 90 })
  })
})
