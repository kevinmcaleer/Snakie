/**
 * Catalogue parts on the desktop (#1440, #1436).
 *
 * Mirrors the catalogue's community parts into `<parts>/snakie-community/`, so
 * they load like any other library (and stay there offline). The download and
 * the re-check live in `shared/part-community.ts`; this module only writes.
 *
 * Each part lands in a temp folder first and is renamed into place, so a failed
 * download never leaves half a part. Parts the catalogue no longer lists (hidden
 * after a report, or removed) are deleted. `.catalogue-built` remembers which
 * index was mirrored, so an unchanged catalogue costs one small download, and
 * `.catalogue-hashes.json` which copy of each part is held, so a changed
 * catalogue only downloads the parts that changed (3-D models included).
 *
 * It also keeps the catalogue's newer copies of VERIFIED parts in
 * `<parts>/.catalogue-verified/` (fixes people sent and the catalogue merged),
 * then re-syncs the Standard library so they reach this install. See
 * `catalogueVerifiedDir` in `library.ts`.
 */
import { net } from 'electron'
import { promises as fsp } from 'fs'
import { dirname, join } from 'path'
import {
  COMMUNITY_LIBRARY,
  COMMUNITY_LIBRARY_ID,
  fetchCatalogueIndex,
  fetchCommunityParts,
  fetchVerifiedUpdates,
  readCatalogueIndex,
  type CatalogueFetcher,
  type FetchedCommunityPart
} from '../../shared/part-community'
import type { CatalogueIndex } from '../../shared/part-catalogue-index'
import { libraryToYaml } from '../../shared/part-yaml'
import { bundledPartHashes, catalogueVerifiedDir, partsDir, resyncStandardLibrary } from './library'
import { reportError } from '../report-error'

export interface CommunitySyncResult {
  ok: boolean
  /** True when parts were added, updated or removed. */
  changed: boolean
  count: number
  error?: string
}

const STAMP = '.catalogue-built'
const HASHES = '.catalogue-hashes.json'

const fetcher: CatalogueFetcher = (url) => net.fetch(url, { signal: AbortSignal.timeout(15_000) })

let inFlight: Promise<CommunitySyncResult> | null = null

// The last catalogue index read (#1445): the part page's credits, badges, use
// count and the pins projects store. Kept on disk so it works offline.
const INDEX_COPY = '.catalogue-index.json'
let lastIndex: CatalogueIndex | null = null

/** The last catalogue index seen, from this run or a previous one. */
export async function lastCatalogueIndex(): Promise<CatalogueIndex | null> {
  if (lastIndex) return lastIndex
  try {
    lastIndex = readCatalogueIndex(
      JSON.parse(await fsp.readFile(join(partsDir(), COMMUNITY_LIBRARY_ID, INDEX_COPY), 'utf-8'))
    )
  } catch {
    lastIndex = null
  }
  return lastIndex
}

/** Mirror the catalogue parts. Concurrent calls share one run; never throws. */
export function syncCommunityParts(): Promise<CommunitySyncResult> {
  if (!inFlight) inFlight = run().finally(() => (inFlight = null))
  return inFlight
}

