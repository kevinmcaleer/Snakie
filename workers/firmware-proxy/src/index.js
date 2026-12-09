/**
 * SNAKIE'S FIRMWARE RELAY
 * =============================================================================
 *
 * One job: let app.snakie.org download an official firmware build. Neither
 * micropython.org nor downloads.circuitpython.org sends CORS headers, so a web
 * page cannot fetch their `.uf2`/`.bin` files itself, and the web flasher had to
 * ask people to download the file and pick it again.
 *
 *   GET /firmware?url=https://micropython.org/resources/firmware/RPI_PICO-…uf2
 *     → the file, with Access-Control-Allow-Origin for Snakie's own origins.
 *
 * It fetches ONLY from the two official firmware folders (never an arbitrary
 * URL), only answers Snakie's origins, stores nothing and logs nothing. Firmware
 * files never change once published, so Cloudflare's cache keeps them for a day.
 */

const OFFICIAL = [
  /^https:\/\/micropython\.org\/resources\/firmware\/[A-Za-z0-9._-]+\.(uf2|bin|hex|zip|dfu)$/,
  /^https:\/\/downloads\.circuitpython\.org\/bin\/[A-Za-z0-9._/-]+\.(uf2|bin|hex|zip)$/
]
const MAX_BYTES = 16 * 1024 * 1024

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || ''
  const allowed = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!allowed.includes(origin)) return null
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  }
}

const text = (body, status, cors) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain', ...(cors || {}) } })

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env)
    if (request.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors || {} })
    const { pathname, searchParams } = new URL(request.url)
    if (request.method !== 'GET' || pathname !== '/firmware') return text('not found', 404, cors)
    if (!cors) return text('origin not allowed', 403, null)
    const target = searchParams.get('url') || ''
    if (!OFFICIAL.some((re) => re.test(target)) || target.includes('..')) {
      return text('only official firmware builds', 400, cors)
    }
    const upstream = await fetch(target, {
      headers: { 'User-Agent': 'snakie-firmware-relay' },
      cf: { cacheEverything: true, cacheTtl: 86400 }
    })
    if (!upstream.ok) return text(`upstream ${upstream.status}`, upstream.status === 404 ? 404 : 502, cors)
    const size = Number(upstream.headers.get('Content-Length') || 0)
    if (size > MAX_BYTES) return text('too large', 413, cors)
    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400',
        ...(size ? { 'Content-Length': String(size) } : {}),
        ...cors
      }
    })
  }
}
