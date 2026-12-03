import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'

/**
 * #1436: a Verified part fixed in the catalogue reaches a desktop install. The
 * catalogue's copy (kept in `<parts>/.catalogue-verified/`) stands in for the
 * bundled one when the Standard library syncs, under the same rules as a newer
 * bundle: untouched parts take it, edited ones keep their edits.
 *
 * Its own file, because `seedStandardLibrary` memoises its first run.
 */

const ROOT = vi.hoisted(
  () => `${(process.env.TMPDIR || '/tmp').replace(/\/$/, '')}/snakie-1436-seed-${process.pid}`
)
const USER_DATA = `${ROOT}/userData`
const RESOURCES = `${ROOT}/resources`

vi.mock('electron', () => ({
  app: { getPath: () => USER_DATA, isPackaged: true }
}))

const { resyncStandardLibrary } = await import('../src/main/parts/library')

const LIB = 'snakie-standard'
const bundleLib = join(RESOURCES, 'examples', 'parts', LIB)
const localLib = join(USER_DATA, 'parts', LIB)
const newer = join(USER_DATA, 'parts', '.catalogue-verified')

const partYaml = (id: string, version: string, extra = ''): string =>
  [`id: ${id}`, `name: ${id}`, `version: ${version}`, 'headers: []', extra, ''].join('\n')
const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

const write = (dir: string, files: Record<string, string>): void => {
  mkdirSync(dir, { recursive: true })
  for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, n), t, 'utf-8')
}

beforeAll(async () => {
  rmSync(ROOT, { recursive: true, force: true })
  write(bundleLib, { 'library.yml': 'id: snakie-standard\nname: Standard\nversion: 1.0.0\n' })
  for (const id of ['untouched', 'edited']) write(join(bundleLib, id), { 'parts.yml': partYaml(id, '0.1.0') })

  // Seeded from that bundle; `edited` changed by the user since.
  write(join(localLib, 'untouched'), { 'parts.yml': partYaml('untouched', '0.1.0') })
  write(join(localLib, 'edited'), { 'parts.yml': partYaml('edited', '0.1.0', 'description: mine') })
  writeFileSync(
    join(localLib, '.snakie-seed.json'),
    JSON.stringify({
      version: '1.0.0',
      parts: { untouched: sha(partYaml('untouched', '0.1.0')), edited: sha(partYaml('edited', '0.1.0')) }
    })
  )

  // The catalogue's newer copies: a back photo for both, and a part made
  // Verified after this build shipped.
  write(join(newer, 'untouched'), { 'parts.yml': partYaml('untouched', '0.1.0', 'rear:\n  image: rear.png'), 'rear.png': 'png' })
  write(join(newer, 'edited'), { 'parts.yml': partYaml('edited', '0.1.0', 'rear:\n  image: rear.png'), 'rear.png': 'png' })
  write(join(newer, 'promoted'), { 'parts.yml': partYaml('promoted', '1.0.0') })

  ;(process as NodeJS.Process & { resourcesPath: string }).resourcesPath = RESOURCES
  await resyncStandardLibrary()
})

afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

describe('catalogue fixes to Verified parts on the desktop (#1436)', () => {
  it('an untouched part takes the catalogue copy, files and all', () => {
    expect(readFileSync(join(localLib, 'untouched', 'parts.yml'), 'utf-8')).toContain('rear.png')
    expect(existsSync(join(localLib, 'untouched', 'rear.png'))).toBe(true)
  })

  it('an edited part keeps the edit and only gains what it lacks', () => {
    const yml = readFileSync(join(localLib, 'edited', 'parts.yml'), 'utf-8')
    expect(yml).toContain('description: mine')
    expect(yml).toContain('rear.png')
    expect(existsSync(join(localLib, 'edited', 'rear.png'))).toBe(true)
  })

  it('a part made Verified since this build arrives too', () => {
    expect(existsSync(join(localLib, 'promoted', 'parts.yml'))).toBe(true)
  })
})
