/**
 * THE PARTS SHELF (Build workspace). The pure half: which of the project's
 * parts are waiting to be placed, and which are already on the robot.
 *
 * Parts used to get a 3-D body the moment they were added in Electronics, at
 * their mirrored breadboard position, so a project's parts arrived scattered
 * across the space and the user had to hunt for them. Now nothing enters the
 * space until the user puts it there: every part waits on the shelf, with a
 * picture, and is dragged (or pressed) into the model. The first part placed
 * becomes the base.
 *
 * Identity is the sync plan's, on purpose: a part is "on the robot" exactly
 * when {@link computeSyncPlan} finds its link. If the two disagreed, the shelf
 * would offer to place a part whose body already exists.
 */
import type { PartDefinition, PartLibraryWithParts } from '../../../shared/part'
import type { RobotDefinition } from '../../../shared/robot'
import { isBasicBoardFile } from '../../../shared/basic-model'
import { computeSyncPlan, partBodyLinks } from './sync-plan'
import { parseAssembly, readAllJoints, rootLink } from './robot-assembly'
import { isServoPart } from './servo-bind'

/** The drag payload type a shelf card carries onto the 3-D space. */
export const SHELF_DRAG_TYPE = 'application/x-snakie-build-part'

export interface ShelfItem {
  /** 'part' comes from Electronics; 'printed' is a 3-D file in the project's
   *  `meshes/` folder (an STL or DAE the user brought in). */
  kind: 'part' | 'printed'
  /** The Electronics part id ('board' for the microcontroller), or
   *  `mesh:<path>` for a printed part. */
  id: string
  /** The body's link on the robot, once placed. */
  link?: string
  /** A printed part's file, relative to the robot file's folder. */
  meshRel?: string
  label: string
  /** The library the part came from ('' when it can't be found). */
  libraryId: string
  /** The library part, or undefined when no installed library has it. */
  def: PartDefinition | undefined
  /** True once the part has a body on the robot. */
  placed: boolean
}

function findPart(
  libraries: readonly PartLibraryWithParts[],
  lib: string | undefined,
  partId: string | undefined
): { libraryId: string; def: PartDefinition | undefined } {
  if (partId) {
    for (const l of libraries) {
      if (lib && l.id !== lib) continue
      const hit = l.parts?.find((p) => p.id === partId)
      if (hit) return { libraryId: l.id, def: hit }
    }
  }
  return { libraryId: lib ?? '', def: undefined }
}

/** `Model-2.STL` → `model.stl`: the name a part's model was copied in under. */
function modelStem(file: string): string {
  return file.toLowerCase().replace(/-\d+(\.[a-z0-9]+)$/, '$1')
}

/**
 * The file names library parts keep their own 3-D models under. Every installed
 * part counts, not only the ones in the project: a part taken out of the
 * project leaves its model copy behind in `meshes/`.
 */
function partModelNames(
  items: readonly ShelfItem[],
  libraries: readonly PartLibraryWithParts[]
): Set<string> {
  const names = new Set<string>()
  const add = (mesh: string | undefined): void => {
    if (mesh) names.add(mesh.replace(/^.*[/\\]/, '').toLowerCase())
  }
  for (const item of items) add(item.def?.mesh)
  for (const lib of libraries) for (const part of lib.parts) add(part.mesh)
  return names
}

/** A file name as a part name: `left_leg-v2.stl` reads "left leg v2". */
export function printedLabel(file: string): string {
  return file.replace(/\.(stl|dae|3mf)$/i, '').replace(/[_-]+/g, ' ').trim() || file
}

/**
 * Every part in the project, board first, each marked placed or waiting, then
 * the printed parts: the 3-D files in `meshes/` (`meshFiles`, bare names) that
 * are not an Electronics part's own model. A printed part is placed once any
 * link shows it. Pure.
 */
