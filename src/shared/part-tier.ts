/**
 * How far to trust a part: its TIER (#1440, epic #1436).
 * =============================================================================
 *
 *  - **verified**  — checked by Snakie: the bundled Standard library, and any
 *    part the catalogue lists in its `verified.yml`.
 *  - **community** — shared through the parts catalogue and passed its
 *    automatic checks, but not looked at by a person.
 *  - **local**     — made on this computer (or in this browser): My Parts and
 *    any library the user created or copied in by hand.
 *
 * The tier comes from WHERE a part came from, never from a field inside it, so
 * a contributor cannot label their own part verified. Pure: the UI and tests
 * share it.
 */

import type { PartLibrary } from './part'
import { COMMUNITY_LIBRARY_ID } from './part-community'

export type PartTier = 'verified' | 'community' | 'local'

/** The bundled Standard library's id (mirrors `STANDARD_LIBRARY_ID` in main). */
const STANDARD_LIBRARY_ID = 'snakie-standard'

/** Every tier, in the order filters list them. */
export const PART_TIERS: readonly PartTier[] = ['verified', 'community', 'local']

/** The tier of every part in a library. */
export function libraryTier(lib: Pick<PartLibrary, 'id' | 'source'> | null | undefined): PartTier {
  if (!lib) return 'local'
  if (lib.id === STANDARD_LIBRARY_ID) return 'verified'
  if (lib.id === COMMUNITY_LIBRARY_ID) return 'community'
  if (lib.source === 'registry') return 'community'
  return 'local'
}

/** The chip's words, and the one line that says what it means. */
export const TIER_COPY: Record<PartTier, { label: string; filter: string; explain: string }> = {
  verified: {
    label: 'Verified',
    filter: 'Verified',
    explain: 'Checked by Snakie.'
  },
  community: {
    label: 'Community',
    filter: 'Community',
    explain: 'Shared by someone in the community. It passed the automatic checks but nobody at Snakie has looked at it yet.'
  },
  local: {
    label: 'On this computer',
    filter: 'Mine',
    explain: 'Made on this computer. Only you can see it until you publish it.'
  }
}
