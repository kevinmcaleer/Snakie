#!/usr/bin/env node
// Token and pattern audit (#1273, design system pass 1 of epic #1377 Flat).
//
// Measures how far the renderer's styling is from one token system, so pass 2
// (#1274) can decide the token set and pass 3 (#1275) can set a lint baseline:
//
//   1. Root tokens per skin, parity gaps, undefined and unused tokens
//   2. Raw colour / font-size / font-family / spacing / radius / shadow /
//      z-index values written outside the root token blocks
//   3. Theme scoping: rules written per skin, file by file
//   4. var() fallbacks that carry a literal value
//   5. Colour literals in TS/TSX
//   6. UI pattern sprawl (how many bespoke buttons, chips, dialogs, tabs …)
//   7. Soft Shell residue per stylesheet (gradients, insets, skin rules) — #1378
//   8. Which component sheets out-rank flat.css once `:root:not(#flat)` goes
//
// Measuring only. `--json` prints everything as JSON; `--top N` widens lists.
//   npm run design:audit
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  RENDERER,
  walk,
  rel,
  stylesheets,
  parseRules,
  stripComments,
  specificity,
  cmpSpec,
  specStr,
  rootTokens,
  splitTop
} from './design/css-utils.mjs'

const argv = process.argv.slice(2)
const JSON_OUT = argv.includes('--json')
const TOP = Number(argv[argv.indexOf('--top') + 1]) || 12

const files = stylesheets()
const sheets = files.map((f) => ({ file: rel(f), src: readFileSync(f, 'utf8') }))
for (const s of sheets) s.rules = parseRules(s.src)
const tsx = walk(RENDERER, (n) => /\.(ts|tsx)$/.test(n) && !n.endsWith('.d.ts')).map((f) => ({
  file: rel(f),
  src: stripComments(readFileSync(f, 'utf8'))
}))

