import { withoutJunk } from '../src/renderer/src/lib/github-project'
import { describe, expect, it } from 'vitest'
import {
  addToGitignore,
  leftOutBy,
  passwordLine,
  projectReadme,
  publishRepo,
  validateOwnRepoName
} from '../src/shared/github-publish'
import { gitBlobSha, localChanges } from '../src/shared/github-repo'

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)

describe('what goes up', () => {
  it('leaves out what tools leave behind and what .gitignore names', () => {
    const out = leftOutBy('build/\n*.log\n')
    expect(
      ['.git/config', '.snakie/github.json', 'lib/__pycache__/a.pyc', '.DS_Store', 'build/x.bin', 'a.log'].map(out)
    ).toEqual([true, true, true, true, true, true])
    expect(['main.py', 'code/build.py', 'robot.yml', '.gitignore'].map(out)).toEqual([false, false, false, false])
  })
  it('adds kept-back files to .gitignore, exactly those files', () => {
    const text = addToGitignore('*.log\n', ['secrets.py', 'code/my [old] key.pem'])
    expect(text.startsWith('*.log\n\n#')).toBe(true)
    const out = leftOutBy(text)
    expect(out('secrets.py')).toBe(true)
    expect(out('code/my [old] key.pem')).toBe(true)
    expect(out('lib/secrets.py')).toBe(false)
  })
  it('finds a password written in the code, not a placeholder', () => {
    expect(passwordLine('import network\nWIFI_PASSWORD = "tr0ub4dor"\n')).toBe(2)
    expect(passwordLine('wlan.connect("BTHub-22", "hunter22x")')).toBe(1)
    expect(passwordLine('{"api_key": "sk-1234567"}')).toBe(1)
    expect(passwordLine('PASSWORD = "mydogrex1"')).toBe(1)
    for (const fine of [
      'PASSWORD = "your-password"',
      'password = "<password>"',
      'wlan.connect(secrets.SSID, secrets.PASSWORD)',
      '# password = "tr0ub4dor"',
      'client.connect("broker", 1883)',
      'print("password: ")'
    ])
      expect(passwordLine(fine), fine).toBeNull()
  })
  it('takes a bare name only', () => {
    expect(validateOwnRepoName('PicoDuck').ok).toBe(true)
    expect(validateOwnRepoName('me/PicoDuck').error).toMatch(/without a slash/)
    expect(validateOwnRepoName('Pico Duck').ok).toBe(false)
  })
})

interface FakeRepo {
  /** null: no commits yet. */
  readme: string | null
  commits: number
}

/** Just enough of GitHub: what exists, and a log of the writes. */
function fakeGithub(existing?: FakeRepo, opts: { hidden?: boolean; slowRef?: number } = {}) {
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = []
  let slow = opts.slowRef ?? 0
  let readme = existing ? existing.readme : null
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status })
  const repo = { name: 'PicoDuck', owner: { login: 'kev' }, default_branch: 'main' }
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = url.replace('https://api.github.com', '')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    if (method !== 'GET') writes.push({ method, path, body })
    if (path === '/user') return json({ login: 'kev' })
    if (path === '/user/repos') {
      if (existing || opts.hidden) return json({ message: 'Repository creation failed.' }, 422)
      readme = '# PicoDuck\n'
      return json(repo, 201)
    }
    if (path === '/repos/kev/PicoDuck') return opts.hidden ? json({}, 404) : json(repo)
    if (path.startsWith('/repos/kev/PicoDuck/commits'))
      return readme === null ? json({ message: 'empty' }, 409) : json(Array(existing!.commits).fill({}))
    if (path.endsWith('/contents/')) return json([{ name: 'README.md' }])
    if (path.endsWith('/contents/README.md')) {
      if (method === 'PUT') readme = 'made'
      return json({ content: btoa(readme ?? '') })
    }
    if (path.endsWith('/git/ref/heads/main')) {
      if (readme === null) return json({ message: 'empty' }, 409)
      return slow-- > 0 ? json({}, 404) : json({ object: { sha: 'first' } })
    }
    if (path.endsWith('/git/blobs')) return json({ sha: 'blob1' })
    if (path.endsWith('/git/trees')) return json({ sha: 'tree1' })
    if (path.endsWith('/git/commits')) return json({ sha: 'commit1' })
    if (path.endsWith('/git/refs/heads/main')) return json({})
    throw new Error(`unexpected ${method} ${path}`)
  }
  return { fetchFn, writes }
}

