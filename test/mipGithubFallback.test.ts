import { afterEach, describe, expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { httpMipFetch, resolveMipSpec } from '../src/shared/mip-resolve'
import { parseRawGithubUrl, withGithubArchive } from '../src/shared/mip-github-fallback'
import { codeloadZipUrl } from '../src/shared/github-repo'
import { resolveFailureMessage } from '../src/shared/install-messages'

/**
 * GitHub limits how many single files one network may download (HTTP 429). A
 * 20-file library ran out part way through and could never be installed.
 */
const RAW = 'https://raw.githubusercontent.com/o/r/HEAD'
const pkg = JSON.stringify({
  urls: [
    ['m/a.py', 'github:o/r/src/a.py'],
    ['m/b.py', 'github:o/r/src/b.py'],
    ['m/c.py', 'github:o/r/src/c.py']
  ]
})
const zip = zipSync({
  'renamed-HEAD/package.json': strToU8(pkg),
  'renamed-HEAD/src/a.py': strToU8('A'),
  'renamed-HEAD/src/b.py': strToU8('B = "é"'),
  'renamed-HEAD/src/c.py': strToU8('C')
})

/** Fake network: raw files answer until `limit` of them were served; the zip answers `zipStatus`. */
function network(limit: number, zipStatus = 200): string[] {
  const asked: string[] = []
  let raw = 0
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    if (url.startsWith('https://codeload.'))
      return new Response(zipStatus === 200 ? (zip as BodyInit) : null, { status: zipStatus })
    if (raw++ >= limit) return new Response('', { status: 429 })
    return new Response(url === `${RAW}/package.json` ? pkg : 'raw')
  })
  return asked
}
const install = () =>
  resolveMipSpec('github:o/r', { fetchText: withGithubArchive(httpMipFetch(), codeloadZipUrl) })

afterEach(() => vi.unstubAllGlobals())

describe('withGithubArchive', () => {
  it('finishes a rate-limited install from ONE zip, without asking for more files', async () => {
    const asked = network(2)
    const { files } = await install()
    expect(files.map((f) => [f.path, f.contents])).toEqual([
      ['/lib/m/a.py', 'raw'],
      ['/lib/m/b.py', 'B = "é"'],
      ['/lib/m/c.py', 'C']
    ])
    expect(asked.filter((u) => u.includes('codeload'))).toHaveLength(1)
    expect(asked).not.toContain(`${RAW}/src/c.py`)
  })

  it('works when even the package description is refused', async () => {
    network(0)
    expect((await install()).files).toHaveLength(3)
  })

  it('never downloads the zip when GitHub is answering', async () => {
    const asked = network(99)
    await install()
    expect(asked.some((u) => u.includes('codeload'))).toBe(false)
  })

  it('reports GitHub’s limit, not the zip’s failure, when both refuse', async () => {
    network(1, 502)
    await expect(install()).rejects.toMatchObject({
      kind: 'busy',
      message: expect.stringContaining('GitHub is limiting downloads')
    })
  })
})

describe('parseRawGithubUrl', () => {
  it('reads a raw file address and nothing else', () => {
    expect(parseRawGithubUrl(`${RAW}/src/a.py`)).toEqual({
      owner: 'o',
      repo: 'r',
      ref: 'HEAD',
      path: 'src/a.py'
    })
    expect(parseRawGithubUrl('https://micropython.org/pi/v2/file/ab/abc')).toBeNull()
  })
})

describe('a busy server', () => {
  it('says to wait, and never blames the user’s connection, proxy or firewall', () => {
    const msg = resolveFailureMessage({
      name: 'Arduino Modulino',
      spec: 'github:o/r',
      kind: 'busy',
      detail: 'GitHub is limiting downloads from your network for now (HTTP 429)'
    })
    expect(msg).toBe(
      "Couldn't install Arduino Modulino: GitHub is limiting downloads from your network for now (HTTP 429). " +
        'Your own connection is fine. Wait a few minutes and try again.'
    )
  })
})