const report = {}
const isRootBlock = (r) =>
  r.selectors.every((s) => /^:root(\[data-theme=['"]?(dark|skeuomorph)['"]?\])?$/.test(s))
const tally = (arr) => {
  const m = new Map()
  for (const x of arr) m.set(x, (m.get(x) || 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}

// --- 1. Tokens -------------------------------------------------------------
const tok = rootTokens(files)
const names = new Set([...tok.light.keys(), ...tok.dark.keys()])
const referenced = new Set()
for (const { src } of [...sheets, ...tsx])
  for (const m of src.matchAll(/var\(\s*(--[\w-]+)/g)) referenced.add(m[1])
for (const { src } of tsx)
  for (const m of src.matchAll(/['"`](--[\w-]+)['"`]/g)) referenced.add(m[1])
// tokens declared anywhere (scoped component tokens count as defined)
const declaredAnywhere = new Set()
for (const s of sheets)
  for (const r of s.rules)
    for (const d of r.decls) if (d.prop.startsWith('--')) declaredAnywhere.add(d.prop)
for (const { src } of tsx)
  for (const m of src.matchAll(/['"](--[\w-]+)['"]\s*[:,]/g)) declaredAnywhere.add(m[1])
const sameBoth = [...names].filter((n) => tok.light.get(n)?.value === tok.dark.get(n)?.value)
const definedByFile = tally(tok.defs.map((d) => d.file))
report.tokens = {
  light: tok.light.size,
  dark: tok.dark.size,
  total: names.size,
  lightOnly: [...names].filter((n) => !tok.dark.has(n)),
  darkOnly: [...names].filter((n) => !tok.light.has(n)),
  sameInBothSkins: sameBoth.length,
  redefinitions: tok.defs.length,
  definedByFile,
  overriddenInFlat: [...names].filter(
    (n) =>
      tok.defs.some((d) => d.name === n && d.file.endsWith('index.css')) &&
      tok.defs.some((d) => d.name === n && d.file.endsWith('flat.css'))
  ).length,
  rootUnused: [...names].filter((n) => !referenced.has(n)).sort(),
  undefinedReferenced: [...referenced]
    .filter((n) => /^--[a-z]/i.test(n) && !names.has(n) && !declaredAnywhere.has(n))
    .sort(),
  componentScopedTokens: [...declaredAnywhere].filter((n) => !names.has(n)).length
}

// --- 2. Raw values outside the root token blocks --------------------------
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\([^)]*\)/g
const raw = {
  colors: [],
  fontSizes: [],
  fontFamilies: [],
  spacing: [],
  radius: [],
  shadows: [],
  zIndex: [],
  colorByFile: new Map()
}
const SPACING = /^(padding|margin|gap|row-gap|column-gap|inset|top|right|bottom|left)(-|$)/
for (const s of sheets) {
  for (const r of s.rules) {
    if (isRootBlock(r)) continue
    for (const d of r.decls) {
      const v = d.value.replace(/var\([^()]*(\([^()]*\))*[^()]*\)/g, (m) =>
        /,/.test(m) ? m : 'var()'
      )
      if (d.prop.startsWith('--')) {
        // component-scoped custom properties holding a raw colour still count
        const cs = d.value.match(COLOR_RE) || []
        raw.colors.push(...cs)
        if (cs.length) raw.colorByFile.set(s.file, (raw.colorByFile.get(s.file) || 0) + cs.length)
        continue
      }
      const vNoFallback = d.value.replace(/var\((--[\w-]+)\s*,[^)]*\)/g, 'var($1)')
      const cs = vNoFallback.match(COLOR_RE) || []
      raw.colors.push(...cs.map((c) => c.toLowerCase().replace(/\s+/g, '')))
      if (cs.length) raw.colorByFile.set(s.file, (raw.colorByFile.get(s.file) || 0) + cs.length)
      if (d.prop === 'font-size' && !/var\(/.test(v)) raw.fontSizes.push(d.value)
      if (
        d.prop === 'font-family' &&
        !/^var\(/.test(d.value) &&
        !/^(inherit|monospace)$/.test(d.value)
      )
        raw.fontFamilies.push(d.value)
      if (d.prop === 'font' && !/var\(|^inherit$/.test(d.value)) raw.fontFamilies.push(d.value)
      if (SPACING.test(d.prop))
        for (const m of vNoFallback.matchAll(/-?\d*\.?\d+(px|rem|em)\b/g))
          if (parseFloat(m[0]) !== 0) raw.spacing.push(m[0].replace(/^-/, ''))
      if (/radius/.test(d.prop) && !/^var\(/.test(d.value)) raw.radius.push(d.value)
      if (d.prop === 'box-shadow' && !/^(none|var\([^,]*\))$/.test(d.value))
        raw.shadows.push(d.value)
      if (d.prop === 'z-index') raw.zIndex.push(d.value)
    }
  }
}
// rem/em at the 16px root; the proposed scale is a 4px base (#1274)
const toPx = (v) => (v.endsWith('px') ? parseFloat(v) : parseFloat(v) * 16)
const offGrid = (vals) => vals.filter((v) => Math.abs(toPx(v) / 4 - Math.round(toPx(v) / 4)) > 0.01)
report.raw = {
  colors: {
    uses: raw.colors.length,
    distinct: new Set(raw.colors).size,
    top: tally(raw.colors).slice(0, TOP),
    byFile: [...raw.colorByFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP)
  },
  fontSizes: {
    uses: raw.fontSizes.length,
    distinct: new Set(raw.fontSizes).size,
    top: tally(raw.fontSizes).slice(0, TOP)
  },
  fontFamilies: {
    uses: raw.fontFamilies.length,
    distinct: new Set(raw.fontFamilies).size,
    top: tally(raw.fontFamilies).slice(0, TOP)
  },
  spacing: {
    uses: raw.spacing.length,
    distinct: new Set(raw.spacing).size,
    offFourPxGridUses: offGrid(raw.spacing).length,
    offFourPxGridDistinct: new Set(offGrid(raw.spacing)).size,
    top: tally(raw.spacing).slice(0, TOP)
  },
  radius: {
    uses: raw.radius.length,
    distinct: new Set(raw.radius).size,
    top: tally(raw.radius).slice(0, TOP)
  },
  shadows: {
    uses: raw.shadows.length,
    distinct: new Set(raw.shadows).size,
    top: tally(raw.shadows).slice(0, 6)
  },
  zIndex: {
    uses: raw.zIndex.length,
    distinct: new Set(raw.zIndex).size,
    values: tally(raw.zIndex)
      .map(([v]) => v)
      .sort((a, b) => parseFloat(a) - parseFloat(b))
  }
}

// --- 3. Theme scoping ------------------------------------------------------
const skinSel = (s, skin) => new RegExp(`\\[data-theme=['"]?${skin}['"]?\\]`).test(s)
const scoping = sheets
  .map((s) => {
    const r = s.rules.filter((x) => !isRootBlock(x))
    return {
      file: s.file,
      light: r.filter((x) => x.selectors.some((q) => skinSel(q, 'skeuomorph'))).length,
      dark: r.filter((x) => x.selectors.some((q) => skinSel(q, 'dark'))).length
    }
  })
  .filter((x) => x.light || x.dark)
  .sort((a, b) => b.light + b.dark - (a.light + a.dark))
report.scoping = {
  lightRules: scoping.reduce((n, x) => n + x.light, 0),
  darkRules: scoping.reduce((n, x) => n + x.dark, 0),
  files: scoping.length,
  unmirrored: scoping.filter((x) => (x.light === 0) !== (x.dark === 0)).map((x) => x.file),
  byFile: scoping
}

// --- 4. var() literal fallbacks ------------------------------------------
const fallbacks = []
for (const s of sheets)
  for (const m of stripComments(s.src).matchAll(
    /var\(\s*(--[\w-]+)\s*,\s*([^()]*(?:\([^()]*\))?[^()]*)\)/g
  ))
    if (!/^\s*var\(/.test(m[2])) fallbacks.push({ file: s.file, token: m[1], value: m[2].trim() })
const colourFallbacks = fallbacks.filter((f) => /^(#|rgb|hsl)/.test(f.value))
report.fallbacks = {
  literal: fallbacks.length,
  colour: colourFallbacks.length,
  topTokens: tally(colourFallbacks.map((f) => f.token)).slice(0, TOP),
  byFile: tally(fallbacks.map((f) => f.file)).slice(0, TOP)
}

// --- 5. TS/TSX colour literals ------------------------------------------
const tsColours = []
for (const f of tsx) {
  if (/\/(test|__tests__)\//.test(f.file)) continue
  const strings = f.src.match(/(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g) || []
  for (const str of strings)
    for (const c of str.match(
      /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])|\b(?:rgba?|hsla?)\([^)]*\)/g
    ) || [])
      tsColours.push({ file: f.file, c })
}
report.tsColours = {
  uses: tsColours.length,
  distinct: new Set(tsColours.map((x) => x.c.toLowerCase())).size,
  files: new Set(tsColours.map((x) => x.file)).size,
  byFile: tally(tsColours.map((x) => x.file)).slice(0, TOP)
}

// --- 6. Pattern sprawl -----------------------------------------------------
const classes = new Set()
for (const s of sheets)
  for (const r of s.rules)
    for (const sel of r.selectors)
      for (const m of sel.matchAll(/\.([a-zA-Z][\w-]*)/g)) classes.add(m[1])
const PATTERNS = {
  button: /(^|[-_])(btn|button)s?($|[-_])/,
  'segmented control': /(^|[-_])(seg|segment|segmented|toggle-group)s?($|[-_])/,
  tabs: /(^|[-_])tabs?($|[-_])/,
  'dialog / modal / sheet': /(^|[-_])(dialog|modal|sheet|overlay|backdrop)($|[-_])/,
  'badge / chip / pill / tag': /(^|[-_])(badge|chip|pill|tag)s?($|[-_])/,
  'panel / section header': /(^|[-_])(head|header|title|heading)($|[-_])/,
  'empty state': /(^|[-_])empty($|[-_])/,
  'notice / banner / toast': /(^|[-_])(notice|banner|toast|alert|callout)s?($|[-_])/,
  'tooltip / popover / menu': /(^|[-_])(tip|tooltip|popover|popup|menu|dropdown)s?($|[-_])/,
  'input / select / search': /(^|[-_])(input|select|search|field|textarea)s?($|[-_])/,
  card: /(^|[-_])cards?($|[-_])/,
  'list / tree row': /(^|[-_])(row|item|node)s?($|[-_])/,
  'icon button': /(^|[-_])(icon-btn|iconbtn|icon-button)($|[-_])/
}
const blockOf = (c) => c.split('__')[0].replace(/--.*$/, '')
report.patterns = Object.entries(PATTERNS).map(([name, re]) => {
  const hits = [...classes].filter((c) => re.test(c.toLowerCase()) && !c.includes('--'))
  return {
    pattern: name,
    classes: hits.length,
    components: new Set(hits.map(blockOf)).size,
    sample: hits.slice(0, 6)
  }
})
report.patterns.totalClasses = classes.size

// --- 7. Soft Shell residue per stylesheet (#1378) -------------------------
report.residue = sheets
  .map((s) => {
    let gradients = 0
    let insets = 0
    let skinRules = 0
    const lines = new Set()
    for (const r of s.rules) {
      if (isRootBlock(r)) continue
      if (r.selectors.some((q) => skinSel(q, 'skeuomorph') || skinSel(q, 'dark'))) {
        skinRules++
        lines.add(r.line)
      }
      for (const d of r.decls) {
        if (/(linear|radial|conic)-gradient\(/.test(d.value) && !/^--/.test(d.prop)) {
          gradients++
          lines.add(r.line)
        }
        if (d.prop === 'box-shadow' && /\binset\b/.test(d.value)) {
          insets++
          lines.add(r.line)
        }
      }
    }
    return {
      file: s.file,
      gradients,
      insets,
      skinRules,
      rulesTouched: lines.size,
      total: gradients + insets + skinRules
    }
  })
  .filter((x) => x.total)
  .sort((a, b) => b.total - a.total)

// --- 8. flat.css prefix dependency ---------------------------------------
const flat = sheets.find((s) => s.file.endsWith('src/flat.css'))
const PREFIX = /^:root(\[data-theme=['"]?(dark|skeuomorph)['"]?\])?:not\(#flat\)\s*/
const lastCompound = (sel) => {
  const parts = sel.split(/\s*[\s>+~]\s*/).filter(Boolean)
  return parts[parts.length - 1] || ''
}
// The classes that identify the element a selector styles: the last compound's
// classes minus state classes (`is-active`, `has-x`), which say nothing about
// which component it is.
const keyClasses = (sel) =>
  [
    ...lastCompound(sel)
      .replace(/::?[\w-]+(\([^)]*\))?/g, '')
      .matchAll(/\.([\w-]+)/g)
  ]
    .map((m) => m[1])
    .filter((c) => !/^(is|has)-/.test(c))
const skinOf = (sel) => (sel.match(/\[data-theme=['"]?(dark|skeuomorph)/) || [])[1] || null
const flatTargets = new Map() // class -> [{ base, spec, props }]
for (const r of flat.rules) {
  for (const sel of r.selectors) {
    if (!PREFIX.test(sel)) continue
    const base = sel.replace(PREFIX, '').trim() || ':root'
    const props = new Set(r.decls.map((d) => d.prop))
    const skin = (sel.match(PREFIX) || [])[2] || null
    const effective = skin ? `[data-theme='${skin}'] ${base}` : base
    const keys = keyClasses(base)
    if (!keys.length) continue
    const k = keys[0]
    if (!flatTargets.has(k)) flatTargets.set(k, [])
    flatTargets.get(k).push({ base: effective, keys, skin, spec: specificity(effective), props })
  }
}
const sameState = (a, b) => {
  const st = (s) =>
    (lastCompound(s).match(/:(hover|focus|focus-visible|active|disabled|checked)/g) || [])
      .sort()
      .join()
  return st(a) === st(b)
}
const outrank = []
for (const s of sheets) {
  if (s.file.endsWith('src/flat.css')) continue
  let wins = 0
  let ties = 0
  const examples = []
  const props = new Set()
  for (const r of s.rules) {
    if (r.at.some((a) => /print/.test(a))) continue
    for (const sel of r.selectors) {
      const mine = keyClasses(sel)
      const spec = specificity(sel)
      const sk = skinOf(sel)
      // For each property this rule sets, the strongest unprefixed flat rule
      // that sets the same property on the same element in the same state.
      let won = null
      let tied = false
      for (const d of r.decls) {
        let best = null
        for (const k of mine)
          for (const f of flatTargets.get(k) || []) {
            if (!f.keys.every((x) => mine.includes(x))) continue
            if (sk && f.skin && sk !== f.skin) continue
            if (!f.props.has(d.prop) || !sameState(sel, f.base)) continue
            if (!best || cmpSpec(f.spec, best.spec) > 0) best = f
          }
        if (!best) continue
        const c = cmpSpec(spec, best.spec)
        if (c > 0) {
          won = won || best
          props.add(d.prop)
        } else if (c === 0) tied = true
      }
      if (won) {
        wins++
        if (examples.length < 3)
          examples.push(`${sel} ${specStr(spec)} > ${won.base} ${specStr(won.spec)}`)
      } else if (tied) ties++
    }
  }
  if (wins || ties)
    outrank.push({ file: s.file, outranks: wins, ties, props: [...props].sort(), examples })
}
outrank.sort((a, b) => b.outranks - a.outranks || b.ties - a.ties)
report.flatPrefix = {
  flatRules: flat.rules.filter((r) => r.selectors.some((q) => PREFIX.test(q))).length,
  sheets: outrank
}

// --- Output ----------------------------------------------------------------
if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2))
  process.exit(0)
}
const h = (t) => console.log(`\n## ${t}\n`)
const list = (pairs, f = (k, v) => `${v}× ${k}`) =>
  console.log(pairs.map(([k, v]) => '  ' + f(k, v)).join('\n'))
const t = report.tokens
h('1. Root tokens')
console.log(
  `  light ${t.light}, dark ${t.dark} (${t.total} names); ${t.sameInBothSkins} identical in both skins (fixed surfaces / shared)`
)
console.log(
  `  ${t.redefinitions} root declarations in total; ${t.overriddenInFlat} tokens declared in index.css are redeclared by flat.css`
)
console.log(`  light-only: ${t.lightOnly.join(', ') || 'none'}`)
console.log(`  dark-only: ${t.darkOnly.join(', ') || 'none'}`)
console.log(`  root tokens never referenced (${t.rootUnused.length}): ${t.rootUnused.join(', ')}`)
console.log(
  `  referenced but never declared (${t.undefinedReferenced.length}): ${t.undefinedReferenced.slice(0, 40).join(', ')}${t.undefinedReferenced.length > 40 ? ' …' : ''}`
)
console.log(`  component-scoped custom properties: ${t.componentScopedTokens}`)
console.log('  root declarations by file:')
list(t.definedByFile, (k, v) => `${v} ${k}`)
h('2. Raw values outside the root token blocks')
const r = report.raw
console.log(`  colours: ${r.colors.uses} uses, ${r.colors.distinct} distinct`)
list(r.colors.top)
console.log('  colours by file:')
list(r.colors.byFile, (k, v) => `${v} ${k}`)
console.log(`  font-size: ${r.fontSizes.uses} uses, ${r.fontSizes.distinct} distinct`)
list(r.fontSizes.top)
console.log(
  `  font-family literals: ${r.fontFamilies.uses} uses, ${r.fontFamilies.distinct} distinct`
)
list(r.fontFamilies.top.slice(0, 6))
console.log(
  `  spacing: ${r.spacing.uses} uses, ${r.spacing.distinct} distinct; off the 4px grid: ${r.spacing.offFourPxGridUses} uses, ${r.spacing.offFourPxGridDistinct} distinct`
)
list(r.spacing.top)
console.log(`  border-radius: ${r.radius.uses} uses, ${r.radius.distinct} distinct`)
list(r.radius.top)
console.log(`  box-shadow: ${r.shadows.uses} uses, ${r.shadows.distinct} distinct`)
console.log(
  `  z-index: ${r.zIndex.uses} uses, ${r.zIndex.distinct} distinct: ${r.zIndex.values.join(' ')}`
)
h('3. Theme scoping (non-root rules written per skin)')
console.log(
  `  ${report.scoping.lightRules} light-skin rules, ${report.scoping.darkRules} dark-skin rules in ${report.scoping.files} files`
)
console.log(`  one skin only: ${report.scoping.unmirrored.join(', ') || 'none'}`)
list(
  report.scoping.byFile.slice(0, TOP).map((x) => [x.file, `${x.light} light / ${x.dark} dark`]),
  (k, v) => `${v}  ${k}`
)
h('4. var() fallbacks with a literal value')
console.log(
  `  ${report.fallbacks.literal} literal fallbacks, ${report.fallbacks.colour} of them colours`
)
list(report.fallbacks.topTokens)
console.log('  by file:')
list(report.fallbacks.byFile, (k, v) => `${v} ${k}`)
h('5. Colour literals in TS/TSX')
console.log(
  `  ${report.tsColours.uses} uses, ${report.tsColours.distinct} distinct, in ${report.tsColours.files} files`
)
list(report.tsColours.byFile, (k, v) => `${v} ${k}`)
h('6. UI pattern sprawl (distinct class names → components defining them)')
for (const p of report.patterns)
  console.log(
    `  ${p.pattern.padEnd(28)} ${String(p.classes).padStart(4)} classes in ${String(p.components).padStart(3)} components  e.g. ${p.sample.join(', ')}`
  )
console.log(`  (${report.patterns.totalClasses} class names in all)`)
h('7. Soft Shell residue per stylesheet (#1378), largest first')
console.log('  total  gradients  inset-shadows  skin-rules  file')
for (const x of report.residue)
  console.log(
    `  ${String(x.total).padStart(5)}  ${String(x.gradients).padStart(9)}  ${String(x.insets).padStart(13)}  ${String(x.skinRules).padStart(10)}  ${x.file}`
  )
console.log(
  `  ${report.residue.length} files; ${report.residue.reduce((n, x) => n + x.gradients, 0)} gradients, ${report.residue.reduce((n, x) => n + x.insets, 0)} inset shadows, ${report.residue.reduce((n, x) => n + x.skinRules, 0)} skin rules`
)
h('8. Sheets that would out-rank flat.css without `:root:not(#flat)`')
console.log(
  `  ${report.flatPrefix.flatRules} prefixed rules in flat.css. Selectors that set a property on the same element\n  (same classes, state and skin) more specifically than the strongest flat.css rule would\n  once the prefix is dropped. Ties go to whichever sheet loads later (lazy chunks load after flat.css).`
)
console.log('  out-ranks  ties  file')
for (const x of report.flatPrefix.sheets) {
  console.log(
    `  ${String(x.outranks).padStart(9)}  ${String(x.ties).padStart(4)}  ${x.file}${x.props.length ? `  (${x.props.join(', ')})` : ''}`
  )
  for (const e of x.examples) console.log(`               e.g. ${e}`)
}
