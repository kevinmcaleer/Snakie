import { describe, expect, it } from 'vitest'
import { courseZipPath, shareCourse, type FetchFn } from '../src/shared/github-account'

/** Share with class through GitHub (#1562). */
function fakeGithub(opts: { repo: boolean; file: boolean }) {
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = []
  let repo = opts.repo
  const res = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fetchFn: FetchFn = async (url, init) => {
    const path = url.replace('https://api.github.com', '')
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (path === '/user') return res(200, { login: 'MissK' })
    if (path === '/repos/MissK/snakie-courses' && method === 'GET')
      return repo ? res(200, { default_branch: 'main' }) : res(404, { message: 'Not Found' })
    if (path === '/user/repos') {
      repo = true
      return res(201, { default_branch: 'main' })
    }
    if (path.startsWith('/repos/MissK/snakie-courses/branches/')) return res(200, {})
    if (path.startsWith('/repos/MissK/snakie-courses/contents/') && method === 'GET')
      return opts.file ? res(200, { sha: 'abc' }) : res(404, { message: 'Not Found' })
    if (path.startsWith('/repos/MissK/snakie-courses/contents/') && method === 'PUT') return res(201, {})
    return res(500, { message: `unexpected ${method} ${path}` })
  }
  return { fetchFn, calls }
}

const share = { slug: 'year-8-robotics', title: 'Year 8 robotics', zip: new Uint8Array([80, 75, 3, 4]) }

describe('share a course through GitHub', () => {
  it('makes the snakie-courses repository the first time, then adds the zip', async () => {
    const gh = fakeGithub({ repo: false, file: false })
    const out = await shareCourse(gh.fetchFn, 't', share, { pauseMs: 0 })
    expect(out).toEqual({
      rawUrl: 'https://raw.githubusercontent.com/MissK/snakie-courses/main/year-8-robotics.zip',
      repoUrl: 'https://github.com/MissK/snakie-courses',
      created: true
    })
    const made = gh.calls.find((c) => c.path === '/user/repos')
    expect(made?.body).toMatchObject({ name: 'snakie-courses', auto_init: true })
    const put = gh.calls.find((c) => c.method === 'PUT')
    expect(put?.body).toMatchObject({ content: 'UEsDBA==', branch: 'main' })
    expect(put?.body?.sha).toBeUndefined()
  })

  it('replaces the zip in place, so the class link stays the same', async () => {
    const gh = fakeGithub({ repo: true, file: true })
    const out = await shareCourse(gh.fetchFn, 't', share, { pauseMs: 0 })
    expect(out.created).toBe(false)
    expect(gh.calls.some((c) => c.path === '/user/repos')).toBe(false)
    expect(gh.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ sha: 'abc' })
  })

  it('names the zip after the course', () => {
    expect(courseZipPath('Year 8 Robotics!')).toBe('year-8-robotics.zip')
    expect(courseZipPath('')).toBe('course.zip')
  })
})
