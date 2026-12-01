import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// Plain ESM build script — allowJs resolves it, no type declarations needed.
import {
  buildTokens,
  staleFiles,
  serialise,
  writeTokens,
  parseShadow
} from '../scripts/design/tokens.mjs'

/**
 * The Tokens Studio export in `docs/design/tokens/` (#1274) is generated from
 * the CSS. This is `npm run design:tokens -- --check` as a test, so CI fails
 * when a token changes in index.css / flat.css without the JSON being
 * regenerated.
 */
describe('design token export', () => {
  const built = buildTokens()

  it('matches the committed JSON (run `npm run design:tokens` if this fails)', () => {
    expect(staleFiles()).toEqual([])
  })

  it('flags a stale file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'snakie-tokens-'))
    writeTokens(dir, built)
    expect(staleFiles(dir, built)).toEqual([])
    const p = join(dir, 'color-dark.json')
    writeFileSync(p, readFileSync(p, 'utf8').replace('#3fb97a', '#000000'))
    expect(staleFiles(dir, built)).toEqual(['color-dark.json'])
  })

  it('reads the real cascade: flat.css wins over index.css', () => {
    const light = built['color-light.json'].color
    const dark = built['color-dark.json'].color
    // index.css has --green #26a269 in both skins; flat.css overrides it.
    expect(light.action.default.$value).toBe('#1d8150')
    expect(dark.action.default.$value).toBe('#3fb97a')
    // var() chains are resolved per skin.
    expect(light.danger.ink.$value).toBe(light.danger.default.$value)
    expect(dark.sel.ink.$value).toBe('#ffffff')
  })

  it('has the same token names in both skins', () => {
    const paths = (o: Record<string, unknown>, p = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === 'object' && '$value' in v
          ? [p + k]
          : paths(v as Record<string, unknown>, `${p}${k}.`)
      )
    expect(paths(built['color-light.json'])).toEqual(paths(built['color-dark.json']))
  })

  it('declares both themes and the set order', () => {
    expect(built['$themes.json'].map((t: { name: string }) => t.name)).toEqual(['Light', 'Dark'])
    expect(built['$metadata.json'].tokenSetOrder).toEqual(['core', 'color-light', 'color-dark'])
    expect(serialise({ a: 1 })).toBe('{\n  "a": 1\n}\n')
  })

  it('exports both densities', () => {
    const d = built['core.json'].density
    expect(d.compact['control-h'].$value).toBe('32px')
    expect(d.comfortable['control-h'].$value).toBe('40px')
    expect(d.comfortable['toolbar-h'].$value).toBe('56px')
  })

  it('parses a float shadow', () => {
    expect(parseShadow('0 8px 24px rgba(0, 0, 0, 0.45)')).toEqual({
      x: '0',
      y: '8',
      blur: '24',
      spread: '0',
      color: 'rgba(0, 0, 0, 0.45)',
      type: 'dropShadow'
    })
  })
})
