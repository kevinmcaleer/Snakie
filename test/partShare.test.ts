import { describe, expect, it, vi } from 'vitest'
import type { PartDefinition } from '../src/shared/part'
import { catalogueId, dataUrlFile, localDriverFiles, partShareBundle } from '../src/shared/part-share'
import { partFromYaml } from '../src/shared/part-yaml'
import { sendNewPart, type FetchFn } from '../src/shared/github-account'

/** Sharing a whole part with the community (#1442). */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])
const pngUrl = `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`

const part = (extra: Partial<PartDefinition> = {}): PartDefinition =>
  ({
    id: 'vl53l0x',
    name: 'VL53L0X',
    headers: [{ edge: 'bottom', pins: [{ name: 'VIN' }, { name: 'GND' }] }],
    ...extra
  }) as PartDefinition

describe('partShareBundle', () => {
  it('turns the photos and notes the editor holds into files, named like a save', () => {
    const b = partShareBundle(
      part({ imageData: pngUrl, rear: { imageData: pngUrl }, helpText: 'Wire VIN to 3V3.' } as Partial<PartDefinition>)
    )
    expect(b.id).toBe('vl53l0x')
    expect(b.files.map((f) => f.path)).toEqual(['parts.yml', 'image.png', 'rear.png', 'help.md'])
    const yml = new TextDecoder().decode(b.files[0].bytes)
    expect(yml).not.toContain('base64')
    const back = partFromYaml(yml)
    expect(back.image).toBe('image.png')
    expect(back.rear?.image).toBe('rear.png')
    expect(back.help).toBe('help.md')
    expect(b.problems).toEqual([])
  })

  it('says what the catalogue would refuse before anything is sent', () => {
    const b = partShareBundle(part({ headers: [] }))
    expect(b.problems.map((p) => p.code)).toContain('needs-pins')
  })

  it('leaves a 3D model out, and says so, rather than naming a file that is not sent', () => {
    const b = partShareBundle(part({ mesh: 'model.stl' }))
    expect(new TextDecoder().decode(b.files[0].bytes)).not.toContain('model.stl')
    expect(b.leftOut[0]).toMatch(/3D model/)
    expect(b.problems).toEqual([])
  })

  it('makes a catalogue id from the name when the part has none', () => {
    expect(catalogueId({ id: '', name: 'My Sensor (v2)' })).toBe('my-sensor-v2')
    expect(catalogueId({ id: 'my_part', name: 'x' })).toBe('my-part')
  })

  it('reads a data URL as bytes', () => {
    expect(dataUrlFile(pngUrl)).toEqual({ ext: 'png', bytes: PNG })
    expect(dataUrlFile('image.png')).toBeNull()
  })

  it('lists the driver files beside the part, not ones fetched from a link', () => {
    const p = part({
      drivers: [{ source: 'vl53l0x.py' }, { source: 'https://github.com/a/b/x.py' }, { source: 'github:a/b' }]
    } as Partial<PartDefinition>)
    expect(localDriverFiles(p)).toEqual(['vl53l0x.py'])
  })
})

