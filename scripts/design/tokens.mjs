#!/usr/bin/env node
// Token export (#1274, design system pass 2 of epic #1377 Flat).
//
// Writes the Flat tokens to docs/design/tokens/ in Tokens Studio JSON, so Penpot
// (and anything else that reads Tokens Studio) can import them:
//
//   core.json         scales: font, type, 4px spacing, radius, border width,
//                     elevation, z-index, motion, and the two densities
//   color-light.json  data-theme='skeuomorph' (warm parchment)
//   color-dark.json   data-theme='dark' (warm charcoal)
//   $themes.json      Light and Dark, each core + its colour set
//   $metadata.json    the set order
//
// The CSS is still the source of truth: every colour and density value is read
// from the real cascade (index.css, then flat.css, then component sheets, with
// flat.css winning ties) by css-utils' `rootTokens`, and `var()` chains are
// resolved per skin. The JSON is generated from it, never edited by hand.
//
// The type, spacing, radius, z-index and motion scales are pass 2's decided
// scales (from `npm run design:audit`'s counts). They are not CSS tokens yet;
// pass 3 (#1275) adds them to flat.css and migrates the raw values onto them.
// Until then they live in SCALES below.
//
//   npm run design:tokens            write the JSON
//   npm run design:tokens -- --check exit 1 if the committed JSON is stale
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT, RENDERER, stylesheets, parseRules, rootTokens, resolveVar } from './css-utils.mjs'

export const OUT_DIR = join(ROOT, 'docs/design/tokens')

// --- Semantic colour roles -------------------------------------------------
// [path, css token, description]. A path is the token's place in the set.
const COLOR_ROLES = [
  ['surface.desk', '--desk', 'App background behind everything'],
  ['surface.shell', '--shell', 'Shell ground around the work card'],
  ['surface.panel', '--panel', 'Sidebars, toolbar, side views, status bar'],
  ['surface.sunken', '--panel2', 'Headers, tracks, hovered rows, segment tracks'],
  ['surface.card', '--card', 'The one card, dialogs, secondary buttons'],
  ['surface.editor', '--editor', 'The code editor'],

  ['text.primary', '--head', 'Headings and body text'],
  ['text.secondary', '--txt2', 'Secondary text, ghost button ink'],
  ['text.tertiary', '--txt3', 'Tertiary text, inactive tabs'],
  ['text.caption', '--txt4', 'Captions'],
  ['text.placeholder', '--txt5', 'Placeholders'],

  ['action.default', '--green', 'Green = something you can press: primary buttons, Run, Add'],
  ['action.on', '--fl-on-primary', 'Ink on a green fill'],
  ['action.text', '--greentext', 'Text actions and links'],
  ['action.subtle', '--greenpill', 'Quiet green fill behind an action pill'],

  ['success.default', '--success', 'State on / OK: live, connected, saved (not pressable)'],

  ['danger.default', '--danger', 'Stop, reset, destructive actions (fill, with white ink)'],
  ['danger.ink', '--danger-ink', 'Error text on chrome surfaces'],

  ['warn.default', '--warn', 'Amber = warnings only: warning text and icons'],
  ['warn.dot', '--gold', 'The simulated-device dot, unsaved-changes dot'],
  ['warn.bg', '--goldbg', 'Warning notice fill'],
  ['warn.ink', '--goldink', 'Ink on the warning notice fill'],
  ['warn.on-dot', '--ongold', 'Ink on a solid gold fill (same in both skins)'],

  ['sel.bg', '--sel', 'Selected tab / segment / mode chip'],
  ['sel.ink', '--sel-ink', 'Ink on the selected chip'],
  ['sel.ring', '--sel-ring', '1px ring around the selected chip (3:1)'],

  ['border.hairline', '--shellbd', 'Decorative 1px separation between surfaces'],
  ['border.line', '--line', 'Rules inside a surface'],
  ['border.strong', '--fl-border-strong', 'Button edges, hovered hairlines'],
  ['border.control', '--border-control', 'Text box and dropdown edges (3:1, WCAG 1.4.11)'],

  [
    'focus.ring',
    '--accent',
    'Keyboard focus outline (2px, 2px offset). Still the legacy brass `--accent`; pass 3 gives it its own token'
  ],

  ['rail.bg', '--fl-rail', 'Activity rail (dark in both skins)'],
  ['rail.ink', '--fl-rail-ink', 'Rail icons'],
  ['rail.on', '--fl-rail-on', 'The open view on the rail'],
  ['rail.hover', '--fl-rail-hover', 'Rail hover wash'],

  ['syntax.keyword', '--kw', 'Code: keywords'],
  ['syntax.string', '--str', 'Code: strings'],
  ['syntax.number', '--num', 'Code: numbers'],
  ['syntax.comment', '--com', 'Code: comments'],
  ['syntax.identifier', '--ident', 'Code: identifiers'],

  ['fixed.console.bg', '--con', 'Console well (dark in both skins)'],
  ['fixed.console.border', '--conbd', 'Console edge'],

  ['fixed.blueprint.bg', '--blueprint', 'Electronics mat (blueprint blue in both skins)'],
  ['fixed.blueprint.ink', '--bptext', 'Text on the mat'],
  ['fixed.blueprint.surface', '--bpsurface', 'Panels floating on the mat'],
  ['fixed.blueprint.edge', '--bpedge', 'Edges on the mat'],
  ['fixed.blueprint.grid', '--bpline', 'Mat grid lines'],

  ['fixed.pin.power', '--pin-power', 'Power pins'],
  ['fixed.pin.gpio', '--pin-gpio', 'GPIO pins'],
  ['fixed.pin.ground', '--pin-gnd', 'Ground pins']
]

