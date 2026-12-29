/**
 * Where a board's component labels go, so nothing prints over anything else.
 *
 * Every pin, connector, LED and button wants its name printed next to it, and on
 * a small or busy board those names used to pile up. This picks a spot for each
 * one, in strict priority order:
 *
 *   1. pin labels (header pins and connector contacts) — never moved from here;
 *      the caller passes the space they take as `labels`, and nothing enters it
 *   2. connector names
 *   3. LEDs and NeoPixels
 *   4. push-buttons
 *
 * Each label tries its usual place first, so a board with room looks the way it
 * always has. Otherwise it moves the shortest distance that is clear, falls back
 * to its short name, and as a last resort isn't printed: a missing label can be
 * read by hovering the component, a smudge of overlapping ones can't be read at
 * all.
 *
 * Pure and DOM-free, so the rule is unit-tested away from the drawing.
 */

/** An axis-aligned rectangle, by centre and half-size, in body-box pixels. */
export interface LabelRect {
  x: number
  y: number
  hw: number
  hh: number
}

export interface LabelRequest {
  key: string
  /** The component's own footprint: what the label belongs beside. */
  at: LabelRect
  /** The label's centre when there is nothing in the way. */
  home: { x: number; y: number }
  /** The wordings to try, fullest first. */
  texts: { text: string; hw: number; hh: number }[]
  /** Hand-placed by the author: used as is and avoided by everything else, unless
   *  it covers a pin label. */
  fixed?: boolean
}

export interface PlacedLabel {
  x: number
  y: number
  text: string
  /** A line from the component to its label, when the label had to move away. */
  leader?: { x1: number; y1: number; x2: number; y2: number }
}

export interface LabelLayoutInput {
  /** The board outline. Labels prefer to stay on it. */
  board: LabelRect
  /** Text already printed: pin labels, the author's own labels. Never covered. */
  labels: readonly LabelRect[]
  /** Pads, sockets, LEDs, buttons. Covered only if there is no better place. */
  glyphs: readonly LabelRect[]
  /** The labels to place, highest priority first. */
  requests: readonly LabelRequest[]
}

/** Clear space kept between two labels. */
const GAP = 1.5
/** Space between a component and a label placed beside it. */
const BESIDE = 4
/** How much further out each ring of candidate positions is, and how many. */
const RING = 9
const RINGS = 5
/** A label further than this from its component gets a line back to it. */
const LEADER_FROM = 9

/** What a compromise is worth, in pixels of travel. */
const COST_SHORT = 26
const COST_GLYPH = 45
const COST_OFF_BOARD = 14

export function rectsOverlap(a: LabelRect, b: LabelRect, gap = 0): boolean {
  return Math.abs(a.x - b.x) < a.hw + b.hw + gap && Math.abs(a.y - b.y) < a.hh + b.hh + gap
}

/** The overhang of `r` outside `board`, in px (0 when it's wholly inside). */
function overhang(r: LabelRect, board: LabelRect): number {
  return (
    Math.max(0, Math.abs(r.x - board.x) + r.hw - board.hw) +
    Math.max(0, Math.abs(r.y - board.y) + r.hh - board.hh)
  )
}

/** The empty space between two rectangles, 0 when they touch. */
function separation(a: LabelRect, b: LabelRect): number {
  return Math.hypot(
    Math.max(0, Math.abs(a.x - b.x) - a.hw - b.hw),
    Math.max(0, Math.abs(a.y - b.y) - a.hh - b.hh)
  )
}

const clampTo = (v: number, mid: number, half: number): number =>
  Math.max(mid - half, Math.min(mid + half, v))

/** The shortest line between the edges of a component and its label. */
function leaderBetween(at: LabelRect, label: LabelRect): NonNullable<PlacedLabel['leader']> {
  const x2 = clampTo(at.x, label.x, label.hw)
  const y2 = clampTo(at.y, label.y, label.hh)
  return { x1: clampTo(x2, at.x, at.hw), y1: clampTo(y2, at.y, at.hh), x2, y2 }
}

