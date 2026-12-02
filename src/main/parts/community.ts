/**
 * Community parts on the desktop (#1440, epic #1436).
 *
 * Mirrors the catalogue's community parts into `<parts>/snakie-community/`, so
 * they load like any other library (and stay there offline). The download and
 * the re-check live in `shared/part-community.ts`; this module only writes.
 *
 * Each part lands in a temp folder first and is renamed into place, so a failed
 * download never leaves half a part. Parts the catalogue no longer lists (hidden
 * after a report, or removed) are deleted. `.catalogue-built` remembers which
 * index was mirrored, so an unchanged catalogue costs one small download.
 */
import { net } from 'electron'
import { promises as fsp } from 'fs'
import { dirname, join } from 'path'
import {
  COMMUNITY_LIBRARY,
  COMMUNITY_LIBRARY_ID,
  fetchCommunityParts,
  type CatalogueFetcher
} from '../../shared/part-community'
import { libraryToYaml } from '../../shared/part-yaml'
import { partsDir } from './library'

export interface CommunitySyncResult {
  ok: boolean
  /** True when parts were added, updated or removed. */
  changed: boolean
  count: number
  error?: string
}

const STAMP = '.catalogue-built'

const fetcher: CatalogueFetcher = (url) => net.fetch(url, { signal: AbortSignal.timeout(15_000) })

let inFlight: Promise<CommunitySyncResult> | null = null

/** Mirror the community parts. Concurrent calls share one run; never throws. */
export function syncCommunityParts(): Promise<CommunitySyncResult> {
  if (!inFlight) inFlight = run().finally(() => (inFlight = null))
  return inFlight
}

async function run(): Promise<CommunitySyncResult> {
  const libDir = join(partsDir(), COMMUNITY_LIBRARY_ID)
  try {
    const since = await fsp.readFile(join(libDir, STAMP), 'utf-8').catch(() => '')
    const res = await fetchCommunityParts(fetcher, { since: since.trim() || undefined })
    if (!res.ok) return { ok: false, changed: false, count: 0, error: res.error }
    if (res.parts.length === 0 && since.trim() === res.built) {
      const have = await fsp.readdir(libDir).catch(() => [] as string[])
      return { ok: true, changed: false, count: have.filter((n) => !n.startsWith('.') && n !== 'library.yml').length }
    }

    await fsp.mkdir(libDir, { recursive: true })
    await fsp.writeFile(join(libDir, 'library.yml'), libraryToYaml(COMMUNITY_LIBRARY), 'utf-8')

    const keep = new Set(res.parts.map((p) => p.id))
    // A part that failed to download this time keeps its last good copy.
    for (const s of res.skipped) keep.add(s.id)

    for (const part of res.parts) {
      const tmp = join(libDir, `.tmp-${part.id}`)
      await fsp.rm(tmp, { recursive: true, force: true })
      for (const [file, bytes] of Object.entries(part.files)) {
        const dest = join(tmp, file)
        await fsp.mkdir(dirname(dest), { recursive: true })
        await fsp.writeFile(dest, bytes)
      }
      const final = join(libDir, part.id)
      await fsp.rm(final, { recursive: true, force: true })
      await fsp.rename(tmp, final)
    }

    for (const name of await fsp.readdir(libDir)) {
      if (name === 'library.yml' || name === STAMP) continue
      if (name.startsWith('.tmp-') || (!name.startsWith('.') && !keep.has(name))) {
        await fsp.rm(join(libDir, name), { recursive: true, force: true })
      }
    }
    await fsp.writeFile(join(libDir, STAMP), res.built, 'utf-8')
    return { ok: true, changed: true, count: keep.size }
  } catch (err) {
    return { ok: false, changed: false, count: 0, error: (err as Error).message }
  }
}
