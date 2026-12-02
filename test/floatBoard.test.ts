import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FLOAT_BOARD,
  caretUnder,
  cornerForKey,
  flipVertical,
  nearestCorner,
  parseFloatBoard,
  WELCOME_BESIDE_CARD_PX,
  yieldToPage
} from '../src/renderer/src/lib/float-board'
import { shortBoardName } from '../src/renderer/src/components/FloatingBoard'

describe('floating board (#1403)', () => {
  it('starts as a card in the top-right corner', () => {
    expect(DEFAULT_FLOAT_BOARD).toEqual({ corner: 'tr', mode: 'card' })
    expect(parseFloatBoard(null)).toEqual(DEFAULT_FLOAT_BOARD)
  })

  it('reads a stored choice and ignores junk field by field', () => {
    expect(parseFloatBoard('{"corner":"bl","mode":"chip"}')).toEqual({ corner: 'bl', mode: 'chip' })
    expect(parseFloatBoard('{"corner":"middle","mode":"closed"}')).toEqual({ corner: 'tr', mode: 'closed' })
    expect(parseFloatBoard('not json')).toEqual(DEFAULT_FLOAT_BOARD)
  })

  it('snaps to the corner nearest where the card was let go', () => {
    expect(nearestCorner(700, 50, 800, 600)).toBe('tr')
    expect(nearestCorner(100, 50, 800, 600)).toBe('tl')
    expect(nearestCorner(700, 500, 800, 600)).toBe('br')
    expect(nearestCorner(100, 500, 800, 600)).toBe('bl')
  })

  it('clears the caret by moving to the corner above or below', () => {
    expect(flipVertical('tr')).toBe('br')
    expect(flipVertical('br')).toBe('tr')
    expect(flipVertical('tl')).toBe('bl')
    expect(flipVertical('bl')).toBe('tl')
  })

  it('moves between corners with the arrow keys', () => {
    expect(cornerForKey('tr', 'ArrowLeft')).toBe('tl')
    expect(cornerForKey('tr', 'ArrowDown')).toBe('br')
    expect(cornerForKey('bl', 'ArrowUp')).toBe('tl')
    expect(cornerForKey('bl', 'ArrowRight')).toBe('br')
    expect(cornerForKey('tr', 'Enter')).toBe('tr')
  })

  it('knows when the caret is under the card', () => {
    const card = { left: 600, top: 40, right: 940, bottom: 300 }
    // Typing on a line under the card, towards it.
    expect(caretUnder(card, { left: 590, right: 592, top: 100, bottom: 120 })).toBe(true)
    // Same line, well to the left of the card.
    expect(caretUnder(card, { left: 300, right: 302, top: 100, bottom: 120 })).toBe(false)
    // Below the card.
    expect(caretUnder(card, { left: 700, right: 702, top: 320, bottom: 340 })).toBe(false)
  })

  it('gives the chip a short board name', () => {
    expect(shortBoardName('Raspberry Pi Pico 2 W')).toBe('Pico 2 W')
    expect(shortBoardName('Adafruit Feather RP2040')).toBe('Feather RP2040')
    expect(shortBoardName(undefined)).toBe('Board')
  })
})

describe('yieldToPage (#1505: the card stays off Welcome)', () => {
  it('waits as a chip while Welcome is in front of a narrow editor', () => {
    expect(yieldToPage(true, 620)).toBe(true)
    expect(yieldToPage(true, WELCOME_BESIDE_CARD_PX - 1)).toBe(true)
  })
  it('shows the card where Welcome and the card fit side by side', () => {
    expect(yieldToPage(true, WELCOME_BESIDE_CARD_PX)).toBe(false)
    expect(yieldToPage(true, 1400)).toBe(false)
  })
  it('never yields to a code tab, or before the editor is measured', () => {
    expect(yieldToPage(false, 620)).toBe(false)
    expect(yieldToPage(true, 0)).toBe(false)
  })
})
