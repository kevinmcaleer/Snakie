/**
 * STOP REALLY STOPS THE VIRTUAL BOARD.
 * =============================================================================
 *
 * Running the blink program, pressing Run again, then Stop used to bring the
 * program straight back: the second Run's pin watch was waiting behind the
 * loop, Stop's reboot rejected it, and the run went on to send the program to
 * the fresh interpreter. The console kept printing, the board LED stayed dark
 * and the button read Reset, which could not stop it either.
 *
 * Each case checks the console stops growing after Stop, on two boards.
 *
 *   npm run build:web && npx playwright test e2e/stop-halts.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'

test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'toolbar Run/Stop layout; desktop sizes only')

const runButton = (page: Page) => page.locator('.toolbar .btn--primary')
const stopButton = (page: Page) => page.locator('.toolbar .btn--danger')
const consoleLines = async (page: Page): Promise<string[]> =>
  (await page.locator('.xterm-rows').first().innerText()).split('\n').filter((l) => l.trim())

/** Lines printed by the blink program so far. */
const blinkLines = async (page: Page): Promise<number> =>
  (await consoleLines(page)).filter((l) => /^LED (on|off)/.test(l.trim())).length

async function startBlink(page: Page, board?: RegExp): Promise<void> {
  await page.goto('/')
  await page.getByRole('button', { name: 'Run the blink program' }).click({ timeout: 30_000 })
  await expect(page.locator('.mini-board__led.is-on')).toHaveCount(1, { timeout: 30_000 })
  if (board) {
    const select = page.locator('select').filter({ hasText: 'Pico 2 W' }).first()
    const label = (await select.locator('option').allInnerTexts()).find((o) => board.test(o))
    expect(label, `board option ${board}`).toBeTruthy()
    await select.selectOption({ label: label! })
  }
}

/** After Stop, the console must stop growing and say the board restarted. */
async function expectHalted(page: Page): Promise<void> {
  await expect(page.locator('.xterm-rows').first()).toContainText('stopped', { timeout: 10_000 })
  const before = await blinkLines(page)
  await page.waitForTimeout(2_500) // the blink prints twice a second
  expect(await blinkLines(page)).toBe(before)
  await expect(stopButton(page)).toContainText('Reset')
}

for (const board of [undefined, /XIAO RP2350/]) {
  const name = board ? 'Seeed Studio XIAO RP2350' : 'Pico 2 W'

  test(`${name}: Stop halts the running program`, async ({ page }) => {
    await startBlink(page, board)
    await expect(stopButton(page)).toContainText('Stop')
    await stopButton(page).click()
    await expectHalted(page)
  })

  test(`${name}: Run again, then Stop, halts it`, async ({ page }) => {
    await startBlink(page, board)
    await runButton(page).click()
    await page.waitForTimeout(1_000)
    // The second Run replaced the first program and is still running.
    await expect(stopButton(page)).toContainText('Stop')
    await expect(page.locator('.mini-board__led.is-on')).toHaveCount(1, { timeout: 10_000 })
    await stopButton(page).click()
    await expectHalted(page)
  })
}
