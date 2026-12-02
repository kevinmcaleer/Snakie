/**
 * The console sheet opens when it should, at every size (#1361, #1402).
 *
 * Kev, 2026-12-02: "the console sheet was closed, I clicked run and it didn't
 * pop open; clicking the Console and Problems chips did nothing. This needs to
 * be reliable." A folded desktop sheet was measured with the phone's bar
 * height, so it never counted as folded. These pin the behaviour down:
 *  - the sheet starts folded,
 *  - picking a tab on a folded sheet opens it,
 *  - a Run that prints opens a folded sheet, every Run, even after folding it.
 */
import { test, expect, type Locator, type Page } from '@playwright/test'

const compact = (page: Page): boolean => (page.viewportSize()?.width ?? 0) <= 1100

async function start(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('snakie.firstSeen', String(Date.now() - 3 * 864e5))
    localStorage.setItem('snakie.runs.count', '5')
    sessionStorage.setItem('snakie.board.virtualChosen', '1')
  })
  await page.goto('/')
  await page.locator('.shell').waitFor()
  await page.locator('.monaco-editor').first().waitFor({ timeout: 20_000 })
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 1500 }).catch(() => {})
}

/** How much of the column the sheet takes (0–100). */
function sheetShare(page: Page): Promise<number> {
  return page.evaluate(() => {
    const col = document.querySelector('.shell__vgroup')
    if (!col) return 0
    const panels = col.querySelectorAll(':scope > [data-panel]')
    const sheet = panels[panels.length - 1]?.getBoundingClientRect()
    const c = col.getBoundingClientRect()
    return sheet && c.height > 0 ? (sheet.height / c.height) * 100 : 0
  })
}

const FOLDED = 22 // the bar alone is ~8–20% of the column, by screen size
const OPEN = 35

async function expectFolded(page: Page, why: string): Promise<void> {
  await expect.poll(() => sheetShare(page), { message: why, timeout: 4000 }).toBeLessThan(FOLDED)
}
async function expectOpen(page: Page, why: string): Promise<void> {
  await expect.poll(() => sheetShare(page), { message: why, timeout: 6000 }).toBeGreaterThan(OPEN)
}

/** Fold the sheet with its grip (it steps up to full, then back to the bar). */
async function fold(page: Page): Promise<void> {
  const grip = page.locator(compact(page) ? '.csheet__grip' : '.wsheet__grip')
  for (let i = 0; i < 4 && (await sheetShare(page)) >= FOLDED; i++) {
    await press(page, grip)
    await page.waitForTimeout(450)
  }
  await expectFolded(page, 'the grip folds the sheet')
}

/** A tap on touch screens, a click elsewhere (as a person would). */
async function press(page: Page, target: Locator): Promise<void> {
  if (test.info().project.use.hasTouch) await target.tap()
  else await target.click()
}

const tab = (page: Page, name: string): Locator =>
  compact(page)
    ? page.locator('.csheet__tab', { hasText: name })
    : page.locator('.wsheet .shell-toggle__btn', { hasText: name })

async function run(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Run active file on device' }).click()
  const virtual = page.getByText('Use the virtual board')
  if (await virtual.waitFor({ timeout: 2500 }).then(() => true, () => false)) await virtual.click()
}

async function stop(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Stop/ }).first().click({ timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(800)
}

test.describe('console sheet opens when it should', () => {
  test('starts folded, and a tab opens it', async ({ page }) => {
    await start(page)
    await expectFolded(page, 'the sheet starts folded')
    const names = compact(page) ? ['Console', 'Board', 'Console'] : ['Problems', 'Console', 'Board']
    for (const name of names) {
      await fold(page)
      await press(page, tab(page, name))
      await expectOpen(page, `picking ${name} on a folded sheet opens it`)
    }
  })

  test('a Run that prints opens it, every Run, even after folding', async ({ page }) => {
    await start(page)
    await expectFolded(page, 'the sheet starts folded')
    await run(page) // the starter prints "LED on" / "LED off"
    await expectOpen(page, 'the first Run opens the folded sheet')
    await stop(page)
    await fold(page)
    await run(page)
    await expectOpen(page, 'a second Run opens it again after folding')
  })
})
