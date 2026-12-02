import type { PartDefinition } from '../../../shared/part'

/** The id of the auto-created library that holds the user's own authored parts
 *  (mirrors LOCAL_LIBRARY_ID in src/main/parts/library.ts). */
export const LOCAL_LIBRARY_ID = 'my-parts'

/** Window CustomEvent that asks the host to open the Part Editor overlay. */
export const OPEN_PART_EDITOR_EVENT = 'snakie:open-part-editor'

/** Detail payload for {@link OPEN_PART_EDITOR_EVENT}. */
export interface OpenPartEditorDetail {
  libraryId: string
  part: PartDefinition | null
}
