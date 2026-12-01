import { describe, expect, it } from 'vitest'
import { measure, loadBaseline, compare } from '../scripts/design/lint-design.mjs'

/**
 * Design lint guard (#1275, epic #1377). Stylesheets may not add raw colours,
 * font sizes, font families or off-grid spacing: the committed baseline only
 * goes down. Run `npm run lint:design -- --update` after removing raw values.
 */
describe('lint:design', () => {
  it('adds no raw design values over the committed baseline', () => {
    const bad: string[] = compare(measure(), loadBaseline())
    expect(
      bad,
      'use a flat.css token or a 4px-grid value; see scripts/design/lint-design.mjs'
    ).toEqual([])
  })

  it('catches a new raw colour', () => {
    const now = { 'src/renderer/src/x.css': { colors: 1, fontSizes: 0, fontFamily: 0, spacing: 0 } }
    expect(compare(now, {})).toEqual(['src/renderer/src/x.css: colors 0 → 1'])
  })
})

describe('design:contrast in CI (#1275)', () => {
  it('every graded token pairing passes WCAG AA in both skins', async () => {
    const { execFileSync } = await import('node:child_process')
    let out = ''
    try {
      out = execFileSync('node', ['scripts/check-contrast.mjs'], { encoding: 'utf8' })
    } catch (e) {
      out = String((e as { stdout?: string }).stdout ?? e)
    }
    expect(out).toMatch(/: 0 failing\./)
  })
})
