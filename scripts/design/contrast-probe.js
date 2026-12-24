#!/usr/bin/env node
// Rendered-contrast probe (#1273). Driven by rendered-contrast.py, which serves
// the web build and scores the results; run it on its own only to debug.
//
//   node scripts/design/contrast-probe.js --url http://localhost:5195/ --out dist-design/rendered [--only code,help]
//
// For every screen in SCREENS, in both skins, it:
//   1. opens the web build in headless Chromium at 1366×768 (DPR 1, so CSS px
//      are image px), switches skin through the same localStorage key the app
//      uses, and walks to the screen;
//   2. screenshots it as people see it   → <screen>-<skin>.png
//   3. records every visible run of text: its box (from the text nodes' own
//      ranges, not the element box), computed colour, effective opacity, font
//      size/weight and a short selector, skipping text that is covered by
//      something else or scrolled out of view;
//   4. makes all text transparent and screenshots again → <screen>-<skin>-bg.png
//      so the scorer reads the real background pixels under each run of text
//      (whatever painted them: a token, a literal, an image, a gradient).
// Measuring only: nothing here touches the app's source or settings on disk.
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, a, i, all) =>
        a.startsWith('--')
          ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]]
          : acc,
      []
    )
)
const URL = args.url || 'http://localhost:5195/'
const OUT = args.out || 'dist-design/rendered'
const ONLY = args.only ? String(args.only).split(',') : null
mkdirSync(OUT, { recursive: true })

