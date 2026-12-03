import { describe, expect, it, vi } from 'vitest'
import {
  applyFixToYaml,
  devicePoll,
  fixFileName,
  fixFileProblem,
  githubAuthorizeUrl,
  githubConfigured,
  sendPartFix,
  type FetchFn
} from '../src/shared/github-account'
import { webGithubOrigins } from '../src/renderer/src/web/web-hosts'

/** Sign in with GitHub + sending a part fix to the catalogue (#1441). */
const YML = 'id: board\nname: Board\nheaders:\n  - edge: left\n    pins:\n      - name: GND\n'

describe('applyFixToYaml', () => {
  it('adds a model and a front photo as one line each', () => {
    expect(applyFixToYaml(YML, { itemId: 'model-3d', note: '' }, 'model.stl')).toBe(
      `${YML}mesh: model.stl\n`
    )
    expect(applyFixToYaml(YML, { itemId: 'photo-front', note: '' }, 'image.jpg')).toContain(
      '\nimage: image.jpg\n'
    )
  })

  it('puts a back photo inside an existing rear block, or makes one', () => {
    const withRear = `${YML}rear:\n  pins:\n    - name: SDA\n`
    expect(applyFixToYaml(withRear, { itemId: 'photo-back', note: '' }, 'rear.jpg')).toContain(
      'rear:\n  image: rear.jpg\n  pins:'
    )
    expect(applyFixToYaml(YML, { itemId: 'photo-back', note: '' }, 'rear.png')).toContain(
      '\nrear:\n  image: rear.png\n'
    )
  })

  it('writes words safely and replaces an empty field', () => {
    const out = applyFixToYaml(`${YML}description: ""\n`, {
      itemId: 'description',
      note: 'A board: with "quotes"'
    })
    expect(out).toContain('description: "A board: with \\"quotes\\""')
    expect(out?.match(/description:/g)).toHaveLength(1)
    expect(applyFixToYaml(YML, { itemId: 'dimensions', note: '23 × 51 mm' })).toContain(
      'dimensions:\n  width: 23\n  height: 51\n'
    )
  })

  it('leaves pin names and drivers to a person (an issue)', () => {
    expect(applyFixToYaml(YML, { itemId: 'pin-names', note: 'GND, 3V3' })).toBeNull()
    expect(applyFixToYaml(YML, { itemId: 'driver', note: 'https://github.com/x/y' })).toBeNull()
  })
})

describe('files', () => {
  it('names files the way the catalogue lays them out', () => {
    expect(fixFileName('model-3d', 'Feather V2.STL')).toBe('model.stl')
    expect(fixFileName('photo-back', 'IMG_01.jpeg')).toBe('rear.jpeg')
  })
  it('says what the catalogue would refuse, before sending', () => {
    const big = new Uint8Array(9 * 1024 * 1024)
    expect(fixFileProblem('model-3d', { name: 'a.dae', bytes: new Uint8Array(1) })).toMatch(
      /STL or GLB/
    )
    expect(fixFileProblem('model-3d', { name: 'a.stl', bytes: big })).toMatch(/8 MB/)
    expect(fixFileProblem('model-3d', { name: 'a.stl', bytes: new Uint8Array(1) })).toBeNull()
  })
})

describe('sign-in', () => {
  it('is only offered once it is set up', () => {
    expect(githubConfigured('', '')).toEqual({ web: false, desktop: false })
    expect(githubConfigured('cid', '')).toEqual({ web: false, desktop: true })
    expect(githubConfigured('cid', 'https://w.example')).toEqual({ web: true, desktop: true })
  })
  it('asks for public_repo with PKCE and the app callback', () => {
    const u = new URL(githubAuthorizeUrl({ state: 's', challenge: 'c', clientId: 'cid' }))
    expect(u.searchParams.get('scope')).toBe('public_repo')
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('redirect_uri')).toBe('https://app.snakie.org/auth/callback')
  })
  it('keeps polling while pending and slows down when told', async () => {
    const answer =
      (body: object): FetchFn =>
      async () =>
        new Response(JSON.stringify(body))
    expect(await devicePoll(answer({ error: 'authorization_pending' }), 'd', 5)).toEqual({
      wait: 5
    })
    expect(await devicePoll(answer({ error: 'slow_down', interval: 10 }), 'd', 5)).toEqual({
      wait: 10
    })
    expect(await devicePoll(answer({ access_token: 't' }), 'd', 5)).toEqual({ token: 't' })
  })
  it('lets the web page reach the API and the Worker', () => {
    expect(webGithubOrigins('https://w.example/x')).toEqual([
      'https://api.github.com',
      'https://w.example'
    ])
    expect(webGithubOrigins('')).toEqual(['https://api.github.com'])
  })
})

