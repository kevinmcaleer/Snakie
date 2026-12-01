/**
 * FLOATING BOARD VIEWER (#1403, epic #1402) — state + pure rules.
 * =============================================================================
 *
 * On a wide screen the mini board no longer sits at the top of the instrument
 * dock: it floats over the code as the same dark card the phone already uses.
 * It can sit in any of four corners of the code + console column, shrink to a
 * chip, or be closed (a Board button by Find brings it back).
 *
 * The state is a tiny module store (mirrored to `localStorage`) so the card and
 * the editor header's Board button agree without prop plumbing, and the corner
 * rules are pure functions so they are unit tests (test/floatBoard.test.ts).
 */
import { useSyncExternalStore } from 'react'

export type Corner = 'tr' | 'tl' | 'br' | 'bl'
export type FloatBoardMode = 'card' | 'chip' | 'closed'
export interface FloatBoardState {
  corner: Corner
  mode: FloatBoardMode
}

export const FLOAT_BOARD_KEY = 'snakie.floatBoard'
export const DEFAULT_FLOAT_BOARD: FloatBoardState = { corner: 'tr', mode: 'card' }

const CORNERS: readonly Corner[] = ['tr', 'tl', 'br', 'bl']
const MODES: readonly FloatBoardMode[] = ['card', 'chip', 'closed']

/** Read a stored value, falling back field by field to the defaults. */
export function parseFloatBoard(raw: string | null): FloatBoardState {
  if (!raw) return DEFAULT_FLOAT_BOARD
  try {
    const v = JSON.parse(raw) as Partial<FloatBoardState>
    return {
      corner: CORNERS.includes(v.corner as Corner) ? (v.corner as Corner) : DEFAULT_FLOAT_BOARD.corner,
      mode: MODES.includes(v.mode as FloatBoardMode) ? (v.mode as FloatBoardMode) : DEFAULT_FLOAT_BOARD.mode
    }
  } catch {
    return DEFAULT_FLOAT_BOARD
  }
}

/**
 * The corner nearest a point, inside a box of `width` × `height` (the code +
 * console column). Used when a drag ends: the card snaps to where it was let go.
 */
export function nearestCorner(x: number, y: number, width: number, height: number): Corner {
  const right = x >= width / 2
  const bottom = y >= height / 2
  return bottom ? (right ? 'br' : 'bl') : right ? 'tr' : 'tl'
}

/** The corner directly above or below — where the card goes to clear the caret. */
export function flipVertical(corner: Corner): Corner {
  return corner === 'tr' ? 'br' : corner === 'br' ? 'tr' : corner === 'tl' ? 'bl' : 'tl'
}

/** Arrow keys on the card's grip move it between corners. */
export function cornerForKey(corner: Corner, key: string): Corner {
  const right = corner === 'tr' || corner === 'br'
  const bottom = corner === 'br' || corner === 'bl'
  if (key === 'ArrowLeft') return bottom ? 'bl' : 'tl'
  if (key === 'ArrowRight') return bottom ? 'br' : 'tr'
  if (key === 'ArrowUp') return right ? 'tr' : 'tl'
  if (key === 'ArrowDown') return right ? 'br' : 'bl'
  return corner
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Does the caret sit under the card? True when the caret's line band overlaps
 * the card vertically and the caret is at or right of the card's left edge
 * (with a little slack, so typing towards the card moves it before it covers).
 */
export function caretUnder(card: Box, caret: Box, slack = 24): boolean {
  const vertical = caret.bottom > card.top && caret.top < card.bottom
  const horizontal = caret.right >= card.left - slack && caret.left <= card.right
  return vertical && horizontal
}

/* ---- store -------------------------------------------------------------- */

/** Position and state are remembered per screen size (#1403). */
export type FloatBoardSize = 'wide' | 'compact'
const keyFor = (size: FloatBoardSize): string =>
  size === 'wide' ? FLOAT_BOARD_KEY : `${FLOAT_BOARD_KEY}.compact`

const states: Partial<Record<FloatBoardSize, FloatBoardState>> = {}
const listeners = new Set<() => void>()

export function getFloatBoard(size: FloatBoardSize = 'wide'): FloatBoardState {
  let st = states[size]
  if (!st) {
    try {
      st = parseFloatBoard(window.localStorage.getItem(keyFor(size)))
    } catch {
      st = DEFAULT_FLOAT_BOARD
    }
    states[size] = st
  }
  return st
}

export function setFloatBoard(patch: Partial<FloatBoardState>, size: FloatBoardSize = 'wide'): void {
  const cur = getFloatBoard(size)
  const next = { ...cur, ...patch }
  if (next.corner === cur.corner && next.mode === cur.mode) return
  states[size] = next
  try {
    window.localStorage.setItem(keyFor(size), JSON.stringify(next))
  } catch {
    // Storage disabled: the choice lasts for this session only.
  }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useFloatBoard(size: FloatBoardSize = 'wide'): FloatBoardState {
  const get = (): FloatBoardState => getFloatBoard(size)
  return useSyncExternalStore(subscribe, get, get)
}

/** Fired on `window` by the code editor when the caret moves (viewport coords). */
export const CARET_MOVED_EVENT = 'snakie:caret-moved'
export type CaretMovedDetail = Box
