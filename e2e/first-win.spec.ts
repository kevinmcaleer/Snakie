/**
 * THE FIRST WIN, TIMED (#1394, epic #1389).
 * =============================================================================
 *
 * Snakie 2.0's first-run promise: from a fresh profile, a new user has a
 * blinking LED in well under a minute. Each path below starts from an empty
 * browser profile (nothing stored, so it is the user's first session), opens
 * Snakie, gets onto the virtual board, presses Run and waits for the board
 * view's LED to change. The time is written to the report and the console, and
 * the test fails if it drifts past {@link BUDGET_MS}.
 *
 * Runs at the Chromebook size only, with the CPU slowed 4x to stand in for a
 * school Chromebook (the slowest machine we promise this on). The other sizes
 * are covered by breakpoints.spec.ts.
 *
 *   npm run build:web && npx playwright test e2e/first-win.spec.ts --project=chromebook
 */
import { test, expect, type Page } from '@playwright/test'

/** The promise is 60 seconds for a person; the scripted path must be far inside it. */
const BUDGET_MS = 30_000

/** How much slower than the test machine a school Chromebook is, roughly. */
const CHROMEBOOK_SLOWDOWN = 4

test.skip(({ viewport }) => viewport?.width !== 1366, 'timed at the Chromebook size only')

test.beforeEach(async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CHROMEBOOK_SLOWDOWN })
})

/** Milliseconds since `start`, written to the report and the log. */
function record(name: string, start: number): number {
  const ms = Date.now() - start
  test.info().annotations.push({ type: 'first-win', description: `${name}: ${(ms / 1000).toFixed(1)} s` })
  console.log(`[first win] ${name}: ${(ms / 1000).toFixed(1)} s`)
  return ms
}

/** The board view's LED, lit or not. */
const ledLit = (page: Page) => page.locator('.mini-board__led.is-on')

/** Wait for the LED to light, then to change again (a blink, not a stuck pin). */
async function seeBlink(page: Page): Promise<void> {
  await expect(ledLit(page)).toHaveCount(1, { timeout: BUDGET_MS })
  await expect(ledLit(page)).toHaveCount(0, { timeout: 5_000 })
}

test('Welcome: one click on Run the blink program', async ({ page }) => {
  const start = Date.now()
  await page.goto('/')
  const run = page.getByRole('button', { name: 'Run the blink program' })
  await run.waitFor({ timeout: BUDGET_MS })
  record('Welcome ready', start)
  await run.click()
  await seeBlink(page)
  expect(record('LED blinking', start)).toBeLessThan(BUDGET_MS)
  await test.info().attach('first-win-welcome.png', { body: await page.screenshot(), contentType: 'image/png' })
})

test('Connect a board, pick the virtual board, then Run', async ({ page }) => {
  const start = Date.now()
  await page.goto('/')
  await page.getByRole('button', { name: 'Connect a board' }).first().click({ timeout: BUDGET_MS })
  await page.getByRole('button', { name: /Use the virtual board/ }).click()
  // Connected: Run is the highlighted next step.
  const invited = page.locator('.toolbar .toolbar__run--invite')
  await expect(invited).toHaveCount(1)
  record('Connected', start)
  await invited.click()
  await seeBlink(page)
  expect(record('LED blinking', start)).toBeLessThan(BUDGET_MS)
  // Pressed: Run stops glowing.
  await expect(invited).toHaveCount(0)
})

test('A class link for students shows nothing account-shaped (#1395)', async ({ page }) => {
  await page.goto('/?role=student')
  await page.getByRole('button', { name: 'Run the blink program' }).waitFor({ timeout: BUDGET_MS })
  await expect(page.locator('kr-account')).toHaveCount(0)
  await expect(page.getByText(/sign in/i)).toHaveCount(0)
  await page.getByRole('button', { name: 'Run the blink program' }).click()
  await seeBlink(page)
  // Still nothing after the first win: only sharing asks for an account.
  await expect(page.locator('kr-account')).toHaveCount(0)
})
