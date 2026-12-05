/**
 * Projects pin the catalogue parts they use (#1448, epic #1445).
 * =============================================================================
 *
 * A part improved in the catalogue reaches everyone, but a project must not
 * change under its owner. Each placed catalogue part records the copy it was
 * made with ({@link RobotPartPin}: fingerprint, commit, version). When the
 * catalogue's fingerprint differs, Snakie offers the update with a summary of
 * what changed; until the user agrees, the project keeps the wiring it had.
 *
 * Pure: robot.yml documents and index entries in, new documents out.
 */

import type { CatalogueIndex, CatalogueIndexEntry } from './part-catalogue-index'
import type { PartDefinition } from './part'
import type { RobotDefinition, RobotPartPin } from './robot'

/** The pin to record for a part added from the catalogue now. */
export function catalogueStamp(entry: CatalogueIndexEntry | null | undefined): RobotPartPin | undefined {
  if (!entry?.hash) return undefined
  const pin: RobotPartPin = { hash: entry.hash }
  if (entry.commit) pin.commit = entry.commit
  if (entry.version) pin.version = entry.version
  return pin
}

export interface PendingUpdate {
  /** Catalogue part id. */
  partId: string
  /** Placed instances of it in this project. */
  instances: string[]
  /** What the project has. */
  pinned: RobotPartPin
  /** What the catalogue has now. */
  entry: CatalogueIndexEntry
}

/**
 * Catalogue parts in the project whose catalogue copy has moved on since it was
 * pinned, and that the user hasn't already said no to.
 */
export function pendingUpdates(robot: RobotDefinition, index: CatalogueIndex | null): PendingUpdate[] {
  if (!index) return []
  const byId = new Map(index.parts.map((e) => [e.id, e]))
  const out = new Map<string, PendingUpdate>()
  for (const p of robot.parts ?? []) {
    const pin = p.catalogue
    const entry = byId.get(p.part)
    if (!pin || !entry?.hash || entry.hash === pin.hash || entry.hash === pin.keep) continue
    const have = out.get(p.part)
    if (have) have.instances.push(p.id)
    else out.set(p.part, { partId: p.part, instances: [p.id], pinned: pin, entry })
  }
  return [...out.values()]
}

/** Take the catalogue's copy of `partId` everywhere in the project. */
export function acceptUpdate(robot: RobotDefinition, partId: string, entry: CatalogueIndexEntry): RobotDefinition {
  const pin = catalogueStamp(entry)
  if (!pin) return robot
  return {
    ...robot,
    parts: robot.parts.map((p) => (p.part === partId && p.catalogue ? { ...p, catalogue: pin } : p))
  }
}

/** Keep the project's copy and don't offer this catalogue copy again. */
export function keepPinned(robot: RobotDefinition, partId: string, entry: CatalogueIndexEntry): RobotDefinition {
  if (!entry.hash) return robot
  return {
    ...robot,
    parts: robot.parts.map((p) =>
      p.part === partId && p.catalogue ? { ...p, catalogue: { ...p.catalogue, keep: entry.hash } } : p
    )
  }
}

/**
 * Pin catalogue parts that were placed before projects pinned anything: they
 * already use today's copy, so recording it changes nothing they see. Returns
 * null when there is nothing to pin.
 */
export function pinUnpinned(
  robot: RobotDefinition,
  index: CatalogueIndex | null,
  fromCatalogue: (libraryId: string) => boolean
): RobotDefinition | null {
  if (!index) return null
  const byId = new Map(index.parts.map((e) => [e.id, e]))
  let changed = false
  const parts = robot.parts.map((p) => {
    if (p.catalogue || !fromCatalogue(p.lib)) return p
    const pin = catalogueStamp(byId.get(p.part))
    if (!pin) return p
    changed = true
    return { ...p, catalogue: pin }
  })
  return changed ? { ...robot, parts } : null
}

/** The fields wiring and code rely on: the ones a pinned copy keeps. */
const WIRING_FIELDS = [
  'headers',
  'connectors',
  'i2cAddresses',
  'voltage',
  'drivers',
  'library',
  'footprint',
  'mounts'
] as const satisfies readonly (keyof PartDefinition)[]

/**
 * Today's part with the pinned copy's wiring put back: photos, how-to and
 * models stay current (they can only help), pins, addresses and drivers stay
 * as the project was made.
 */
export function withPinnedWiring(current: PartDefinition, pinned: PartDefinition): PartDefinition {
  const out: PartDefinition = { ...current }
  for (const k of WIRING_FIELDS) {
    if (pinned[k] === undefined) delete (out as unknown as Record<string, unknown>)[k]
    else (out as unknown as Record<string, unknown>)[k] = pinned[k]
  }
  return out
}

/** Every pin name on a part. */
export function pinNames(part: Pick<PartDefinition, 'headers' | 'connectors'>): Set<string> {
  const names = new Set<string>()
  for (const h of part.headers ?? []) for (const p of h.pins ?? []) names.add(p.name)
  for (const c of part.connectors ?? []) for (const p of c.pins ?? []) names.add(p.name)
  return names
}

/**
 * Wire ends on these instances that name a pin the new copy doesn't have, as
 * `instance.Pin`: the wires to check after taking an update.
 */
export function wiresToCheck(robot: RobotDefinition, instances: string[], next: Set<string>): string[] {
  const ids = new Set(instances)
  const out = new Set<string>()
  for (const c of robot.connections ?? []) {
    for (const end of [c.from, c.to]) {
      const dot = end.indexOf('.')
      if (dot < 0) continue
      const inst = end.slice(0, dot)
      const pin = end.slice(dot + 1)
      if (ids.has(inst) && !next.has(pin)) out.add(end)
    }
  }
  return [...out]
}
