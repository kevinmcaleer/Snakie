/**
 * DRIVERS INSTALL WHILE GITHUB IS LIMITING DOWNLOADS.
 * =============================================================================
 *
 * GitHub hands a network only so many single files before it answers HTTP 429,
 * and the Modulino library is over 20 of them. This opens a project with an
 * SG90 and a Modulino, installs both onto the virtual board with GitHub
 * refusing every library file, checks the repo's zip is used instead, and adds the
 * missing imports; and that when even that fails, the card is readable and its buttons in reach.
 *
 *   npm run build:web && npx playwright test e2e/driver-install-limit.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'

test.skip(({ viewport }) => viewport?.width !== 1366, 'checked at the Chromebook size')

const MAIN = 'from machine import Pin\n\nleft_foot = Servo(2)\n'
const ROBOT = `name: PicoDuck
board: pico2w
parts:
  - id: servo1
    lib: snakie-standard
    part: sg90
  - id: move1
    lib: snakie-standard
    part: modulino-movement
  - id: dist1
    lib: snakie-standard
    part: modulino-distance
`
const FILES = Array.from({ length: 19 }, (_, i) => `part_${i}`)
const PACKAGE = JSON.stringify({
  urls: [
    ['modulino/__init__.py', 'github:arduino/modulino-mpy/src/modulino/__init__.py'],
    ...FILES.map((f) => [`modulino/${f}.py`, `github:arduino/modulino-mpy/src/modulino/${f}.py`])
  ]
})
const zipOf = (files: Record<string, string>): Buffer =>
  Buffer.from(
    zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [`repo-HEAD/${k}`, strToU8(v)])))
  )

async function openProject(page: Page, libraryZip: boolean, main = MAIN): Promise<void> {
  const cors = { 'Access-Control-Allow-Origin': '*' }
  await page.addInitScript(() => localStorage.setItem('snakie.firstSeen', '0000-00-00'))
  await page.route('https://api.github.com/**', (r) => r.fulfill({ status: 403, headers: cors, body: '{}' }))
  await page.route('https://raw.githubusercontent.com/**', (r) =>
    r.request().url().includes('modulino-mpy') && r.request().url().endsWith('/package.json')
      ? r.fulfill({ headers: cors, body: PACKAGE })
      : r.fulfill({ status: 429, headers: cors, body: '429: Too Many Requests' })
  )
  await page.route('**/archive?*', (r) => {
    const url = decodeURIComponent(r.request().url())
    if (url.includes('kev/picoduck'))
      return r.fulfill({ headers: cors, body: zipOf({ 'main.py': main, 'robot.yml': ROBOT }) })
    if (!libraryZip) return r.fulfill({ status: 502, headers: cors, body: '{}' })
    return r.fulfill({
      headers: cors,
      body: zipOf(
        Object.fromEntries(['__init__', ...FILES].map((f) => [`src/modulino/${f}.py`, `NAME = '${f}'\n`]))
      )
    })
  })
  await page.goto('/?repo=kev/picoduck')
  // The dialog looks the project up first, and ignores the button until it has.
  await expect(page.getByText('it opens just the same')).toBeVisible({ timeout: 12_000 })
  await page.getByRole('button', { name: 'Open project', exact: true }).click({ timeout: 12_000 })
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('left_foot', {
    timeout: 12_000
  })
  await page.evaluate(() => window.api.device.connect('snakie://virtual'))
}

const card = (page: Page) => page.getByRole('dialog', { name: 'Libraries for your parts' })
async function install(page: Page): Promise<void> {
  const chip = page.locator('.drvchip__btn')
  await expect(chip).toContainText('Libraries', { timeout: 15_000 })
  await chip.click()
  await card(page).getByRole('button', { name: 'Install libraries' }).click()
}

test('both drivers install, then one press adds the imports', async ({ page }) => {
  await openProject(page, true)
  await install(page)

  // Everything is on the board: only the imports are left to do.
  const add = card(page).getByRole('button', { name: 'Add imports' })
  await expect(card(page).getByRole('button', { name: /install/i })).toHaveCount(0, { timeout: 12_000 })
  await expect(card(page)).toContainText('from servo import Servo')
  await expect(card(page)).toContainText('from modulino import ModulinoMovement, ModulinoDistance')
  const present = await page.evaluate(() => window.api.modules.probeInstalled(['servo', 'modulino']))
  expect(present.sort()).toEqual(['modulino', 'servo'])
  await page.screenshot({ path: test.info().outputPath('imports.png') })

  await add.click()
  const code = page.locator('.monaco-editor .view-lines')
  await expect(code).toContainText(/from\s+servo\s+import\s+Servo/)
  await expect(code).toContainText(/from\s+modulino\s+import\s+ModulinoMovement/)
  await expect(page.locator('.drvchip')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('added.png') })
})

test('when GitHub refuses the zip too, the card says to wait and keeps its buttons', async ({
  page
}) => {
  await openProject(page, false)
  await install(page)
  const pop = card(page)
  await expect(pop).toContainText('GitHub is limiting downloads', { timeout: 12_000 })
  await expect(pop).not.toContainText(/firewall/)
  // The SG90's driver ships inside Snakie, so GitHub's limit never touches it.
  expect(await page.evaluate(() => window.api.modules.probeInstalled(['servo']))).toEqual(['servo'])

  const retry = pop.getByRole('button', { name: 'Retry install' })
  const box = await pop.boundingBox()
  const btn = await retry.boundingBox()
  expect(btn!.y + btn!.height).toBeLessThanOrEqual(box!.y + box!.height)
  expect(await pop.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('limited.png') })
})

test('`import Servo` is corrected in one press, not answered with an install', async ({ page }) => {
  await openProject(page, true, 'import Servo\n\nleft_foot = Servo(2)\n')
  await page.locator('.toolbar .btn--primary').click()
  const err = page.locator('.err-card')
  await expect(err).toContainText('The library is called servo, not Servo', { timeout: 15_000 })
  await expect(err.getByRole('button', { name: /install/i })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('wrong-import.png') })
  await err.getByRole('button', { name: 'Fix the import' }).click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(/from\s+servo\s+import\s+Servo/)
  await expect(err).toContainText('Fixed. Run it again')
})

test('the Libraries card corrects the wrong import too', async ({ page }) => {
  await openProject(page, true, 'import Servo\n\nleft_foot = Servo(2)\n')
  await install(page)
  await card(page).getByRole('button', { name: /^Fix import/ }).click({ timeout: 12_000 })
  const code = page.locator('.monaco-editor .view-lines')
  await expect(code).toContainText(/from\s+servo\s+import\s+Servo/)
  await expect(code.locator('.view-line').filter({ hasText: /^import\s+Servo$/ })).toHaveCount(0)
})