const req = {
  name: 'PicoDuck',
  description: 'A walking duck',
  files: [
    { path: 'main.py', bytes: bytes('\ufeffprint("quack")\r\n') },
    { path: 'stl/leg.stl', bytes: new Uint8Array([0, 255, 1, 2]) },
    { path: '.snakie/github.json', bytes: bytes('{}') }
  ]
}

describe('publishRepo', () => {
  it('makes a public repository holding the project as one commit', async () => {
    const gh = fakeGithub(undefined, { slowRef: 2 })
    const seen: number[] = []
    const out = await publishRepo(gh.fetchFn, 't', { ...req, readmeTitle: 'Pico Duck' }, (n) => seen.push(n), { pauseMs: 0 })
    expect(out).toMatchObject({
      owner: 'kev',
      name: 'PicoDuck',
      url: 'https://github.com/kev/PicoDuck',
      branch: 'main',
      commit: 'commit1'
    })
    expect(gh.writes.map((w) => w.path.replace('/repos/kev/PicoDuck', ''))).toEqual([
      '/user/repos',
      '/git/blobs',
      '/git/trees',
      '/git/commits',
      '/git/refs/heads/main'
    ])
    expect(gh.writes[0].body).toMatchObject({ private: false, description: 'A walking duck' })
    // No base_tree, so GitHub's starter README doesn't linger; text goes exactly as it is.
    expect(gh.writes[2].body).toEqual({
      tree: [
        { path: 'main.py', mode: '100644', type: 'blob', content: '\ufeffprint("quack")\r\n' },
        { path: 'stl/leg.stl', mode: '100644', type: 'blob', sha: 'blob1' },
        { path: 'README.md', mode: '100644', type: 'blob', content: out.readme }
      ]
    })
    expect(gh.writes[3].body.parents).toEqual(['first'])
    expect(gh.writes[4].body).toEqual({ sha: 'commit1', force: false })
    expect(out.readme).toBe(projectReadme('Pico Duck', 'A walking duck', 'kev', 'PicoDuck'))
    expect(out.readme).toContain('https://app.snakie.org/?repo=kev/PicoDuck')
    expect(seen).toEqual([0, 1, 2, 3])
    // The folder then counts as unchanged.
    const local = { 'main.py': await gitBlobSha(req.files[0].bytes), 'stl/leg.stl': await gitBlobSha(req.files[1].bytes) }
    const origin = { v: 1 as const, owner: 'kev', name: 'PicoDuck', ref: 'main', commit: 'commit1', files: out.shas, openedAt: '' }
    expect(localChanges(origin, local)).toEqual({ changed: [], added: [], removed: ['README.md'] })
  })

  it('finishes a publish that stopped half way, or fills an empty repository', async () => {
    const half = fakeGithub({ readme: '# PicoDuck\nA walking duck', commits: 1 })
    expect((await publishRepo(half.fetchFn, 't', req)).commit).toBe('commit1')
    const empty = fakeGithub({ readme: null, commits: 0 })
    expect((await publishRepo(empty.fetchFn, 't', req)).commit).toBe('commit1')
    expect(empty.writes[1]).toMatchObject({ method: 'PUT', path: '/repos/kev/PicoDuck/contents/README.md' })
  })

  it('never touches a repository with something in it', async () => {
    for (const gh of [
      fakeGithub({ readme: '# PicoDuck\n', commits: 2 }),
      fakeGithub({ readme: '# Hi, I am Kev\nI make robots', commits: 1 }),
      fakeGithub(undefined, { hidden: true })
    ]) {
      await expect(publishRepo(gh.fetchFn, 't', req)).rejects.toThrow(/already have a repository called PicoDuck/)
      expect(gh.writes.map((w) => w.path)).toEqual(['/user/repos'])
    }
  })
})

describe('system files are never changes to send', () => {
  it('drops them from edits and new files, but lets a deleted one leave GitHub', () => {
    expect(
      withoutJunk({
        changed: ['main.py', '.DS_Store'],
        added: ['meshes/.DS_Store', 'meshes/leg.stl', 'lib/__pycache__/a.pyc'],
        removed: ['old/.DS_Store']
      })
    ).toEqual({ changed: ['main.py'], added: ['meshes/leg.stl'], removed: ['old/.DS_Store'] })
  })
})
