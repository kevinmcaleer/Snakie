import { ipcMain, type WebContents } from 'electron'
import { delScratch } from '../../shared/device-scratch'
import { isVirtualPort, VIRTUAL_PORT_PATH, VIRTUAL_PORT_LABEL } from '../../shared/virtual-device'
import { MicroPythonDevice } from './MicroPythonDevice'
import { SimulatedDevice } from './SimulatedDevice'
import { instrumentWindowWebContents } from '../instrumentWindows'
import { consoleWindowWebContents } from '../consoleWindow'
import { boardWindowWebContents } from '../board'
import { broadcastToTargets } from './broadcast'
import { annotatePortsWithDrives, findCircuitPyDrives } from './circuitpy'
import type { ConnectOptions, DeviceStatus, IpcResult, PortInfo, SnakieDevice } from './types'

/**
 * IPC channel names for the device layer. Renderer-facing channels are prefixed
 * `device:` for the push events the renderer subscribes to.
 */
export const DEVICE_CHANNELS = {
  data: 'device:data',
  status: 'device:status',
  /** The simulator's live pin states (#1362) — only the simulator sends these. */
  pin: 'device:pin'
} as const

/**
 * The device layer routes between two backends (issue #135):
 *  - {@link MicroPythonDevice} — a real board over serial,
 *  - {@link SimulatedDevice}   — the offline/virtual board.
 *
 * Both implement {@link SnakieDevice} and emit the same `data` / `status`
 * events. `active` is whichever the user last connected to (default: the real
 * device, so a fresh launch behaves exactly as before). `device:connect` picks
 * the backend from the selected port and disconnects the other first, so the two
 * never run at once.
 */
let real: MicroPythonDevice | null = null
let sim: SimulatedDevice | null = null
let active: SnakieDevice | null = null

function getReal(): MicroPythonDevice {
  if (!real) real = new MicroPythonDevice()
  return real
}

function getSim(): SimulatedDevice {
  if (!sim) sim = new SimulatedDevice()
  return sim
}

/** The currently-targeted backend (defaults to the real serial device). */
function getActive(): SnakieDevice {
  if (!active) active = getReal()
  return active
}

/**
 * Wrap an async operation so any thrown error crosses IPC as a plain,
 * serializable {@link IpcResult} rather than relying on Electron's lossy error
 * propagation.
 */
async function wrap<T>(fn: () => Promise<T>): Promise<IpcResult<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Register all `device:*` IPC handlers and begin forwarding device events to
 * the given renderer. Call once from the main process after the window exists.
 *
 * @param getWebContents resolver for the target renderer (so we don't capture a
 *   destroyed window after reloads).
 */
