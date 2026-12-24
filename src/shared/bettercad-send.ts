/**
 * SEND TO BETTERCAD: how a robot gets from Snakie into BetterCAD's editor.
 * =============================================================================
 *
 * BetterCAD's editor is cut off from the page that opens it (its geometry engine
 * needs an isolated page), so Snakie opens a small landing page there instead,
 * {@link bettercadReceiveUrl}. The two talk with `postMessage`:
 *
 *   BetterCAD → `bettercad:ready`     the landing page is listening
 *   Snakie    → `snakie:robot`        the robot, a .zip as bytes
 *   BetterCAD → `bettercad:received`  kept in this browser; the editor opens next
 *   BetterCAD → `bettercad:failed`    the browser wouldn't keep it
 *
 * Nothing goes to a server, and nobody signs in. The web app does this itself.
 * The desktop app can't talk to a tab in the system browser, so it serves a page
 * on this computer that does it instead (`main/bettercad.ts`).
 */
import { BETTERCAD_URL } from './links'

export const BC_READY = 'bettercad:ready'
export const BC_ROBOT = 'snakie:robot'
export const BC_RECEIVED = 'bettercad:received'
export const BC_FAILED = 'bettercad:failed'

export type BcResult = { ok: true } | { ok: false; error: string }

/** `window.api.bettercad`: desktop only. Resolves once BetterCAD has the robot. */
export interface BettercadApi {
  send(payload: { name: string; zip: Uint8Array }): Promise<BcResult>
}

export function bettercadReceiveUrl(): string {
  return `${BETTERCAD_URL}/api/receive`
}

export const BC_NO_ANSWER =
  'BetterCAD didn’t answer. Send it again, or save the robot file and open it in BetterCAD.'
export const BC_NOT_KEPT =
  'Your browser wouldn’t keep the robot. Save the robot file and open it in BetterCAD.'

/**
 * Hand a robot to the landing page in `popup` (opened by the caller, in the click
 * itself, so the browser allows it). `robot` may still be packing: the landing
 * page waits. Resolves when BetterCAD has it, or with what to do instead.
 */
export function handToBettercad(
  popup: Window,
  name: string,
  robot: Promise<Uint8Array>,
  host: Window = window,
  timeoutMs = 45_000
): Promise<BcResult> {
  const origin = new URL(BETTERCAD_URL).origin
  return new Promise((resolve) => {
    const finish = (result: BcResult): void => {
      clearTimeout(timer)
      host.removeEventListener('message', onMessage)
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, error: BC_NO_ANSWER }), timeoutMs)
    const onMessage = (e: MessageEvent): void => {
      if (e.origin !== origin || e.source !== popup) return
      const type = (e.data as { type?: unknown } | null)?.type
      if (type === BC_RECEIVED) finish({ ok: true })
      else if (type === BC_FAILED) finish({ ok: false, error: BC_NOT_KEPT })
      else if (type === BC_READY) {
        robot.then(
          (bytes) => {
            // A copy: posting it as a transfer would empty the caller's, which
            // "Save the robot file" still needs.
            const zip = bytes.slice().buffer
            popup.postMessage({ type: BC_ROBOT, name, zip }, origin, [zip])
          },
          (err: unknown) => finish({ ok: false, error: err instanceof Error ? err.message : String(err) })
        )
      }
    }
    host.addEventListener('message', onMessage)
  })
}
