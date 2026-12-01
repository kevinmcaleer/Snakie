/**
 * Open the board dialog from anywhere (#1397). Run, Connect and the Virtual
 * badge ask; the one host mounted in the shell answers. Resolves true once a
 * board (real or virtual) is connected, false when the user closed the dialog.
 */
import type { BoardAsk } from '../lib/board-choice'

export interface BoardDialogRequest {
  reason: BoardAsk
  /** The real board's port to try first (the one that was unplugged). */
  lastRealPort?: string | null
  resolve: (connected: boolean) => void
}

type Host = (req: BoardDialogRequest) => void
let host: Host | null = null
let open = false

export function registerBoardDialogHost(h: Host | null): void {
  host = h
}

export function setBoardDialogOpen(on: boolean): void {
  open = on
}

/** Ask the user which board to use. Only one dialog at a time. */
export function requestBoard(reason: BoardAsk, lastRealPort?: string | null): Promise<boolean> {
  if (!host || open) return Promise.resolve(false)
  return new Promise((resolve) => host?.({ reason, lastRealPort, resolve }))
}
