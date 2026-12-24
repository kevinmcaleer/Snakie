import { describe, expect, it } from 'vitest'
import {
  anchorCell,
  coverMask,
  crosses,
  labelEnd,
  MOVES,
  OTHER,
  overlaps,
  placeLabel,
  STAYS,
  type PartMask,
  type Rect
} from '../src/renderer/src/components/joint-callouts'

const mask = (boxes: [number, Rect][], w = 100, h = 60): PartMask => {
  const cells = new Uint8Array(w * h)
  for (const [id, r] of boxes)
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) cells[y * w + x] = id
  return { w, h, cell: 8, cells }
}
const box = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h })
const size = { w: 80, h: 24 }

describe('anchorCell', () => {
  it('ends inside the part, near the middle of what shows of it', () => {
    expect(anchorCell(mask([[MOVES, box(10, 10, 11, 11)]]), MOVES)).toEqual({ x: 15, y: 15 })
  })
  it('stays off a hole or a part in front of the middle', () => {
    const m = mask([
      [STAYS, box(10, 10, 21, 21)],
      [OTHER, box(16, 16, 9, 9)]
    ])
    const at = anchorCell(m, STAYS)!
    expect(m.cells[at.y * m.w + at.x]).toBe(STAYS)
  })
  it('keeps the last spot while it is still on the part', () => {
    const m = mask([[MOVES, box(10, 10, 20, 20)]])
    expect(anchorCell(m, MOVES, { x: 13, y: 13 })).toEqual({ x: 13, y: 13 })
    expect(anchorCell(m, MOVES, { x: 50, y: 5 })).not.toEqual({ x: 50, y: 5 })
  })
  it('is null when the part is hidden, or under a panel', () => {
    const m = mask([[MOVES, box(0, 0, 10, 10)]])
    expect(anchorCell(m, STAYS)).toBeNull()
    coverMask(m, [box(0, 0, 80, 80)])
    expect(anchorCell(m, MOVES)).toBeNull()
  })
})

describe('placeLabel', () => {
  const onRobot = (m: PartMask, r: Rect): boolean => {
    for (let y = Math.floor(r.y / 8); y < (r.y + r.h) / 8; y++)
      for (let x = Math.floor(r.x / 8); x < (r.x + r.w) / 8; x++) if (m.cells[y * m.w + x]) return true
    return false
  }
  it('keeps two callouts off a small robot and apart, lines not crossing', () => {
    const m = mask([
      [MOVES, box(45, 25, 8, 6)],
      [STAYS, box(45, 31, 8, 6)]
    ])
    const a = { x: 392, y: 224 }
    const b = { x: 392, y: 272 }
    const first = placeLabel({ anchor: a, size, mask: m, blocked: [] })
    const second = placeLabel({ anchor: b, size, mask: m, blocked: [], other: { anchor: a, label: first } })
    expect(onRobot(m, first)).toBe(false)
    expect(onRobot(m, second)).toBe(false)
    expect(overlaps(first, second)).toBe(false)
    expect(crosses(a, labelEnd(a, first), b, labelEnd(b, second))).toBe(false)
  })
  it('keeps off the panels and inside the view', () => {
    const m = mask([[MOVES, box(2, 2, 6, 6)]])
    const blocked = [box(0, 60, 800, 200)]
    const r = placeLabel({ anchor: { x: 40, y: 40 }, size, mask: m, blocked })
    expect(blocked.some((b) => overlaps(r, b))).toBe(false)
    expect(r.x).toBeGreaterThanOrEqual(0)
    expect(r.y).toBeGreaterThanOrEqual(0)
  })
  it('still finds a place when the robot fills the view', () => {
    const r = placeLabel({ anchor: { x: 400, y: 240 }, size, mask: mask([[MOVES, box(0, 0, 100, 60)]]), blocked: [] })
    expect(Number.isFinite(r.x + r.y)).toBe(true)
    expect(overlaps(r, { x: 0, y: 0, w: 800, h: 480 })).toBe(true)
  })
  it('stays where it was while that is still a good place', () => {
    const m = mask([[MOVES, box(45, 25, 8, 6)]])
    const anchor = { x: 392, y: 224 }
    const prev = { x: 110, y: 0 }
    const r = placeLabel({ anchor, size, mask: m, blocked: [], prev })
    expect(r.x + r.w / 2 - anchor.x).toBeCloseTo(prev.x)
    expect(r.y + r.h / 2 - anchor.y).toBeCloseTo(prev.y)
  })
})
