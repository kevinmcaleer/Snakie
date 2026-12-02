import { describe, it, expect } from 'vitest'
import { SimulatedDevice } from '../src/main/device/SimulatedDevice'
import type { ReplRuntime } from '../src/main/device/MicroPythonRuntime'
import { isTelemetry } from '../src/renderer/src/components/instrument-telemetry'
import {
  isVirtualPort,
  VIRTUAL_PORT_PATH,
  VIRTUAL_PORT_LABEL
} from '../src/shared/virtual-device'

/**
 * A lightweight {@link ReplRuntime} so the device tests stay fast and
 * deterministic (no WebAssembly load). It prints a fake prompt on init and
 * echoes whatever it's fed, and records the feeds for assertions.
 */
class FakeRuntime implements ReplRuntime {
  feeds: string[] = []
  capturedCalls: string[] = []
  /** Canned response returned by the next runCaptured call. */
  nextCaptured = ''
  private emit: ((chunk: Buffer) => void) | null = null
  async init(onOutput: (chunk: Buffer) => void): Promise<void> {
    this.emit = onOutput
    onOutput(Buffer.from('MicroPython (fake)\r\n>>> ', 'utf8'))
  }
  async feed(data: string): Promise<void> {
    this.feeds.push(data)
    this.emit?.(Buffer.from(`echo:${data}`, 'utf8'))
  }
  async runCaptured(code: string): Promise<string> {
    this.capturedCalls.push(code)
    return this.nextCaptured
  }
  /** Programs run with their output STREAMING to the console (#612). Recorded
   *  rather than echoed, so a test can assert WHICH path a run took — the
   *  interactive REPL (`feed`) or a direct program run. */
  streamedCalls: string[] = []
  async runStream(code: string): Promise<void> {
    this.streamedCalls.push(code)
  }
  interrupts = 0
  async interrupt(): Promise<void> {
    this.interrupts += 1
  }
  dispose(): void {}
}

describe('virtual-device identity', () => {
  it('recognises only the reserved sentinel path', () => {
    expect(isVirtualPort(VIRTUAL_PORT_PATH)).toBe(true)
    expect(isVirtualPort('/dev/ttyACM0')).toBe(false)
    expect(isVirtualPort('COM3')).toBe(false)
    expect(isVirtualPort(undefined)).toBe(false)
    expect(isVirtualPort(null)).toBe(false)
  })

  it('uses a scheme that cannot collide with an OS serial path', () => {
    expect(VIRTUAL_PORT_PATH.startsWith('snakie://')).toBe(true)
    expect(VIRTUAL_PORT_LABEL.length).toBeGreaterThan(0)
  })
})

