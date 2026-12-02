/**
 * Part completeness score (#1438, epic #1436).
 * =============================================================================
 *
 * Only a NAME and at least ONE PIN (on a header or a connector) are required to make a part. Everything else
 * is optional, and this module says how much of the optional rest a part has,
 * so a rough part is welcome and its gaps are visible as invitations
 * ("5 of 9: add a photo of the back"), never as errors.
 *
 * Standalone on purpose: no runtime imports, no app code. The catalogue
 * validator (a GitHub Action) and the website score parts with the same
 * function, so it takes a loose {@link CompletenessInput} that matches both a
 * parsed `parts.yml` object (relative file names such as `image: front.png`)
 * and the app's `PartDefinition` (which also carries inlined `imageData`).
 */

/** The shape this module reads. Every field is optional and loosely typed so a
 *  raw YAML object or a `PartDefinition` both fit without conversion. */
export interface CompletenessInput {
  name?: unknown
  description?: unknown
  manufacturer?: unknown
  image?: unknown
  imageData?: unknown
  rear?: { image?: unknown; imageData?: unknown } | null
  headers?: Array<{ pins?: PinLike[] | null } | null> | null
  /** Plug-style connectors (Grove, Qwiic, JST) carry pins too: a Grove module
   *  can have no headers at all. */
  connectors?: Array<{ pins?: PinLike[] | null } | null> | null
  /** A board with a microcontroller IS the thing code runs on, so it has no
   *  driver to link. */
  mcu?: unknown
  i2cAddresses?: unknown[] | null
  library?: { module?: unknown; url?: unknown; docs?: unknown } | null
  drivers?: unknown[] | null
  mesh?: unknown
  dimensions?: { width?: unknown; height?: unknown } | null
  help?: unknown
  helpText?: unknown
}

/** The bits of a pin the score looks at. */
export interface PinLike {
  name?: unknown
  type?: unknown
  capabilities?: unknown[] | null
}

/** One thing the score counts. Stable ids: the website and the validator key
 *  on them, so rename the wording, never the id. */
export type CompletenessItemId =
  | 'photo-front'
  | 'photo-back'
  | 'pin-names'
  | 'description'
  | 'manufacturer'
  | 'driver'
  | 'model-3d'
  | 'dimensions'
  | 'help'

export interface CompletenessItem {
  id: CompletenessItemId
  /** Short noun for a checklist row: "Photo of the back". */
  label: string
  /** The invitation shown when it is missing, in sentence case: "Add a photo of
   *  the back". Read as a suggestion, so it never says "missing" or "required". */
  invite: string
  done: boolean
}

/** The two things a part cannot do without. */
export type RequiredItemId = 'name' | 'pins'

export interface PartCompleteness {
  /** True when the part has a name and at least one pin, so it can be saved,
   *  placed and published. Nothing in {@link items} affects this. */
  usable: boolean
  /** Which of the required two are still to do (empty when {@link usable}). */
  required: RequiredItemId[]
  /** Every optional item that applies to this part, in suggestion order. An
   *  item that makes no sense for it (a driver for a battery) is left out, so
   *  a battery can still reach "complete". */
  items: CompletenessItem[]
  /** How many {@link items} are done. */
  done: number
  /** How many {@link items} there are. */
  total: number
  /** `done / total`, 0..1. */
  ratio: number
  /** The optional items still to do, in suggestion order. */
  missing: CompletenessItem[]
}

const text = (v: unknown): boolean => typeof v === 'string' && v.trim() !== ''

const positive = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v > 0

/** Every pin across every header and connector, ignoring malformed entries. */
function allPins(part: CompletenessInput): PinLike[] {
  const out: PinLike[] = []
  for (const group of [part.headers, part.connectors]) {
    for (const h of Array.isArray(group) ? group : []) {
      if (!h || !Array.isArray(h.pins)) continue
      for (const p of h.pins) if (p && typeof p === 'object') out.push(p)
    }
  }
  return out
}

const BUS = new Set(['i2c', 'spi', 'uart'])

/**
 * Does a driver or library make sense for this part? Yes for anything that
 * talks over a bus (I2C, SPI, UART) or answers on an I2C address; no for a
 * board with its own microcontroller, a battery, a cable or a plain switch,
 * where asking for one would be a gap nobody can fill. A part that already
 * links one always counts it.
 */
function wantsDriver(p: CompletenessInput, pins: PinLike[]): boolean {
  if (hasDriver(p)) return true
  if (text(p.mcu)) return false
  if (Array.isArray(p.i2cAddresses) && p.i2cAddresses.length > 0) return true
  return pins.some(
    (pin) => Array.isArray(pin.capabilities) && pin.capabilities.some((c) => BUS.has(String(c)))
  )
}