describe('sendNewPart', () => {
  function fakeGithub(login: string, opts: { inCatalogue?: boolean; open?: object[] } = {}) {
    const calls: { method: string; path: string; body?: Record<string, unknown> }[] = []
    const fn: FetchFn = vi.fn(async (input: string, init?: RequestInit) => {
      const path = input.replace('https://api.github.com', '')
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(init.body as string) : undefined
      calls.push({ method, path, body })
      const ok = (b: object, status = 200): Response => new Response(JSON.stringify(b), { status })
      if (path === '/user') return ok({ login })
      if (path.endsWith('/forks')) return ok({ full_name: `${login}/snakie-parts` })
      if (method === 'GET' && path.includes('/contents/parts/'))
        return opts.inCatalogue ? ok({ content: '', sha: 'x' }) : ok({ message: 'Not Found' }, 404)
      if (path.includes('/git/ref/heads/main')) return ok({ object: { sha: 'mainsha' } })
      if (path.includes('/git/commits/mainsha')) return ok({ tree: { sha: 'maintree' } })
      if (path.endsWith('/git/blobs')) return ok({ sha: `blob${calls.length}` }, 201)
      if (path.endsWith('/git/trees')) return ok({ sha: 'newtree' }, 201)
      if (path.endsWith('/git/commits')) return ok({ sha: 'newcommit' }, 201)
      if (method === 'GET' && path.includes('/pulls?state=open')) return ok(opts.open ?? [])
      if (path.endsWith('/pulls')) return ok({ html_url: 'https://github.com/pr/7' }, 201)
      return ok({})
    })
    return { fn, calls }
  }
  const share = {
    partId: 'vl53l0x',
    partName: 'VL53L0X',
    files: [
      { path: 'parts.yml', bytes: new TextEncoder().encode('id: vl53l0x\n') },
      { path: 'image.png', bytes: PNG }
    ]
  }

  it('puts the whole folder in one commit on the maker’s fork and opens a pull request', async () => {
    const gh = fakeGithub('maker')
    const sent = await sendNewPart(gh.fn, 't', share, { pauseMs: 0 })
    expect(sent).toEqual({ url: 'https://github.com/pr/7', kind: 'pull' })
    const tree = gh.calls.find((c) => c.path.endsWith('/git/trees'))
    expect(tree?.path).toBe('/repos/maker/snakie-parts/git/trees')
    expect(tree?.body?.base_tree).toBe('maintree')
    expect((tree?.body?.tree as { path: string }[]).map((t) => t.path)).toEqual([
      'parts/vl53l0x/parts.yml',
      'parts/vl53l0x/image.png'
    ])
    const commit = gh.calls.find((c) => c.method === 'POST' && c.path.endsWith('/git/commits'))
    expect(commit?.body).toMatchObject({ message: 'Add VL53L0X', parents: ['mainsha'] })
    const pr = gh.calls.find((c) => c.method === 'POST' && c.path.endsWith('/pulls'))
    expect(pr?.path).toBe('/repos/kevinmcaleer/snakie-parts/pulls')
    expect(String(pr?.body?.head)).toMatch(/^maker:snakie\/vl53l0x-part-/)
    expect(String(pr?.body?.body)).toContain('Adds a new part')
  })

  it('calls it an update when the part is already in the catalogue', async () => {
    const gh = fakeGithub('maker', { inCatalogue: true })
    await sendNewPart(gh.fn, 't', share, { pauseMs: 0 })
    const pr = gh.calls.find((c) => c.method === 'POST' && c.path.endsWith('/pulls'))
    expect(pr?.body?.title).toBe('Update VL53L0X')
  })

  it('sharing again while the last one waits replaces it instead of opening a second', async () => {
    const gh = fakeGithub('maker', {
      open: [
        { number: 3, html_url: 'https://github.com/pr/3', user: { login: 'maker' }, head: { ref: 'snakie/vl53l0x-part-abc' } },
        { number: 4, html_url: 'https://github.com/pr/4', user: { login: 'other' }, head: { ref: 'snakie/vl53l0x-part-zzz' } }
      ]
    })
    const sent = await sendNewPart(gh.fn, 't', share, { pauseMs: 0 })
    expect(sent.url).toBe('https://github.com/pr/3')
    const moved = gh.calls.find((c) => c.method === 'PATCH')
    expect(moved?.path).toBe('/repos/maker/snakie-parts/git/refs/heads/snakie/vl53l0x-part-abc')
    expect(moved?.body).toEqual({ sha: 'newcommit', force: true })
    expect(gh.calls.some((c) => c.method === 'POST' && c.path.endsWith('/pulls'))).toBe(false)
  })

  it('branches on the catalogue itself for its owner', async () => {
    const gh = fakeGithub('kevinmcaleer')
    await sendNewPart(gh.fn, 't', share, { pauseMs: 0 })
    expect(gh.calls.some((c) => c.path.endsWith('/forks'))).toBe(false)
    const pr = gh.calls.find((c) => c.method === 'POST' && c.path.endsWith('/pulls'))
    expect(String(pr?.body?.head)).toMatch(/^snakie\/vl53l0x-part-/)
  })
})
