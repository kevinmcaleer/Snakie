#!/usr/bin/env node
// Token contrast check (#1273, design system pass 1 of epic #1377 Flat).
//
// Resolves the root design tokens for both skins exactly as the cascade does
// (index.css, then flat.css, then any component sheet that declares root
// tokens) and scores the pairings the UI actually uses against WCAG 2.x:
//   text   4.5:1  (normal text)
//   large  3.0:1  (>= 18.66px bold / 24px, and icons)
//   ui     3.0:1  (control borders, focus rings, the selected chip's edge)
//   info   no threshold, reported for context (decorative hairlines)
//
// Measuring only: this prints a table and exits 1 when any graded pairing
// fails, so it can go into CI in pass 3 (#1275). `--json` prints the raw rows.
//
//   npm run design:contrast            # both skins
//   npm run design:contrast -- --json
//   npm run design:contrast -- --no-fail   (always exit 0)
import { rootTokens, resolveVar, parseColor, over, contrast, hex } from './design/css-utils.mjs'

const MIN = { text: 4.5, large: 3, ui: 3, info: 0 }

// [foreground, background, kind, where it is used, what a translucent bg sits on]
// A literal colour is allowed on either side (e.g. '#ffffff'). A translucent
// background is composited over `--shell` unless a fifth entry names its base.
const PAIRS = [
  // Text ramp on the chrome surfaces
  ['--head', '--shell', 'text', 'Headings and body text on the app background'],
  ['--head', '--panel', 'text', 'Body text on panels, toolbar, side views'],
  ['--head', '--card', 'text', 'Text on the editor card / dialogs'],
  ['--txt2', '--shell', 'text', 'Secondary text on the app background'],
  ['--txt2', '--panel', 'text', 'Secondary text on panels'],
  ['--txt2', '--panel2', 'text', 'Secondary text on sunken rows / headers'],
  ['--txt3', '--panel', 'text', 'Tertiary labels (library headings, hints)'],
  ['--txt3', '--panel2', 'text', 'Tertiary labels on sunken surfaces (tabs, segments)'],
  ['--txt4', '--panel', 'text', 'Quiet captions (counts, meta)'],
  ['--txt5', '--panel', 'text', 'Placeholder / quietest captions'],
  ['--txt5', '--card', 'text', 'Placeholder text in a box on the card'],
  ['--con-ink', '--con', 'text', 'Problems list message on the console'],
  ['--con-ink2', '--con', 'text', 'Problems list location and source on the console'],
  ['--con-warn', '--con', 'text', 'Warning mark on the console'],
  ['--con-error', '--con', 'text', 'Error mark on the console'],
  ['--con-link', '--con', 'text', '"Why?" link on the console'],
  ['--text', '--bg', 'text', 'Legacy chrome text (pre Soft Shell components)'],
  ['--text-muted', '--bg-elevated', 'text', 'Legacy muted text on legacy elevated chrome'],
  ['--text-muted', '--panel', 'text', 'Legacy muted text on Flat panels (mixed families)'],
  ['--head', '--editor', 'text', 'Editor default ink (Monaco plain text)'],
  // The selected chip and the rail
  ['--sel-ink', '--sel', 'text', 'Current tab / segment / mode chip'],
  ['--sel-ring', '--panel', 'ui', 'Edge of the selected chip against its track'],
  ['--sel-ring', '--panel2', 'ui', 'Edge of the selected chip on a sunken segment track'],
  ['--fl-rail-ink', '--fl-rail', 'text', 'Activity rail icons and labels'],
  ['--fl-rail-ink', '--fl-rail-on', 'large', 'Rail icon on the active rail slot'],
  // Green = pressable
  ['--fl-on-primary', '--green', 'text', 'Primary green button label (Run, Add, Save)'],
  ['--greentext', '--panel', 'text', 'Green links / text actions on panels'],
  ['--greentext', '--greenpill', 'text', 'Green pill (connected, primary chip)'],
  ['--green', '--panel', 'large', 'Green icon on a panel (ghost primary)'],
  // Red = stop / errors
  ['#ffffff', '--danger', 'text', 'Stop / reset / destructive button label'],
  ['--danger-ink', '--panel', 'text', 'Error text on panels'],
  // Amber = warnings only
  ['--warn', '--panel', 'text', 'Warning text on panels'],
  ['--goldink', '--goldbg', 'text', 'Gold badge / unsaved marker'],
  ['--ongold', '--gold', 'text', 'Text on the solid gold fill'],
  // Legacy brass accent (Flat retires it; still referenced)
  ['--accent-ink', '--panel', 'text', 'Legacy accent-as-text (links, active labels)'],
  ['--accent-contrast', '--accent', 'text', 'Text on a legacy accent fill (Settings segments)'],
  ['--success', '--panel', 'text', 'Success text on panels'],
  // Borders
  ['--focus-ring', '--panel', 'ui', 'Keyboard focus ring on panels'],
  ['--focus-ring', '--card', 'ui', 'Keyboard focus ring on the card'],
  ['--focus-ring', '--desk', 'ui', 'Keyboard focus ring on the desk'],
  ['--border-control', '--panel', 'ui', 'Edge of text boxes and dropdowns on panels'],
  ['--border-control', '--card', 'ui', 'Edge of text boxes and dropdowns on the card'],
  ['--shellbd', '--panel', 'info', 'Decorative hairline between surfaces'],
  // Fixed surfaces (same in both skins by design)
  ['--bptext', '--blueprint', 'text', 'Electronics mat ink on blueprint blue'],
  ['--bptext', '--bpsurface', 'text', 'Blueprint chrome card text', '--blueprint'],
  ['--goldink', '--panel', 'text', 'Gold-coloured ink on the chrome'],
  // Syntax on the editor (light skin paper / dark editor)
  ['--kw', '--editor', 'text', 'Syntax: keyword'],
  ['--str', '--editor', 'text', 'Syntax: string'],
  ['--num', '--editor', 'text', 'Syntax: number'],
  ['--com', '--editor', 'text', 'Syntax: comment'],
  ['--ident', '--editor', 'text', 'Syntax: identifier']
]

