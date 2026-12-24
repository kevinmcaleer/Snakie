import { describe, expect, it } from 'vitest'
import {
  PIN_LOOKS,
  SOCKET_CHOICES,
  WIZARD_STEPS,
  firstOpenStep,
  guessRowCount,
  rowOfPins,
  sharedPinLook,
  socketName
} from '../src/renderer/src/components/PartWizard'

const none = { photo: false, pins: false, sockets: false, details: false, share: false }

describe('part wizard steps', () => {
  it('runs Photo, Pins, Sockets, Details, Share', () => {
    expect([...WIZARD_STEPS]).toEqual(['photo', 'pins', 'sockets', 'details', 'share'])
  })
  it('opens on the first step still to do', () => {
    expect(firstOpenStep(none)).toBe('photo')
    expect(firstOpenStep({ ...none, photo: true })).toBe('pins')
    expect(firstOpenStep({ ...none, photo: true, pins: true, sockets: true })).toBe('details')
  })
  it('opens on Share when everything is done', () => {
    expect(firstOpenStep({ photo: true, pins: true, sockets: true, details: true, share: true })).toBe('share')
  })
})

describe('what the pins look like', () => {
  it('offers round and square holes, round and flat pads and edge notches', () => {
    expect(PIN_LOOKS.map((l) => l.shape).sort()).toEqual(['castellated', 'header', 'round', 'smd', 'square'])
  })
  it('names the look every pin shares', () => {
    expect(sharedPinLook([{ shape: 'round' }, { shape: 'round' }])).toBe('round')
  })
  it('has no shared look for mixed pins or no pins', () => {
    expect(sharedPinLook([{ shape: 'round' }, { shape: 'smd' }])).toBeNull()
    expect(sharedPinLook([])).toBeNull()
  })
  it('reads an older part: no shape is a square hole, castellated is an edge notch', () => {
    expect(sharedPinLook([{}, {}])).toBe('square')
    expect(sharedPinLook([{ castellated: true }])).toBe('castellated')
  })
})

describe('a row of pins', () => {
  it('spaces the pins evenly from the first to the last', () => {
    const row = rowOfPins({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, 4)
    expect(row).toHaveLength(4)
    expect(row[0]).toEqual({ x: 0.2, y: 0.5 })
    expect(row[3].x).toBeCloseTo(0.8)
    expect(row[1].x).toBeCloseTo(0.4)
    expect(row.every((p) => p.y === 0.5)).toBe(true)
  })
  it('works on a slant and for one pin', () => {
    expect(rowOfPins({ x: 0, y: 0 }, { x: 1, y: 1 }, 3)[1]).toEqual({ x: 0.5, y: 0.5 })
    expect(rowOfPins({ x: 0.3, y: 0.3 }, { x: 0.9, y: 0.9 }, 1)).toEqual([{ x: 0.3, y: 0.3 }])
  })
  it('keeps the count sensible', () => {
    expect(rowOfPins({ x: 0, y: 0 }, { x: 1, y: 0 }, 0)).toHaveLength(1)
    expect(rowOfPins({ x: 0, y: 0 }, { x: 1, y: 0 }, 500)).toHaveLength(60)
  })
  it('guesses the count from 2.54 mm spacing', () => {
    // 12.7 mm across a 25.4 mm board is five gaps, so six pins.
    expect(guessRowCount({ x: 0.25, y: 0.9 }, { x: 0.75, y: 0.9 }, { width: 25.4, height: 20 })).toBe(6)
  })
  it('guesses two when it cannot measure', () => {
    expect(guessRowCount({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, { width: 25, height: 25 })).toBe(2)
    expect(guessRowCount({ x: 0, y: 0 }, { x: 1, y: 0 }, { width: 0, height: 0 })).toBe(2)
  })
})

describe('sockets', () => {
  it('offers every kind once, in plain words', () => {
    const kinds = SOCKET_CHOICES.map((s) => s.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).toContain('qwiic')
    for (const s of SOCKET_CHOICES) expect(socketName({ kind: s.kind })).toBe(s.label)
  })
})