export function shelfItems(
  robot: RobotDefinition,
  urdfText: string | null | undefined,
  libraries: PartLibraryWithParts[],
  meshFiles: readonly string[] = []
): ShelfItem[] {
  const bodies = partBodyLinks(robot, urdfText, libraries)
  const waiting = new Set<string>()
  for (const item of computeSyncPlan(robot, urdfText, libraries)) {
    if (item.kind === 'missing-body') waiting.add(item.partId)
  }
  const items: ShelfItem[] = []
  if (robot.board) {
    const { libraryId, def } = findPart(libraries, undefined, robot.board)
    items.push({
      kind: 'part',
      link: bodies.board,
      id: 'board',
      label: def?.name || robot.board,
      libraryId,
      def,
      placed: !waiting.has('board')
    })
  }
  for (const row of robot.parts) {
    const { libraryId, def } = findPart(libraries, row.lib, row.part)
    items.push({
      kind: 'part',
      link: bodies[row.id],
      id: row.id,
      label: row.label || def?.name || row.part,
      libraryId,
      def,
      placed: !waiting.has(row.id)
    })
  }
  const partLinks = new Set(Object.values(bodies))
  const partModels = partModelNames(items, libraries)
  const assembly = parseAssembly(urdfText ?? '')
  for (const file of meshFiles) {
    if (!/\.(stl|dae)$/i.test(file)) continue
    const rel = `meshes/${file}`
    const shownBy = assembly.filter(
      (i) => i.kind === 'mesh' && !!i.mesh && (i.mesh === rel || i.mesh.endsWith(`/${rel}`))
    )
    // A library part's own model is that part's card, not a printed part.
    if (shownBy.some((i) => partLinks.has(i.link))) continue
    // Nor is a spare copy of one: Snakie copies a part's model in under the
    // model's own name (`model.stl`, then `model-1.stl` for the next part), and
    // a project can be left holding copies no body uses any more. Only a file
    // the user has put on the robot themselves is theirs for certain.
    // The same goes for a board Snakie drew that the project has moved on from.
    if (shownBy.length === 0 && (isBasicBoardFile(file) || partModels.has(modelStem(file)))) continue
    items.push({
      kind: 'printed',
      id: `mesh:${rel}`,
      label: printedLabel(file),
      libraryId: '',
      def: undefined,
      meshRel: rel,
      link: shownBy[0]?.link,
      placed: shownBy.length > 0
    })
  }
  return items
}

/**
 * The servo a drop on `link` should go on the SHAFT of: the placed part that
 * owns `link`, when it is a servo whose library part says where its shaft is
 * and nothing is turning on that shaft yet. Otherwise null, and the drop is a
 * plain join at the point it landed. Pure.
 */
export function hornUnder(
  items: readonly ShelfItem[],
  urdfText: string | null | undefined,
  link: string | null | undefined
): ShelfItem | null {
  if (!link) return null
  const servo = items.find((i) => i.kind === 'part' && i.link === link)
  if (!servo?.def?.horn || !isServoPart(servo.def)) return null
  const taken = readAllJoints(urdfText ?? '').some((j) => j.parent === link && j.type !== 'fixed')
  return taken ? null : servo
}

/** "2 of 9 on the robot". Pure. */
export function shelfSummary(items: readonly ShelfItem[]): string {
  const placed = items.filter((i) => i.placed).length
  return `${placed} of ${items.length} on the robot`
}

/**
 * The bodies to take off the robot for these shelf items: a part's own body,
 * and for a printed part every body showing its file (a part placed twice by
 * mistake goes in one go). The base is left alone while anything else would
 * remain, since removing it would take the whole robot with it.
 */
export function takeOffPlan(
  urdf: string,
  chosen: readonly ShelfItem[]
): { links: string[]; keptBase: string | null } {
  const assembly = parseAssembly(urdf)
  const doomed = new Set<string>()
  for (const item of chosen) {
    if (item.kind === 'printed' && item.meshRel) {
      const rel = item.meshRel
      for (const i of assembly) {
        if (i.kind === 'mesh' && !!i.mesh && (i.mesh === rel || i.mesh.endsWith(`/${rel}`))) doomed.add(i.link)
      }
    } else if (item.link) doomed.add(item.link)
  }
  const base = rootLink(urdf)
  let keptBase: string | null = null
  if (base && doomed.has(base) && assembly.some((i) => !doomed.has(i.link))) {
    doomed.delete(base)
    keptBase = base
  }
  return { links: [...doomed], keptBase }
}

/**
 * THE SHELF AS A SHEET. Like the console sheet, the parts shelf is dragged by
 * its bar and rests wherever it is let go, except that it is drawn onto its
 * two natural stops: folded to its bar, and one row of cards. Heights are the
 * card area's, in px. `tall` null means one row at its own height.
 */
export interface ShelfRest {
  open: boolean
  tall: number | null
}

/** How close (px) to the one-row height a released shelf is drawn onto it. */
export const SHELF_PULL_PX = 28

/** Where a shelf let go with `h` px of cards showing rests. Pure. */
export function shelfRestAt(h: number, oneRow: number, max: number): ShelfRest {
  if (h < oneRow / 2) return { open: false, tall: null }
  if (Math.abs(h - oneRow) <= SHELF_PULL_PX || max <= oneRow) return { open: true, tall: null }
  return { open: true, tall: Math.round(Math.min(max, Math.max(oneRow, h))) }
}

/** A tap on the grip: folded, then one row, then as tall as it goes, then folded. Pure. */
export function nextShelfStop(now: ShelfRest, oneRow: number, max: number): ShelfRest {
  if (!now.open) return { open: true, tall: null }
  if (now.tall === null && max > oneRow + SHELF_PULL_PX) return { open: true, tall: Math.round(max) }
  return { open: false, tall: null }
}