// Instruments are a dark island in both skins: their inks are scoped custom
// properties on `.instr` in InstrumentWindow.css, not root tokens.
const INSTRUMENT_FILE = 'src/renderer/src/components/InstrumentWindow.css'
const INSTRUMENT_ROLES = [
  ['fixed.instrument.bg', '--card', 'Instrument window'],
  ['fixed.instrument.sunken', '--panel2', 'Instrument screen well'],
  ['fixed.instrument.text', '--head', 'Instrument text'],
  ['fixed.instrument.text-secondary', '--txt2', 'Instrument secondary text'],
  ['fixed.instrument.text-tertiary', '--txt3', 'Instrument tertiary text'],
  ['fixed.instrument.hairline', '--shellbd', 'Instrument hairline']
]

// --- Scales (pass 2 decisions, not CSS tokens yet) --------------------------
const px = (n) => `${n}px`
export const SCALES = {
  font: {
    weight: { regular: 400, medium: 500, semibold: 600, bold: 700 },
    // Replaces 72 distinct sizes. 13 is the compact body/control size, 14 the
    // comfortable one; 11 is the status bar, 12 headers and tabs.
    size: { xs: 11, sm: 12, md: 13, lg: 14, xl: 16, '2xl': 20, '3xl': 24 },
    lineHeight: { tight: 1.25, control: '18px', body: 1.45 }
  },
  // 4px base. `0-5` is the 2px half step for hairline gaps.
  spacing: { 0: 0, '0-5': 2, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48 },
  // `control` is read from `--radius` in the cascade.
  radius: { none: 0, sm: 4, card: 8, lg: 12, pill: 999 },
  borderWidth: { hairline: 1, focus: 2 },
  // Replaces 33 distinct values.
  zIndex: {
    base: 0,
    raised: 1,
    sticky: 10,
    panel: 50,
    popover: 200,
    dialog: 1000,
    menu: 1100,
    toast: 1200,
    tooltip: 1250
  },
  motion: {
    duration: { instant: '0ms', fast: '120ms', base: '200ms', slow: '300ms' },
    easing: { standard: 'ease', out: 'ease-out', inOut: 'ease-in-out' }
  }
}

// --- Helpers ----------------------------------------------------------------
function setPath(obj, path, value) {
  const keys = path.split('.')
  let o = obj
  for (const k of keys.slice(0, -1)) o = o[k] ??= {}
  o[keys.at(-1)] = value
}

const tok = (type, value, description, css) => {
  const t = { $type: type, $value: value }
  if (description) t.$description = description
  if (css) t.$extensions = { 'com.snakie': { css } }
  return t
}

