/**
 * NEVER AN EMPTY EDITOR FOR A RETURNING USER.
 * =============================================================================
 *
 * Someone coming back to Snakie gets back the tabs they had open, unsaved ones
 * included. With nothing to give back, or once they close their last tab,
 * Welcome is in front, never a blank editor. (A first visit is first-open.spec.)
 *
 * Each test seeds the browser as a returning user: seen before, the starter
 * settled and the first win had, so Welcome does not open by itself at start-up.
 *
 *   npm run build:web && npx playwright test e2e/returning-user.spec.ts --project=chromebook
 */
import { test, expect, type Page } from '@playwright/test'

test.skip(({ viewport }) => viewport?.width !== 1366, 'checked at the Chromebook size')

const RETURNING: Record<string, string> = {
  'snakie.firstSeen': '2026-01-05',
  'snakie.starter.v1': '1',
  'snakie.welcome.v1': JSON.stringify({ startup: 'auto', won: true })
}

/** Seed storage on the FIRST load only, so reloads see what Snakie saved. */
async function seed(page: Page, extra: Record<string, string> = {}): Promise<void> {
  await page.addInitScript((items: Record<string, string>) => {
    if (sessionStorage.getItem('e2e.seeded')) return
    sessionStorage.setItem('e2e.seeded', '1')
    for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v)
  }, { ...RETURNING, ...extra })
}

const welcomeHeading = (page: Page) => page.getByRole('heading', { name: 'Welcome to Snakie' })
const fileTabs = (page: Page) =>
  page.getByRole('tablist', { name: 'Open files' }).getByRole('tab').filter({ hasNotText: /Welcome/ })

test('returning with nothing to restore: Welcome is in front', async ({ page }) => {
  await seed(page)
  await page.goto('/')
  await expect(welcomeHeading(page)).toBeVisible({ timeout: 30_000 })
  await expect(fileTabs(page)).toHaveCount(0)
})

test('returning with tabs: they come back, unsaved work included', async ({ page }) => {
  await seed(page, {
    'snakie.session.v1': JSON.stringify({
      paths: [],
      activePath: null,
      buffers: [{ name: 'blink.py', content: 'print("kept from last time")\n' }],
      activeBuffer: 0
    })
  })
  await page.goto('/')
  const tab = page.getByRole('tab', { name: /^blink\.py/ })
  await expect(tab).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('kept from last time', {
    timeout: 30_000
  })
  // Files came back, so Welcome (already won) stays out of the way.
  await expect(welcomeHeading(page)).toHaveCount(0)

  // An edit is kept across a reload too.
  await page.locator('.monaco-editor .view-lines').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('print("added today")')
  await page.waitForTimeout(800) // the save waits for a pause in typing
  await page.reload()
  await expect(page.getByRole('tab', { name: /^blink\.py/ })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('added today', {
    timeout: 30_000
  })

  // Closing the last tab brings Welcome to the front, not a blank editor.
  page.once('dialog', (d) => void d.accept()) // "close without saving?"
  await page.getByRole('button', { name: 'Close blink.py' }).click()
  await expect(welcomeHeading(page)).toBeVisible({ timeout: 10_000 })
  await expect(fileTabs(page)).toHaveCount(0)
})