describe('sendPartFix', () => {
  /** A tiny fake GitHub: answers by method + path, records every call. */
  function fakeGithub(login: string, opts: { partMissing?: boolean } = {}) {
    const calls: { method: string; path: string; body?: Record<string, unknown> }[] = []
    const yml = btoa(YML)
    const fn: FetchFn = vi.fn(async (input: string, init?: RequestInit) => {
      const path = input.replace('https://api.github.com', '')
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(init.body as string) : undefined
      calls.push({ method, path, body })
      const ok = (b: object, status = 200): Response => new Response(JSON.stringify(b), { status })
      if (method === 'GET' && path.includes('/contents/parts/') && path.includes('parts.yml')) {
        return opts.partMissing
          ? ok({ message: 'Not Found' }, 404)
          : ok({ content: yml, sha: 'ymlsha' })
      }
      if (path === '/user') return ok({ login })
      if (path.endsWith('/forks')) return ok({ full_name: `${login}/snakie-parts` })
      if (path.includes('/git/ref/heads/main')) return ok({ object: { sha: 'abc' } })
      if (path.endsWith('/pulls')) return ok({ html_url: 'https://github.com/pr/1' }, 201)
      if (path.endsWith('/issues')) return ok({ html_url: 'https://github.com/issue/1' }, 201)
      return ok({})
    })
    return { fn, calls }
  }

  it('forks, branches, adds the model and the yml line, opens a pull request', async () => {
    const gh = fakeGithub('maker')
    const sent = await sendPartFix(
      gh.fn,
      't',
      {
        partId: 'board',
        partName: 'Board',
        itemId: 'model-3d',
        itemLabel: '3D model',
        note: '',
        file: { name: 'b.stl', bytes: new Uint8Array([1, 2]) }
      },
      { pauseMs: 0 }
    )
    expect(sent).toEqual({ url: 'https://github.com/pr/1', kind: 'pull' })
    const puts = gh.calls.filter((c) => c.method === 'PUT').map((c) => c.path)
    expect(puts).toEqual([
      '/repos/maker/snakie-parts/contents/parts/board/model.stl',
      '/repos/maker/snakie-parts/contents/parts/board/parts.yml'
    ])
    const yml = gh.calls.find((c) => c.method === 'PUT' && c.path.endsWith('parts.yml'))
    expect(atob(String(yml?.body?.content))).toContain('mesh: model.stl')
    const pr = gh.calls.find((c) => c.path.endsWith('/pulls'))
    expect(pr?.path).toBe('/repos/kevinmcaleer/snakie-parts/pulls')
    expect(String(pr?.body?.head)).toMatch(/^maker:snakie\/board-model-3d-/)
  })

  it('branches on the catalogue itself for its owner (no fork of your own repo)', async () => {
    const gh = fakeGithub('kevinmcaleer')
    await sendPartFix(
      gh.fn,
      't',
      {
        partId: 'board',
        partName: 'Board',
        itemId: 'description',
        itemLabel: 'Description',
        note: 'A board.'
      },
      { pauseMs: 0 }
    )
    expect(gh.calls.some((c) => c.path.endsWith('/forks'))).toBe(false)
    expect(String(gh.calls.find((c) => c.path.endsWith('/pulls'))?.body?.head)).toMatch(/^snakie\//)
  })

  it('sends pin names, and parts not in the catalogue, as an issue', async () => {
    const pins = fakeGithub('maker')
    const a = await sendPartFix(pins.fn, 't', {
      partId: 'board',
      partName: 'Board',
      itemId: 'pin-names',
      itemLabel: 'Pin names',
      note: 'GND, 3V3'
    })
    expect(a.kind).toBe('issue')
    const missing = fakeGithub('maker', { partMissing: true })
    const b = await sendPartFix(missing.fn, 't', {
      partId: 'mine',
      partName: 'Mine',
      itemId: 'description',
      itemLabel: 'Description',
      note: 'x'
    })
    expect(b.kind).toBe('issue')
    expect(missing.calls.some((c) => c.path.endsWith('/forks'))).toBe(false)
  })
})
