#!/usr/bin/env node
/**
 * Refresh the Libraries catalogue's snapshot of the micropython-lib index (#1454).
 *
 * Reads https://micropython.org/pi/v2/index.json and writes the fields the
 * catalogue shows (name, version, description, licence) to
 * src/shared/libraries/mip-index.json, sorted by name. The snapshot is what the
 * catalogue shows before (or without) a live fetch, so it is full offline.
 *
 * Writes nothing when the packages haven't changed, so the file's `updated`
 * only moves when something did. Run by .github/workflows/libraries-index.yml.
 *
 *   node scripts/build-mip-index.mjs            # refresh from micropython.org
 *   node scripts/build-mip-index.mjs path.json  # refresh from a saved copy
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const SOURCE = 'https://micropython.org/pi/v2/index.json'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '../src/shared/libraries/mip-index.json')

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

async function load() {
  const local = process.argv[2]
  if (local) return JSON.parse(await readFile(local, 'utf8'))
  const res = await fetch(SOURCE, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${SOURCE} answered ${res.status}`)
  return res.json()
}

const raw = await load()
const list = Array.isArray(raw?.packages) ? raw.packages : []
const seen = new Set()
const packages = []
for (const e of list) {
  const name = str(e?.name)
  if (!name || seen.has(name.toLowerCase())) continue
  seen.add(name.toLowerCase())
  const pkg = { name }
  if (str(e.version)) pkg.version = str(e.version)
  if (str(e.description)) pkg.description = str(e.description)
  if (str(e.license)) pkg.license = str(e.license)
  packages.push(pkg)
}
packages.sort((a, b) => a.name.localeCompare(b.name))
if (packages.length < 20) throw new Error(`only ${packages.length} packages read; refusing to overwrite the snapshot`)

let before = null
try {
  before = JSON.parse(await readFile(OUT, 'utf8'))
} catch {
  /* first run */
}
if (before && JSON.stringify(before.packages) === JSON.stringify(packages)) {
  console.log(`unchanged: ${packages.length} packages`)
  process.exit(0)
}
const doc = { source: SOURCE, updated: new Date().toISOString(), packages }
await writeFile(OUT, JSON.stringify(doc, null, 2) + '\n')
console.log(`wrote ${packages.length} packages to ${OUT}`)