/** `0 8px 24px rgba(0,0,0,.4)` → a Tokens Studio boxShadow value. */
export function parseShadow(v) {
  if (!v || v === 'none') return null
  const color = v.match(/(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i)?.[1] ?? '#000000'
  const nums = v
    .replace(color, '')
    .trim()
    .split(/\s+/)
    .filter((s) => s && s !== 'inset')
  const [x = '0', y = '0', blur = '0', spread = '0'] = nums
  return {
    x: x.replace(/px$/, ''),
    y: y.replace(/px$/, ''),
    blur: blur.replace(/px$/, ''),
    spread: spread.replace(/px$/, ''),
    color,
    type: /inset/.test(v) ? 'innerShadow' : 'dropShadow'
  }
}

/** Custom properties set by the first rule whose selector is exactly `sel`. */
function scopedProps(file, sel) {
  const rules = parseRules(readFileSync(join(ROOT, file), 'utf8'))
  const out = new Map()
  for (const r of rules) {
    if (r.at.length || !r.selectors.includes(sel)) continue
    for (const d of r.decls) if (d.prop.startsWith('--')) out.set(d.prop, { value: d.value })
  }
  return out
}

function densityProps() {
  const rules = parseRules(readFileSync(join(RENDERER, 'src/flat.css'), 'utf8'))
  const pick = (sel) => {
    const m = new Map()
    for (const r of rules)
      if (!r.at.length && r.selectors.length === 1 && r.selectors[0] === sel)
        for (const d of r.decls) if (d.prop.startsWith('--')) m.set(d.prop, d.value)
    return m
  }
  return { base: pick(':root'), comfortable: pick(":root[data-density='comfortable']") }
}

// --- Build --------------------------------------------------------------------
/** Every file, as `{ name: object }`, generated from the CSS on disk. */
export function buildTokens(files = stylesheets()) {
  const cascade = rootTokens(files)
  const skins = { light: cascade.light, dark: cascade.dark }
  const missing = []
  const value = (map, name) => {
    const t = map.get(name)
    if (!t) return null
    return resolveVar(t.value, map).trim()
  }

  const colorSets = {}
  for (const [skin, map] of Object.entries(skins)) {
    const set = { color: {} }
    for (const [path, name, desc] of COLOR_ROLES) {
      const v = value(map, name)
      if (v == null || v.includes('UNRESOLVED')) {
        missing.push(`${skin}: ${name}`)
        continue
      }
      setPath(set.color, path, tok('color', v, desc, name))
    }
    // White ink on a red fill is a literal in flat.css's `.btn--danger`.
    setPath(set.color, 'danger.on', tok('color', value(map, '--on-danger'), 'Ink on a red fill', '--on-danger'))
    const instr = scopedProps(INSTRUMENT_FILE, '.instr')
    for (const [path, name, desc] of INSTRUMENT_ROLES) {
      const t = instr.get(name)
      if (!t) {
        missing.push(`.instr: ${name}`)
        continue
      }
      setPath(set.color, path, tok('color', resolveVar(t.value, map), desc, `.instr ${name}`))
    }
    const blocks = {}
    for (const name of [...map.keys()].filter((n) => n.startsWith('--block-')).sort())
      blocks[name.slice('--block-'.length)] = tok('color', value(map, name), null, name)
    set.color.fixed.blocks = blocks
    const shadow = parseShadow(value(map, '--fl-float-shadow'))
    set.elevation = {
      float: tok(
        'boxShadow',
        shadow,
        'Only things that float: menus, popovers, dialogs',
        '--fl-float-shadow'
      )
    }
    colorSets[skin] = set
  }
  if (missing.length) throw new Error(`tokens missing from the cascade: ${missing.join(', ')}`)

  // Core: identical in both skins, so read from the dark (default) map and
  // refuse if the light one disagrees.
  const both = (name) => {
    const a = value(cascade.dark, name)
    const b = value(cascade.light, name)
    if (a !== b) throw new Error(`${name} differs between skins (${a} / ${b}); not a core token`)
    return a
  }
  const core = {
    font: {
      family: {
        ui: tok('fontFamilies', both('--font-ui'), 'Chrome: Plus Jakarta Sans', '--font-ui'),
        mono: tok(
          'fontFamilies',
          both('--font-mono'),
          'Code, console, telemetry: IBM Plex Mono',
          '--font-mono'
        ),
        learn: tok(
          'fontFamilies',
          both('--font-learn'),
          'Learning prose: Nunito Sans',
          '--font-learn'
        )
      },
      weight: Object.fromEntries(
        Object.entries(SCALES.font.weight).map(([k, v]) => [k, tok('fontWeights', String(v))])
      ),
      size: Object.fromEntries(
        Object.entries(SCALES.font.size).map(([k, v]) => [k, tok('fontSizes', px(v))])
      ),
      lineHeight: Object.fromEntries(
        Object.entries(SCALES.font.lineHeight).map(([k, v]) => [k, tok('lineHeights', String(v))])
      )
    },
    spacing: Object.fromEntries(
      Object.entries(SCALES.spacing).map(([k, v]) => [k, tok('spacing', px(v))])
    ),
    radius: {
      none: tok('borderRadius', '0px'),
      sm: tok('borderRadius', px(SCALES.radius.sm), 'Small marks, swatches'),
      control: tok('borderRadius', both('--radius'), 'Buttons, inputs, segments, tabs', '--radius'),
      card: tok(
        'borderRadius',
        px(SCALES.radius.card),
        'The one card, dialogs, instrument windows'
      ),
      lg: tok('borderRadius', px(SCALES.radius.lg)),
      pill: tok('borderRadius', px(SCALES.radius.pill), 'Pills and dots')
    },
    borderWidth: Object.fromEntries(
      Object.entries(SCALES.borderWidth).map(([k, v]) => [k, tok('borderWidth', px(v))])
    ),
    elevation: {
      none: tok(
        'boxShadow',
        { x: '0', y: '0', blur: '0', spread: '0', color: 'rgba(0, 0, 0, 0)', type: 'dropShadow' },
        'Everything in the layout: flat, no shadow'
      )
    },
    zIndex: Object.fromEntries(
      Object.entries(SCALES.zIndex).map(([k, v]) => [k, tok('number', String(v))])
    ),
    motion: {
      duration: Object.fromEntries(
        Object.entries(SCALES.motion.duration).map(([k, v]) => [k, tok('other', v)])
      ),
      easing: Object.fromEntries(
        Object.entries(SCALES.motion.easing).map(([k, v]) => [k, tok('other', v)])
      )
    },
    density: {}
  }

  // Densities: compact is the `:root` block (plus the skins' `--toolbar-h`),
  // comfortable overrides it. A token only comfortable sets is left out of compact.
  const d = densityProps()
  const toolbar = both('--toolbar-h')
  for (const [name, overrides] of [
    ['compact', new Map()],
    ['comfortable', d.comfortable]
  ]) {
    const vals = new Map([['--toolbar-h', toolbar], ...d.base])
    for (const [k, v] of overrides) vals.set(k, v)
    const set = {}
    for (const [k, v] of [...vals].sort(([a], [b]) => a.localeCompare(b))) {
      const key = k.replace(/^--(d-)?/, '')
      const type = /font$/.test(key) ? 'fontSizes' : 'dimension'
      set[key] = tok(type, v, null, k)
    }
    core.density[name] = set
  }

  const themes = [
    { id: 'light', name: 'Light', group: 'Skin', set: 'color-light', attr: 'skeuomorph' },
    { id: 'dark', name: 'Dark', group: 'Skin', set: 'color-dark', attr: 'dark' }
  ].map((t) => ({
    id: t.id,
    name: t.name,
    group: t.group,
    selectedTokenSets: { core: 'source', [t.set]: 'enabled' },
    $extensions: { 'com.snakie': { dataTheme: t.attr } }
  }))

  return {
    'core.json': core,
    'color-light.json': colorSets.light,
    'color-dark.json': colorSets.dark,
    '$themes.json': themes,
    '$metadata.json': { tokenSetOrder: ['core', 'color-light', 'color-dark'] }
  }
}

export const serialise = (obj) => JSON.stringify(obj, null, 2) + '\n'

/** Names of the files whose committed JSON differs from what the CSS generates. */
export function staleFiles(dir = OUT_DIR, built = buildTokens()) {
  const stale = []
  for (const [name, obj] of Object.entries(built)) {
    const p = join(dir, name)
    if (!existsSync(p) || readFileSync(p, 'utf8') !== serialise(obj)) stale.push(name)
  }
  return stale
}

export function writeTokens(dir = OUT_DIR, built = buildTokens()) {
  mkdirSync(dir, { recursive: true })
  for (const [name, obj] of Object.entries(built)) writeFileSync(join(dir, name), serialise(obj))
  return Object.keys(built)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--check')) {
    const stale = staleFiles()
    if (stale.length) {
      console.error(
        `docs/design/tokens is out of date with the CSS: ${stale.join(', ')}\n` +
          'Run `npm run design:tokens` and commit the result.'
      )
      process.exit(1)
    }
    console.log('docs/design/tokens matches the CSS.')
  } else {
    const names = writeTokens()
    console.log(`Wrote ${names.length} files to docs/design/tokens/: ${names.join(', ')}`)
  }
}
