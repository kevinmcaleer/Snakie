import { describe, it, expect } from 'vitest'
import {
  driverFileFallbacks,
  isMissingFileError,
  missingDriverFileMessage
} from '../src/shared/part-driver-file'

describe('driver file fallbacks', () => {
  it('a Standard part looks in the bundle, then the catalogue', () => {
    expect(driverFileFallbacks('snakie-standard', 'sg90', 'servo.py')).toEqual({
      bundled: true,
      catalogueUrl: 'https://raw.githubusercontent.com/kevinmcaleer/snakie-parts/main/parts/sg90/servo.py'
    })
  })

  it('a Community part looks in the catalogue only', () => {
    const f = driverFileFallbacks('snakie-community', 'my-sensor', 'drv.py')
    expect(f.bundled).toBe(false)
    expect(f.catalogueUrl).toMatch(/parts\/my-sensor\/drv\.py$/)
  })

  it("the user's own parts have nowhere else to look", () => {
    expect(driverFileFallbacks('my-parts', 'sg90', 'servo.py')).toEqual({ bundled: false, catalogueUrl: null })
  })

  it('never builds a path or URL from an unsafe name', () => {
    for (const bad of ['../secret.py', '/etc/passwd', 'a/b/c.py', '', '..']) {
      expect(driverFileFallbacks('snakie-standard', 'sg90', bad)).toEqual({ bundled: false, catalogueUrl: null })
    }
  })
})

describe('missing driver file wording', () => {
  it('says what is missing and what to do, with no path or error code', () => {
    const msg = missingDriverFileMessage('servo.py', { triedCatalogue: true })
    expect(msg).toContain('servo.py')
    expect(msg).toContain('Retry install')
    expect(msg).not.toMatch(/ENOENT|\/Users\/|Application Support|no such file/i)
  })

  it("points a user's own part to the Part editor", () => {
    const msg = missingDriverFileMessage('lib/x.py', { triedCatalogue: false })
    expect(msg).toContain('x.py')
    expect(msg).toContain('Show parts')
  })

  it('recognises a missing file', () => {
    expect(isMissingFileError(Object.assign(new Error('x'), { code: 'ENOENT' }))).toBe(true)
    expect(isMissingFileError(Object.assign(new Error('x'), { code: 'EACCES' }))).toBe(false)
    expect(isMissingFileError(null)).toBe(false)
  })
})
