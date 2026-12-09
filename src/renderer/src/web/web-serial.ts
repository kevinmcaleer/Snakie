/**
 * WEB Serial device backend — epic #267, Phase W2 (#465).
 * =============================================================================
 *
 * Talks to a REAL MicroPython board (Pico / ESP / …) plugged into USB, from the
 * browser, over the Web Serial API. It pairs a {@link WebSerialTransport} (the
 * bytes) with the shared {@link RawReplClient} (the raw-REPL protocol) to present
 * the SAME `window.api.device` surface as the sim, so the editor, Run, the device
 * file tree and instruments all work against hardware with no code fork.
 *
 * Web Serial needs a Chromium browser and a user gesture to pick a port
 * (`requestPort`); already-granted ports come back from `getPorts()`. The
 * {@link ./web-device-router} multiplexes this with the sim backend.
 */
import { RawReplClient, type SerialTransport } from '../../../shared/raw-repl'
import {
  RUNTIME_PROBE_PY,
  parseRuntimeProbe,
  runtimeGreeting,
  type RuntimeInfo
} from '../../../shared/dialect'
import { SERIAL_USB_FILTERS, describeUsb } from '../../../shared/serial-filters'
import { WEBSERIAL_PICK_PATH } from '../../../shared/virtual-device'

/** Structural Web Serial types (not in every TS DOM lib). */
interface WebSerialPort {
  open(opts: { baudRate: number }): Promise<void>
  close(): Promise<void>
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  getInfo(): { usbVendorId?: number; usbProductId?: number }
  setSignals?(s: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>
}
interface WebSerial {
  requestPort(opts?: {
    filters?: { usbVendorId?: number; usbProductId?: number }[]
  }): Promise<WebSerialPort>
  getPorts(): Promise<WebSerialPort[]>
}

const navSerial = (): WebSerial | null =>
  (navigator as unknown as { serial?: WebSerial }).serial ?? null

/** True when this browser can talk to USB serial devices (Chromium). */
export const webSerialSupported = (): boolean => navSerial() !== null

/**
 * The granted port behind a `webserial://N` path — the same index
 * {@link createWebSerialBackend}'s `listPorts` and `connect` key by — so the
 * flasher can take over the board Snakie is connected to without asking the
 * user to pick it again. Null when the path is not a Web Serial one.
 */
export async function grantedPortForPath(p: string): Promise<WebSerialPort | null> {
  const serial = navSerial()
  if (!serial || !p.startsWith('webserial://')) return null
  const idx = Number(p.slice('webserial://'.length))
  if (!Number.isInteger(idx) || idx < 0) return null
  return (await serial.getPorts())[idx] ?? null
}

/** The Web Serial byte transport backing a {@link RawReplClient}. */
export class WebSerialTransport implements SerialTransport {
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private dataCb: ((c: Uint8Array) => void) | null = null
  private closeCb: (() => void) | null = null
  private closed = false

  constructor(private readonly port: WebSerialPort) {}

  async open(baudRate = 115200): Promise<void> {
    await this.port.open({ baudRate })
    void this.readLoop()
  }
  private async readLoop(): Promise<void> {
    while (this.port.readable && !this.closed) {
      const reader = this.port.readable.getReader()
      this.reader = reader
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          if (value && value.length) this.dataCb?.(value)
        }
      } catch {
        /* stream broke (unplug) — fall through */
      } finally {
        reader.releaseLock()
      }
    }
    // The loop only ends when we close() OR the device vanished (readable → null,
    // read() rejects). If we didn't close it ourselves, the board was unplugged.
    if (!this.closed) this.closeCb?.()
  }
  onData(cb: (c: Uint8Array) => void): void {
    this.dataCb = cb
  }
  /** Called when the stream ends WITHOUT an explicit close() — i.e. an unplug. */
  onClose(cb: () => void): void {
    this.closeCb = cb
  }
  async write(data: Uint8Array): Promise<void> {
    if (!this.port.writable) throw new Error('Serial port is not writable')
    const writer = this.port.writable.getWriter()
    try {
      await writer.write(data)
    } finally {
      writer.releaseLock()
    }
  }
  async setSignals(s: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void> {
    await this.port.setSignals?.(s)
  }
  async close(): Promise<void> {
    this.closed = true
    try {
      await this.reader?.cancel()
    } catch {
      /* ignore */
    }
    try {
      await this.port.close()
    } catch {
      /* ignore */
    }
  }
}