/** Does a line pass through a rectangle? (Slab test.) */
function crosses(l: NonNullable<PlacedLabel['leader']>, r: LabelRect): boolean {
  let t0 = 0
  let t1 = 1
  for (const [p, d, c, h] of [
    [l.x1, l.x2 - l.x1, r.x, r.hw],
    [l.y1, l.y2 - l.y1, r.y, r.hh]
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p - c) >= h) return false
      continue
    }
    const a = (c - h - p) / d
    const b = (c + h - p) / d
    t0 = Math.max(t0, Math.min(a, b))
    t1 = Math.min(t1, Math.max(a, b))
    if (t0 >= t1) return false
  }
  return true
}

/** The places to try for a `hw`×`hh` label beside `at`: under, over, either side,
 *  then the corners, in widening rings. */
function candidates(at: LabelRect, hw: number, hh: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (let ring = 0; ring < RINGS; ring++) {
    const dx = at.hw + hw + BESIDE + ring * RING
    const dy = at.hh + hh + BESIDE + ring * RING
    // Above and below, a wide label can also slide sideways and still sit over or
    // under its component, which is often all it takes to clear a neighbour.
    const slide = Math.max(0, hw - at.hw)
    for (const y of [at.y + dy, at.y - dy]) {
      for (const s of [0, -0.5, 0.5, -1, 1]) out.push({ x: at.x + s * slide, y })
    }
    out.push({ x: at.x + dx, y: at.y }, { x: at.x - dx, y: at.y })
    for (const y of [at.y + dy, at.y - dy]) out.push({ x: at.x + dx, y }, { x: at.x - dx, y })
  }
  return out
}

/** Place every label. A key missing from the result has no clear place to go. */
export function placeLabels(input: LabelLayoutInput): Map<string, PlacedLabel> {
  const { board, glyphs, requests } = input
  const out = new Map<string, PlacedLabel>()
  const taken: LabelRect[] = [...input.labels]
  const lines: NonNullable<PlacedLabel['leader']>[] = []

  // Hand-placed names hold their spot, unless it's on a pin label: pins win.
  for (const r of requests) {
    if (!r.fixed || !r.texts.length) continue
    const { text, hw, hh } = r.texts[0]
    const rect = { ...r.home, hw, hh }
    if (input.labels.some((l) => rectsOverlap(rect, l))) continue
    out.set(r.key, { ...r.home, text })
    taken.push(rect)
  }

  for (const r of requests) {
    if (out.has(r.key)) continue
    let best: { cost: number; label: PlacedLabel; rect: LabelRect } | null = null
    r.texts.forEach(({ text, hw, hh }, wording) => {
      const spots = [r.home, ...candidates(r.at, hw, hh)]
      spots.forEach((spot, n) => {
        const rect: LabelRect = { ...spot, hw, hh }
        const away = separation(r.at, rect)
        const off = overhang(rect, board)
        let cost =
          wording * COST_SHORT +
          (n === 0 ? 0 : 1 + away + Math.hypot(spot.x - r.home.x, spot.y - r.home.y) * 0.25) +
          (off > 0 ? COST_OFF_BOARD + off * 0.5 : 0)
        if (best && cost >= best.cost) return
        if (taken.some((t) => rectsOverlap(rect, t, GAP))) return
        if (lines.some((l) => crosses(l, rect))) return
        const leader = away > LEADER_FROM ? leaderBetween(r.at, rect) : undefined
        if (leader && taken.some((t) => crosses(leader, t))) return
        cost += glyphs.filter((g) => rectsOverlap(rect, g)).length * COST_GLYPH
        if (best && cost >= best.cost) return
        best = { cost, label: { ...spot, text, ...(leader ? { leader } : {}) }, rect }
      })
    })
    const chosen = best as { cost: number; label: PlacedLabel; rect: LabelRect } | null
    if (!chosen) continue
    out.set(r.key, chosen.label)
    taken.push(chosen.rect)
    if (chosen.label.leader) lines.push(chosen.label.leader)
  }
  return out
}
