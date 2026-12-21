import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  archiveFromZip,
  codeloadZipUrl,
  fetchRepoArchive,
  gitBlobSha,
  partialRepoInfo,
  repoPageUrl,
  workerZipUrl,
  zipComment
} from '../src/shared/github-repo'
import { GithubSession } from '../src/shared/github-account'

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const enc = (s: string): Uint8Array => new TextEncoder().encode(s)

/** A zip shaped like codeload's: one top folder, the commit in the zip comment. */
function githubZip(top: string, files: Record<string, string>, comment = COMMIT): Uint8Array {
  const entries: Record<string, Uint8Array> = {}
  for (const [p, text] of Object.entries(files)) entries[`${top}/${p}`] = enc(text)
  const zip = zipSync(entries)
  const c = enc(comment)
  const out = new Uint8Array(zip.length + c.length)
  out.set(zip)
  out[zip.length - 2] = c.length & 0xff
  out[zip.length - 1] = c.length >> 8
  out.set(c, zip.length)
  return out
}

describe('zip downloads', () => {
  it('builds the download links', () => {
    expect(codeloadZipUrl('a', 'b', null)).toBe('https://codeload.github.com/a/b/zip/HEAD')
    expect(codeloadZipUrl('a', 'b', 'feature/x')).toBe(
      'https://codeload.github.com/a/b/zip/feature/x'
    )
    expect(workerZipUrl('https://w.dev/', 'a', 'b', null)).toBe(
      'https://w.dev/archive?repo=a%2Fb&ref=HEAD'
    )
    expect(repoPageUrl('a', 'b', 'HEAD')).toBe('https://github.com/a/b')
  })

  it('reads the commit from the zip comment', () => {
    expect(zipComment(githubZip('b-main', { 'x.py': '1' }))).toBe(COMMIT)
    expect(zipComment(githubZip('b-main', { 'x.py': '1' }, ''))).toBe('')
  })

  it('turns the zip into a snapshot with git hashes, minus Snakie and git files', async () => {
    const zip = githubZip('rl-duck-HEAD', {
      'main.py': 'print(1)\n',
      'lib/servo.py': 'pass\n',
      '.snakie/github.json': '{}',
      '.git/config': 'x'
    })
    const arc = await archiveFromZip(zip, 'kev', 'rl-duck', 'HEAD')
    expect(arc.snapshot.commit).toBe(COMMIT)
    expect(arc.files.map((f) => f.path).sort()).toEqual(['lib/servo.py', 'main.py'])
    const main = arc.snapshot.files.find((f) => f.path === 'main.py')!
    expect(main.sha).toBe(await gitBlobSha(enc('print(1)\n')))
    expect(main.size).toBe(9)
  })

  it('says plainly when the project is missing, or the branch is', async () => {
    const res = (status: number): typeof fetch =>
      (async () => new Response('', { status })) as unknown as typeof fetch
    await expect(fetchRepoArchive(res(403), 'u', 'a', 'b', 'HEAD')).rejects.toThrow(
      /isn't on GitHub, or it's private/
    )
    await expect(fetchRepoArchive(res(404), 'u', 'a', 'b', 'dev')).rejects.toThrow(
      /no branch called dev/
    )
    await expect(fetchRepoArchive(res(413), 'u', 'a', 'b', 'HEAD')).rejects.toThrow(/too big/)
  })

  it('a busy GitHub still lets the project open', () => {
    expect(partialRepoInfo('a', 'b')).toMatchObject({
      owner: 'a',
      name: 'b',
      defaultBranch: 'HEAD',
      partial: true
    })
  })
})

describe('GithubSession.repoArchive', () => {
  const store = {
    load: async () => null,
    save: async () => undefined,
    clear: async () => undefined
  }

  it('opens from one zip download, with no API calls', async () => {
    const urls: string[] = []
    const fetchFn = (async (u: string) => {
      urls.push(String(u))
      return new Response(githubZip('b-HEAD', { 'main.py': 'x' }) as BodyInit, { status: 200 })
    }) as unknown as typeof fetch
    const s = new GithubSession(store as never, fetchFn, true)
    const res = await s.repoArchive('https://w.dev/archive?repo=a/b', 'a', 'b', null)
    expect(res.ok).toBe(true)
    expect(urls).toEqual(['https://w.dev/archive?repo=a/b'])
  })

  it('falls back to the file list + raw files when the helper is out of date', async () => {
    const urls: string[] = []
    const fetchFn = (async (u: string) => {
      const url = String(u)
      urls.push(url)
      if (url.startsWith('https://w.dev'))
        return new Response(JSON.stringify({ error: 'not_found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        })
      if (url.endsWith('/repos/a/b/commits/HEAD'))
        return new Response(JSON.stringify({ sha: 'c1', commit: { tree: { sha: 't1' } } }))
      if (url.includes('/git/trees/t1'))
        return new Response(
          JSON.stringify({
            sha: 't1',
            truncated: false,
            tree: [{ path: 'main.py', type: 'blob', sha: 's', size: 1, mode: '100644' }]
          })
        )
      if (url.startsWith('https://raw.githubusercontent.com/a/b/c1/main.py'))
        return new Response('x')
      return new Response('{}', { status: 404 })
    }) as unknown as typeof fetch
    const s = new GithubSession(store as never, fetchFn, true)
    const res = await s.repoArchive('https://w.dev/archive?repo=a/b', 'a', 'b', null)
    expect(res).toMatchObject({ ok: true })
    if (res.ok) expect(res.value.files.map((f) => f.path)).toEqual(['main.py'])
  })
})
