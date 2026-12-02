import { describe, expect, it, beforeAll } from 'vitest'
import { createRequire } from 'module'
import { SIM_MACHINE_PY } from '../src/shared/sim-machine'
import { PIN_WATCH_PY, PinEventStream, type PinEvent } from '../src/shared/sim-pins'
import { SimOutputPump } from '../src/shared/sim-output-pump'
import { liveLedLevel } from '../src/renderer/src/components/board-led-live'
import { BUILTIN_BOARDS } from '../src/renderer/src/components/board-defs'

type MP = { runPython: (code: string) => unknown }
const require = createRequire(import.meta.url)
const PICO2W = BUILTIN_BOARDS.find((b) => b.id === 'pico2w')!

let mp: MP
let events: PinEvent[] = []

beforeAll(async () => {
  const { loadMicroPython } = await import(
    require.resolve('@micropython/micropython-webassembly-pyscript/micropython.mjs')
  )
  const stream = new PinEventStream()
  const pump = new SimOutputPump((b) => events.push(...stream.push(new TextDecoder().decode(b)).events))
  mp = await loadMicroPython({ stdout: pump.collect, stderr: pump.collect, linebuffer: false })
  mp.runPython(SIM_MACHINE_PY)
  mp.runPython(PIN_WATCH_PY)
}, 30000)

const run = (code: string): PinEvent[] => {
  events = []
  mp.runPython(code)
  return events
}

/**
 * The fade example (PWM on the Pico's LED) all the way from the simulated
 * `machine` module to the brightness the board view draws.
 */
describe('a PWM fade on the simulated LED', () => {
  it('reports each duty_u16 step, and the board view dims to match', () => {
    const got = run(`
from machine import Pin, PWM
led = PWM(Pin("LED"))
led.freq(1000)
for duty in range(0, 65536, 16384):
    led.duty_u16(duty)
`)
    const duties = got.filter((e) => e.kind === 'w').map((e) => e.value)
    expect(duties).toEqual([0, 0, 16384, 32768, 49152])
    const levels = got.map((_, i) => liveLedLevel(got.slice(0, i + 1), PICO2W))
    expect(levels.at(-1)).toBeCloseTo(0.75, 2)
    expect(levels.slice(1)).toEqual([...levels.slice(1)].sort((a, b) => a! - b!))
  })

  it('clamps duty_u16 and scales the 10-bit duty() to the same 0..65535', () => {
    const got = run(`
from machine import Pin, PWM
p = PWM(Pin("LED"))
p.duty_u16(70000)
p.duty(1023)
p.duty(512)
print(p.duty())
`)
    expect(got.filter((e) => e.kind === 'w').map((e) => e.value)).toEqual([0, 65535, 65535, 32800])
  })

  it('still shows plain on/off at full brightness', () => {
    const got = run(`
from machine import Pin
led = Pin("LED", Pin.OUT)
led.on()
`)
    expect(liveLedLevel(got, PICO2W)).toBe(1)
  })
})
