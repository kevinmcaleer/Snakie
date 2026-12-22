/** One sign-in for kevsrobots and GitHub: the key comes from the kevsrobots account. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GithubSession, type GhStatus, type GhTokenStore } from '../src/shared/github-account'
import {
  KevsrobotsClient,
  authorizeUrl,
  type KrGithub,
  type KrResult,
  type KrTokens
} from '../src/shared/kevsrobots-account'
import { githubStep } from '../src/renderer/src/lib/github-sign-in'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const jwt = (gid: number): string => `h.${btoa(JSON.stringify({ gid }))}.s`

function client(answer: (path: string, init?: RequestInit) => { status?: number; body?: unknown }) {
  const store = {
    tokens: { accessToken: jwt(1), refreshToken: 'r', expiresAt: NOW + 24 * HOUR, scope: '' } as KrTokens | null,
    load: async () => store.tokens,
    save: async (t: KrTokens | null) => {
      store.tokens = t
    }
  }
  const calls: { path: string; body: string }[] = []
  const clock = { now: NOW }
  const kr = new KevsrobotsClient(
    store,
    async (url, init) => {
      const path = new URL(url).pathname
      calls.push({ path, body: String(init?.body ?? '') })
      const { status = 200, body = {} } = answer(path, init)
      return new Response(JSON.stringify(body), { status })
    },
    () => clock.now
  )
  return { kr, store, calls, clock }
}

describe('asking kevsrobots to sign in', () => {
  const base = { redirectUri: 'x', challenge: 'c', state: 's' }
  it('asks for GitHub only when kevsrobots can connect it', () => {
    const q = (o: object): URLSearchParams => new URL(authorizeUrl({ ...base, ...o })).searchParams
    expect(q({ connectGithub: true }).get('connect_github')).toBeNull()
    expect(q({ connectGithub: true }).get('scope')).not.toContain('github')
    expect(q({ github: true }).get('scope')).toBe('profile projects:read projects:write github')
    expect(q({ github: true }).get('connect_github')).toBeNull()
    expect(q({ github: true, connectGithub: true }).get('connect_github')).toBe('1')
  })
})

describe('GitHub as kevsrobots sees it', () => {
  it('says who is connected', async () => {
    const { kr } = client((p) =>
      p === '/github/available' ? { body: { available: true } } : { body: { username: 'sam', name: 'Sam', github: 'sam-makes' } }
    )
    expect(await kr.githubState()).toEqual({ available: true, signedIn: true, username: 'sam', login: 'sam-makes' })
  })

  it('counts an older kevsrobots as no, and asks again only after a minute', async () => {
    const { kr, calls, clock } = client(() => ({ status: 404, body: { detail: 'Not Found' } }))
    expect(await kr.githubState()).toEqual({ available: false, signedIn: false })
    await kr.githubAvailable()
    expect(calls).toHaveLength(1)
    clock.now += 61_000
    await kr.githubAvailable()
    expect(calls).toHaveLength(2)
  })

  it('keeps the key in memory until its last half hour', async () => {
    let n = 0
    const { kr, calls, clock } = client(() => ({ body: { access_token: `k${++n}`, expires_in: 8 * 3600 } }))
    expect(await kr.githubToken()).toEqual({ ok: true, value: 'k1' })
    clock.now += 7 * HOUR
    expect(await kr.githubToken()).toEqual({ ok: true, value: 'k1' })
    clock.now += HOUR / 2 + 1
    expect(await kr.githubToken()).toEqual({ ok: true, value: 'k2' })
    expect(await kr.githubToken(true)).toEqual({ ok: true, value: 'k3' })
    expect(calls.map((c) => c.body)).toEqual(['', '', 'rejected=true'])
  })

  it('never gives one person’s key to another, or to nobody', async () => {
    let n = 0
    const { kr, store } = client(() => ({ body: { access_token: `k${++n}`, expires_in: 8 * 3600 } }))
    await kr.githubToken()
    store.tokens = { ...store.tokens!, accessToken: jwt(2) } // signed in as someone else in another tab
    expect(await kr.githubToken()).toEqual({ ok: true, value: 'k2' })
    await kr.signOut()
    expect(await kr.githubToken()).toMatchObject({ ok: false, signedOut: true })
  })

  it('tells not connected from not reachable', async () => {
    for (const status of [403, 404])
      expect(await client(() => ({ status })).kr.githubToken()).toMatchObject({ ok: false, signedOut: true })
    const busy = await client(() => ({ status: 503, body: { detail: "Couldn't reach GitHub." } })).kr.githubToken()
    expect(busy).toMatchObject({ ok: false, error: "Couldn't reach GitHub." })
    expect(busy).not.toHaveProperty('signedOut')
  })
})

describe('GithubSession with a kevsrobots account', () => {
  function session(opts: { local?: string | null; kr?: KrGithub; keys?: KrResult<string>[]; good?: string[] }) {
    let local = opts.local ?? null
    const store: GhTokenStore = {
      load: async () => local,
      save: async (t) => {
        local = t
      }
    }
    const used: (string | null)[] = []
    const asked: boolean[] = []
    const keys = [...(opts.keys ?? [])]
    const revoked: string[] = []
    const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
      const key = ((init?.headers ?? {}) as Record<string, string>).Authorization?.replace('Bearer ', '') ?? null
      used.push(key)
      if (key && !(opts.good ?? []).includes(key)) return new Response('{"message":"Bad credentials"}', { status: 401 })
      if (url.endsWith('/user')) return new Response('{"login":"local-me"}')
      return new Response('[]')
    }
    const s = new GithubSession(store, fetchFn, true, async (t) => void revoked.push(t), {
      githubState: async () => opts.kr ?? { available: true, signedIn: false },
      githubToken: async (rejected = false) => {
        asked.push(rejected)
        return keys.shift() ?? { ok: false, error: 'Connect GitHub first.', signedOut: true }
      }
    })
    return { s, used, asked, revoked, local: () => local }
  }
  const connected: KrGithub = { available: true, signedIn: true, username: 'sam', login: 'sam-makes' }

  it('is signed in through kevsrobots when this device isn’t', async () => {
    expect(await session({ kr: connected }).s.status()).toMatchObject({
      signedIn: true,
      via: 'kevsrobots',
      user: { login: 'sam-makes' }
    })
    expect(await session({}).s.status()).toMatchObject({ signedIn: false, kr: { available: true } })
  })

  it('uses this device’s own sign-in first', async () => {
    const t = session({ local: 'L', good: ['L'], kr: connected })
    expect(await t.s.status()).toMatchObject({ via: 'github', user: { login: 'local-me' } })
    await t.s.partSends('board')
    expect(t.asked).toEqual([])
  })

  it('asks for a new key once when GitHub turns one down', async () => {
    const t = session({ keys: [{ ok: true, value: 'old' }, { ok: true, value: 'new' }], good: ['new'] })
    expect(await t.s.partSends('board')).toMatchObject({ ok: true })
    expect(t.asked).toEqual([false, true])
    const bad = session({ keys: [{ ok: true, value: 'x' }, { ok: true, value: 'y' }] })
    expect(await bad.s.partSends('board')).toMatchObject({ ok: false, signedOut: true })
    expect(bad.asked).toHaveLength(2)
  })

  it('passes on "try again" without signing anyone out', async () => {
    const res = await session({ keys: [{ ok: false, error: 'Try again in a moment.' }] }).s.partSends('board')
    expect(res).toEqual({ ok: false, error: 'Try again in a moment.' })
  })

  it('reads public repos without the borrowed key', async () => {
    const t = session({ kr: connected, keys: [{ ok: true, value: 'k' }], good: ['k'] })
    await t.s.repoInfo('a', 'b')
    expect(t.used).toEqual([null])
    await t.s.repoInfo('a', 'b', true)
    expect(t.used).toEqual([null, 'k'])
  })

  it('drops this device’s own key once saved to kevsrobots, and keeps it if that didn’t work', async () => {
    const t = session({ local: 'L', kr: connected })
    expect(await t.s.useKevsrobots()).toMatchObject({ ok: true, value: { via: 'kevsrobots' } })
    expect([t.local(), t.revoked]).toEqual([null, ['L']])
    const no = session({ local: 'L', kr: { available: true, signedIn: true } })
    expect((await no.s.useKevsrobots()).ok).toBe(false)
    expect(no.local()).toBe('L')
  })
})

describe('what to offer first', () => {
  afterEach(() => vi.unstubAllGlobals())
  const out = (kr?: KrGithub): GhStatus => ({ signedIn: false, available: true, kr })
  it('leads with kevsrobots only where it can connect GitHub', () => {
    vi.stubGlobal('window', { api: { github: { connectViaKevsrobots: () => undefined } } })
    expect(githubStep({ signedIn: true, available: true })).toBe('ready')
    expect(githubStep(out({ available: true, signedIn: true }))).toBe('connect')
    expect(githubStep(out({ available: true, signedIn: false }))).toBe('kevsrobots')
    expect(githubStep(out({ available: false, signedIn: false }))).toBe('github')
    expect(githubStep(out())).toBe('github')
    expect(githubStep(null)).toBe('github')
  })
})
