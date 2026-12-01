// Shared helpers for the design measuring scripts (#1273): a small CSS rule
// walker, selector specificity, the token cascade per skin, and colour maths.
// Measuring only: nothing here writes to the app.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

export const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
export const RENDERER = join(ROOT, 'src/renderer')

/** Every file under `dir` whose name passes `test`, sorted. */
export function walk(dir, test, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, test, out)
    else if (test(name)) out.push(p)
  }
  return out.sort()
}

export const rel = (p) => relative(ROOT, p)

/** All renderer stylesheets, index.css and flat.css first (their load order). */
export function stylesheets() {
  const all = walk(RENDERER, (n) => n.endsWith('.css'))
  const first = ['src/renderer/src/index.css', 'src/renderer/src/flat.css']
  return [...first.map((f) => join(ROOT, f)), ...all.filter((p) => !first.includes(rel(p)))]
}

export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/**
 * Flatten a stylesheet into style rules: { selectors, decls, line, at }.
 * Handles nested @media / @supports / @container / @layer; skips @keyframes
 * and @font-face bodies (they are not selectors).
 */
export function parseRules(css) {
  const src = stripComments(css)
  const rules = []
  const lineAt = (i) => src.slice(0, i).split('\n').length
  function block(start, end, at) {
    let i = start
    while (i < end) {
      const open = src.indexOf('{', i)
      if (open < 0 || open >= end) break
      const prelude = src.slice(i, open).replace(/^[\s;]*/, '')
      // matching brace
      let depth = 1
      let j = open + 1
      while (j < end && depth) {
        const c = src[j]
        if (c === '{') depth++
        else if (c === '}') depth--
        j++
      }
      const bodyEnd = j - 1
      const head = prelude.trim()
      if (head.startsWith('@')) {
        if (/^@(media|supports|container|layer|document)/.test(head)) {
          block(open + 1, bodyEnd, [...at, head])
        }
      } else if (head) {
        const body = src.slice(open + 1, bodyEnd)
        if (!body.includes('{')) {
          rules.push({
            selectors: splitTop(head, ',').map((s) => s.trim().replace(/\s+/g, ' ')),
            decls: parseDecls(body),
            line: lineAt(i + (src.slice(i, open).length - src.slice(i, open).trimStart().length)),
            at
          })
        } else {
          // native CSS nesting: treat the inner rules flatly, prefixing the parent
          block(open + 1, bodyEnd, at)
        }
      }
      i = j
    }
  }
  block(0, src.length, [])
  return rules
}

export function parseDecls(body) {
  const out = []
  for (const part of splitTop(body, ';')) {
    const k = part.indexOf(':')
    if (k < 0) continue
    const prop = part.slice(0, k).trim().toLowerCase()
    const value = part.slice(k + 1).trim()
    if (!prop || !value) continue
    out.push({
      prop,
      value: value.replace(/\s*!important$/, ''),
      important: /!important$/.test(value)
    })
  }
  return out
}

/** Split on `sep` at paren depth 0 (so commas inside :is()/rgb() survive). */
export function splitTop(s, sep) {
  const out = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (const c of s) {
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === sep && depth === 0) {
      out.push(cur)
      cur = ''
      continue
    }
    cur += c
  }
  if (cur.trim()) out.push(cur)
  return out
}

/** CSS selector specificity as [ids, classes, types]. */
export function specificity(sel) {
  let a = 0
  let b = 0
  let c = 0
  let s = sel
  // functional pseudo-classes
  s = s.replace(/:(not|is|has|matches)\(((?:[^()]|\([^()]*\))*)\)/g, (_, _n, inner) => {
    let best = [0, 0, 0]
    for (const part of splitTop(inner, ',')) {
      const sp = specificity(part.trim())
      if (cmpSpec(sp, best) > 0) best = sp
    }
    a += best[0]
    b += best[1]
    c += best[2]
    return ' '
  })
  s = s.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, ' ')
  s = s.replace(/:(nth-[a-z-]+|lang|dir)\([^)]*\)/g, () => {
    b++
    return ' '
  })
  s = s.replace(/\[[^\]]*\]/g, () => {
    b++
    return ' '
  })
  s = s.replace(/#[\w-]+/g, () => {
    a++
    return ' '
  })
  s = s.replace(/\.[\w-]+/g, () => {
    b++
    return ' '
  })
  s = s.replace(/::[\w-]+(\([^)]*\))?/g, () => {
    c++
    return ' '
  })
  s = s.replace(/:[\w-]+/g, () => {
    b++
    return ' '
  })
  s = s.replace(/(^|[\s>+~])([a-zA-Z][\w-]*)/g, (m, pre) => {
    c++
    return pre
  })
  return [a, b, c]
}