function hasDriver(p: CompletenessInput): boolean {
  return (
    (Array.isArray(p.drivers) && p.drivers.length > 0) ||
    (!!p.library && (text(p.library.module) || text(p.library.url) || text(p.library.docs)))
  )
}

/**
 * A pin name that says nothing beyond its position: `1`, `pin 12`, `PIN_4`.
 * (`P3` and `D2` are real port names on many boards, so they count as named.) The guided pin tool and a hurried author both leave these, and a
 * pinout made of them cannot be wired by name.
 */
export function isPlaceholderPinName(name: unknown): boolean {
  if (!text(name)) return true
  return /^(pin)?[\s_-]*\d+$/i.test(String(name).trim())
}

/** The optional items in suggestion order: what helps someone USE the part
 *  first (photo, pin names, a driver), polish last. */
const ITEMS: ReadonlyArray<{
  id: CompletenessItemId
  label: string
  invite: string
  test: (p: CompletenessInput, pins: PinLike[]) => boolean
  /** Absent ⇒ always counts. False ⇒ left out of the score for this part. */
  applies?: (p: CompletenessInput, pins: PinLike[]) => boolean
}> = [
  {
    id: 'photo-front',
    label: 'Photo of the front',
    invite: 'Add a photo of the front',
    test: (p) => text(p.image) || text(p.imageData)
  },
  {
    id: 'pin-names',
    label: 'Pin names',
    invite: 'Give every pin a name',
    test: (_p, pins) => pins.length > 0 && pins.every((pin) => !isPlaceholderPinName(pin.name))
  },
  {
    id: 'description',
    label: 'Description',
    invite: 'Say what it does in a sentence',
    test: (p) => text(p.description)
  },
  {
    id: 'driver',
    label: 'Driver or library',
    invite: 'Link the driver or library it uses',
    test: (p) => hasDriver(p),
    applies: wantsDriver
  },
  {
    id: 'manufacturer',
    label: 'Maker',
    invite: 'Add who makes it',
    test: (p) => text(p.manufacturer)
  },
  {
    id: 'photo-back',
    label: 'Photo of the back',
    invite: 'Add a photo of the back',
    test: (p) => !!p.rear && (text(p.rear.image) || text(p.rear.imageData))
  },
  {
    id: 'dimensions',
    label: 'Size',
    invite: 'Add its size in millimetres',
    test: (p) => !!p.dimensions && positive(p.dimensions.width) && positive(p.dimensions.height)
  },
  {
    id: 'help',
    label: 'How-to notes',
    invite: 'Write a short how-to',
    test: (p) => text(p.help) || text(p.helpText)
  },
  {
    id: 'model-3d',
    label: '3D model',
    invite: 'Add a 3D model',
    test: (p) => text(p.mesh)
  }
]

/** The ids of every optional item, in suggestion order (some apply only to
 *  some parts). */
export const COMPLETENESS_ITEM_IDS: readonly CompletenessItemId[] = ITEMS.map((i) => i.id)

/** Score a part. Pure, total, never throws: garbage in reads as an empty part. */
export function partCompleteness(input: CompletenessInput | null | undefined): PartCompleteness {
  const part: CompletenessInput = input && typeof input === 'object' ? input : {}
  const pins = allPins(part)
  const required: RequiredItemId[] = []
  if (!text(part.name)) required.push('name')
  if (pins.length === 0) required.push('pins')

  const items: CompletenessItem[] = ITEMS.filter((i) => !i.applies || i.applies(part, pins)).map(
    ({ id, label, invite, test }) => ({ id, label, invite, done: test(part, pins) })
  )
  const done = items.filter((i) => i.done).length
  return {
    usable: required.length === 0,
    required,
    items,
    done,
    total: items.length,
    ratio: items.length ? done / items.length : 1,
    missing: items.filter((i) => !i.done)
  }
}

/**
 * One line for a part card or the editor header: "5 of 9: add a photo of the
 * back", or "9 of 9: complete" when nothing is left. A part that is not yet
 * usable leads with what it needs, still as an invitation.
 */
export function completenessSummary(c: PartCompleteness): string {
  if (!c.usable) {
    if (c.required.includes('name')) return 'Give it a name to get started'
    return 'Add at least one pin to get started'
  }
  const head = `${c.done} of ${c.total}`
  const next = c.missing[0]
  if (!next) return `${head}: complete`
  return `${head}: ${next.invite.charAt(0).toLowerCase()}${next.invite.slice(1)}`
}
