/**
 * ELECTRONICS ↔ BUILD SYNC PLAN (#717, epic #720). The pure classifier behind
 * the Sync button in both workspaces: compare the Electronics manifest
 * (robot.yml parts + board) against the Build model (the project URDF) and name
 * every way they disagree, each with the action(s) that would reconcile it.
 *
 * The plan NEVER acts — per #626's design decision (flag, don't auto-delete),
 * anything destructive goes through the user in the reconcile dialog. Additive
 * items (a part with no body) default to "add", matching placement's own
 * auto-appear behaviour.
 *
 * Identity rules (see RobotPart.urdfLink): a recorded link that still exists is
 * authoritative; one that names no link is DANGLING and treated exactly like an
 * absent record, falling back to the legacy sanitised-name match. Orphans are
 * only knowable from `RobotModel.orphanedLinks`, recorded at delete time — the
 * reference lived on the deleted part.
 */
import type { PartDefinition, PartLibraryWithParts } from '../../../shared/part'
import type { RobotDefinition, RobotPart } from '../../../shared/robot'
import { readRobotModel } from '../../../shared/krf'
import { hasBasicBoard, isBasicBoardFile, ownMesh } from '../../../shared/basic-model'
import { linkGeometryKind, linkMeshRef, parseAssembly, readInertial, uniqueLinkName } from './robot-assembly'

/** One reconcilable difference between the two workspaces. */
export type SyncItem =
  | {
      kind: 'missing-body'
      /** The placed part with no Build body ('board' for the MCU). */
      partId: string
      label: string
      /** True when a recorded link DANGLES (named link gone) rather than never
       *  existed — worth different wording in the dialog. */
      dangling: boolean
    }
  | {
      kind: 'orphan-link'
      /** The stranded URDF link (its Electronics part was deleted). */
      link: string
      /** The ledger entry that flagged it — what a resolution clears. A legacy
       *  delete records a name GUESS, so this can differ from `link`. */
      ledger: string
    }
  | {
      kind: 'placeholder-upgradable'
      partId: string
      label: string
      link: string
    }
  | {
      /** The project moved to another board, and the board's body still has the
       *  old one's shape. */
      kind: 'board-changed'
      partId: 'board'
      label: string
      link: string
    }
  | {
      kind: 'mass-drift'
      partId: string
      label: string
      link: string
      /** The part library's grams vs the link's current kilograms. */
      partMassG: number
      linkMassKg: number | null
    }

/** Resolve a part definition from the installed libraries; with no `lib`, every
 *  library is searched (how the MCU board id resolves — boards are parts).
 *  Exported for the unified hierarchy (#718), which must resolve the SAME
 *  definition the sync plan does or the two would disagree about a part's link. */
export function resolveDef(
  libraries: readonly PartLibraryWithParts[],
  lib: string | undefined,
  partId: string | undefined
): PartDefinition | undefined {
  if (!partId) return undefined
  for (const l of libraries) {
    if (lib && l.id !== lib) continue
    const hit = l.parts?.find((p) => p.id === partId)
    if (hit) return hit
  }
  return undefined
}

/** The sanitised base a part's link name was minted from (uniqueLinkName's rule). */
export function linkBaseName(name: string): string {
  return name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'part'
}

/** Find `base` (or its `base_N` mint-suffix variants) among UNCLAIMED links.
 *  Claimed links are another row's body — matching one would silently share it,
 *  which is exactly how a duplicated part lost its own body (review find). */
function nameMatch(links: Set<string>, claimed: Set<string>, base: string): string | null {
  if (links.has(base) && !claimed.has(base)) return base
  for (const l of links) {
    if (claimed.has(l)) continue
    if (l.startsWith(`${base}_`) && /^\d+$/.test(l.slice(base.length + 1))) return l
  }
  return null
}

/** A placed part's ACTUAL Build link right now: the recorded one when it still
 *  exists, else an unclaimed name match, else null. Exported for the hierarchy
 *  (#718). Callers resolve urdfLink-recorded rows FIRST so their claims win. */
export function resolvePartLink(
  links: Set<string>,
  claimed: Set<string>,
  part: PartDefinition | undefined,
  row: RobotPart
): { link: string | null; dangling: boolean } {
  if (row.urdfLink && links.has(row.urdfLink)) return { link: row.urdfLink, dangling: false }
  // The parts shelf names a body for the part's own label ("Left hip"), so a
  // lost record is re-found by that name as well as by the library part's.
  const matched =
    nameMatch(links, claimed, linkBaseName(part?.name || row.part)) ??
    (row.label ? nameMatch(links, claimed, linkBaseName(row.label)) : null)
  return { link: matched, dangling: Boolean(row.urdfLink) }
}

