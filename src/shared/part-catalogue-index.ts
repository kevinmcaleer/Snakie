/**
 * Catalogue index (#1440, #1443, epic #1436).
 * =============================================================================
 *
 * `index.json` at the root of the `snakie-parts` catalogue lists every part so
 * Snakie and the website can browse it with one download. An Action rebuilds
 * it after each merge; this module is the pure half: one entry per part, and
 * the tier rule.
 *
 * The TIER comes only from where a part sits in the catalogue: its id listed
 * in `verified.yml` (which only Kev can change, via CODEOWNERS) makes it
 * verified, otherwise it is community. Nothing inside `parts.yml` counts, so a
 * contributor cannot mark their own part verified.
 */

import { partCompleteness, type CompletenessInput } from './part-completeness'
import type { PartCredit } from './part-credits'
import { worksWith } from './part-works-with'

export type CatalogueTier = 'verified' | 'community'

export interface CatalogueIndexEntry {
  id: string
  name: string
  tier: CatalogueTier
  description?: string
  manufacturer?: string
  family?: string
  tags?: string[]
  /** Front photo file name inside `parts/<id>/`, when there is one. */
  image?: string
  /** Completeness: optional items done of those that apply. */
  score: { done: number; total: number }
  /** Every file in the folder, so a client can fetch the part without
   *  listing the repo. */
  files: string[]
  /** Fingerprint of the folder's files (`part-content-hash.ts`), so Snakie can
   *  tell when the catalogue's copy of a part it ships has changed. */
  hash?: string
  /** The part's own `version` from parts.yml (#1445). */
  version?: string
  /** The last catalogue commit that changed the folder: with {@link hash}, what
   *  a project pins to fetch exactly this copy again (#1448). */
  commit?: string
  /** Day that commit landed (`YYYY-MM-DD`), for "updated 2 days ago". */
  updated?: string
  /** Other ids the part is known by (#1446). */
  aliases?: string[]
  /** Board ids it works with (`part-works-with.ts`, #1449). */
  worksWith?: string[]
  /** Who added what (`credits.yml`, #1452). */
  credits?: PartCredit[]
  /** Published kevsrobots.com projects that use it (`usage.json`, written by a
   *  nightly job). Absent until counted. */
  usedIn?: number
}

/** What the catalogue knows about a folder beyond its own files. */
export interface CatalogueExtras {
  credits?: Record<string, PartCredit[]>
  usage?: Record<string, number>
}

export interface CatalogueIndex {
  schema: 1
  /** ISO time the index was built. */
  built: string
  parts: CatalogueIndexEntry[]
}

/** Read `verified.yml` / `hidden.yml`: a YAML list of ids, already parsed. */
export function idList(parsed: unknown): Set<string> {
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { parts?: unknown }).parts)
      ? (parsed as { parts: unknown[] }).parts
      : []
  return new Set(list.map((x) => String(x).trim()).filter((x) => x !== ''))
}

/** The tier of a part id. */
export function tierOf(id: string, verified: Set<string>): CatalogueTier {
  return verified.has(id) ? 'verified' : 'community'
}

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined

/** One index entry from a folder's parsed `parts.yml` and file list. */
export function catalogueIndexEntry(
  folder: string,
  part: unknown,
  files: string[],
  verified: Set<string>
): CatalogueIndexEntry {
  const p = (part && typeof part === 'object' ? part : {}) as Record<string, unknown>
  const c = partCompleteness(p as CompletenessInput)
  const entry: CatalogueIndexEntry = {
    id: folder,
    name: str(p.name) ?? folder,
    tier: tierOf(folder, verified),
    score: { done: c.done, total: c.total },
    files: [...files].sort()
  }
  const description = str(p.description)
  if (description) entry.description = description
  const manufacturer = str(p.manufacturer)
  if (manufacturer) entry.manufacturer = manufacturer
  const family = str(p.family)
  if (family) entry.family = family
  if (Array.isArray(p.tags)) {
    const tags = p.tags.map((t) => String(t).trim()).filter((t) => t !== '')
    if (tags.length) entry.tags = tags
  }
  const image = str(p.image)
  if (image && files.includes(image)) entry.image = image
  const version = str(p.version)
  if (version) entry.version = version
  if (Array.isArray(p.aliases)) {
    const aliases = p.aliases.map((t) => String(t).trim()).filter((t) => t !== '' && t !== folder)
    if (aliases.length) entry.aliases = aliases
  }
  const ww = worksWith({
    family: str(p.family),
    voltage: str(p.voltage),
    mcu: str(p.mcu),
    worksWith: Array.isArray(p.worksWith) ? p.worksWith.map(String) : undefined
  })
  if (ww.length) entry.worksWith = ww
  return entry
}

/** The whole index: hidden parts left out, sorted by name. */
export function buildCatalogueIndex(
  folders: Array<{ folder: string; part: unknown; files: string[]; hash?: string; commit?: string; updated?: string }>,
  verified: Set<string>,
  hidden: Set<string>,
  built: string,
  extras: CatalogueExtras = {}
): CatalogueIndex {
  const parts = folders
    .filter((f) => !hidden.has(f.folder))
    .map((f) => {
      const entry = catalogueIndexEntry(f.folder, f.part, f.files, verified)
      if (f.hash) entry.hash = f.hash
      if (f.commit) entry.commit = f.commit
      if (f.updated) entry.updated = f.updated
      const credits = extras.credits?.[f.folder]
      if (credits?.length) entry.credits = credits.map(({ name, login, made, what }) => ({ name, login, made, what }))
      const used = extras.usage?.[f.folder]
      if (typeof used === 'number' && used >= 0) entry.usedIn = Math.floor(used)
      return entry
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
  return { schema: 1, built, parts }
}
