/**
 * THE QUIET FIRST OPEN, CHECKED (#1361, #1391, epic #1389).
 * =============================================================================
 *
 * A brand-new user's first screen is the Welcome tab, main.py and the board,
 * and nothing else asking for attention: no Files panel, no instrument dock or
 * Plotter, no console open, no "New in Snakie" card. Each test starts from an
 * empty browser profile, which is what a first visit is.
 *
 * Also checked: the board card never covers the Welcome heading, including for
 * someone who used Snakie before the quiet first open existed and still has the
 * Files panel open (the editor is narrower then). The instrument dock that used
 * to narrow it further is gone: instruments live in the console bar.
 *
 * Note for anyone testing by hand: Chrome's incognito windows share one
 * storage while any of them is open, so a second incognito window is not a
 * first visit. Close every incognito window first.
 *
 *   npm run build:web && npx playwright test e2e/first-open.spec.ts --project=chromebook
 */
import { test, expect, type Page } from '@playwright/test'

test.skip(({ viewport }) => viewport?.width !== 1366, 'desktop sizes only (set per test)')

/** The laptop sizes a first visit is checked at: a Chromebook and a 14" MacBook. */
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1512, height: 864 }
]

/** Opens Snakie and waits for the Welcome page to be in front. */
async function openSnakie(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Welcome to Snakie' })).toBeVisible({ timeout: 30_000 })
  // Let the late starters (What's new, the instrument host, the board) arrive.
  await page.waitForTimeout(2_500)
}

/** The board card, when it is the full card (not the chip), never covers the Welcome heading. */
async function expectWelcomeClearOfBoard(page: Page): Promise<void> {
  const heading = await page.getByRole('heading', { name: 'Welcome to Snakie' }).boundingBox()
  const card = page.locator('section.fboard')
  if ((await card.count()) === 0) return
  const box = await card.boundingBox()
  expect(heading).not.toBeNull()
  if (!box || !heading) return
  const overlaps =
    box.x < heading.x + heading.width &&
    heading.x < box.x + box.width &&
    box.y < heading.y + heading.height &&
    heading.y < box.y + box.height
  expect(overlaps, 'the board card covers the Welcome heading').toBe(false)
}

for (const size of SIZES) {
  test(`fresh profile at ${size.width}x${size.height}: Welcome, editor and board only`, async ({ page }) => {
    await page.setViewportSize(size)
    await openSnakie(page)

    // Welcome in front, main.py beside it.
    await expect(page.getByRole('tab', { name: /^main\.py/ })).toBeVisible()

    // Nothing else asking for attention.
    // A folded panel stays mounted at zero width (it reopens in place).
    const files = await page.getByRole('region', { name: 'Files' }).boundingBox()
    expect(files?.width ?? 0, 'the Files panel is open').toBeLessThan(8)
    await expect(page.getByRole('complementary', { name: 'Instrument dock' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Plotter instrument' })).toHaveCount(0)
    await expect(page.getByText('New in Snakie')).toHaveCount(0)

    // The board waits as a chip until the first Run, clear of Welcome.
    await expect(page.locator('section.fboard')).toHaveCount(0)
    await expectWelcomeClearOfBoard(page)

    await test.info().attach(`first-open-${size.width}.png`, {
      body: await page.screenshot(),
      contentType: 'image/png'
    })
  })
}

test('returning user with Files open: the board card stays off Welcome', async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 864 })
  // Someone who used Snakie before the quiet first open: Snakie keys stored,
  // no saved layout, so Files opens as it used to.
  await page.addInitScript(() => {
    if (localStorage.getItem('e2e.seeded')) return
    localStorage.setItem('e2e.seeded', '1')
    localStorage.setItem('snakie.theme', '"light"')
  })
  await openSnakie(page)
  await expect(page.getByRole('region', { name: 'Files' })).toBeVisible()
  // No instrument column beside the editor any more.
  await expect(page.locator('.shell__dock')).toHaveCount(0)
  await expectWelcomeClearOfBoard(page)

  // A file tab in front: the card comes back.
  await page.getByRole('tab', { name: /^main\.py/ }).click()
  await expect(page.locator('section.fboard')).toHaveCount(1)
  await test.info().attach('returning-user-1512.png', {
    body: await page.screenshot(),
    contentType: 'image/png'
  })
})
