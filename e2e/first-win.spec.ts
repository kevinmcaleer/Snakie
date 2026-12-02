/**
 * The first win, timed (#1394, epic #1389).
 *
 * A brand-new student, from a fresh profile: open Snakie from a class link,
 * press the Welcome tab's Run button, and see the board's LED blink on the
 * virtual board. The promise is "under a minute"; the test holds it to half
 * that, so a slow change shows up long before people feel it.
 *
 * It also checks the sign-in audit (#1395): nothing account-shaped shows in a
 * student's first session, before or after the first Run. Sign-in waits for
 * the moment they choose to share.
 *
 *   npm run build:web && npx playwright test e2e/first-win.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'

/** Well under the 60 seconds promised, with room for a slow CI runner. */
const BUDGET_MS = 30_000

/** Nothing that asks for, or hints at, an account is on screen. */
async function noSignIn(page: Page): Promise<void> {
  await expect(page.locator('kr-account')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /sign in|log in|account/i })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /sign in|log in/i })).toHaveCount(0)
}

test.describe('first win', () => {
  test('a new student reaches a blinking LED', async ({ page }, testInfo) => {
    // The first run is a desktop-and-phone promise; the two tablet sizes add
    // nothing the breakpoint tests don't already cover.
    test.skip(!['chromebook', 'phone'].includes(testInfo.project.name), 'timed on chromebook and phone')

    const start = Date.now()
    await page.goto('/?role=student')

    // The Welcome tab is in front, with one green Run action.
    const run = page.getByRole('button', { name: 'Run the blink program' })
    await run.waitFor({ timeout: 20_000 })
    const shown = Date.now() - start
    await noSignIn(page)

    await run.click()

    // The LED goes on and then off again: it is blinking, not just lit.
    await page.waitForFunction(
      () => {
        const w = window as unknown as { __firstWinOn?: boolean }
        const on = !!document.querySelector('.mini-board__led.is-on, .fboard-chip__led.is-on')
        if (on) w.__firstWinOn = true
        return !!w.__firstWinOn && !on
      },
      null,
      { polling: 50, timeout: BUDGET_MS }
    )
    const blinked = Date.now() - start

    // Still nothing account-shaped after the first Run, for a student.
    await noSignIn(page)

    const timing = { project: testInfo.project.name, welcomeShownMs: shown, ledBlinkedMs: blinked }
    testInfo.annotations.push({ type: 'first-win', description: JSON.stringify(timing) })
    await testInfo.attach('first-win-timing', {
      body: JSON.stringify(timing, null, 2),
      contentType: 'application/json'
    })
    console.log(`first win (${testInfo.project.name}): Welcome in ${shown} ms, LED blinked at ${blinked} ms`)
    expect(blinked).toBeLessThan(BUDGET_MS)
  })
})