const args = new Set(process.argv.slice(2))
const tokens = rootTokens()

function colourOf(ref, map, base) {
  const raw = ref.startsWith('--')
    ? map.get(ref)
      ? resolveVar(map.get(ref).value, map)
      : null
    : ref
  if (raw == null) return { raw: 'undefined', c: null }
  const c = parseColor(raw)
  if (!c) return { raw, c: null }
  return { raw, c: c[3] < 1 && base ? over(c, base) : c }
}

const rows = []
for (const skin of ['light', 'dark']) {
  const map = tokens[skin]
  const base = parseColor(resolveVar(map.get('--shell')?.value ?? '#808080', map))
  for (const [fgRef, bgRef, kind, use, onRef] of PAIRS) {
    const under = onRef ? colourOf(onRef, map, base).c : base
    const bg = colourOf(bgRef, map, under)
    const fg = colourOf(fgRef, map, bg.c ?? base)
    const ratio = fg.c && bg.c ? contrast(fg.c, bg.c) : null
    const min = MIN[kind]
    const status = ratio == null ? 'n/a' : kind === 'info' ? 'info' : ratio >= min ? 'pass' : 'FAIL'
    rows.push({
      skin,
      fg: fgRef,
      bg: bgRef,
      kind,
      use,
      fgValue: fg.c ? hex(fg.c) : fg.raw,
      bgValue: bg.c ? hex(bg.c) : bg.raw,
      ratio: ratio && +ratio.toFixed(2),
      min,
      status
    })
  }
}

if (args.has('--json')) {
  console.log(JSON.stringify(rows, null, 2))
} else {
  for (const skin of ['light', 'dark']) {
    const rs = rows.filter((r) => r.skin === skin)
    const fails = rs.filter((r) => r.status === 'FAIL')
    console.log(
      `\n${skin === 'light' ? 'Light skin (data-theme=skeuomorph)' : 'Dark skin (data-theme=dark)'}: ${rs.filter((r) => r.status === 'pass').length} pass, ${fails.length} fail, ${rs.filter((r) => r.status === 'n/a').length} n/a`
    )
    console.log('  status  ratio   min  kind   foreground → background')
    for (const r of rs) {
      const ratio = r.ratio == null ? '  —  ' : r.ratio.toFixed(2).padStart(5)
      console.log(
        `  ${r.status.padEnd(6)} ${ratio}  ${String(r.min).padStart(4)}  ${r.kind.padEnd(5)}  ${r.fg} ${r.fgValue} → ${r.bg} ${r.bgValue}   ${r.use}`
      )
    }
  }
  const total = rows.filter((r) => r.status === 'FAIL').length
  console.log(`\n${PAIRS.length} pairings × 2 skins: ${total} failing.`)
}

const failing = rows.some((r) => r.status === 'FAIL')
process.exit(failing && !args.has('--no-fail') ? 1 : 0)
