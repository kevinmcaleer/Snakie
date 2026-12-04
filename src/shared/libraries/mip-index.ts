/**
 * THE MICROPYTHON-LIB INDEX, AS THE LIBRARIES CATALOGUE READS IT (#1454)
 * =============================================================================
 *
 * micropython.org publishes one JSON index of every micropython-lib package at
 * the same host Snakie already installs from (`MIP_DEFAULT_INDEX`). Each entry
 * has a name, version and description, which is everything a catalogue card
 * needs, so there is no scraping.
 *
 * Two ways in, in this order:
 *
 *  1. **The snapshot** (`mip-index.json` beside this file), refreshed by the
 *     weekly "Libraries index" Action. It is in the bundle, so the catalogue is
 *     full on first open, offline and in CI.
 *  2. **The live index**, fetched when the catalogue opens. micropython.org
 *     already answers the web build's installs with CORS, so a page can read it;
 *     on the desktop the main process fetches it. A newer live copy replaces the
 *     snapshot for the session; a failed fetch changes nothing.
 *
 * Pure: parsing and comparing only. The fetch lives with each host.
 */
import snapshot from './mip-index.json'

export const MIP_INDEX_URL = 'https://micropython.org/pi/v2/index.json'

export interface MipIndexPackage {
  name: string
  version?: string
  description?: string
  license?: string
}

export interface MipIndex {
  /** When the index was read, ISO time, or null for the empty seed. */
  updated: string | null
  packages: MipIndexPackage[]
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/**
 * Read micropython.org's `index.json` (or our own snapshot of it) into the
 * fields the catalogue uses. Tolerant: an entry without a name is dropped, a
 * missing field is left out, and anything that isn't the expected shape gives
 * an empty list rather than an error.
 */
export function parseMipIndex(raw: unknown, updated: string | null = null): MipIndex {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = Array.isArray(obj.packages) ? obj.packages : []
  const packages: MipIndexPackage[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const e = item as Record<string, unknown>
    const name = str(e.name)
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    const pkg: MipIndexPackage = { name }
    const version = str(e.version)
    const description = str(e.description)
    const license = str(e.license)
    if (version) pkg.version = version
    if (description) pkg.description = description
    if (license) pkg.license = license
    packages.push(pkg)
  }
  packages.sort((a, b) => a.name.localeCompare(b.name))
  return { updated: str(obj.updated) ?? updated, packages }
}

/** The bundled snapshot. */
export function snapshotIndex(): MipIndex {
  return parseMipIndex(snapshot)
}

const LIVE_TIMEOUT_MS = 8000

/**
 * Fetch the live index. Runs wherever the host is: the main process on the
 * desktop, the page in the web build (micropython.org is in the web CSP and
 * answers with CORS). Returns null on any failure: the caller keeps the
 * snapshot, so a closed network costs nothing but freshness.
 */
export async function fetchLiveMipIndex(): Promise<MipIndex | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS)
  try {
    const res = await fetch(MIP_INDEX_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    })
    if (!res.ok) return null
    const index = parseMipIndex(await res.json(), new Date().toISOString())
    return index.packages.length > 0 ? index : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
