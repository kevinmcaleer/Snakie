/**
 * THE BASIC 3-D MODEL — settings for the body Snakie makes for a part that has
 * no 3-D file of its own.
 *
 * Most parts are circuit boards, and the 2-D drawing already knows a board's
 * outline, corners, holes, pins and sockets. So a part without a `mesh` gets a
 * real board shape made from that drawing (`components/board-model.ts`). A part
 * that isn't a board (a battery, a switch) stays a plain block.
 *
 * Nothing is stored unless the author changes something: absent settings mean
 * "guess from the part", and the model is always made fresh from the drawing,
 * so it can't go stale. Pure; shared by the YAML reader and the renderer.
 */
import type { PartDefinition } from './part'

export type BasicModelKind = 'board' | 'block'

export interface PartBasicModel {
  /** A circuit board, or a plain block. Absent ⇒ guessed from the part. */
  kind?: BasicModelKind
  /** Board thickness in mm. Absent ⇒ {@link PCB_THICKNESS_MM}. */
  thicknessMm?: number
  /** Block height in mm. Absent ⇒ a height that suits the part's family. */
  heightMm?: number
  /** `false` leaves the part's photo off the top of the board. */
  photo?: boolean
}

/** The usual circuit board thickness. */
export const PCB_THICKNESS_MM = 1.6
export const PCB_THICKNESS_MIN_MM = 0.4
export const PCB_THICKNESS_MAX_MM = 5
export const BLOCK_HEIGHT_MIN_MM = 1
export const BLOCK_HEIGHT_MAX_MM = 200

function within(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return undefined
  return Math.round(Math.min(max, Math.max(min, v)) * 100) / 100
}

/** Validate the settings off untrusted YAML or editor state. Values that match
 *  the default are dropped, so an untouched part's file gains nothing. */
export function coerceBasicModel(raw: unknown): PartBasicModel | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const out: PartBasicModel = {}
  if (r.kind === 'board' || r.kind === 'block') out.kind = r.kind
  const t = within(r.thicknessMm, PCB_THICKNESS_MIN_MM, PCB_THICKNESS_MAX_MM)
  if (t !== undefined && t !== PCB_THICKNESS_MM) out.thicknessMm = t
  const h = within(r.heightMm, BLOCK_HEIGHT_MIN_MM, BLOCK_HEIGHT_MAX_MM)
  if (h !== undefined) out.heightMm = h
  if (r.photo === false) out.photo = false
  return Object.keys(out).length ? out : undefined
}

type Described = Pick<PartDefinition, 'name' | 'family' | 'tags' | 'mcu' | 'electrical'>

/** Words that say "this is a circuit board", even on a part that also says motor or battery. */
const BOARD_WORDS =
  /\b(breakout|driver|controller|grove|qwiic|stemma|i2c|spi|bms|charger|regulator|buck|boost|module|carrier|shield|hat|board|pcb)\b/i
/** Words for things that aren't one. */
const NOT_BOARD_WORDS =
  /\b(battery|batteries|holder|servos?|motors?|wheels?|chassis|gears?|bracket|switch|microswitch|psu|supply|speaker|cable|horn)\b/i

/** Is this part most likely a circuit board? Only a guess, and the 3D tab lets
 *  the author change it. */
export function looksLikeCircuitBoard(part: Described): boolean {
  if (part.mcu || /^(microcontroller|carrier|breakout|sensor)$/i.test(part.family ?? '')) return true
  if (part.electrical?.model === 'source') return false
  const words = [part.name, part.family, ...(part.tags ?? [])].join(' ')
  if (BOARD_WORDS.test(words)) return true
  return !NOT_BOARD_WORDS.test(words)
}

/** The body a part without a 3-D file gets. */
export function basicModelKind(part: Described & Pick<PartDefinition, 'basicModel'>): BasicModelKind {
  return part.basicModel?.kind ?? (looksLikeCircuitBoard(part) ? 'board' : 'block')
}

/** The part's board thickness in mm. */
export function boardThicknessMm(part: Pick<PartDefinition, 'basicModel'>): number {
  return part.basicModel?.thicknessMm ?? PCB_THICKNESS_MM
}

/**
 * The file a generated board is saved as in a part's own folder, so the part
 * carries a model any tool can open. Snakie itself still draws these boards
 * fresh from the drawing, which keeps their colours and photo and can't go stale.
 */
export const SAVED_BASIC_BOARD = 'basic-board.stl'

/** The part's 3-D model file, when it is one somebody made rather than a board
 *  Snakie generated from the drawing. */
export function ownMesh(part: Pick<PartDefinition, 'mesh'>): string | undefined {
  const mesh = typeof part.mesh === 'string' ? part.mesh.trim() : ''
  return mesh && mesh !== SAVED_BASIC_BOARD ? mesh : undefined
}

/** Is a generated board something to offer for this part? Only when it is a
 *  circuit board with no real model. It may still need its size first. */
export function wantsBasicBoard(
  part: Described & Pick<PartDefinition, 'basicModel' | 'mesh'>
): boolean {
  return !ownMesh(part) && basicModelKind(part) === 'board'
}

/** Can Snakie make a board for this part? It needs a real size to make it to. */
export function hasBasicBoard(
  part: Described & Pick<PartDefinition, 'basicModel' | 'mesh' | 'dimensions'>
): boolean {
  const d = part.dimensions
  return !!d && d.width > 0 && d.height > 0 && wantsBasicBoard(part)
}

/** The file a made board is kept in, inside a project's `meshes/`. */
export function basicBoardFile(libraryId: string, partId: string): string {
  const safe = (s: string): string => s.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '')
  return `${[safe(libraryId), safe(partId) || 'part'].filter(Boolean).join('-')}${BASIC_BOARD_SUFFIX}`
}

const BASIC_BOARD_SUFFIX = '-basic-board.dae'

/** Is this mesh reference a board Snakie made (rather than a model someone supplied)? */
export function isBasicBoardFile(ref: string): boolean {
  return ref.trim().toLowerCase().endsWith(BASIC_BOARD_SUFFIX)
}
