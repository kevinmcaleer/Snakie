// Picture of a bundled board's basic 3-D model, taken in Build.
//   npm run build:web && node shot-3d.cjs <part-id> [out.png]
// Needs Playwright with Chromium. Serves dist-web itself.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

const id = process.argv[2]
const out = process.argv[3] || `${id}-3d.png`
const root = path.resolve(__dirname, '../../../dist-web')
if (!id || !fs.existsSync(path.join(root, 'index.html'))) {
  console.error('usage: shot-3d.cjs <part-id> [out.png]   (run `npm run build:web` first)')
  process.exit(1)
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = path.join(root, rel.endsWith('/') ? `${rel}index.html` : rel)
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})

async function main() {
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
    await ctx.addInitScript(() => {
      localStorage.setItem('snakie.firstSeen', '2026-11-01')
      localStorage.setItem('snakie.lastFolder', 'Projects')
      // Use the browser's own storage for the project, not a folder picker.
      delete window.showOpenFilePicker
      delete window.showSaveFilePicker
      delete window.showDirectoryPicker
    })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => console.error('page error:', e.message))
    const url = `http://127.0.0.1:${server.address().port}/`
    await page.goto(url)
    await page.evaluate(async (board) => {
      const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('Projects', { create: true })
      const w = await (await top.getFileHandle('robot.yml', { create: true })).createWritable()
      await w.write(`board: ${board}\nrobot: {version: 1}\nparts: []\nconnections: []\n`)
      await w.close()
    }, id)
    await page.reload()
    await page.getByRole('button', { name: 'Build', exact: true }).first().click()
    await page.locator('.partshelf__card').first().click()
    await page.locator('.robotview__hud').waitFor()
    // Zoom in on the board, and give its photo time to load.
    const box = await page.locator('.robotview__canvas').boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -240)
      await page.waitForTimeout(150)
    }
    await page.waitForTimeout(5000)
    await page.locator('.robotview__canvas').screenshot({ path: out })
    console.log(`saved ${out}`)
  } finally {
    await browser.close()
    server.close()
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
