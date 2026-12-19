import { describe, expect, it } from 'vitest'
import {
  fetchRepoSnapshot,
  gitBlobSha,
  localChanges,
  openInSnakieBadge,
  openRepoInSnakieUrl,
  originAfterUpdate,
  parseGithubLink,
  parseOrigin,
  planUpdate,
  sendRepoChanges,
  wholeRepoLink,
  type GithubOrigin,
  type RepoSnapshot
} from '../src/shared/github-repo'
import { pickFirstFile, relPath } from '../src/renderer/src/lib/github-project'

describe('parseGithubLink', () => {
  it('reads what people paste', () => {
    expect(parseGithubLink('kevinmcaleer/pico-robot')).toEqual({
      owner: 'kevinmcaleer',
      name: 'pico-robot',
      ref: null,
      path: null,
      kind: 'repo'
    })
    expect(parseGithubLink('https://github.com/kevinmcaleer/pico-robot')).toMatchObject({
      owner: 'kevinmcaleer',
      name: 'pico-robot',
      kind: 'repo'
    })
    expect(parseGithubLink('github.com/kevinmcaleer/pico-robot.git')).toMatchObject({
      name: 'pico-robot'
    })
    expect(parseGithubLink('git@github.com:kevinmcaleer/pico-robot.git')).toMatchObject({
      owner: 'kevinmcaleer',
      name: 'pico-robot'
    })
    expect(parseGithubLink('https://www.github.com/a/b/')).toMatchObject({ owner: 'a', name: 'b' })
  })
  it('keeps the branch and the folder or file a link points at', () => {
    expect(parseGithubLink('https://github.com/a/b/tree/dev/robots/dog')).toEqual({
      owner: 'a',
      name: 'b',
      ref: 'dev',
      path: 'robots/dog',
      kind: 'dir'
    })
    expect(parseGithubLink('https://github.com/a/b/blob/main/code/main.py?plain=1#L3')).toEqual({
      owner: 'a',
      name: 'b',
      ref: 'main',
      path: 'code/main.py',
      kind: 'file'
    })
    expect(parseGithubLink('https://github.com/a/b/tree/v1.2')).toMatchObject({
      ref: 'v1.2',
      path: null,
      kind: 'repo'
    })
  })
  it('refuses what is not a GitHub project', () => {
    for (const bad of [
      '',
      'hello',
      'https://gitlab.com/a/b',
      'github.com/a',
      'github.com/../x',
      'a b/c',
      42
    ])
      expect(parseGithubLink(bad)).toBeNull()
  })
})

describe('links into Snakie', () => {
  it('builds the whole-repo link and README badge', () => {
    expect(openRepoInSnakieUrl('https://app.snakie.org/', 'a', 'b')).toBe(
      'https://app.snakie.org/?repo=a/b'
    )
    expect(openRepoInSnakieUrl('https://app.snakie.org', 'a', 'b', 'dev')).toBe(
      'https://app.snakie.org/?repo=a/b&ref=dev'
    )
    expect(openInSnakieBadge('https://app.snakie.org', 'a', 'b')).toBe(
      '[![Open in Snakie](https://app.snakie.org/open-in-snakie.svg)](https://app.snakie.org/?repo=a/b)'
    )
  })
  it('tells a whole-repo link from a file link', () => {
    expect(wholeRepoLink('?repo=a/b', '')).toMatchObject({ owner: 'a', name: 'b', ref: null })
    expect(wholeRepoLink('?repo=a%2Fb&ref=dev', '')).toMatchObject({
      owner: 'a',
      name: 'b',
      ref: 'dev'
    })
    expect(wholeRepoLink('?repo=https://github.com/a/b', '')).toMatchObject({
      owner: 'a',
      name: 'b'
    })
    expect(wholeRepoLink('?repo=a/b&path=main.py', '')).toBeNull()
    expect(wholeRepoLink('?repo=a/b', '#src=abc')).toBeNull()
    expect(wholeRepoLink('?gist=x', '')).toBeNull()
    expect(wholeRepoLink('', '')).toBeNull()
  })
})

