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
  return entry
}

/** The whole index: hidden parts left out, sorted by name. */
export function buildCatalogueIndex(
  folders: Array<{ folder: string; part: unknown; files: string[]; hash?: string }>,
  verified: Set<string>,
  hidden: Set<string>,
  built: string
): CatalogueIndex {
  const parts = folders
    .filter((f) => !hidden.has(f.folder))
    .map((f) => {
      const entry = catalogueIndexEntry(f.folder, f.part, f.files, verified)
      if (f.hash) entry.hash = f.hash
      return entry
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
  return { schema: 1, built, parts }
}