/**
 * The MCU board's ACTUAL Build link right now — the SAME two-step identity a
 * part row gets: the recorded link (`RobotModel.boardLink`) while it still
 * exists, else an unclaimed name match on the link the mint would have made.
 *
 * The board had only step one (#782 fault 2). A part row that loses its record
 * still recognises its own body by name, so a lost record costs nothing; the
 * board, with no fallback, reported `missing-body` and the reconcile MINTED A
 * SECOND BODY — `Pimoroni_Tiny_2350`, `_2`, `_3`, byte-identical, because the
 * board's origin is `boardX/boardY` and never moves. The record is losable in
 * ordinary use: it is merged into robot.yml in MAIN seconds after the click,
 * and any whole-document `robot:save` from a host that hasn't reloaded yet (a
 * canvas drag, a wire, a rename — `WiringCanvas.persist` writes `robot.robot`
 * straight from its props) writes the pre-merge model back over it.
 *
 * Identification must therefore not DEPEND on the record — which is exactly the
 * rule `RobotPart.urdfLink` already follows. Exported so the unified hierarchy
 * (#718) resolves the board the same way the plan does; if the two disagreed,
 * one view would show the board's body and the other would offer to create it.
 */
export function resolveBoardLink(
  links: Set<string>,
  claimed: Set<string>,
  boardDef: PartDefinition | undefined,
  boardId: string,
  recorded: string | undefined
): { link: string | null; dangling: boolean } {
  if (recorded && links.has(recorded)) return { link: recorded, dangling: false }
  const matched = nameMatch(links, claimed, linkBaseName(boardDef?.name || boardId))
  return { link: matched, dangling: Boolean(recorded) }
}

/** A plain block that could be a real shape now, or a board Snakie made for a
 *  part that has since been given a model of its own. */
function betterShapeReady(def: PartDefinition, urdf: string, link: string): boolean {
  if (linkGeometryKind(urdf, link) === 'box') return !!def.mesh || hasBasicBoard(def)
  return !!ownMesh(def) && isBasicBoardFile(linkMeshRef(urdf, link) ?? '')
}

/**
 * Does the board's body still show a board the project no longer uses? The
 * recorded board says so outright. Projects from before that record existed are
 * judged by the body's name, which was minted from the board it was made for:
 * only a name that is plainly another board's counts, so a body the user named
 * themselves is left alone.
 */
function showsAnotherBoard(
  libraries: readonly PartLibraryWithParts[],
  def: PartDefinition,
  link: string,
  recorded: string | undefined
): boolean {
  if (recorded) return recorded !== def.id
  const named = (p: PartDefinition): boolean => {
    const base = linkBaseName(p.name || p.id)
    return link === base || (link.startsWith(`${base}_`) && /^\d+$/.test(link.slice(base.length + 1)))
  }
  if (named(def)) return false
  return libraries.some((l) =>
    l.parts?.some((p) => (!!p.mcu || p.family === 'Microcontroller') && named(p))
  )
}

/** The robot moved on to another board. A 3-D body that has no record of which
 *  board it shows gets one now, while the answer is still known. Pure. */
export function withBoardId(robot: RobotDefinition, id: string): RobotDefinition {
  const model = robot.robot
  if (robot.board === id) return robot
  if (!robot.board || !model?.boardLink || model.boardPart) return { ...robot, board: id }
  return { ...robot, board: id, robot: { ...model, boardPart: robot.board } }
}

/**
 * Compare the manifest against the URDF and return every mismatch. Pure.
 *
 * `urdfText` may be empty/absent (no Build model yet) — then every part is
 * simply `missing-body`. Mass drift only fires when the robot.yml linkMass
 * source for that link is `library` or unset: a MEASURED mass is the user's
 * kitchen-scale truth and is never second-guessed by the library number.
 */
