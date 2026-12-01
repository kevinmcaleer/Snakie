import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Connection lifecycle on the web (#509, #510): a failed open must not leave the
 * status stuck at `connecting`, and two connects during one simulator boot must
 * share it instead of starting a second worker.
 */

const spawned: { resolve: () => void; disposed: boolean }[] = []
vi.mock('../src/renderer/src/web/worker-runtime', () => ({
  WorkerMicroPythonRuntime: class {
    disposed = false
    init(): Promise<void> {
      return new Promise((resolve) => {
        spawned.push(
          Object.defineProperty({ resolve: () => resolve() }, 'disposed', {
            get: () => this.disposed
          }) as {
            resolve: () => void
            disposed: boolean
          }
        )
      })
    }
    dispose(): void {
      this.disposed = true
    }
    runCaptured = async (): Promise<string> => ''
    feed = async (): Promise<void> => {}
  }
}))

afterEach(() => {
  spawned.length = 0
  vi.unstubAllGlobals()
})

describe('simulator connect (#510)', () => {
  it('two connects during one boot start one simulator', async () => {
    const { createWebDeviceApi } = await import('../src/renderer/src/web/web-device')
    const dev = createWebDeviceApi() as Record<string, (...a: unknown[]) => Promise<unknown>>
    const a = dev.connect()
    const b = dev.connect()
    await Promise.resolve()
    expect(spawned).toHaveLength(1)
    spawned[0].resolve()
    await Promise.all([a, b])
    expect(((await dev.getStatus()) as { state: string }).state).toBe('connected')
    expect(spawned).toHaveLength(1)
    await dev.disconnect()
  })
})

describe('Web Serial connect (#509)', () => {
  it('a port that will not open goes back to disconnected', async () => {
    const port = {
      open: vi.fn(async () => {
        throw new Error('Failed to open serial port')
      }),
      getInfo: () => ({ usbVendorId: 0x2e8a, usbProductId: 0x0005 }),
      readable: null
    }
    vi.stubGlobal('navigator', {
      serial: {
        getPorts: async () => [port],
        requestPort: async () => port,
        addEventListener: () => undefined
      }
    })
    const { createWebSerialBackend, WEBSERIAL_PICK } =
      await import('../src/renderer/src/web/web-serial')
    const be = createWebSerialBackend() as Record<string, (...a: unknown[]) => Promise<unknown>>
    await expect(be.connect(WEBSERIAL_PICK)).rejects.toThrow(/open/)
    expect(((await be.getStatus()) as { state: string }).state).toBe('disconnected')
  })

  it('picking a port that is already granted reuses its place in the list', async () => {
    const a = { getInfo: () => ({ usbVendorId: 0x2e8a, usbProductId: 0x0005 }) }
    const b = { getInfo: () => ({ usbVendorId: 0x2e8a, usbProductId: 0x0005 }) }
    const opened: unknown[] = []
    const withOpen = (p: object) =>
      Object.assign(p, {
        open: async () => {
          opened.push(p)
          throw new Error('stop here')
        },
        readable: null
      })
    vi.stubGlobal('navigator', {
      serial: {
        getPorts: async () => [withOpen(a), withOpen(b)],
        requestPort: async () => b,
        addEventListener: () => undefined
      }
    })
    const { createWebSerialBackend, WEBSERIAL_PICK, WEBSERIAL_PREFIX } =
      await import('../src/renderer/src/web/web-serial')
    const be = createWebSerialBackend() as Record<string, (...a: unknown[]) => Promise<unknown>>
    await be.listPorts()
    const states: { state: string; path: string }[] = []
    ;(be.onStatus as unknown as (cb: (s: { state: string; path: string }) => void) => void)((s) =>
      states.push(s)
    )
    await be.connect(WEBSERIAL_PICK).catch(() => undefined)
    // The connecting status names b's existing path (index 1), not a new alias (index 2).
    expect(states[0]).toMatchObject({ state: 'connecting', path: `${WEBSERIAL_PREFIX}1` })
  })
})