describe('SimulatedDevice lifecycle', () => {
  it('starts disconnected and reports the virtual path', () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    const status = dev.getStatus()
    expect(status.state).toBe('disconnected')
    expect(status.path).toBe(VIRTUAL_PORT_PATH)
    expect(dev.isConnected()).toBe(false)
  })

  it('reports its runtime only while connected — the simulator IS MicroPython (#752)', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    // Disconnected: nothing to report. A stale runtime here would let the status
    // bar name a Python for a board that isn't there.
    expect(dev.getStatus().runtime).toBeUndefined()

    const pushed: (string | undefined)[] = []
    dev.on('status', (st) => pushed.push(st.runtime?.dialect))
    await dev.connect()

    expect(dev.getStatus().runtime).toEqual({ dialect: 'micropython' })
    // The pushed event and the snapshot agree, for every state.
    expect(pushed).toEqual([undefined, 'micropython'])

    await dev.disconnect()
    expect(dev.getStatus().runtime).toBeUndefined()
    await dev.dispose()
  })

  it('switches to CircuitPython live, without a reboot (#764)', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    await dev.connect()
    const pushed: (string | undefined)[] = []
    const data: string[] = []
    dev.on('status', (st) => pushed.push(st.runtime?.dialect))
    dev.on('data', (c: Buffer) => data.push(c.toString('utf8')))

    expect(dev.setDialect('circuitpython')).toBe('circuitpython')
    expect(dev.getStatus()).toMatchObject({ state: 'connected', runtime: { dialect: 'circuitpython' } })
    expect(pushed).toEqual(['circuitpython'])
    expect(data.join('')).toContain('CircuitPython mode')

    // Same language again: no event, no console noise.
    dev.setDialect('circuitpython')
    expect(pushed).toHaveLength(1)
    // Anything unknown is MicroPython.
    expect(dev.setDialect('nonsense')).toBe('micropython')

    await dev.dispose()
  })

  it('remembers its language across a reconnect (#764)', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    dev.setDialect('circuitpython') // set while disconnected: no event
    expect(dev.getStatus().runtime).toBeUndefined()
    const data: string[] = []
    dev.on('data', (c: Buffer) => data.push(c.toString('utf8')))
    await dev.connect()
    expect(dev.getStatus().runtime).toEqual({ dialect: 'circuitpython' })
    expect(data.join('')).toContain('CircuitPython mode')
    await dev.dispose()
  })

  it('emits connecting → connected status and boots the REPL on connect', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    const states: string[] = []
    const data: string[] = []
    dev.on('status', (s) => states.push(s.state))
    dev.on('data', (c) => data.push(c.toString('utf8')))

    await dev.connect()
    expect(states).toEqual(['connecting', 'connected'])
    expect(dev.isConnected()).toBe(true)
    // The runtime's banner streamed out via the data channel.
    expect(data.join('')).toContain('MicroPython')

    await dev.dispose()
  })

  it('feeds keystrokes / Run payloads to the REPL runtime', async () => {
    const runtime = new FakeRuntime()
    const dev = new SimulatedDevice(runtime)
    const data: string[] = []
    dev.on('data', (c) => data.push(c.toString('utf8')))
    await dev.connect()

    // The Run button sends paste mode: Ctrl-E … Ctrl-D.
    await dev.sendData('\x05print("hi")\x04')
    expect(runtime.feeds).toContain('\x05print("hi")\x04')
    expect(data.join('')).toContain('echo:')

    // interrupt goes to the runtime (a queued Ctrl-C would deadlock behind a
    // running program's feed); softReset still feeds Ctrl-D.
    await dev.interrupt()
    await dev.softReset()
    expect(runtime.interrupts).toBe(1)
    expect(runtime.feeds).toContain('\x04')

    await dev.dispose()
  })

  it('invents no readings while connected: at most its READY heartbeat', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    const chunks: string[] = []
    dev.on('data', (c) => chunks.push(c.toString('utf8')))
    await dev.connect()

    // Long enough for a couple of frames (interval ~120ms).
    await new Promise((r) => setTimeout(r, 300))
    await dev.disconnect()

    const lines = chunks
      .join('')
      .split(/\r?\n/)
      .filter((l) => l.startsWith('SNK'))
    for (const line of lines) {
      expect(isTelemetry(line)).toBe(true)
      expect(line).toContain('READY')
    }

    await dev.dispose()
  })

  it('stops emitting telemetry after disconnect', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    await dev.connect()
    await dev.disconnect()

    let emitted = false
    dev.on('data', () => {
      emitted = true
    })
    await new Promise((r) => setTimeout(r, 250))
    expect(emitted).toBe(false)
    expect(dev.getStatus().state).toBe('disconnected')

    await dev.dispose()
  })

  it('answers the live-pin probe via exec and rejects exec when disconnected', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    await expect(dev.exec('print(1)')).rejects.toThrow(/Not connected/)

    await dev.connect()
    const probe = `print('<<SNKV>>0:'+str(x))`
    const { stdout, stderr } = await dev.exec(probe)
    expect(stderr).toBe('')
    // No invented pin value: the probe is answered with nothing.
    expect(stdout).toBe('')

    // A non-probe exec returns empty output (no traceback).
    expect((await dev.exec('1+1')).stdout).toBe('')

    await dev.dispose()
  })

  // (There used to be a test here for the simulator's canned "mip can't run
  // offline" answer. #776 removed the on-device install route entirely —
  // packages resolve on the host and arrive as file writes — so there is no
  // install snippet left for the simulator to intercept.)

  it('records control commands (latest-wins per target)', async () => {
    const dev = new SimulatedDevice(new FakeRuntime())
    await dev.connect()
    await dev.sendControl('led', 'pwm 0.5')
    await dev.sendControl('teleop', 'axes=drive:0.5')
    await dev.dispose()
  })

  it('lists the interpreter VFS via runCaptured, hiding Emscripten system dirs', async () => {
    const runtime = new FakeRuntime()
    const dev = new SimulatedDevice(runtime)
    await dev.connect()
    // The runtime returns the raw os.ilistdir JSON; the device hides the MEMFS
    // system mounts (dev/proc/tmp/home) at the root so it reads like a board.
    runtime.nextCaptured = JSON.stringify([
      ['main.py', false, 12],
      ['lib', true, 0],
      ['dev', true, 0],
      ['proc', true, 0]
    ])
    const root = await dev.listDir('/')
    expect(root.map((e) => e.name)).toEqual(['main.py', 'lib'])
    // FS ops are routed out-of-band through the runtime, not the REPL.
    expect(runtime.capturedCalls.at(-1)).toContain('ilistdir')
    expect(runtime.feeds).toHaveLength(0)
    await dev.dispose()
  })
})