interface DeviceStatus {
  state: 'disconnected' | 'connecting' | 'connected'
  path: string
  baudRate: number
  /** Which Python the board runs (#752) — absent until the connect probe answers. */
  runtime?: RuntimeInfo
}

/** Path scheme for Web Serial ports in the port dropdown. */
export const WEBSERIAL_PREFIX = 'webserial://'
export const WEBSERIAL_PICK = WEBSERIAL_PICK_PATH

const enc = new TextEncoder()

/**
 * Build the Web Serial device backend. Returns the `window.api.device` method
 * surface (a subset — the {@link ./web-device-router} routes to it when a real
 * board is the active connection).
 */
export function createWebSerialBackend(): Record<string, unknown> {
  const dataSubs = new Set<(chunk: Uint8Array) => void>()
  const statusSubs = new Set<(s: DeviceStatus) => void>()
  let state: DeviceStatus['state'] = 'disconnected'
  let path = ''
  let transport: WebSerialTransport | null = null
  let client: RawReplClient | null = null
  let activePort: WebSerialPort | null = null
  /** What the board said it is (#752) — probed on connect, cleared on disconnect. */
  let runtimeInfo: RuntimeInfo | null = null
  // Synthetic path → granted port, so the dropdown can re-select one.
  const known = new Map<string, WebSerialPort>()

  const emitData = (chunk: Uint8Array): void => dataSubs.forEach((cb) => cb(chunk))
  const setState = (s: DeviceStatus['state'], p = path): void => {
    state = s
    path = p
    // A new connection knows nothing about the board yet, and the previous
    // board's runtime must not leak into it.
    if (s !== 'connected') runtimeInfo = null
    statusSubs.forEach((cb) => cb(snapshot()))
  }
  const snapshot = (): DeviceStatus => {
    const st: DeviceStatus = { state, path, baudRate: 115200 }
    if (runtimeInfo) st.runtime = runtimeInfo
    return st
  }
  const need = (): RawReplClient => {
    if (!client) throw new Error('No board connected')
    return client
  }

  // The board vanished (unplugged, or the stream died) while we were connected:
  // tear down and tell the shell so the console/port dropdown recover gracefully.
  const handleLost = (): void => {
    if (state === 'disconnected') return
    transport = null
    client = null
    activePort = null
    emitData(enc.encode('\r\n[board disconnected — USB unplugged]\r\n'))
    setState('disconnected', '')
  }

  // A granted device being physically removed fires `disconnect` on navigator.serial.
  const serial = navSerial()
  serial &&
    (serial as unknown as EventTarget).addEventListener?.('disconnect', (e: Event) => {
      const gone = (e as unknown as { target?: WebSerialPort }).target
      if (activePort && gone === activePort) handleLost()
    })

  const openPort = async (port: WebSerialPort, p: string): Promise<void> => {
    setState('connecting', p)
    activePort = port
    transport = new WebSerialTransport(port)
    transport.onClose(handleLost) // stream ended without our close() → unplug
    try {
      await transport.open(115200)
    } catch (err) {
      // Port held by another tab, or an OS error: go back to `disconnected` so
      // the Connect control works again, instead of sticking at `connecting` (#509).
      transport = null
      activePort = null
      setState('disconnected', '')
      throw err
    }
    client = new RawReplClient(transport, emitData)
    setState('connected', p)
    // Greet + identify: one probe reads the DIALECT off `sys.implementation` and
    // the version/board off `os.uname()`, then rebuilds the board's own banner —
    // the connect cue the leaked Ctrl-B banner used to provide (#612), and the
    // runtime the rest of the app reads instead of assuming MicroPython (#752).
    // Kept in step with `MicroPythonDevice.greet()`, deliberately. Fire-and-forget
    // so it never delays or fails the connection.
    void client
      .eval(RUNTIME_PROBE_PY)
      .then((out) => {
        const info = parseRuntimeProbe(out)
        if (!info) return
        runtimeInfo = info
        // The `connected` status went out before the probe answered.
        statusSubs.forEach((cb) => cb(snapshot()))
        const line = runtimeGreeting(info)
        if (line) emitData(enc.encode(`\r\n${line}\r\nType "help()" for more information.\r\n>>> `))
      })
      .catch(() => undefined)
  }

  return {
    listPorts: async (): Promise<{ path: string; friendlyName: string }[]> => {
      const serial = navSerial()
      if (!serial) return []
      known.clear()
      const ports = await serial.getPorts()
      return ports.map((port, i) => {
        const p = `${WEBSERIAL_PREFIX}${i}`
        known.set(p, port)
        const { usbVendorId, usbProductId } = port.getInfo()
        return { path: p, friendlyName: describeUsb(usbVendorId, usbProductId) }
      })
    },

    connect: async (p: string): Promise<void> => {
      const serial = navSerial()
      if (!serial) throw new Error('Web Serial needs a Chromium-based browser')
      let port: WebSerialPort | undefined
      if (p === WEBSERIAL_PICK) {
        // MUST run inside the user gesture (the Connect click) — do it first.
        port = await serial.requestPort({ filters: SERIAL_USB_FILTERS })
        // Use the port's index in `getPorts()`, the same order `listPorts` keys
        // by, so re-picking a granted port reuses its path instead of minting a
        // second alias that vanishes on the next refresh (#509).
        const granted = await serial.getPorts()
        const idx = granted.indexOf(port)
        p = `${WEBSERIAL_PREFIX}${idx >= 0 ? idx : granted.length}`
        known.set(p, port)
      } else {
        port = known.get(p) ?? (await serial.getPorts())[Number(p.slice(WEBSERIAL_PREFIX.length))]
      }
      if (!port) throw new Error('That serial port is no longer available')
      await openPort(port, p)
    },

    disconnect: async (): Promise<void> => {
      await transport?.close()
      transport = null
      client = null
      activePort = null
      if (state !== 'disconnected') setState('disconnected', '')
    },

    getStatus: async (): Promise<DeviceStatus> => snapshot(),

    exec: async (code: string) => need().exec(code),
    eval: async (code: string) => need().eval(code),
    sendData: async (data: string) => need().sendData(data),
    runProgram: async (code: string) => need().runProgram(code),
    sendControl: async (target: string, payload?: string) =>
      need().sendControl(target, payload ?? ''),
    interrupt: async () => need().interrupt(),
    softReset: async () => need().softReset(),

    listDir: async (p = '/') => need().listDir(p),
    df: async () => null,
    readFile: async (p: string) => need().readFile(p),
    readFileLine: async (p: string, prefix: string) => need().readFileLine(p, prefix),
    readFileBytes: async (p: string) => need().readFileBytes(p),
    writeFile: async (p: string, contents: string) => need().writeFile(p, contents),
    // `RawReplClient.writeFile` already takes `string | Uint8Array` and is
    // byte-exact either way, so the byte channel is the same call with the
    // decode left out — which is the whole point (#959).
    writeFileBytes: async (p: string, contents: Uint8Array) => need().writeFile(p, contents),
    remove: async (p: string) => need().remove(p),
    mkdir: async (p: string) => need().mkdir(p),
    rename: async (from: string, to: string) => need().rename(from, to),
    stat: async (p: string) => need().stat(p),

    onData: (cb: (chunk: Uint8Array) => void) => {
      dataSubs.add(cb)
      return () => dataSubs.delete(cb)
    },
    onStatus: (cb: (s: DeviceStatus) => void) => {
      statusSubs.add(cb)
      return () => statusSubs.delete(cb)
    }
  }
}
