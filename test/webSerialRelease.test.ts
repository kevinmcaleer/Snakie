import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createWebSerialBackend,
  heldPortForPath,
  webSerialPathForPort
} from '../src/renderer/src/web/web-serial'

/**
 * A port with Web Serial's own rules: it opens once, and `close()` rejects while
 * either stream is locked. `stuck` is a board that never reads what it's sent.
 */
class FakePort {
  readable: ReadableStream<Uint8Array> | null = null
  writable: WritableStream<Uint8Array> | null = null
  constructor(
    private stuck: boolean,
    private pid = 0x1001
  ) {}
  getInfo(): { usbVendorId: number; usbProductId: number } {
    return { usbVendorId: 0x303a, usbProductId: this.pid }
  }
  async open(): Promise<void> {
    if (this.readable) throw new Error('The port is already open.')
    const stuck = this.stuck
    this.readable = new ReadableStream()
    this.writable = new WritableStream({
      write: (_chunk, c) =>
        stuck
          ? new Promise((_, reject) =>
              c.signal.addEventListener('abort', () => reject(new Error('aborted')))
            )
          : undefined
    })
  }
  async close(): Promise<void> {
    if (this.readable?.locked || this.writable?.locked) throw new TypeError('stream is locked')
    this.readable = this.writable = null
  }
}

const usePorts = (...ports: FakePort[]): void => {
  vi.stubGlobal('navigator', { serial: { getPorts: async () => ports } })
}
type Fn = (...a: unknown[]) => Promise<unknown>

afterEach(() => vi.unstubAllGlobals())

describe('letting go of a Web Serial board', () => {
  for (const stuck of [false, true]) {
    it(`frees the port when the board is ${stuck ? 'not answering' : 'fine'}`, async () => {
      const port = new FakePort(stuck)
      usePorts(port)
      const api = createWebSerialBackend() as Record<string, Fn>
      await api.connect('webserial://0')
      await new Promise((r) => setTimeout(r, 20)) // the connect probe is writing
      if (stuck) expect(port.writable?.locked).toBe(true)
      expect(heldPortForPath('webserial://0')).toBe(port)

      await api.disconnect()

      expect(heldPortForPath('webserial://0')).toBeNull()
      await expect(port.open()).resolves.toBeUndefined()
    })
  }
})

describe('webSerialPathForPort', () => {
  it('follows the same port when its place in the list moved', async () => {
    const board = new FakePort(false)
    usePorts(new FakePort(false), board)
    expect(await webSerialPathForPort(board as never)).toBe('webserial://1')
  })
  it('finds a native USB board that came back as a new port', async () => {
    usePorts(new FakePort(false, 5), new FakePort(false))
    expect(await webSerialPathForPort(new FakePort(false) as never)).toBe('webserial://1')
  })
  it('does not guess between two identical boards', async () => {
    usePorts(new FakePort(false), new FakePort(false))
    expect(await webSerialPathForPort(new FakePort(false) as never)).toBeNull()
  })
})
