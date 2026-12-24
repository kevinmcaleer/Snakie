import { describe, expect, it } from 'vitest'
import {
  FULL_CROP,
  MIN_CROP,
  cropPixelRect,
  dragCrop,
  fitInside,
  isFullCrop,
  recropPoint
} from '../src/renderer/src/components/photo-crop'

const r = { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.8 }

describe('dragging the crop frame', () => {
  it('moves one side from a side handle', () => {
    expect(dragCrop(r, 'w', 0.1, 0.3)).toEqual({ ...r, x0: 0.30000000000000004 })
    expect(dragCrop(r, 's', 0.5, -0.1).y1).toBeCloseTo(0.7)
    expect(dragCrop(r, 's', 0.5, -0.1).x1).toBe(0.8)
  })
  it('moves two sides from a corner handle', () => {
    const out = dragCrop(r, 'ne', 0.1, -0.1)
    expect(out.x1).toBeCloseTo(0.9)
    expect(out.y0).toBeCloseTo(0.1)
    expect(out.x0).toBe(0.2)
    expect(out.y1).toBe(0.8)
  })
  it('stops at the edge of the photo', () => {
    expect(dragCrop(r, 'nw', -5, -5)).toEqual({ ...r, x0: 0, y0: 0 })
    expect(dragCrop(r, 'se', 5, 5)).toEqual({ ...r, x1: 1, y1: 1 })
  })
  it('never lets a side cross the opposite one', () => {
    expect(dragCrop(r, 'w', 5, 0).x0).toBeCloseTo(0.8 - MIN_CROP)
    expect(dragCrop(r, 'n', 0, 5).y0).toBeCloseTo(0.8 - MIN_CROP)
    expect(dragCrop(r, 'e', -5, 0).x1).toBeCloseTo(0.2 + MIN_CROP)
  })
  it('moves the whole frame without changing its size, inside the photo', () => {
    const out = dragCrop(r, 'move', 0.1, -0.1)
    expect(out.x1 - out.x0).toBeCloseTo(0.6)
    expect(out.x0).toBeCloseTo(0.3)
    expect(out.y0).toBeCloseTo(0.1)
    const far = dragCrop(r, 'move', 9, 9)
    expect(far.x1).toBeCloseTo(1)
    expect(far.y1).toBeCloseTo(1)
    expect(far.x1 - far.x0).toBeCloseTo(0.6)
  })
})

describe('applying a crop', () => {
  it('knows the whole photo is not a crop', () => {
    expect(isFullCrop(FULL_CROP)).toBe(true)
    expect(isFullCrop(r)).toBe(false)
  })
  it('turns the frame into pixels', () => {
    expect(cropPixelRect(r, 1000, 500)).toEqual({ x: 200, y: 100, w: 600, h: 300 })
    expect(cropPixelRect(FULL_CROP, 640, 480)).toEqual({ x: 0, y: 0, w: 640, h: 480 })
  })
  it('keeps at least one pixel', () => {
    const tiny = cropPixelRect({ x0: 0.999, y0: 0.999, x1: 1, y1: 1 }, 10, 10)
    expect(tiny.w).toBeGreaterThanOrEqual(1)
    expect(tiny.x + tiny.w).toBeLessThanOrEqual(10)
  })
})

describe('pins follow the photo when the crop changes', () => {
  it('keeps a pin on the same spot of the photo', () => {
    // The middle of the first crop is the middle of the photo.
    const wider = { x0: 0, y0: 0, x1: 1, y1: 1 }
    expect(recropPoint({ x: 0.5, y: 0.5 }, r, wider)).toEqual({ x: 0.5, y: 0.5 })
    // The first crop's top-left corner is at 20% of the whole photo.
    const corner = recropPoint({ x: 0, y: 0 }, r, wider)
    expect(corner.x).toBeCloseTo(0.2)
    expect(corner.y).toBeCloseTo(0.2)
  })
  it('round-trips', () => {
    const tighter = { x0: 0.3, y0: 0.25, x1: 0.7, y1: 0.9 }
    const there = recropPoint({ x: 0.5, y: 0.6 }, r, tighter)
    const back = recropPoint(there, tighter, r)
    expect(back.x).toBeCloseTo(0.5)
    expect(back.y).toBeCloseTo(0.6)
  })
  it('keeps a pin that falls outside the new crop on the board edge', () => {
    expect(recropPoint({ x: 0, y: 1 }, r, { x0: 0.5, y0: 0.2, x1: 0.8, y1: 0.5 })).toEqual({ x: 0, y: 1 })
  })
})

describe('fitting the photo in the pane', () => {
  it('centres it with a margin, keeping its shape', () => {
    const f = fitInside(400, 200, 500, 500, 50)
    expect(f.w).toBe(400)
    expect(f.h).toBe(200)
    expect(f.x).toBe(50)
    expect(f.y).toBe(150)
  })
  it('copes before anything is measured', () => {
    const f = fitInside(0, 0, 0, 0, 28)
    expect(Number.isFinite(f.w) && Number.isFinite(f.x)).toBe(true)
  })
})
