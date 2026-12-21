/**
 * SNAKIE'S GITHUB SIGN-IN HELPER (Snakie#1441)
 * =============================================================================
 *
 * One job: swap the one-time code GitHub hands back after "Sign in with GitHub"
 * for an access token. A web page can't do that itself, because the swap needs
 * the OAuth app's client secret, and a secret in a web page is not a secret.
 *
 *   POST /token   { code, code_verifier, redirect_uri }  →  { access_token, scope }
 *   POST /revoke  { access_token }                       →  204 (signing out)
 *   GET  /archive?repo=owner/name&ref=main               →  the repo as one .zip
 *
 * /archive is for "Open from GitHub" on app.snakie.org (Snakie#1612): GitHub's
 * own zip downloads (codeload.github.com) aren't rate limited like the API is
 * (60 calls an hour per network without sign-in), but they don't let web pages
 * read them, so this passes the zip through with CORS. Public repos only: no
 * token is ever sent to GitHub from here.
 *
 * Nothing is stored and nothing is logged: no console.log anywhere in this
 * file, on purpose. Only the origins in ALLOWED_ORIGINS may call it, and only
 * with the redirect URI the app was registered with.
 *
 * Settings (wrangler.toml [vars] and `wrangler secret put`):
 *   GITHUB_CLIENT_ID      the OAuth app's client ID (public)
 *   GITHUB_CLIENT_SECRET  the OAuth app's client secret (a secret)
 *   REDIRECT_URI          https://app.snakie.org/auth/callback
 *   ALLOWED_ORIGINS       comma-separated, e.g. https://app.snakie.org
 */

const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const MAX_FIELD = 512
const MAX_ZIP_BYTES = 40 * 1024 * 1024
const NAME_RE = /^[A-Za-z0-9_.-]{1,100}$/
const REF_RE = /^[A-Za-z0-9_./-]{1,200}$/

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || ''
  const allowed = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!allowed.includes(origin)) return null
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  }
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(cors || {}) }
  })
}

const isField = (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_FIELD

async function token(body, env, cors) {
  const { code, code_verifier: verifier, redirect_uri: redirectUri } = body
  if (!isField(code) || !isField(verifier) || redirectUri !== env.REDIRECT_URI) {
    return json({ error: 'bad_request' }, 400, cors)
  }
  const res = await fetch(GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'snakie-github-auth' },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri
    })
  })
  const data = await res.json().catch(() => ({}))
  if (!data.access_token) {
    return json({ error: data.error || 'exchange_failed', error_description: data.error_description || '' }, 400, cors)
  }
  return json({ access_token: data.access_token, scope: data.scope || '', token_type: data.token_type || 'bearer' }, 200, cors)
}

async function revoke(body, env, cors) {
  if (!isField(body.access_token)) return json({ error: 'bad_request' }, 400, cors)
  const basic = btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)
  await fetch(`https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/token`, {
    method: 'DELETE',
    headers: {
      Authorization: `Basic ${basic}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'snakie-github-auth'
    },
    body: JSON.stringify({ access_token: body.access_token })
  }).catch(() => undefined)
  return new Response(null, { status: 204, headers: cors })
}

async function archive(url, cors) {
  const repo = url.searchParams.get('repo') || ''
  const ref = url.searchParams.get('ref') || 'HEAD'
  const [owner, name, extra] = repo.split('/')
  const okName = (v) => NAME_RE.test(v || '') && !/^\.+$/.test(v)
  if (extra !== undefined || !okName(owner) || !okName(name) || !REF_RE.test(ref) || ref.includes('..')) {
    return json({ error: 'bad_request' }, 400, cors)
  }
  const res = await fetch(`https://codeload.github.com/${owner}/${name}/zip/${ref}`, {
    headers: { 'User-Agent': 'snakie-github-auth' },
    cf: { cacheTtl: 60, cacheEverything: true }
  })
  // Pass GitHub's 403 (no such repo, or private) and 404 (no such branch) through.
  if (!res.ok) {
    const status = res.status === 404 || res.status === 403 ? res.status : 502
    return json({ error: 'github_' + res.status }, status, cors)
  }
  if (Number(res.headers.get('Content-Length') || 0) > MAX_ZIP_BYTES) return json({ error: 'too_big' }, 413, cors)
  return new Response(res.body, {
    status: 200,
    headers: { 'Content-Type': 'application/zip', 'Cache-Control': 'public, max-age=60', ...cors }
  })
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env)
    if (request.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors || {} })
    const url = new URL(request.url)
    const { pathname } = url
    if (request.method === 'GET' && pathname === '/archive') {
      if (!cors) return json({ error: 'origin_not_allowed' }, 403, null)
      return archive(url, cors)
    }
    if (request.method !== 'POST' || (pathname !== '/token' && pathname !== '/revoke')) {
      return json({ error: 'not_found' }, 404, cors)
    }
    if (!cors) return json({ error: 'origin_not_allowed' }, 403, null)
    let body
    try {
      body = await request.json()
    } catch {
      return json({ error: 'bad_request' }, 400, cors)
    }
    if (!body || typeof body !== 'object') return json({ error: 'bad_request' }, 400, cors)
    return pathname === '/token' ? token(body, env, cors) : revoke(body, env, cors)
  }
}