export function cmpSpec(x, y) {
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

export const specStr = (s) => `(${s.join(',')})`

// --- Token cascade --------------------------------------------------------

export const SKINS = {
  light: { attr: 'skeuomorph', label: 'Light (parchment, data-theme=skeuomorph)' },
  dark: { attr: 'dark', label: 'Dark (warm charcoal, data-theme=dark)' }
}

const ROOT_SEL = /^:root(\[data-theme=['"]?(dark|skeuomorph)['"]?\])?$/

/**
 * Custom properties declared on the root, per skin, following the real cascade
 * order (index.css, then flat.css, then any component sheet with root tokens).
 * `:root` alone applies to both skins; `:root[data-theme=x]` to that skin.
 * Returns { light: Map, dark: Map, defs: [{file,line,skin,name,value}] }.
 */
export function rootTokens(files = stylesheets()) {
  const light = new Map()
  const dark = new Map()
  const defs = []
  for (const file of files) {
    const rules = parseRules(readFileSync(file, 'utf8'))
    for (const r of rules) {
      if (r.at.length) continue
      // Specificity of the selector that matches each skin: `:root` is 1,
      // `:root[data-theme=x]` is 2. Higher wins; equal goes to the later rule.
      const spec = { light: 0, dark: 0 }
      let rootOnly = true
      for (const s of r.selectors) {
        const m = s.match(ROOT_SEL)
        if (!m) {
          rootOnly = false
          break
        }
        if (!m[2]) {
          spec.light = Math.max(spec.light, 1)
          spec.dark = Math.max(spec.dark, 1)
        } else spec[m[2] === 'dark' ? 'dark' : 'light'] = 2
      }
      if (!rootOnly) continue
      for (const d of r.decls) {
        if (!d.prop.startsWith('--')) continue
        for (const skin of ['light', 'dark']) {
          if (!spec[skin]) continue
          const map = skin === 'light' ? light : dark
          const prev = map.get(d.prop)
          if (prev && prev.spec > spec[skin]) continue
          map.set(d.prop, { value: d.value, spec: spec[skin], file: rel(file), line: r.line })
          defs.push({ file: rel(file), line: r.line, skin, name: d.prop, value: d.value })
        }
      }
    }
  }
  return { light, dark, defs }
}

/** Resolve `var(--x, fb)` chains against a token map. */
export function resolveVar(value, map, depth = 0) {
  if (depth > 20) return value
  return value.replace(
    /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g,
    (_, name, fb) => {
      const t = map.get(name)
      if (t) return resolveVar(t.value, map, depth + 1)
      return fb != null ? resolveVar(fb.trim(), map, depth + 1) : `UNRESOLVED(${name})`
    }
  )
}

// --- Colour ---------------------------------------------------------------

const NAMED = {
  white: [255, 255, 255, 1],
  black: [0, 0, 0, 1],
  transparent: [0, 0, 0, 0],
  red: [255, 0, 0, 1]
}

/** Parse a CSS colour into [r,g,b,a] (0-255, alpha 0-1); null if not a colour. */
export function parseColor(v) {
  if (!v) return null
  v = v.trim().toLowerCase()
  if (NAMED[v]) return NAMED[v]
  let m = v.match(/^#([0-9a-f]{3,8})$/)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('')
    if (h.length !== 6 && h.length !== 8) return null
    const n = (i) => parseInt(h.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
  }
  m = v.match(/^rgba?\(([^)]*)\)$/)
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean)
    const num = (x) => (x.endsWith('%') ? (parseFloat(x) * 255) / 100 : parseFloat(x))
    const a = p[3] == null ? 1 : p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3])
    return [num(p[0]), num(p[1]), num(p[2]), a]
  }
  return null
}

/** Composite fg (with alpha) over an opaque bg. */
export function over(fg, bg) {
  const a = fg[3]
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)).concat(1)
}

export function luminance([r, g, b]) {
  const f = (c) => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

export function contrast(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

export const hex = (c) =>
  '#' +
  c
    .slice(0, 3)
    .map((x) => Math.round(x).toString(16).padStart(2, '0'))
    .join('')
