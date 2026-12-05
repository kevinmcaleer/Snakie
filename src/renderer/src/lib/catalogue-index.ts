/**
 * The catalogue index in the renderer (#1445).
 * =============================================================================
 *
 * The part page's credits, Works with badges, use count and version, and the
 * pins a project stores, all come from the catalogue's `index.json`. Main (or
 * the web parts layer) keeps the last copy it read; this asks for it once per
 * page and again whenever the parts change.
 */
import { useEffect, useState } from 'react'
import type { PartDefinition } from '../../../shared/part'
import type { CatalogueIndex, CatalogueIndexEntry } from '../../../shared/part-catalogue-index'
import { resolvePartAlias } from '../../../shared/part-credits'

let cached: CatalogueIndex | null = null
let pending: Promise<CatalogueIndex | null> | null = null

/** The last index main read (null before the first sync, or offline with none). */
export function loadCatalogueIndex(fresh = false): Promise<CatalogueIndex | null> {
  if (cached && !fresh) return Promise.resolve(cached)
  if (!pending) {
    const read = window.api?.parts?.catalogueIndex
    pending = (read ? read() : Promise.resolve(null))
      .then((idx) => (cached = idx ?? cached))
      .catch(() => cached)
      .finally(() => (pending = null))
  }
  return pending
}

/** The index if it has been read already (no waiting). */
export function cachedCatalogueIndex(): CatalogueIndex | null {
  if (!cached) void loadCatalogueIndex()
  return cached
}

/** A part's entry, found by its id or one of its old ids. */
export function entryFor(index: CatalogueIndex | null, id: string): CatalogueIndexEntry | null {
  if (!index) return null
  const real = resolvePartAlias(id, index.parts)
  return real ? (index.parts.find((p) => p.id === real) ?? null) : null
}

/** The whole index, kept fresh while mounted. */
export function useCatalogueIndex(): CatalogueIndex | null {
  const [index, setIndex] = useState<CatalogueIndex | null>(cached)
  useEffect(() => {
    let live = true
    const pull = (fresh: boolean): void => {
      void loadCatalogueIndex(fresh).then((i) => live && setIndex(i))
    }
    pull(false)
    const off = window.api?.parts?.onChanged?.(() => pull(true))
    return () => {
      live = false
      off?.()
    }
  }, [])
  return index
}

/** "today", "yesterday", "3 days ago", "on 2 Dec 2026". */
export function whenText(day: string | undefined, now = new Date()): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const [y, m, d] = day.split('-').map(Number)
  const then = new Date(y, m - 1, d)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today.getTime() - then.getTime()) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  return `on ${then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
}

// --- Pinned wiring (#1448) ------------------------------------------------------

/** Parts this window's project keeps its own wiring for, until it takes the update. */
let pinnedWiring = new Map<string, PartDefinition>()

/** Set the pinned copies, and have the board views reload their parts. */
export function setPinnedWiring(next: Map<string, PartDefinition>): void {
  const same =
    next.size === pinnedWiring.size && [...next].every(([k, v]) => JSON.stringify(pinnedWiring.get(k)) === JSON.stringify(v))
  if (same) return
  pinnedWiring = next
  window.dispatchEvent(new Event('snakie:parts-changed'))
}

/** The libraries with this project's pinned copies in place of today's. */
export function withProjectPins<L extends { parts: PartDefinition[] }>(libs: L[]): L[] {
  if (pinnedWiring.size === 0) return libs
  return libs.map((lib) => ({ ...lib, parts: lib.parts.map((p) => pinnedWiring.get(p.id) ?? p) }))
}
