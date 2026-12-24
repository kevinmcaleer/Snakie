/**
 * AI DRAFTS A PART FROM ITS PHOTO
 * =============================================================================
 *
 * When someone has set up Ask AI with their own key, the part editor can send
 * the board photo to that model and ask for a first draft: what the part is,
 * where its pins are and what they are called, and which plug-in sockets it
 * has. The draft only fills the same fields the five steps ask for, and the
 * editor marks every drafted step "check this", because a model can misread a
 * silkscreen.
 *
 * The prompt is the short form of the build-part-from-image skill: read the
 * printed labels, never invent a pin, give positions as fractions of the photo.
 * Everything here is pure: the prompt text and a strict reader for the reply.
 */
import type { PartConnectorKind, PartPinShape } from './part'

export interface PartDraftPin {
  name: string
  /** Centre of the pad, as a fraction of the photo (0..1 from its left / top). */
  x: number
  y: number
}

export interface PartDraftSocket {
  kind: PartConnectorKind
  x: number
  y: number
}

export interface PartDraft {
  name?: string
  description?: string
  manufacturer?: string
  widthMm?: number
  heightMm?: number
  pinLook?: PartPinShape
  pins: PartDraftPin[]
  sockets: PartDraftSocket[]
}

const LOOKS: readonly PartPinShape[] = ['header', 'square', 'round', 'castellated', 'smd']
const KINDS: readonly PartConnectorKind[] = ['qwiic', 'grove', 'jst', 'terminal', 'dupont']
export const MAX_DRAFT_PINS = 80
export const MAX_DRAFT_SOCKETS = 12

/** What to ask the model. `known` is anything the author already typed. (pure) */
export function partDraftPrompt(known: { name?: string } = {}): string {
  const hint = known.name?.trim() ? `The author calls it "${known.name.trim()}".\n` : ''
  return `This photo shows one electronics part (a sensor, breakout or microcontroller board), seen straight on. Draft it for a parts library.
${hint}
Reply with ONE JSON object and nothing else:
{
  "name": "what is printed on it, e.g. VL53L0X distance sensor",
  "description": "one plain sentence saying what it does",
  "manufacturer": "the maker, only if a logo or name is visible",
  "widthMm": 25.4,
  "heightMm": 17.8,
  "pinLook": "header | square | round | castellated | smd",
  "pins": [{ "name": "VIN", "x": 0.25, "y": 0.74 }],
  "sockets": [{ "kind": "qwiic | grove | jst | terminal | dupont", "x": 0.1, "y": 0.5 }]
}

Rules:
- x and y are the centre of each pad as a fraction of the WHOLE photo: x from the left edge (0) to the right edge (1), y from the top (0) to the bottom (1).
- A pin is a pad or hole a wire or header pin goes in. Mounting holes are not pins.
- List pins in order along each row. Use the exact label printed beside each pad. If a pad has no readable label, name it "?" rather than guessing.
- pinLook: "header" for round plated holes, "square" for square ones, "round" or "smd" for flat pads without a hole, "castellated" for half-holes on the board edge.
- A socket is a plug-in connector: "qwiic" (also STEMMA QT, 4-pin 1 mm), "grove" (4-pin 2 mm), "jst" (2-pin battery or motor), "terminal" (screw terminal), "dupont" (a 3-pin servo style header). Give its centre.
- Leave out anything you cannot see. Do not invent pins, sockets or sizes. Sizes only if you recognise the board.`
}

const num01 = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= -0.02 && v <= 1.02 ? Math.min(1, Math.max(0, v)) : null
const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined
  const t = v.replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, max) : undefined
}
const mm = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 2 && v <= 500 ? Math.round(v * 10) / 10 : undefined

/** The first balanced `{...}` in a reply that may wrap it in prose or a fence. */
function firstObject(reply: string): string | null {
  const start = reply.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inString = false
  for (let i = start; i < reply.length; i++) {
    const c = reply[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return reply.slice(start, i + 1)
  }
  return null
}

/**
 * Read the model's reply. Anything malformed is dropped, not repaired: a pin
 * without a position, a position off the photo, an unknown socket kind. Null
 * when there is no usable draft at all. (pure)
 */
export function parsePartDraft(reply: string): PartDraft | null {
  const raw = firstObject(reply ?? '')
  if (!raw) return null
  let o: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    o = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const pins: PartDraftPin[] = []
  for (const p of Array.isArray(o.pins) ? o.pins : []) {
    if (!p || typeof p !== 'object') continue
    const q = p as Record<string, unknown>
    const x = num01(q.x)
    const y = num01(q.y)
    const name = text(q.name, 24)
    if (x === null || y === null || !name) continue
    // Two pins on the same spot is one pin read twice.
    if (pins.some((e) => Math.hypot(e.x - x, e.y - y) < 0.012)) continue
    pins.push({ name, x, y })
    if (pins.length >= MAX_DRAFT_PINS) break
  }
  const sockets: PartDraftSocket[] = []
  for (const s of Array.isArray(o.sockets) ? o.sockets : []) {
    if (!s || typeof s !== 'object') continue
    const q = s as Record<string, unknown>
    const x = num01(q.x)
    const y = num01(q.y)
    const kind = typeof q.kind === 'string' ? (q.kind.trim().toLowerCase() as PartConnectorKind) : null
    if (x === null || y === null || !kind || !KINDS.includes(kind)) continue
    sockets.push({ kind, x, y })
    if (sockets.length >= MAX_DRAFT_SOCKETS) break
  }
  const look = typeof o.pinLook === 'string' ? (o.pinLook.trim().toLowerCase() as PartPinShape) : undefined
  const draft: PartDraft = {
    name: text(o.name, 80),
    description: text(o.description, 300),
    manufacturer: text(o.manufacturer, 60),
    widthMm: mm(o.widthMm),
    heightMm: mm(o.heightMm),
    pinLook: look && LOOKS.includes(look) ? look : undefined,
    pins,
    sockets
  }
  const empty = !draft.name && !draft.description && pins.length === 0 && sockets.length === 0
  return empty ? null : draft
}

/** One line saying what the draft found, for the status bar. (pure) */
export function draftSummary(d: PartDraft): string {
  const bits: string[] = []
  if (d.pins.length) bits.push(`${d.pins.length} pin${d.pins.length === 1 ? '' : 's'}`)
  if (d.sockets.length) bits.push(`${d.sockets.length} socket${d.sockets.length === 1 ? '' : 's'}`)
  if (d.name) bits.push('a name')
  if (d.description) bits.push('a description')
  const found = bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0]
  return `AI drafted ${found}. Check each step against your board.`
}
