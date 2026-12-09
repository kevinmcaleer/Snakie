/**
 * Let go of the board for a flash, and pick it back up afterwards.
 *
 * A serial port can be open once. When Snakie is connected to the board being
 * flashed, the flasher cannot open the port: on the web, esptool-js failed with
 * "The port is already open" and then waited for ever for a port it never had,
 * leaving the dialog on "Flashing…". Making the user find Disconnect first is a
 * step Snakie can take for them, so it does: release the connection, flash,
 * then reconnect to the same port so the console is back as it was.
 *
 * Only a REAL board is released. The virtual board holds no port, and a
 * connection to a different port (two boards plugged in, flashing the other
 * one) is not in the way.
 */

/** What releasing needs from the app, injectable for tests. */
export interface ReleaseDeps<TPort> {
  /** The port Snakie holds right now (`heldSerialPort`), or null. */
  heldPath: string | null
  /**
   * The port about to be flashed, when it is already known (desktop). Absent
   * on the web, where the held port IS the one to flash: that is what lets the
   * flash skip the port chooser.
   */
  targetPath?: string
  /** The Web Serial port behind a `webserial://N` path (web only). */
  portForPath?: (path: string) => Promise<TPort | null>
  disconnect: () => Promise<void>
  connect: (path: string) => Promise<void>
  sleep?: (ms: number) => Promise<void>
}

export interface Released<TPort> {
  /** The released board's own port, to flash without asking (web), or null. */
  port: TPort | null
  /** The path Snakie let go of, or null when nothing was in the way. */
  path: string | null
  /** Reconnect to it; resolves true once connected, false if it never came back. */
  reconnect: () => Promise<boolean>
}

/** Waits between reconnect tries: the board is resetting into its new firmware. */
export const RECONNECT_WAITS_MS = [1500, 2500, 4000]

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function releaseBoardForFlash<TPort>(
  deps: ReleaseDeps<TPort>
): Promise<Released<TPort>> {
  const held = deps.heldPath
  const inTheWay = !!held && (!deps.targetPath || deps.targetPath === held)
  if (!held || !inTheWay) {
    return { port: null, path: null, reconnect: async () => false }
  }
  // Look the port up BEFORE disconnecting: afterwards Snakie no longer knows
  // which one it was.
  const port = deps.portForPath ? await deps.portForPath(held).catch(() => null) : null
  try {
    await deps.disconnect()
  } catch {
    // Already gone; the port is free either way.
  }
  const sleep = deps.sleep ?? realSleep
  return {
    port,
    path: held,
    reconnect: async () => {
      for (const wait of RECONNECT_WAITS_MS) {
        await sleep(wait)
        try {
          await deps.connect(held)
          return true
        } catch {
          // Still resetting, or re-enumerating under a new port: try again.
        }
      }
      return false
    }
  }
}
