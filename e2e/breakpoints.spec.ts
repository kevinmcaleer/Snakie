/**
 * The main flows at the four reference sizes (#1406). See playwright.config.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page, type TestInfo } from '@playwright/test'

/**
 * A returning user, so the first-minute quiet rules (#1361) stay out of the way,
 * who chose the virtual board this session, so Run does not ask which board (#1396).
 */
async function returning(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('snakie.firstSeen', String(Date.now() - 3 * 864e5))
    localStorage.setItem('snakie.runs.count', '5')
    sessionStorage.setItem('snakie.board.virtualChosen', '1')
  })
}

async function open(page: Page): Promise<void> {
  await page.goto('/')
  await page.locator('.shell').waitFor()
  await page.locator('.monaco-editor').first().waitFor({ timeout: 20_000 })
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 1500 }).catch(() => {})
}

const compact = (page: Page): boolean => (page.viewportSize()?.width ?? 0) <= 1100
const phone = (page: Page): boolean => (page.viewportSize()?.width ?? 0) <= 640

/** Show an activity-bar view (phones keep the bar in the ☰ drawer). */
async function activity(page: Page, name: string): Promise<void> {
  if (phone(page)) await page.getByRole('button', { name: 'Open the menu' }).click()
  await page.locator(`.activitybar__item[aria-label="${name}"], .activitybar__item[title="${name}"]`).first().click()
  await page.waitForTimeout(500)
}

/**
 * No sideways scroll, and on a touch screen every visible control answers a
 * fingertip: probes 22 px either side of its centre (or its own edge, if it is
 * bigger) must land on it or on another control, never on dead space. One probe
 * may fall outside a clipping container at a screen edge.
 */
async function checkLayout(page: Page, info: TestInfo, flow: string): Promise<void> {
  await page.waitForTimeout(400)
  const shot = await page.screenshot()
  await info.attach(`${flow}.png`, { body: shot, contentType: 'image/png' })
  // SHOTS_DIR=… also writes them out, one file per size and flow.
  if (process.env.SHOTS_DIR) {
    mkdirSync(process.env.SHOTS_DIR, { recursive: true })
    writeFileSync(join(process.env.SHOTS_DIR, `${info.project.name}-${flow}.png`), shot)
  }
  const { scrollW, width } = await page.evaluate(() => ({
    scrollW: document.scrollingElement?.scrollWidth ?? 0,
    width: window.innerWidth
  }))
  expect(scrollW, `${flow}: sideways scroll`).toBeLessThanOrEqual(width)
  if (!info.project.use.hasTouch) return
  const small = await page.evaluate(() => {
    const CONTROL = 'button, a[href], select, input, textarea, [role=tab], [role=button], [data-resize-handle]'
    const bad: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], select, [role=tab], [role=button]')) {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue
      if (el.closest('.monaco-editor, .xterm, svg')) continue
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const at = document.elementFromPoint(cx, cy)
      if (!at || !el.contains(at)) continue // covered by something else on top
      const hx = Math.max(r.width, 40) / 2 - 1
      const hy = Math.max(r.height, 40) / 2 - 1
      let dead = 0
      for (const [x, y] of [[cx - hx, cy], [cx + hx, cy], [cx, cy - hy], [cx, cy + hy]]) {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
        const t = document.elementFromPoint(x, y)
        if (!t || el.contains(t) || t.closest(CONTROL)) continue
        dead++
      }
      if (dead > 1) {
        const label = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)
        bad.push(`${Math.round(r.width)}×${Math.round(r.height)} ${el.className.toString().split(' ')[0]} "${label}"`)
      }
    }
    return bad
  })
  expect(small, `${flow}: controls under 44 px to a fingertip`).toEqual([])
}

test.describe('main flows fit every size', () => {
  test('first run', async ({ page }, info) => {
    await open(page)
    await checkLayout(page, info, 'first-run')
  })

  test('board sheet open', async ({ page }, info) => {
    await returning(page)
    await open(page)
    await page.getByRole('button', { name: 'Run active file on device' }).click()
    // With no board plugged in, Run offers the virtual board first.
    const virtual = page.getByText('Use the virtual board')
    if (await virtual.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
      await virtual.click()
      await page.waitForTimeout(1200)
    }
    await page.waitForTimeout(1500)
    if (compact(page)) await page.locator('.csheet__tab', { hasText: 'Board' }).click()
    else await page.getByRole('button', { name: 'Open the full board' }).click()
    await expect(page.locator(compact(page) ? '.csheet__pane .mini-board' : '.shell-board .mini-board')).toBeVisible()
    await checkLayout(page, info, 'board-sheet')
  })

  test('instrument catalogue', async ({ page }, info) => {
    await returning(page)
    await open(page)
    // The + chip in the console bar; on a phone it sits in the sheet's
    // instruments pane, behind the cluster of live symbols.
    if (phone(page)) await page.locator('.ichips-cluster').click()
    await page.locator('.ichip--add').first().click()
    await page.waitForTimeout(500)
    await checkLayout(page, info, 'instruments')
  })

  test('instrument chip opens its instrument in the sheet', async ({ page }, info) => {
    await returning(page)
    await open(page)
    if (phone(page)) await page.locator('.ichips-cluster').click()
    const chip = page.locator('.ichip[data-instrument=led]').first()
    await chip.click()
    await expect(page.locator('.instr-dock--row section.instr[aria-label="LED instrument"]')).toBeVisible()
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await checkLayout(page, info, 'instrument-open')
  })

  test('libraries catalogue', async ({ page }, info) => {
    await returning(page)
    await open(page)
    await activity(page, 'Libraries')
    await checkLayout(page, info, 'libraries')
    await page.locator('.lib-panel__all').first().click()
    await page.waitForTimeout(500)
    await checkLayout(page, info, 'libraries-catalogue')
  })

  test('lesson open', async ({ page }, info) => {
    await returning(page)
    await open(page)
    await activity(page, 'Learn')
    // Learn opens full screen (#1560): pick the first-steps course, then start
    // its first lesson.
    await page.locator('.lp__course', { hasText: 'First Steps' }).first().click()
    await page.waitForTimeout(400)
    const start = page.locator('.lp__start')
    if (await start.isVisible()) await start.click()
    await page.waitForTimeout(500)
    await checkLayout(page, info, 'lesson')
  })
})
