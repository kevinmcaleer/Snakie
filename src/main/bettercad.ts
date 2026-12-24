import { ipcMain, shell } from 'electron'
import { randomBytes } from 'crypto'
import { createServer, type Server } from 'http'
import {
  BC_FAILED,
  BC_NOT_KEPT,
  BC_READY,
  BC_RECEIVED,
  BC_ROBOT,
  bettercadReceiveUrl,
  type BcResult
} from '../shared/bettercad-send'

/**
 * SEND TO BETTERCAD on the desktop. BetterCAD runs in the system browser (where
 * the person's models and sign-in are), and an app can't hand a tab a file. So
 * Snakie serves one page on a loopback address for as long as the send takes;
 * its button opens BetterCAD and passes the robot across (shared/bettercad-send).
 *
 * The page needs a press because browsers only let a click open another tab. It
 * sits behind an address nobody else on the computer can guess, answers only to
 * its own host name, and closes once BetterCAD has the robot.
 */
const WAIT_MS = 10 * 60_000

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function sendPage(name: string, nonce: string): string {
  const target = bettercadReceiveUrl()
  const js = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Send to BetterCAD · Snakie</title>
<style nonce="${nonce}">
body{font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;padding:0 16px;color:#1c2230;background:#f7f7f4}
main{text-align:center;max-width:46ch}h1{font-size:22px}
button{font:600 16px system-ui,sans-serif;min-height:44px;padding:0 24px;border:0;border-radius:8px;color:#fff;background:#2f7d4f;cursor:pointer}
</style></head><body><main><h1 id="title">${escapeHtml(name)} is ready</h1>
<p id="line" role="status">Snakie packed your robot. Open it in BetterCAD to design around its parts.</p>
<button id="go" type="button">Open in BetterCAD</button></main>
<script nonce="${nonce}">
(function () {
  var url = ${js(target)}, origin = new URL(url).origin, popup = null
  var go = document.getElementById('go')
  var robot = fetch('robot.zip').then(function (r) { if (!r.ok) throw new Error(); return r.arrayBuffer() })
  robot.catch(function () {})
  function say(title, line) {
    document.getElementById('title').textContent = title
    document.getElementById('line').textContent = line
  }
  go.addEventListener('click', function () {
    popup = window.open(url, '_blank')
    if (!popup) say('Your browser stopped the new tab', 'Allow pop-ups for this page, then press the button again.')
  })
  window.addEventListener('message', function (e) {
    if (e.origin !== origin || e.source !== popup || !e.data) return
    if (e.data.type === ${js(BC_READY)}) {
      robot.then(
        function (zip) { popup.postMessage({ type: ${js(BC_ROBOT)}, name: ${js(name)}, zip: zip }, origin) },
        function () { say('Snakie stopped waiting', 'Go back to Snakie and choose Send to BetterCAD again.') }
      )
    } else if (e.data.type === ${js(BC_RECEIVED)}) {
      go.hidden = true
      say('Your robot is in BetterCAD', 'You can close this tab.')
      fetch('done', { method: 'POST' }).catch(function () {})
    } else if (e.data.type === ${js(BC_FAILED)}) {
      say('BetterCAD couldn’t keep the robot', 'In Snakie, choose Save the robot file, then open it in BetterCAD.')
      fetch('failed', { method: 'POST' }).catch(function () {})
    }
  })
})()
</script></body></html>`
}

let current: { stop: (result: BcResult) => void } | null = null

/** Serve the robot once and open its page. Resolves when BetterCAD has it. */
export async function sendToBettercad(
  { name, zip }: { name: string; zip: Uint8Array },
  open: (url: string) => Promise<void> = (url) => shell.openExternal(url),
  waitMs = WAIT_MS
): Promise<BcResult> {
  current?.stop({ ok: false, error: 'You sent it again, so this one stopped.' })
  const base = `/${randomBytes(18).toString('base64url')}/`
  return new Promise<BcResult>((resolve) => {
    let host = ''
    const server: Server = createServer((req, res) => {
      const path = (req.url ?? '').startsWith(base) ? (req.url ?? '').slice(base.length) : null
      if (path === null || req.headers.host !== host) {
        res.writeHead(404).end()
        return
      }
      const common = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
      if (req.method === 'GET' && path === '') {
        const nonce = randomBytes(16).toString('base64')
        res.writeHead(200, {
          ...common,
          'Content-Type': 'text/html; charset=utf-8',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': `default-src 'none'; connect-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'none'`
        })
        res.end(sendPage(name, nonce))
      } else if (req.method === 'GET' && path === 'robot.zip') {
        res.writeHead(200, { ...common, 'Content-Type': 'application/zip' })
        res.end(Buffer.from(zip))
      } else if (req.method === 'POST' && (path === 'done' || path === 'failed')) {
        res.writeHead(204, common).end()
        stop(path === 'done' ? { ok: true } : { ok: false, error: BC_NOT_KEPT })
      } else res.writeHead(404).end()
    })
    const mine = { stop: (result: BcResult): void => stop(result) }
    const timer = setTimeout(
      () => stop({ ok: false, error: 'Nothing was sent: the page in your browser wasn’t used. Send it again when you’re ready.' }),
      waitMs
    )
    function stop(result: BcResult): void {
      clearTimeout(timer)
      server.close()
      if (current === mine) current = null
      resolve(result)
    }
    current = mine
    server.on('error', () => stop({ ok: false, error: 'Snakie couldn’t open a page for your browser. Save the robot file instead.' }))
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') return
      host = `127.0.0.1:${addr.port}`
      open(`http://${host}${base}`).catch(() =>
        stop({ ok: false, error: 'Snakie couldn’t open your browser. Save the robot file instead.' })
      )
    })
  })
}

export function registerBettercadIpc(): void {
  ipcMain.handle('bettercad:send', (_e, payload: { name?: unknown; zip?: unknown }): Promise<BcResult> => {
    if (!(payload?.zip instanceof Uint8Array)) return Promise.resolve({ ok: false, error: 'There was no robot to send.' })
    return sendToBettercad({ name: String(payload.name ?? 'My robot').slice(0, 200), zip: payload.zip })
  })
}
