/**
 * INVITING PEOPLE TO FINISH A PART — what to ask for, and where it goes.
 * =============================================================================
 *
 * The completeness score (#1438) says what a part is missing. This module turns
 * a missing item into an invitation: the words for it, whether it is a file or
 * a few words, and a prefilled suggestion on the snakie-parts catalogue, which
 * works today without signing in (GitHub opens with the suggestion written; the
 * person can drop a file onto it there). Sending straight from Snakie waits for
 * GitHub sign-in (#1441). DOM-free so it is tested, not eyeballed.
 */
import {
  partCompleteness,
  type CompletenessItem,
  type CompletenessItemId
} from '../../../shared/part-completeness'
import type { PartDefinition } from '../../../shared/part'

/** Where suggestions go: the one public parts catalogue (#1436). */
export const PARTS_CATALOGUE_REPO = 'kevinmcaleer/snakie-parts'
export const BETTERCAD_URL = 'https://bettercad.kevsrobots.com/'

export interface ContributeCopy {
  /** What would be added is a file (photo, model) or a few words. */
  kind: 'file' | 'text'
  /** One line on what it unlocks, so the ask has a reason. */
  why: string
  /** The label for the "I know where one is" / "Suggest it" way. */
  suggestLabel: string
  /** Placeholder for the suggestion field. */
  placeholder: string
}

const COPY: Record<CompletenessItemId, ContributeCopy> = {
  'model-3d': {
    kind: 'file',
    why: 'Then it shows up in Build and Animate, and anyone can check it fits their robot.',
    suggestLabel: 'I know where one is',
    placeholder: 'Link to a model on Printables, GrabCAD or the maker’s site'
  },
  'photo-back': {
    kind: 'file',
    why: 'Then people can flip it over and find the solder jumpers and labels underneath.',
    suggestLabel: 'I know where one is',
    placeholder: 'Link to a photo of the back (the maker’s product page is ideal)'
  },
  'photo-front': {
    kind: 'file',
    why: 'Then everyone can recognise it in the catalogue and on the board.',
    suggestLabel: 'I know where one is',
    placeholder: 'Link to a photo of the front'
  },
  'pin-names': {
    kind: 'text',
    why: 'Then it can be wired by name instead of by position.',
    suggestLabel: 'Suggest the names',
    placeholder: 'Pin names in order, or a link to its pinout'
  },
  description: {
    kind: 'text',
    why: 'Then people know what it is for before they open it.',
    suggestLabel: 'Suggest a sentence',
    placeholder: 'What it does, in one sentence'
  },
  manufacturer: {
    kind: 'text',
    why: 'Then people can find the right one to buy.',
    suggestLabel: 'Suggest the maker',
    placeholder: 'Who makes it, and a product link if you have one'
  },
  driver: {
    kind: 'text',
    why: 'Then Snakie can put the right library on the board for you.',
    suggestLabel: 'Suggest the library',
    placeholder: 'The MicroPython library or driver it uses (a link is perfect)'
  },
  dimensions: {
    kind: 'text',
    why: 'Then Build can place it at its real size.',
    suggestLabel: 'Suggest the size',
    placeholder: 'Width × height in millimetres, or a datasheet link'
  },
  help: {
    kind: 'text',
    why: 'Then the next person gets it working first time.',
    suggestLabel: 'Suggest a how-to',
    placeholder: 'How to wire it and a line or two of code'
  }
}

export function contributeCopy(id: CompletenessItemId): ContributeCopy {
  return COPY[id]
}

/** The button word for a missing item: Add for things, Write for words. */
export function inviteVerb(id: CompletenessItemId): string {
  return COPY[id].kind === 'file' ? 'Add' : id === 'help' ? 'Write' : 'Add'
}

/**
 * A new-issue link on the parts catalogue with the suggestion written in, so
 * contributing needs nothing but a GitHub account. Kept short: GitHub refuses
 * very long URLs, so the note is clipped.
 */
export function suggestionUrl(
  part: Pick<PartDefinition, 'id' | 'name'>,
  item: Pick<CompletenessItem, 'id' | 'label'>,
  note: string
): string {
  const clean = note.trim().slice(0, 1500)
  const title = `${item.label} for ${part.name}`
  const body = [
    `**Part:** ${part.name} (\`${part.id}\`)`,
    `**Adds:** ${item.label}`,
    '',
    clean || '_Drop the file here, or paste a link._',
    '',
    '---',
    'Suggested from the Snakie parts catalogue.'
  ].join('\n')
  const q = new URLSearchParams({ title, body })
  return `https://github.com/${PARTS_CATALOGUE_REPO}/issues/new?${q.toString()}`
}

/** The items whose absence people feel most in use, asked about first. */
const WANTED: CompletenessItemId[] = ['model-3d', 'photo-back', 'pin-names', 'driver', 'help']

/**
 * The parts to show on the "Parts that need you" shelf: ones still missing
 * something people feel (a model, a back photo, pin names…), the most useful
 * gaps first. A user's own parts are left out: the shelf asks the community
 * for help with shared parts.
 */
export function partsThatNeedYou<T extends { part: PartDefinition }>(
  items: T[],
  isOwn: (item: T) => boolean,
  max = 5
): { item: T; missing: CompletenessItem[] }[] {
  const out: { item: T; missing: CompletenessItem[]; score: number }[] = []
  for (const item of items) {
    if (isOwn(item)) continue
    const c = partCompleteness(item.part)
    if (!c.usable || c.missing.length === 0) continue
    const wanted = c.missing.filter((m) => WANTED.includes(m.id))
    if (wanted.length === 0) continue
    // Earlier in WANTED ⇒ more useful; more gaps ⇒ more to gain.
    const score = wanted.reduce((n, m) => n + (WANTED.length - WANTED.indexOf(m.id)), 0)
    out.push({ item, missing: c.missing, score })
  }
  return out
    .sort((a, b) => b.score - a.score || a.item.part.name.localeCompare(b.item.part.name))
    .slice(0, max)
    .map(({ item, missing }) => ({ item, missing }))
}
