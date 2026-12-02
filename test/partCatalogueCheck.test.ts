import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { parse } from 'yaml'
import {
  allowedCodeUrl,
  checkCataloguePart,
  singlePartChange,
  sniffImage,
  svgProblem,
  type CatalogueFile
} from '../src/shared/part-catalogue-check'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])

const PART = {
  id: 'tiny-sensor',
  name: 'Tiny sensor',
  image: 'image.png',
  headers: [{ edge: 'top', pins: [{ name: 'GND', type: 'gnd' }] }]
}
const FILES: CatalogueFile[] = [
  { path: 'parts.yml', size: 300 },
  { path: 'image.png', size: 50_000, head: PNG }
]
const check = (over: Partial<{ folder: string; files: CatalogueFile[]; part: unknown }> = {}) =>
  checkCataloguePart({ folder: 'tiny-sensor', files: FILES, part: PART, ...over })
const codes = (r: ReturnType<typeof check>): string[] => r.problems.map((p) => p.code)

describe('checkCataloguePart (#1443)', () => {
  it('passes a small valid part', () => {
    expect(check()).toEqual({ ok: true, problems: [] })
  })

  it('needs parts.yml, a name and a pin', () => {
    expect(codes(check({ files: [FILES[1]] }))).toContain('no-parts-yml')
    expect(codes(check({ part: { ...PART, name: '' } }))).toContain('needs-name')
    expect(codes(check({ part: { ...PART, headers: [] } }))).toContain('needs-pins')
    expect(codes(check({ part: 'nope' }))).toEqual(['not-a-part'])
  })

  it('matches the folder to the id, and keeps folder names plain', () => {
    expect(codes(check({ part: { ...PART, id: 'other' } }))).toContain('id-mismatch')
    expect(codes(check({ folder: 'Tiny Sensor' }))).toContain('folder-name')
  })

  it('refuses a part that sets its own tier', () => {
    expect(codes(check({ part: { ...PART, verified: true } }))).toContain('tier-field')
    expect(codes(check({ part: { ...PART, tier: 'verified' } }))).toContain('tier-field')
  })

  it('refuses unsafe paths and unknown file types', () => {
    for (const path of ['../x.png', '/etc/passwd', '.github/x.yml', 'a/b/c.md', 'bad name.md']) {
      expect(codes(check({ files: [...FILES, { path, size: 1 }] }))).toContain('file-name')
    }
    expect(codes(check({ files: [...FILES, { path: 'run.sh', size: 1 }] }))).toContain('file-type')
    expect(codes(check({ files: [...FILES, { path: 'x.html', size: 1 }] }))).toContain('file-type')
  })

  it('sniffs images instead of trusting the extension', () => {
    expect(sniffImage(PNG)).toBe('png')
    expect(sniffImage(JPG)).toBe('jpeg')
    const r = check({ files: [FILES[0], { path: 'image.png', size: 10, head: JPG }] })
    expect(codes(r)).toContain('image-mismatch')
    expect(r.problems[0].message).toMatch(/really a JPEG.*\.jpg/)
    expect(codes(check({ files: [FILES[0], { path: 'image.png', size: 10, head: new Uint8Array(12) }] }))).toContain('image-mismatch')
  })

  it('keeps sizes in bounds', () => {
    expect(codes(check({ files: [FILES[0], { path: 'image.png', size: 6_000_000, head: PNG }] }))).toContain('file-too-big')
    expect(codes(check({ files: [...FILES, { path: 'model.stl', size: 9 * 1024 * 1024 }] }))).toContain('file-too-big')
    expect(codes(check({ files: [...FILES, { path: 'help.md', size: 300_000 }] }))).toContain('file-too-big')
  })

  it('refuses active SVG content', () => {
    expect(svgProblem('<svg><rect/></svg>')).toBeNull()
    expect(svgProblem('<svg><script>x</script></svg>')).toMatch(/script/)
    expect(svgProblem('<svg onload="x()"></svg>')).toMatch(/event handler/)
    expect(svgProblem('<svg><a href="javascript:x">a</a></svg>')).toMatch(/javascript/)
    expect(svgProblem('<svg><image href="https://evil.example/x.png"/></svg>')).toMatch(/internet/)
    expect(svgProblem('<svg><foreignObject/></svg>')).toMatch(/HTML/)
    const r = check({ files: [...FILES, { path: 'icon.svg', size: 40, text: '<svg><script/></svg>' }] })
    expect(codes(r)).toContain('svg-unsafe')
  })

  it('needs every file parts.yml mentions', () => {
    const r = check({ part: { ...PART, help: 'help.md', rear: { image: 'back.jpg' } } })
    expect(r.problems.filter((p) => p.code === 'missing-file').map((p) => p.file)).toEqual(['help.md', 'back.jpg'])
  })

  it('limits where driver code comes from and where it lands', () => {
    const withDriver = (d: object): string[] => codes(check({ part: { ...PART, drivers: [d] } }))
    expect(withDriver({ source: 'module:bme280', target: 'lib' })).toEqual([])
    expect(withDriver({ source: 'github:org/repo', target: 'lib' })).toEqual([])
    expect(withDriver({ source: 'https://raw.githubusercontent.com/o/r/main/x.py', target: 'lib/x.py' })).toEqual([])
    expect(withDriver({ source: 'https://evil.example/x.py', target: 'lib/x.py' })).toContain('driver-host')
    expect(withDriver({ source: 'http://github.com/o/r/x.py', target: 'lib/x.py' })).toContain('driver-host')
    expect(withDriver({ source: 'x.py', target: 'lib/x.py' })).toContain('missing-file')
    expect(withDriver({ source: 'module:x', target: 'main.py' })).toContain('driver-target')
    expect(withDriver({ source: 'module:x', target: '/boot.py' })).toContain('driver-target')
    expect(withDriver({ source: 'module:x', target: 'lib/../main.py' })).toContain('driver-target')
    expect(withDriver({ source: 'module:x', target: 'lib/main.py' })).toEqual([])
  })

  it('checks library links', () => {
    expect(codes(check({ part: { ...PART, library: { url: 'https://github.com/o/r' } } }))).toEqual([])
    expect(codes(check({ part: { ...PART, library: { url: 'https://evil.example/r' } } }))).toContain('link-host')
    expect(codes(check({ part: { ...PART, library: { docs: 'http://vendor.example' } } }))).toContain('link-host')
    expect(allowedCodeUrl('https://sub.github.com/x')).toBe(true)
    expect(allowedCodeUrl('https://github.com.evil.example/x')).toBe(false)
  })

  it('words every problem for the maker, never as a stack trace', () => {
    const r = check({ folder: 'BAD', files: [{ path: '../x', size: 1 }], part: { verified: 1 } })
    for (const p of r.problems) {
      expect(p.message.charAt(0)).toBe(p.message.charAt(0).toUpperCase())
      expect(p.message).not.toMatch(/undefined|null|\[object/)
    }
  })

  it('passes the Standard library apart from its oversized photos', () => {
    const root = 'examples/parts/snakie-standard'
    const failing: string[] = []
    for (const d of readdirSync(root)) {
      const dir = `${root}/${d}`
      if (!existsSync(`${dir}/parts.yml`)) continue
      const files: CatalogueFile[] = []
      const walk = (rel: string): void => {
        for (const n of readdirSync(`${dir}/${rel}`)) {
          const r = rel ? `${rel}/${n}` : n
          const st = statSync(`${dir}/${r}`)
          if (st.isDirectory()) walk(r)
          else {
            const buf = readFileSync(`${dir}/${r}`)
            files.push({ path: r, size: st.size, head: new Uint8Array(buf.subarray(0, 16)), text: /\.svg$/.test(n) ? buf.toString('utf-8') : undefined })
          }
        }
      }
      walk('')
      const res = checkCataloguePart({ folder: d, files, part: parse(readFileSync(`${dir}/parts.yml`, 'utf-8')) })
      for (const p of res.problems) failing.push(`${d}: ${p.code}`)
    }
    // Only too-big photos, which get shrunk when the catalogue is seeded.
    expect(failing.filter((f) => !f.endsWith('file-too-big'))).toEqual([])
  })
})

describe('singlePartChange (#1443)', () => {
  it('auto-merges only a pull request that touches one part folder', () => {
    expect(singlePartChange(['parts/bme280/parts.yml', 'parts/bme280/image.png'])).toEqual({ ok: true, folder: 'bme280', outside: [] })
    expect(singlePartChange(['parts/a/parts.yml', 'parts/b/parts.yml']).ok).toBe(false)
    expect(singlePartChange(['parts/a/parts.yml', 'verified.yml'])).toMatchObject({ ok: false, outside: ['verified.yml'] })
    expect(singlePartChange(['.github/workflows/automerge.yml']).ok).toBe(false)
    expect(singlePartChange(['parts/a/../../verified.yml']).ok).toBe(false)
    expect(singlePartChange([]).ok).toBe(false)
  })
})
