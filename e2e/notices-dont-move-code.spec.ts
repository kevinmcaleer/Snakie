/**
 * NO NOTICE MOVES THE CODE.
 * =============================================================================
 *
 * The instrument and turtle library offers used to be full-width rows above the
 * toolbar: two of them pushed the whole app, code and all, down two rows. They
 * are a chip in the toolbar now, with a card that floats over the app. This
 * walks the case that showed them (a board whose libraries are older than the
 * ones Snakie ships) and checks the editor has not moved an inch, and that the
 * card opens and installs.
 *
 *   npm run build:web && npx playwright test e2e/notices-dont-move-code.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'

/** Where the main area (rail, panels, editor) starts on screen. */
const mainTop = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => document.querySelector('.shell__main')?.getBoundingClientRect().top)

test.beforeEach(async ({ page }) => {
  // A returning user: the quiet first minute (#1361) holds the chip until a
  // new user's first Run, and that is not what this test is about.
  await page.addInitScript(() => localStorage.setItem('snakie.firstSeen', '0000-00-00'))
})

test('Library offers never push the editor down', async ({ page }) => {
  await page.goto('/')
  await page.locator('.shell__main').waitFor({ timeout: 30_000 })
  const before = await mainTop(page)
  expect(before).toBeDefined()

  // The virtual board ships current libraries, so make the board report old
  // ones: the same answer a real board with last year's copy gives.
  await page.evaluate(() => {
    const device = window.api.device
    const read = device.readFileLine.bind(device)
    device.readFileLine = async (path: string, prefix: string) =>
      /instruments|turtle/.test(path) ? "__version__ = '0.0.1'\n" : read(path, prefix)
    return device.connect('snakie://virtual')
  })

  const chip = page.locator('.libchip__btn')
  await expect(chip).toBeVisible({ timeout: 15_000 })
  // Nothing in the old full-width strip, and the main area has not moved.
  await expect(page.locator('.notice--chrome')).toHaveCount(0)
  expect(await mainTop(page)).toBe(before)

  // The card floats over the app: opening it moves nothing either.
  await chip.click()
  const card = page.getByRole('dialog', { name: 'Snakie libraries on your board' })
  await expect(card).toBeVisible()
  expect(await mainTop(page)).toBe(before)
  await test
    .info()
    .attach('library-card.png', { body: await page.screenshot(), contentType: 'image/png' })

  // One green button installs both, and the chip goes once they are on.
  await card.getByRole('button', { name: 'Update both' }).click()
  await expect(chip).toHaveCount(0, { timeout: 15_000 })
  expect(await mainTop(page)).toBe(before)
})

test('Run then Stop on the virtual board offers no library update', async ({ page }) => {
  // The virtual board always has the current libraries. A version check that
  // ran while the program was running read nothing back and called them old.
  await page.goto('/')
  await page.locator('.shell__main').waitFor({ timeout: 30_000 })
  await page.evaluate(() => window.api.device.connect('snakie://virtual'))
  const run = page.locator('.toolbar .btn--primary')
  await run.click()
  await page.waitForTimeout(3_000)
  await page.locator('.toolbar .btn--danger').click()
  await page.waitForTimeout(5_000)
  await expect(page.locator('.libchip')).toHaveCount(0)
})
