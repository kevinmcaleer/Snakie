#!/usr/bin/env node
// Design lint (#1275, epic #1377): stylesheets may not ADD raw design values.
//
// Counts, per stylesheet, outside the root token blocks:
//   colors      raw hex / rgb() / hsl() colours (a var() fallback doesn't count)
//   fontSizes   font-size not taken from a token
//   fontFamily  font-family / font shorthand not taken from a token
//   spacing     padding / margin / gap / inset values off the 4px grid
//   legacy      var() of a retired chrome token (--text, --text-muted, --border,
//               --bg, --bg-elevated, --bg-sunken): use --head, --txt2,
//               --shellbd, --shell, --panel, --panel2 (#1275)
//
// The committed baseline (scripts/design/lint-baseline.json) holds today's
// counts. A file may only go DOWN; a new file starts at zero. When you remove
// raw values, run `npm run lint:design -- --update` to lower the baseline.
//
//   npm run lint:design             check (exit 1 on any increase)
//   npm run lint:design -- --update rewrite the baseline (never raises a count
//                                   unless --allow-increase is also passed)

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stylesheets, parseRules, rel } from './css-utils.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const BASELINE = join(HERE, 'lint-baseline.json')
export const KINDS = ['colors', 'fontSizes', 'fontFamily', 'spacing', 'legacy']

const LEGACY_RE = /var\(--(?:text|text-muted|border|bg|bg-elevated|bg-sunken)\s*[,)]/g
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)/g
const SPACING = /^(padding|margin|gap|row-gap|column-gap|inset)(-|$)/
const isRootBlock = (r) =>
  r.selectors.every(
    (s) => /^:root(\[data-(theme|density)=['"]?[\w-]+['"]?\])?$/.test(s) || /^:root,?$/.test(s)
  )
const toPx = (v) => (v.endsWith('px') ? parseFloat(v) : parseFloat(v) * 16)
const offGrid = (v) => Math.abs(toPx(v) / 4 - Math.round(toPx(v) / 4)) > 0.01

/** Counts per file: { 'src/renderer/src/x.css': { colors, fontSizes, fontFamily, spacing } } */
export function measure(files = stylesheets()) {
  const out = {}
  for (const f of files) {
    const rules = parseRules(readFileSync(f, 'utf8'))
    const c = { colors: 0, fontSizes: 0, fontFamily: 0, spacing: 0, legacy: 0 }
    for (const r of rules) {
      if (isRootBlock(r)) continue
      for (const d of r.decls) {
        const v = d.value.replace(/var\((--[\w-]+)\s*,[^)]*\)/g, 'var($1)')
        c.colors += (v.match(COLOR_RE) || []).length
        c.legacy += (d.value.match(LEGACY_RE) || []).length
        if (d.prop.startsWith('--')) continue
        if (d.prop === 'font-size' && !/var\(|^(inherit|inherit|1em|100%|smaller|larger)$/.test(v))
          c.fontSizes++
        if (d.prop === 'font-family' && !/^var\(|^(inherit|monospace)$/.test(v)) c.fontFamily++
        if (d.prop === 'font' && !/var\(|^inherit$/.test(v)) c.fontFamily++
        if (SPACING.test(d.prop))
          for (const m of v.matchAll(/-?\d*\.?\d+(px|rem|em)\b/g))
            if (parseFloat(m[0]) !== 0 && offGrid(m[0].replace(/^-/, ''))) c.spacing++
      }
    }
    if (KINDS.some((k) => c[k])) out[rel(f)] = c
  }
  return out
}

export function loadBaseline() {
  return existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')).files : {}
}

/** Increases over the baseline, as readable lines. Empty means pass. */
export function compare(now, base) {
  const bad = []
  for (const [file, c] of Object.entries(now))
    for (const k of KINDS) {
      const was = base[file]?.[k] ?? 0
      if (c[k] > was) bad.push(`${file}: ${k} ${was} → ${c[k]}`)
    }
  return bad
}

const totals = (m) =>
  Object.fromEntries(KINDS.map((k) => [k, Object.values(m).reduce((n, c) => n + c[k], 0)]))

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2)
  const now = measure()
  const base = loadBaseline()
  if (argv.includes('--update')) {
    const bad = compare(now, base)
    if (bad.length && !argv.includes('--allow-increase')) {
      console.error('Refusing to raise the baseline:\n  ' + bad.join('\n  '))
      process.exit(1)
    }
    const sorted = Object.fromEntries(Object.entries(now).sort(([a], [b]) => a.localeCompare(b)))
    writeFileSync(
      BASELINE,
      JSON.stringify(
        {
          note: 'Counts may only go down. See scripts/design/lint-design.mjs.',
          totals: totals(now),
          files: sorted
        },
        null,
        2
      ) + '\n'
    )
    console.log('Baseline written:', JSON.stringify(totals(now)))
  } else {
    const bad = compare(now, base)
    console.log(
      'Raw design values now:',
      JSON.stringify(totals(now)),
      'baseline:',
      JSON.stringify(totals(base))
    )
    if (bad.length) {
      console.error(
        '\nNew raw design values. Use a token from flat.css (colours, --d-* sizes, --font-*),\n' +
          'the Flat names instead of retired ones, or a 4px-grid spacing value:\n  ' +
          bad.join('\n  ')
      )
      process.exit(1)
    }
    console.log('lint:design passed.')
  }
}