async function readHashes(dir: string): Promise<Record<string, string>> {
  try {
    const obj = JSON.parse(await fsp.readFile(join(dir, HASHES), 'utf-8')) as unknown
    return obj && typeof obj === 'object' ? (obj as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** Write one downloaded part into `dir/<id>`, via a temp folder. */
async function placePart(dir: string, part: FetchedCommunityPart): Promise<void> {
  const tmp = join(dir, `.tmp-${part.id}`)
  await fsp.rm(tmp, { recursive: true, force: true })
  for (const [file, bytes] of Object.entries(part.files)) {
    const dest = join(tmp, file)
    await fsp.mkdir(dirname(dest), { recursive: true })
    await fsp.writeFile(dest, bytes)
  }
  const final = join(dir, part.id)
  await fsp.rm(final, { recursive: true, force: true })
  await fsp.rename(tmp, final)
}

/** Remove every part folder in `dir` not in `keep` (and stray temp folders). */
async function prune(dir: string, keep: Set<string>, reserved: string[]): Promise<boolean> {
  let removed = false
  for (const name of await fsp.readdir(dir).catch(() => [] as string[])) {
    if (reserved.includes(name)) continue
    if (name.startsWith('.tmp-') || (!name.startsWith('.') && !keep.has(name))) {
      await fsp.rm(join(dir, name), { recursive: true, force: true })
      if (!name.startsWith('.tmp-')) removed = true
    }
  }
  return removed
}

/** The catalogue's newer copies of Verified parts. True when any changed. */
async function syncVerified(index: CatalogueIndex): Promise<boolean> {
  const dir = catalogueVerifiedDir()
  const have = await readHashes(dir)
  const res = await fetchVerifiedUpdates(fetcher, await bundledPartHashes(), { index, have })
  if (!res.ok) return false
  await fsp.mkdir(dir, { recursive: true })
  const held: Record<string, string> = {}
  for (const [id, hash] of Object.entries(res.wanted)) if (have[id] === hash) held[id] = hash
  for (const part of res.parts) {
    await placePart(dir, part)
    if (part.hash) held[part.id] = part.hash
  }
  // A part that failed this time keeps its last good copy (if it had one).
  for (const s of res.skipped) if (have[s.id]) held[s.id] = have[s.id]
  const removed = await prune(dir, new Set(Object.keys(held)), [HASHES])
  await fsp.writeFile(join(dir, HASHES), JSON.stringify(held), 'utf-8')
  const changed = res.parts.length > 0 || removed
  if (changed) await resyncStandardLibrary()
  return changed
}

async function run(): Promise<CommunitySyncResult> {
  const libDir = join(partsDir(), COMMUNITY_LIBRARY_ID)
  try {
    const index = await fetchCatalogueIndex(fetcher)
    if (!index) return { ok: false, changed: false, count: 0, error: "Couldn't read the parts catalogue." }
    lastIndex = index
    await fsp.mkdir(libDir, { recursive: true })
    await fsp.writeFile(join(libDir, INDEX_COPY), JSON.stringify(index), 'utf-8').catch(() => undefined)

    const verifiedChanged = await syncVerified(index).catch((err) => {
      reportError('parts: catalogue verified sync', err)
      return false
    })

    const since = await fsp.readFile(join(libDir, STAMP), 'utf-8').catch(() => '')
    const have = await readHashes(libDir)
    const res = await fetchCommunityParts(fetcher, { since: since.trim() || undefined, index, have })
    if (!res.ok) return { ok: false, changed: verifiedChanged, count: 0, error: res.error }
    if (res.parts.length === 0 && since.trim() === res.built) {
      const names = await fsp.readdir(libDir).catch(() => [] as string[])
      return {
        ok: true,
        changed: verifiedChanged,
        count: names.filter((n) => !n.startsWith('.') && n !== 'library.yml').length
      }
    }

    await fsp.mkdir(libDir, { recursive: true })
    await fsp.writeFile(join(libDir, 'library.yml'), libraryToYaml(COMMUNITY_LIBRARY), 'utf-8')

    const held: Record<string, string> = {}
    for (const id of res.unchanged ?? []) held[id] = have[id]
    const keep = new Set([...(res.unchanged ?? []), ...res.parts.map((p) => p.id)])
    // A part that failed to download this time keeps its last good copy.
    for (const s of res.skipped) {
      keep.add(s.id)
      if (have[s.id]) held[s.id] = have[s.id]
    }

    for (const part of res.parts) {
      await placePart(libDir, part)
      if (part.hash) held[part.id] = part.hash
    }

    await prune(libDir, keep, ['library.yml', STAMP, HASHES, INDEX_COPY])
    await fsp.writeFile(join(libDir, HASHES), JSON.stringify(held), 'utf-8')
    await fsp.writeFile(join(libDir, STAMP), res.built, 'utf-8')
    return { ok: true, changed: true, count: keep.size }
  } catch (err) {
    return { ok: false, changed: false, count: 0, error: (err as Error).message }
  }
}