describe('gitBlobSha', () => {
  it("matches git's own hashes", async () => {
    expect(await gitBlobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')
    expect(await gitBlobSha(new TextEncoder().encode('hello\n'))).toBe(
      'ce013625030ba8dba906f756967f9e9ca394464a'
    )
  })
})

const origin: GithubOrigin = {
  v: 1,
  owner: 'a',
  name: 'b',
  ref: 'main',
  commit: 'c1',
  files: { 'main.py': 's1', 'lib/m.py': 's2', 'gone.py': 's3', 'both.py': 's4' },
  openedAt: '2026-12-19T00:00:00.000Z'
}

describe('local changes and Get latest', () => {
  it('lists what the learner changed, ignoring .snakie and .git', () => {
    const local = {
      'main.py': 's1',
      'lib/m.py': 'x2',
      'new.py': 'n',
      'both.py': 's4',
      '.snakie/github.json': 'z',
      '.git/HEAD': 'h'
    }
    expect(localChanges(origin, local)).toEqual({
      changed: ['lib/m.py'],
      added: ['new.py'],
      removed: ['gone.py']
    })
  })
  it('brings in GitHub changes but never overwrites the learner', () => {
    const local = { 'main.py': 's1', 'lib/m.py': 'mine', 'both.py': 'mine4' } // gone.py deleted here
    const remote: RepoSnapshot = {
      owner: 'a',
      name: 'b',
      ref: 'main',
      commit: 'c2',
      skipped: [],
      totalBytes: 0,
      files: [
        { path: 'main.py', sha: 't1', size: 1 }, // changed there only -> write
        { path: 'lib/m.py', sha: 's2', size: 1 }, // changed here only -> nothing
        { path: 'gone.py', sha: 's3', size: 1 }, // deleted here, same there -> respect delete
        { path: 'extra.py', sha: 'e', size: 1 } // new there -> write
        // both.py removed there, changed here -> kept
      ]
    }
    const plan = planUpdate(origin, local, remote)
    expect(plan).toEqual({ write: ['extra.py', 'main.py'], remove: [], kept: ['both.py'] })
    const next = originAfterUpdate(origin, remote)
    expect(next.commit).toBe('c2')
    expect(next.files['main.py']).toBe('t1')
  })
  it('removes files GitHub dropped when untouched here', () => {
    const remote: RepoSnapshot = {
      owner: 'a',
      name: 'b',
      ref: 'main',
      commit: 'c2',
      skipped: [],
      totalBytes: 0,
      files: [{ path: 'main.py', sha: 's1', size: 1 }]
    }
    const plan = planUpdate(origin, { 'main.py': 's1', 'lib/m.py': 's2', 'both.py': 's4' }, remote)
    expect(plan.remove).toEqual(['both.py', 'lib/m.py'])
  })
  it('reads only its own origin file', () => {
    expect(parseOrigin(JSON.stringify(origin))).toMatchObject({ owner: 'a', commit: 'c1' })
    expect(parseOrigin('{"v":2}')).toBeNull()
    expect(parseOrigin('not json')).toBeNull()
  })
})

describe('first file to open', () => {
  it('prefers the linked file, then main.py, then the README', () => {
    const files = ['README.md', 'code/main.py', 'lib/x.py']
    expect(pickFirstFile(files, 'lib/x.py')).toBe('lib/x.py')
    expect(pickFirstFile(files, null)).toBe('code/main.py')
    expect(pickFirstFile(['README.md', 'x.txt'], null)).toBe('README.md')
    expect(pickFirstFile(['robots/dog/walk.py', 'a.py'], 'robots/dog')).toBe('robots/dog/walk.py')
  })
  it('makes paths relative on both platforms', () => {
    expect(relPath('pico-robot', 'pico-robot/lib/m.py')).toBe('lib/m.py')
    expect(relPath('C:\\Users\\k\\GitHub\\a\\b', 'C:\\Users\\k\\GitHub\\a\\b\\lib\\m.py')).toBe(
      'lib/m.py'
    )
  })
})

// --- GitHub, faked --------------------------------------------------------------

type Call = { method: string; url: string; body?: unknown }
function fakeGithub(routes: Record<string, (body: unknown) => [number, unknown]>): {
  fetch: typeof fetch
  calls: Call[]
} {
  const calls: Call[] = []
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    const key = `${method} ${url.replace('https://api.github.com', '')}`
    const route = routes[key]
    if (!route) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
    const [status, json] = route(body)
    return new Response(JSON.stringify(json), { status })
  }
  return { fetch: f as typeof fetch, calls }
}

describe('fetchRepoSnapshot', () => {
  it('lists files, leaving out submodules, links and huge files', async () => {
    const { fetch } = fakeGithub({
      'GET /repos/a/b/commits/main': () => [200, { sha: 'c9', commit: { tree: { sha: 't9' } } }],
      'GET /repos/a/b/git/trees/t9?recursive=1': () => [
        200,
        {
          sha: 't9',
          truncated: false,
          tree: [
            { path: 'main.py', type: 'blob', sha: 's1', size: 10, mode: '100644' },
            { path: 'lib', type: 'tree', sha: 'x', mode: '040000' },
            { path: 'lib/sub', type: 'commit', sha: 'y', mode: '160000' },
            { path: 'link.py', type: 'blob', sha: 'z', size: 5, mode: '120000' },
            { path: 'video.mp4', type: 'blob', sha: 'v', size: 50 * 1024 * 1024, mode: '100644' },
            { path: '.snakie/github.json', type: 'blob', sha: 'o', size: 5, mode: '100644' }
          ]
        }
      ]
    })
    const snap = await fetchRepoSnapshot(fetch, null, 'a', 'b', 'main')
    expect(snap.commit).toBe('c9')
    expect(snap.files).toEqual([{ path: 'main.py', sha: 's1', size: 10 }])
    expect(snap.skipped.map((s) => s.path)).toEqual(['lib/sub', 'link.py', 'video.mp4'])
  })
  it('says plainly when a project is missing or private', async () => {
    const { fetch } = fakeGithub({})
    await expect(fetchRepoSnapshot(fetch, null, 'a', 'b', 'main')).rejects.toThrow(
      /isn't on GitHub, or it's private/
    )
  })
})

