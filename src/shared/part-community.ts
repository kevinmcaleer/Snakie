/**
 * Community parts from the catalogue (#1440, epic #1436).
 * =============================================================================
 *
 * The `snakie-parts` catalogue publishes `index.json`, built by its own Action.
 * Verified parts are the Standard library Snakie already ships, so Snakie only
 * needs to fetch the COMMUNITY ones. This module is the shared half: read the
 * index, pick the community parts, download each part's files and check them
 * again with the same checker the catalogue runs, before anything is kept.
 *
 * The desktop writes what comes back into a `snakie-community` library folder
 * (main process, past the renderer CSP); the web build keeps it in memory.
 * Network access is injected (`fetcher`) so tests and both builds share it.
 *
 * The tier is never read from the part: everything here is community because
 * of where it came from (see `part-tier.ts`).
 */
import { parse } from 'yaml'
import type { PartLibrary } from './part'
import type { CatalogueIndex, CatalogueIndexEntry } from './part-catalogue-index'
import {
  CATALOGUE_LIMITS,
  PART_ID_PATTERN,
  checkCataloguePart,
  type CatalogueFile
} from './part-catalogue-check'

export const COMMUNITY_LIBRARY_ID = 'snakie-community'

/** Raw files of the catalogue's main branch. */
export const CATALOGUE_BASE_URL = 'https://raw.githubusercontent.com/kevinmcaleer/snakie-parts/main/'

export const COMMUNITY_LIBRARY: PartLibrary = {
  id: COMMUNITY_LIBRARY_ID,
  name: 'Community parts',
  description:
    'Parts shared by other makers through the Snakie parts catalogue. They passed the automatic checks, but nobody at Snakie has looked at them yet.',
  homepage: 'https://github.com/kevinmcaleer/snakie-parts',
  source: 'registry'
}

/** Most community parts Snakie will fetch in one go. */
export const MAX_COMMUNITY_PARTS = 300

/** A file name inside a part folder: plain, one folder deep at most. */
const SAFE_FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)?$/

/** Read `index.json`, or null when it isn't one Snakie understands. */
export function readCatalogueIndex(json: unknown): CatalogueIndex | null {
  if (!json || typeof json !== 'object') return null
  const o = json as Partial<CatalogueIndex>
  if (o.schema !== 1 || !Array.isArray(o.parts)) return null
  return { schema: 1, built: typeof o.built === 'string' ? o.built : '', parts: o.parts }
}

/** The community entries worth fetching: plain ids, plain file names. */
export function communityEntries(index: CatalogueIndex): CatalogueIndexEntry[] {
  const out: CatalogueIndexEntry[] = []
  const seen = new Set<string>()
  for (const e of index.parts) {
    if (!e || typeof e !== 'object' || e.tier !== 'community') continue
    if (typeof e.id !== 'string' || !PART_ID_PATTERN.test(e.id) || seen.has(e.id)) continue
    const files = Array.isArray(e.files)
      ? e.files.filter((f): f is string => typeof f === 'string' && SAFE_FILE.test(f) && !f.includes('..'))
      : []
    if (!files.includes('parts.yml')) continue
    seen.add(e.id)
    out.push({ ...e, files: files.slice(0, CATALOGUE_LIMITS.files) })
    if (out.length >= MAX_COMMUNITY_PARTS) break
  }
  return out
}

/** Where one catalogue file lives. */
export function catalogueFileUrl(id: string, file: string): string {
  return `${CATALOGUE_BASE_URL}parts/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`
}

/** What Snakie says on a board that can't run MicroPython. */
export const WIRING_ONLY = "Can't run MicroPython. You can still wire it up and add shields."

/** True unless the part says it is a board that can't run MicroPython. */
export function runsMicroPython(part: { micropython?: boolean } | null | undefined): boolean {
  return part?.micropython !== false
}

