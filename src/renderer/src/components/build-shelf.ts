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
import { computeSyncPlan } from './sync-plan'

/** The drag payload type a shelf card carries onto the 3-D space. */
export const SHELF_DRAG_TYPE = 'application/x-snakie-build-part'

export interface ShelfItem {
  /** The Electronics part id ('board' for the microcontroller). */
  id: string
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

/** Every part in the project, board first, each marked placed or waiting. Pure. */
export function shelfItems(
  robot: RobotDefinition,
  urdfText: string | null | undefined,
  libraries: PartLibraryWithParts[]
): ShelfItem[] {
  const waiting = new Set<string>()
  for (const item of computeSyncPlan(robot, urdfText, libraries)) {
    if (item.kind === 'missing-body') waiting.add(item.partId)
  }
  const items: ShelfItem[] = []
  if (robot.board) {
    const { libraryId, def } = findPart(libraries, undefined, robot.board)
    items.push({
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
      id: row.id,
      label: row.label || def?.name || row.part,
      libraryId,
      def,
      placed: !waiting.has(row.id)
    })
  }
  return items
}

/** "2 of 9 on the robot". Pure. */
export function shelfSummary(items: readonly ShelfItem[]): string {
  const placed = items.filter((i) => i.placed).length
  return `${placed} of ${items.length} on the robot`
}