describe('sendRepoChanges', () => {
  const base = {
    'GET /repos/a/b/git/commits/c1': () => [200, { tree: { sha: 'bt' } }] as [number, unknown],
    'POST /repos/a/b/git/blobs': () => [201, { sha: 'blob1' }] as [number, unknown],
    'POST /repos/a/b/git/trees': () => [201, { sha: 'nt' }] as [number, unknown],
    'POST /repos/a/b/git/commits': () => [201, { sha: 'nc', html_url: 'x' }] as [number, unknown]
  }
  const req = {
    owner: 'a',
    name: 'b',
    ref: 'main',
    baseCommit: 'c1',
    files: [
      { path: 'main.py', bytes: new TextEncoder().encode('print(1)\n') },
      { path: 'old.py', bytes: null },
      { path: '.snakie/github.json', bytes: new Uint8Array([1]) }
    ],
    message: 'Slow down near walls'
  }

  it('goes straight onto the branch when it is yours', async () => {
    const { fetch, calls } = fakeGithub({
      ...base,
      'GET /repos/a/b': () => [
        200,
        {
          name: 'b',
          owner: { login: 'a' },
          default_branch: 'main',
          stargazers_count: 0,
          private: false,
          size: 1,
          permissions: { push: true }
        }
      ],
      'PATCH /repos/a/b/git/refs/heads/main': () => [200, {}]
    })
    const res = await sendRepoChanges(fetch, 'tok', req)
    expect(res).toMatchObject({ mode: 'commit', commit: 'nc', fork: false })
    const tree = calls.find((c) => c.url.endsWith('/git/trees'))!.body as {
      tree: { path: string; sha: string | null }[]
    }
    expect(tree.tree).toEqual([
      { path: 'main.py', mode: '100644', type: 'blob', sha: 'blob1' },
      { path: 'old.py', mode: '100644', type: 'blob', sha: null }
    ])
    const commit = calls.find((c) => c.url.endsWith('/git/commits') && c.method === 'POST')!
      .body as { parents: string[] }
    expect(commit.parents).toEqual(['c1'])
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ sha: 'nc', force: false })
  })

  it('falls back to a pull request when the branch moved on', async () => {
    const { fetch, calls } = fakeGithub({
      ...base,
      'GET /repos/a/b': () => [
        200,
        {
          name: 'b',
          owner: { login: 'a' },
          default_branch: 'main',
          stargazers_count: 0,
          private: false,
          size: 1,
          permissions: { push: true }
        }
      ],
      'PATCH /repos/a/b/git/refs/heads/main': () => [
        422,
        { message: 'Update is not a fast forward' }
      ],
      'POST /repos/a/b/git/refs': () => [201, {}],
      'POST /repos/a/b/pulls': () => [201, { html_url: 'https://github.com/a/b/pull/7' }]
    })
    const res = await sendRepoChanges(fetch, 'tok', req, new Date(2026, 11, 19, 14, 5, 9))
    expect(res).toMatchObject({ mode: 'pull', url: 'https://github.com/a/b/pull/7' })
    const pr = calls.find((c) => c.url.endsWith('/pulls'))!.body as {
      head: string
      base: string
      title: string
    }
    expect(pr).toMatchObject({
      head: 'snakie/changes-20261219-140509',
      base: 'main',
      title: 'Slow down near walls'
    })
  })

  it("suggests changes from a fork when it isn't yours", async () => {
    const fork = {
      'GET /repos/sam/b/git/commits/c1': () => [200, { tree: { sha: 'bt' } }] as [number, unknown],
      'POST /repos/sam/b/git/blobs': () => [201, { sha: 'blob1' }] as [number, unknown],
      'POST /repos/sam/b/git/trees': () => [201, { sha: 'nt' }] as [number, unknown],
      'POST /repos/sam/b/git/commits': () =>
        [201, { sha: 'nc', html_url: 'x' }] as [number, unknown],
      'POST /repos/sam/b/git/refs': () => [201, {}] as [number, unknown]
    }
    const { fetch, calls } = fakeGithub({
      ...fork,
      'GET /repos/a/b': () => [
        200,
        {
          name: 'b',
          owner: { login: 'a' },
          default_branch: 'main',
          stargazers_count: 0,
          private: false,
          size: 1,
          permissions: { push: false }
        }
      ],
      'POST /repos/a/b/forks': () => [202, { name: 'b', owner: { login: 'sam' } }],
      'POST /repos/a/b/pulls': () => [201, { html_url: 'https://github.com/a/b/pull/8' }]
    })
    const res = await sendRepoChanges(fetch, 'tok', req)
    expect(res).toMatchObject({ mode: 'pull', fork: true })
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
    const pr = calls.find((c) => c.url.endsWith('/pulls'))!.body as { head: string }
    expect(pr.head).toMatch(/^sam:snakie\/changes-/)
  })

  it('refuses to send nothing', async () => {
    const { fetch } = fakeGithub({})
    await expect(sendRepoChanges(fetch, 'tok', { ...req, files: [] })).rejects.toThrow(
      /Nothing has changed/
    )
  })
})