/** Cap for one file, by kind. */
function limitFor(file: string): number {
  if (/\.(png|jpe?g|webp|svg)$/i.test(file)) return CATALOGUE_LIMITS.image
  if (/\.(stl|glb)$/i.test(file)) return CATALOGUE_LIMITS.mesh
  if (/\.mpy$/i.test(file)) return CATALOGUE_LIMITS.image
  return CATALOGUE_LIMITS.text
}

const TEXT_FILE = /\.(ya?ml|md|py|json|txt|svg)$/i

/** The minimal fetch both builds hand in (window.fetch or Electron net.fetch). */
export type CatalogueFetcher = (url: string) => Promise<{
  ok: boolean
  status: number
  arrayBuffer(): Promise<ArrayBuffer>
}>

/** One community part, downloaded and checked. */
export interface FetchedCommunityPart {
  id: string
  /** Every file that was downloaded, by path inside the part folder. */
  files: Record<string, Uint8Array>
}

export interface CommunityFetchResult {
  ok: boolean
  /** When the index was built, to skip a download when nothing changed. */
  built: string
  parts: FetchedCommunityPart[]
  /** Parts that didn't download or didn't pass the check, with why. */
  skipped: { id: string; reason: string }[]
  /** Set when the index itself couldn't be read. */
  error?: string
}

async function getBytes(fetcher: CatalogueFetcher, url: string, max: number): Promise<Uint8Array> {
  const res = await fetcher(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.byteLength > max) throw new Error('file is bigger than the catalogue allows')
  return buf
}

/** Fetch and parse the catalogue index. */
export async function fetchCatalogueIndex(fetcher: CatalogueFetcher): Promise<CatalogueIndex | null> {
  try {
    const bytes = await getBytes(fetcher, `${CATALOGUE_BASE_URL}index.json`, 8 * 1024 * 1024)
    return readCatalogueIndex(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    return null
  }
}

/**
 * Download every community part and check it with the catalogue's own checker.
 * `want` picks which files to download (the web skips 3-D models); the rest are
 * still passed to the checker by name so references to them stay valid.
 * `since` skips everything when the index hasn't changed.
 */
export async function fetchCommunityParts(
  fetcher: CatalogueFetcher,
  opts: { want?: (file: string) => boolean; since?: string } = {}
): Promise<CommunityFetchResult> {
  const index = await fetchCatalogueIndex(fetcher)
  if (!index) return { ok: false, built: '', parts: [], skipped: [], error: "Couldn't read the parts catalogue." }
  if (opts.since && index.built && opts.since === index.built) return { ok: true, built: index.built, parts: [], skipped: [] }
  const want = opts.want ?? (() => true)
  const parts: FetchedCommunityPart[] = []
  const skipped: { id: string; reason: string }[] = []
  for (const entry of communityEntries(index)) {
    try {
      const files: Record<string, Uint8Array> = {}
      const listed: CatalogueFile[] = []
      await Promise.all(
        entry.files.map(async (f) => {
          if (f !== 'parts.yml' && !want(f)) {
            listed.push({ path: f, size: 0 })
            return
          }
          const bytes = await getBytes(fetcher, catalogueFileUrl(entry.id, f), limitFor(f))
          files[f] = bytes
          listed.push({
            path: f,
            size: bytes.byteLength,
            head: bytes.subarray(0, 16),
            text: TEXT_FILE.test(f) ? new TextDecoder().decode(bytes) : undefined
          })
        })
      )
      const yml = new TextDecoder().decode(files['parts.yml'])
      const check = checkCataloguePart({ folder: entry.id, files: listed, part: parse(yml) })
      if (!check.ok) {
        skipped.push({ id: entry.id, reason: check.problems[0]?.message ?? 'It did not pass the checks.' })
        continue
      }
      parts.push({ id: entry.id, files })
    } catch (err) {
      skipped.push({ id: entry.id, reason: (err as Error).message })
    }
  }
  return { ok: true, built: index.built, parts, skipped }
}