export function registerDeviceIpc(getWebContents: () => WebContents | undefined): void {
  const realDev = getReal()
  const simDev = getSim()

  // Forward raw output and status from BOTH backends; only the connected one
  // ever emits, so there is no cross-talk between real and simulated devices.
  // Detached instrument windows (#205) also receive the stream so a floated
  // scope/plotter/robotics panel stays live in its own OS window.
  const broadcast = (channel: string, payload: unknown): void => {
    // Every window that mirrors the live device stream: the main editor, any
    // detached instrument windows (#205), the popped-out console, and the Board
    // View (so its Driver Install banner / useDeviceStatus track a board that
    // (dis)connects AFTER the window opened). broadcastToTargets guards each
    // send against a window closing mid-broadcast (#226).
    broadcastToTargets(
      [
        getWebContents(),
        ...instrumentWindowWebContents(),
        ...consoleWindowWebContents(),
        ...boardWindowWebContents()
      ],
      channel,
      payload
    )
  }
  const forward = (dev: SnakieDevice): void => {
    // Send as a Uint8Array; it survives structured clone across IPC.
    dev.on('data', (chunk) => broadcast(DEVICE_CHANNELS.data, new Uint8Array(chunk)))
    dev.on('status', (status: DeviceStatus) => broadcast(DEVICE_CHANNELS.status, status))
  }
  forward(realDev)
  forward(simDev)
  simDev.on('pin', (event) => broadcast(DEVICE_CHANNELS.pin, event))

  // Real serial ports, plus the built-in simulated device so users can work
  // offline (#135). The virtual port is appended so real hardware lists first.
  ipcMain.handle('device:listPorts', () =>
    wrap(async () => {
      const ports = await MicroPythonDevice.listPorts()
      const virtual: PortInfo = { path: VIRTUAL_PORT_PATH, friendlyName: VIRTUAL_PORT_LABEL }
      // Name the CircuitPython boards among them from their mounted CIRCUITPY
      // drives (#753), so the picker can say what a board is before you connect
      // to it. Enrichment only — a failure here leaves the list as it was.
      return [...(await annotatePortsWithDrives(ports)), virtual]
    })
  )

  // Every mounted CircuitPython filesystem, scanned fresh on each call (#753).
  // Uncached on purpose: a CIRCUITPY drive ejects on soft reboot and returns a
  // moment later, so a remembered mount path is a path that may not exist.
  ipcMain.handle('device:circuitpyDrives', () => wrap(() => findCircuitPyDrives()))

  ipcMain.handle('device:connect', (_e, path: string, opts?: ConnectOptions) =>
    wrap(async () => {
      if (isVirtualPort(path)) {
        // Switch to the simulated board, disconnecting any real one first.
        if (realDev.isConnected()) await realDev.disconnect()
        active = simDev
        await simDev.connect()
      } else {
        // Switch to the real board, stopping the simulator first.
        if (simDev.isConnected()) await simDev.disconnect()
        active = realDev
        await realDev.connect(path, opts ?? {})
      }
    })
  )

  ipcMain.handle('device:disconnect', () => wrap(() => getActive().disconnect()))

  // The simulated board's heap (#901). Addressed to the SIMULATOR, not to
  // `getActive()` — the console's cog sets it whether or not the sim is the
  // backend in use, and the value has to be in place before the next boot.
  ipcMain.handle('device:setSimMemory', (_e, bytes: number) =>
    wrap(async () => {
      simDev.setMemory(bytes)
      return simDev.getMemory()
    })
  )
  ipcMain.handle('device:getSimMemory', () => wrap(async () => simDev.getMemory()))
  // The simulator's language (#764) — also addressed to the simulator itself.
  ipcMain.handle('device:setSimDialect', (_e, dialect: string) =>
    wrap(async () => simDev.setDialect(dialect))
  )
  ipcMain.handle('device:getSimDialect', () => wrap(async () => simDev.getDialect()))

  ipcMain.handle('device:getStatus', () => wrap(async () => getActive().getStatus()))

  ipcMain.handle('device:exec', (_e, code: string) => wrap(() => getActive().exec(code)))

  ipcMain.handle('device:eval', (_e, code: string) => wrap(() => getActive().eval(code)))

  ipcMain.handle('device:sendData', (_e, data: string) => wrap(() => getActive().sendData(data)))
  ipcMain.handle('device:runProgram', (_e, code: string) => wrap(() => getActive().runProgram(code)))

  // IDE→board control line (issue #115): `SNKCMD <target> <payload>\n`.
  ipcMain.handle('device:sendControl', (_e, target: string, payload?: string) =>
    wrap(() => getActive().sendControl(target, payload ?? ''))
  )

  ipcMain.handle('device:interrupt', () => wrap(() => getActive().interrupt()))

  ipcMain.handle('device:softReset', () => wrap(() => getActive().softReset()))

  // Filesystem helpers.
  ipcMain.handle('device:listDir', (_e, path?: string) => wrap(() => getActive().listDir(path ?? '/')))

  // Flash usage (#211): `os.statvfs('/')` → total/free/used BYTES for the device
  // files panel's disk gauge. Runs a tiny snippet over the raw REPL; a board that
  // can't stat (or a non-numeric reply) yields `null` so the gauge just hides.
  ipcMain.handle('device:df', () =>
    wrap<{ total: number; free: number; used: number } | null>(async () => {
      // A CircuitPython board whose files live on a mounted drive (#754) is
      // measured on the host instead — see `MicroPythonDevice.driveUsage`.
      const dev = getActive()
      if (dev === realDev) {
        const fromDrive = await realDev.driveUsage()
        if (fromDrive) return fromDrive
      }
      const code = [
        'import os',
        'try:',
        '    _snk_s = os.statvfs("/")',
        '    print("SNKDF", _snk_s[0] * _snk_s[2], _snk_s[0] * _snk_s[3])',
        'except Exception:',
        '    print("SNKDF -1 -1")',
        // The gauge polls, so this tuple was permanently resident on the board
        // and shown in the Inspect panel as one of the user's variables (#798).
        delScratch('_snk_s')
      ].join('\n')
      const { stdout } = await getActive().exec(code)
      const m = /SNKDF\s+(-?\d+)\s+(-?\d+)/.exec(stdout ?? '')
      if (!m) return null
      const total = Number(m[1])
      const free = Number(m[2])
      if (!Number.isFinite(total) || total <= 0) return null
      const clampedFree = Math.max(0, Math.min(free, total))
      return { total, free: clampedFree, used: total - clampedFree }
    })
  )

  ipcMain.handle('device:readFile', (_e, path: string) => wrap(() => getActive().readFile(path)))
  ipcMain.handle('device:readFileLine', (_e, path: string, prefix: string) =>
    wrap(() => getActive().readFileLine(path, prefix))
  )

  // The read counterpart of `device:writeFileBytes` below, for the same reason
  // in reverse (#875): the `.mpy` viewer needs the file's actual bytes, and
  // `readFile` above has already decoded them as UTF-8 by the time it returns —
  // which for bytecode is a lossy, irreversible mangling.
  ipcMain.handle('device:readFileBytes', (_e, path: string) =>
    wrap(() => getActive().readFileBytes(path))
  )

  ipcMain.handle('device:writeFile', (_e, path: string, contents: string) =>
    wrap(() => getActive().writeFile(path, contents))
  )

  // The same write, for a file that is NOT text (#758). Adafruit's CircuitPython
  // bundle ships `.mpy` bytecode, and both device write paths already take bytes
  // — the drive writes a Buffer, the raw REPL hex-encodes its chunks precisely
  // so arbitrary bytes survive. What could not carry them was this boundary:
  // sending a `.mpy` down the string channel would mangle it in the UTF-8
  // round-trip and leave a file that imports as garbage. A separate channel
  // rather than a union, so nothing can pass bytes where text is meant, or the
  // reverse, by accident.
  ipcMain.handle('device:writeFileBytes', (_e, path: string, contents: Uint8Array) =>
    wrap(() => getActive().writeFile(path, Buffer.from(contents)))
  )

  ipcMain.handle('device:remove', (_e, path: string) => wrap(() => getActive().remove(path)))

  ipcMain.handle('device:mkdir', (_e, path: string) => wrap(() => getActive().mkdir(path)))

  ipcMain.handle('device:rename', (_e, from: string, to: string) =>
    wrap(() => getActive().rename(from, to))
  )

  ipcMain.handle('device:stat', (_e, path: string) => wrap(() => getActive().stat(path)))
}

/** Dispose both device backends (call on app quit). */
export async function disposeDevice(): Promise<void> {
  if (real) {
    await real.dispose()
    real = null
  }
  if (sim) {
    await sim.dispose()
    sim = null
  }
  active = null
}
