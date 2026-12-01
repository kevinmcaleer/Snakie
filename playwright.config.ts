import { defineConfig } from '@playwright/test'

/**
 * Breakpoint screenshot tests (#1406, epic #1402).
 *
 * The web build (`npm run build:web` → dist-web) is served statically and the
 * main flows are walked at the four reference sizes: a phone, a tablet in
 * portrait and landscape, and a 1366×768 Chromebook. Each flow checks there is
 * no sideways scroll and that every control answers a fingertip, and attaches a
 * screenshot to the report (uploaded by CI) so a layout change can be seen.
 *
 *   npm run build:web && npm run test:e2e
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off'
  },
  webServer: {
    command: 'python3 -m http.server 4173 -d dist-web',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 30_000
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'tablet', use: { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true } },
    {
      name: 'tablet-landscape',
      use: { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true }
    },
    { name: 'chromebook', use: { viewport: { width: 1366, height: 768 } } }
  ]
})
