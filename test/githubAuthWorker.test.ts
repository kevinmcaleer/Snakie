import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../workers/github-auth/src/index.js'

/** The GitHub sign-in Worker (#1441): CORS, input checks, the code swap. */
const ENV = {
  GITHUB_CLIENT_ID: 'cid',
  GITHUB_CLIENT_SECRET: 'secret',
  REDIRECT_URI: 'https://app.snakie.org/auth/callback',
  ALLOWED_ORIGINS: 'https://app.snakie.org'
}
const req = (path: string, init: RequestInit & { origin?: string } = {}): Request =>
  new Request(`https://w.example${path}`, {
    method: 'POST',
    ...init,
    headers: {
      Origin: init.origin ?? 'https://app.snakie.org',
      'Content-Type': 'application/json',
      ...(init.headers ?? {})
    }
  })
const good = { code: 'abc', code_verifier: 'v'.repeat(50), redirect_uri: ENV.REDIRECT_URI }

afterEach(() => vi.unstubAllGlobals())

describe('github-auth worker', () => {
  it('answers the pre-flight only for allowed origins', async () => {
    const ok = await worker.fetch(req('/token', { method: 'OPTIONS' }), ENV)
    expect(ok.status).toBe(204)
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://app.snakie.org')
    const no = await worker.fetch(
      req('/token', { method: 'OPTIONS', origin: 'https://evil.example' }),
      ENV
    )
    expect(no.status).toBe(403)
  })

  it('refuses other origins and the wrong redirect', async () => {
    const other = await worker.fetch(
      req('/token', { body: JSON.stringify(good), origin: 'https://evil.example' }),
      ENV
    )
    expect(other.status).toBe(403)
    const wrong = await worker.fetch(
      req('/token', { body: JSON.stringify({ ...good, redirect_uri: 'https://x' }) }),
      ENV
    )
    expect(wrong.status).toBe(400)
  })

  it('swaps the code with the secret and returns only the token', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ access_token: 'gho_x', scope: 'public_repo', token_type: 'bearer' })
        )
    )
    vi.stubGlobal('fetch', fetchMock)
    const res = await worker.fetch(req('/token', { body: JSON.stringify(good) }), ENV)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      access_token: 'gho_x',
      scope: 'public_repo',
      token_type: 'bearer'
    })
    const sent = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    )
    expect(sent).toMatchObject({ client_id: 'cid', client_secret: 'secret', code: 'abc' })
  })

  it('passes a GitHub refusal on without a token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'bad_verification_code' })))
    )
    const res = await worker.fetch(req('/token', { body: JSON.stringify(good) }), ENV)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('bad_verification_code')
  })

  it('has nothing else to say', async () => {
    expect((await worker.fetch(req('/anything', { body: '{}' }), ENV)).status).toBe(404)
  })
})
