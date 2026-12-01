/**
 * The board the mini board viewer shows (#1396): the virtual board acts like it,
 * so the Virtual badge and the status bar can say "Virtual board · Pico 2 W".
 * MiniBoardView publishes the name; anything can read it.
 */
import { useSyncExternalStore } from 'react'
import { BUILTIN_BOARDS, DEFAULT_BOARD_ID } from '../components/board-defs'

const subs = new Set<() => void>()
let name: string | null = null

function initial(): string | null {
  let id = DEFAULT_BOARD_ID
  try {
    id = window.localStorage.getItem('snakie.board.id') ?? DEFAULT_BOARD_ID
  } catch {
    /* default board */
  }
  return BUILTIN_BOARDS.find((b) => b.id === id)?.name ?? null
}

export function setActiveBoardName(next: string | null): void {
  if (next === name) return
  name = next
  subs.forEach((cb) => cb())
}

export function getActiveBoardName(): string | null {
  if (name === null) name = initial()
  return name
}

export function useActiveBoardName(): string | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    getActiveBoardName,
    getActiveBoardName
  )
}