// Freeze motion and the blinking/animated bits so the two shots line up.
const FREEZE = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}
.plotter__canvas,.xterm-cursor-layer,.cursors-layer{visibility:hidden!important}`
// Second pass: every glyph transparent, nothing else changes.
const HIDE_TEXT = `*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}
svg text,svg tspan{fill:transparent!important;stroke:transparent!important}
input::placeholder,textarea::placeholder{color:transparent!important}`

const click =
  (sel, wait = 1800) =>
  async (p) => {
    await p.locator(sel).first().click({ timeout: 8000 })
    await p.waitForTimeout(wait)
  }
const rail = (name) => click(`.activitybar__item[title="${name}"], button[aria-label="${name}"]`)

// ~15 screens: the four workspaces, every left view the web build has, the
// console's second tab, Settings' two busiest tabs, and the floating layer
// (popovers and dialogs).
export const SCREENS = [
  ['code', async () => {}],
  ['blocks', click('button[title^="Blocks-first"]', 3000)],
  ['electronics', click('button[title^="Wire components"]', 3000)],
  ['build', click('button[title^="Assemble the robot"]', 3500)],
  ['problems', click('.shell-toggle__btn:has-text("Problems")')],
  ['packages', rail('Packages')],
  ['inspect', rail('Inspect')],
  ['report-bug', rail('Report Bug')],
  ['learn', rail('Learn')],
  ['help', rail('Help')],
  ['settings', rail('Settings')],
  [
    'settings-editor',
    async (p) => {
      await rail('Settings')(p)
      await p.locator('.settings-tab:has-text("Editor")').first().click({ timeout: 8000 })
      await p.waitForTimeout(800)
    }
  ],
  ['virtual-board', click('.conn-control > .vbadge')],
  ['add-instrument', click('.instr-dock__add')],
  ['flash-firmware', click('.statusbar__flash', 2500)],
  ['project', click('.projsw__chip')]
]

/** Runs in the page: every visible run of text with its box and paint. */
function collectText() {
  const out = []
  const vw = innerWidth
  const vh = innerHeight
  const label = (el) => {
    const part = (e) => {
      const cls = [...(e.classList || [])]
        .filter((c) => !/^(is-|has-|monaco-|mtk\d|view-line)/.test(c))
        .slice(0, 2)
      return e.tagName.toLowerCase() + (cls.length ? '.' + cls.join('.') : '')
    }
    const own = part(el)
    if (
      el.classList &&
      el.classList.length &&
      !/^(span|div|svg|text|tspan)$/.test(el.tagName.toLowerCase())
    )
      return own
    const anc = el.parentElement && el.parentElement.closest('[class]')
    return anc ? `${part(anc)} > ${own}` : own
  }
  const opacityOf = (el) => {
    let o = 1
    for (let e = el; e && e.nodeType === 1; e = e.parentElement)
      o *= parseFloat(getComputedStyle(e).opacity || '1')
    return o
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const byEl = new Map()
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim()) continue
    const el = n.parentElement
    if (!el || /^(script|style|noscript|textarea|option|title)$/i.test(el.tagName)) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 4) continue
      if (!byEl.has(el)) byEl.set(el, { rects: [], text: '' })
      byEl.get(el).rects.push(r)
    }
    if (byEl.has(el)) byEl.get(el).text += n.nodeValue
  }
  for (const input of document.querySelectorAll(
    'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=hidden]), select'
  )) {
    const value =
      input.tagName === 'SELECT'
        ? input.selectedOptions[0]?.textContent
        : input.value || input.placeholder
    if (!value || !value.trim()) continue
    const r = input.getBoundingClientRect()
    if (r.width < 8) continue
    byEl.set(input, {
      rects: [r],
      text: value,
      placeholder: input.tagName !== 'SELECT' && !input.value
    })
  }
  for (const [el, info] of byEl) {
    const cs = getComputedStyle(el)
    if (cs.visibility !== 'visible' || cs.display === 'none') continue
    // visually-hidden labels (screen-reader only): 1px box or clipped away
    const eb = el.getBoundingClientRect()
    if (
      (eb.width <= 2 && eb.height <= 2) ||
      /inset\(50%\)/.test(cs.clipPath) ||
      /rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)/.test(cs.clip)
    )
      continue
    const op = opacityOf(el)
    if (op < 0.05) continue
    // Text that overflows (ellipsis, scrolled lists) is clipped by the first
    // ancestor that hides overflow: score only the part that is painted.
    let clip = { left: 0, top: 0, right: vw, bottom: vh }
    for (let c = el, e = el.parentElement; e && e !== document.body; c = e, e = e.parentElement) {
      // a fixed-position box (dialogs, popovers) escapes its ancestors' clipping
      if (getComputedStyle(c).position === 'fixed') break
      const ecs = getComputedStyle(e)
      if (ecs.overflowX !== 'visible' || ecs.overflowY !== 'visible') {
        const b = e.getBoundingClientRect()
        clip = {
          left: Math.max(clip.left, b.left),
          top: Math.max(clip.top, b.top),
          right: Math.min(clip.right, b.right),
          bottom: Math.min(clip.bottom, b.bottom)
        }
      }
    }
    for (const r of info.rects) {
      const x = Math.max(clip.left, r.left)
      const y = Math.max(clip.top, r.top)
      const w = Math.min(clip.right, r.right) - x
      const h = Math.min(clip.bottom, r.bottom) - y
      if (w < 2 || h < 4) continue
      // Covered or clipped: the topmost thing at the run's centre must be
      // this element (or inside it / it inside that).
      const hit = document.elementFromPoint(x + w / 2, y + h / 2)
      if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) continue
      let color = el instanceof SVGElement ? cs.fill : cs.webkitTextFillColor || cs.color
      if (!color || color === 'currentcolor') color = cs.color
      if (info.placeholder) color = getComputedStyle(el, '::placeholder').color || color
      const disabled = !!el.closest(':disabled, [aria-disabled="true"], .is-disabled')
      out.push({
        text: info.text.trim().replace(/\s+/g, ' ').slice(0, 60),
        sel: label(el),
        x: Math.round(x),
        y: Math.round(y),
        w: Math.round(w),
        h: Math.round(h),
        color,
        opacity: +op.toFixed(3),
        fontSize: parseFloat(cs.fontSize),
        fontWeight: parseInt(cs.fontWeight, 10) || 400,
        disabled,
        placeholder: !!info.placeholder
      })
    }
  }
  return out
}

const browser = await chromium.launch()
const results = []
for (const skin of ['light', 'dark']) {
  for (const [name, go] of SCREENS) {
    if (ONLY && !ONLY.includes(name)) continue
    const tag = `${name}-${skin}`
    const ctx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      deviceScaleFactor: 1
    })
    await ctx.addInitScript(
      ([theme, css]) => {
        try {
          localStorage.setItem('snakie.theme.v2', JSON.stringify(theme))
          localStorage.setItem('snakie.statusbar.tips', 'false')
        } catch {
          /* private mode */
        }
        document.addEventListener('DOMContentLoaded', () => {
          const s = document.createElement('style')
          s.textContent = css
          document.head.appendChild(s)
        })
      },
      [skin === 'light' ? 'skeuomorph' : 'dark', FREEZE]
    )
    const page = await ctx.newPage()
    page.on('dialog', (d) => d.accept())
    let error = null
    try {
      await page.goto(URL)
      await page.waitForTimeout(4500)
      // The first-run "simulated device" notice floats over the editor; keep
      // it on the Code screen (people see it) and dismiss it everywhere else.
      if (name !== 'code') {
        const gotIt = page.locator('.sim-notice button:has-text("Got it")')
        if (await gotIt.count())
          await gotIt
            .first()
            .click({ timeout: 2000 })
            .catch(() => {})
      }
      await go(page)
    } catch (e) {
      error = e.message.split('\n')[0]
    }
    await page.mouse.move(1365, 400)
    await page.waitForTimeout(400)
    const shot = `${tag}.png`
    const bg = `${tag}-bg.png`
    await page.screenshot({ path: join(OUT, shot) })
    const theme = await page.evaluate(() => document.documentElement.dataset.theme || '(none)')
    const items = await page.evaluate(collectText)
    await page.addStyleTag({ content: HIDE_TEXT })
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(OUT, bg) })
    results.push({ screen: name, skin, theme, shot, bg, error, items })
    console.log(
      `${tag.padEnd(26)} ${String(items.length).padStart(4)} text runs${error ? `  (navigation failed: ${error})` : ''}`
    )
    await ctx.close()
  }
}
await browser.close()
writeFileSync(join(OUT, 'probe.json'), JSON.stringify(results))