export function computeSyncPlan(
  robot: RobotDefinition,
  urdfText: string | null | undefined,
  libraries: PartLibraryWithParts[]
): SyncItem[] {
  const urdf = urdfText ?? ''
  const links = new Set(parseAssembly(urdf).map((i) => i.link))
  const model = readRobotModel(robot)
  const items: SyncItem[] = []
  const claimed = new Set<string>()

  // Claims resolve in trust order: recorded links first (board, then parts),
  // THEN legacy name-matches over what's left — so a name-match can never steal
  // a link another row explicitly recorded, and two same-named rows don't share
  // one body (the duplicated-part case: the clone must come up link-less).
  const recordedBoard = model?.boardLink && links.has(model.boardLink) ? model.boardLink : null
  if (recordedBoard) claimed.add(recordedBoard)
  for (const row of robot.parts) {
    if (row.urdfLink && links.has(row.urdfLink)) claimed.add(row.urdfLink)
  }

  // --- the MCU board (not a RobotPart; its record lives on the model) --------
  // Resolved through the same recorded-then-name-match rule as a part, so a lost
  // `boardLink` re-finds the body instead of minting a duplicate (#782).
  if (robot.board) {
    const def = resolveDef(libraries, undefined, robot.board)
    const { link, dangling } = resolveBoardLink(links, claimed, def, robot.board, model?.boardLink)
    const label = def?.name || robot.board
    if (link) {
      claimed.add(link)
      if (def && showsAnotherBoard(libraries, def, link, model?.boardPart))
        items.push({ kind: 'board-changed', partId: 'board', label, link })
      else if (def && betterShapeReady(def, urdf, link))
        items.push({ kind: 'placeholder-upgradable', partId: 'board', label, link })
    } else items.push({ kind: 'missing-body', partId: 'board', label, dangling })
  }

  // --- placed parts ----------------------------------------------------------
  for (const row of robot.parts) {
    const def = resolveDef(libraries, row.lib, row.part)
    const { link, dangling } = resolvePartLink(links, claimed, def, row)
    if (!link) {
      items.push({ kind: 'missing-body', partId: row.id, label: row.label || row.part, dangling })
      continue
    }
    claimed.add(link)
    if (def && betterShapeReady(def, urdf, link)) {
      items.push({
        kind: 'placeholder-upgradable',
        partId: row.id,
        label: row.label || row.part,
        link
      })
    }
    // Library mass vs the link's inertial — never against a measured mass. The
    // tolerance is half the writers' 4-dp-kg quantum (0.1 g): a stricter compare
    // flagged un-clearable phantom drift for any mass finer than 0.1 g.
    if (typeof def?.mass_g === 'number' && def.mass_g > 0) {
      const source = model?.linkMass?.[link]?.source
      if (source === undefined || source === 'library' || source === 'none') {
        const inertial = readInertial(urdf, link)
        if (inertial === null || Math.abs(inertial.mass * 1000 - def.mass_g) > 0.05) {
          items.push({
            kind: 'mass-drift',
            partId: row.id,
            label: row.label || row.part,
            link,
            partMassG: def.mass_g,
            linkMassKg: inertial?.mass ?? null
          })
        }
      }
    }
  }

  // --- orphans recorded at delete time ---------------------------------------
  for (const entry of model?.orphanedLinks ?? []) {
    // A modern delete records the exact link; a LEGACY delete (no urdfLink to
    // read) records the name the mint would have used, so tolerate the same
    // `_N` suffixes nameMatch does. Stale entries (link since removed/renamed)
    // and links a part legitimately re-claimed are silently skipped.
    const link =
      links.has(entry) && !claimed.has(entry) ? entry : nameMatch(links, claimed, entry)
    if (link) {
      claimed.add(link)
      items.push({ kind: 'orphan-link', link, ledger: entry })
    }
  }

  return items
}

/**
 * Which Build link each placed part owns right now: part id ('board' for the
 * MCU) → link name. Parts with no body are absent. Resolved in the SAME trust
 * order as {@link computeSyncPlan} (recorded links first, then name matches),
 * so the parts shelf and the plan can never disagree about whose body is whose.
 * Pure.
 */
export function partBodyLinks(
  robot: RobotDefinition,
  urdfText: string | null | undefined,
  libraries: PartLibraryWithParts[]
): Record<string, string> {
  const links = new Set(parseAssembly(urdfText ?? '').map((i) => i.link))
  const model = readRobotModel(robot)
  const claimed = new Set<string>()
  const out: Record<string, string> = {}
  if (model?.boardLink && links.has(model.boardLink)) claimed.add(model.boardLink)
  for (const row of robot.parts) {
    if (row.urdfLink && links.has(row.urdfLink)) claimed.add(row.urdfLink)
  }
  if (robot.board) {
    const def = resolveDef(libraries, undefined, robot.board)
    const { link } = resolveBoardLink(links, claimed, def, robot.board, model?.boardLink)
    if (link) {
      claimed.add(link)
      out.board = link
    }
  }
  for (const row of robot.parts) {
    const def = resolveDef(libraries, row.lib, row.part)
    const { link } = resolvePartLink(links, claimed, def, row)
    if (link) {
      claimed.add(link)
      out[row.id] = link
    }
  }
  return out
}

/** The links the plan would flag red in the 3-D view (#626's orphan tint). */
export function orphanTintLinks(plan: SyncItem[]): string[] {
  return plan.filter((i): i is Extract<SyncItem, { kind: 'orphan-link' }> => i.kind === 'orphan-link').map((i) => i.link)
}

/** Re-add an orphaned link to Electronics (#626's third choice): the new part
 *  row, claiming the link. `lib`/`part` come from the dialog's picker (the link
 *  alone can't say which library part it was). Pure. */
export function reAddedPartRow(
  robot: RobotDefinition,
  link: string,
  lib: string,
  partId: string,
  label: string
): RobotPart {
  const ids = new Set(['board', ...robot.parts.map((p) => p.id)])
  let id = partId
  let n = 2
  while (ids.has(id)) id = `${partId}${n++}`
  return { id, lib, part: partId, label, urdfLink: link }
}

/** Drop a resolved orphan from the model's ledger (pure; empty list removed). */
export function clearOrphan(robot: RobotDefinition, link: string): RobotDefinition {
  const model = robot.robot
  if (!model?.orphanedLinks) return robot
  const rest = model.orphanedLinks.filter((l) => l !== link)
  const next = { ...model }
  if (rest.length) next.orphanedLinks = rest
  else delete next.orphanedLinks
  return { ...robot, robot: next }
}

/** A stable name for the board's Build link, minted like any part link. */
export function boardLinkName(urdf: string, boardDef: PartDefinition | undefined, boardId: string): string {
  return uniqueLinkName(urdf, boardDef?.name || boardId)
}
