/**
 * WHICH BOARD A RUN GOES TO (#1396, #1397, #1400) — pure rules.
 * =============================================================================
 *
 * Snakie never swaps a real board for the virtual one behind the user's back.
 * When Run (or a lesson's "Run this") finds nothing connected it picks, in order:
 *
 *  1. the real board the user was last on, then any real board that is plugged in;
 *  2. if a real board was in use and has GONE, ask ("Your board was unplugged");
 *  3. the virtual board, but only when the user chose it this session or a link
 *     (`?board=virtual`) asked for it;
 *  4. otherwise ask ("No board found"), or, where USB cannot work at all (an
 *     iPad, a browser without Web Serial), ask with the virtual board as the
 *     only offer.
 *
 * The choice of the virtual board lasts for the browser tab's session, so the
 * dialog does not nag once someone has said "no board today".
 */
import {
  isRealBoardPort,
  isVirtualPort,
  VIRTUAL_PORT_PATH,
  WEBSERIAL_PICK_PATH
} from '../../../shared/virtual-device'

/** Why the board dialog is open, which decides its words and its buttons. */
export type BoardAsk = 'notfound' | 'unplugged' | 'nousb' | 'blocked'

export type RunTarget = { kind: 'connect'; path: string } | { kind: 'ask'; reason: BoardAsk }

export interface RunTargetInput {
  ports: { path: string }[]
  /** The real board's port the user was last connected to this session, if any. */
  lastRealPort: string | null
  /** The user (or a link) chose the virtual board this session. */
  virtualChosen: boolean
  /** The web build, where the port list is the sim + Web Serial. */
  web: boolean
}

export function pickRunTarget({
  ports,
  lastRealPort,
  virtualChosen,
  web
}: RunTargetInput): RunTarget {
  const real = ports.filter((p) => isRealBoardPort(p.path))
  const last = lastRealPort ? real.find((p) => p.path === lastRealPort) : undefined
  const board = last ?? real[0]
  if (board) return { kind: 'connect', path: board.path }
  if (lastRealPort) return { kind: 'ask', reason: 'unplugged' }
  if (virtualChosen && ports.some((p) => isVirtualPort(p.path))) {
    return { kind: 'connect', path: VIRTUAL_PORT_PATH }
  }
  // On the web, the picker entry is only listed when the browser has Web Serial.
  if (web && !ports.some((p) => p.path === WEBSERIAL_PICK_PATH))
    return { kind: 'ask', reason: 'nousb' }
  return { kind: 'ask', reason: 'notfound' }
}

/** Was this connect error the browser refusing USB by policy (a managed Chromebook)? */
export function isUsbBlocked(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name
  const msg = String((err as { message?: string } | null)?.message ?? err ?? '')
  return name === 'SecurityError' || /blocked|permissions policy|not allowed by/i.test(msg)
}

/** Did the user just close the browser's USB chooser without picking? */
export function isPickerCancelled(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name
  const msg = String((err as { message?: string } | null)?.message ?? err ?? '')
  return name === 'NotFoundError' || /no port selected/i.test(msg)
}

// ── The session choice ───────────────────────────────────────────────────────

const CHOSEN_KEY = 'snakie.board.virtualChosen'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const session = (): Store | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** Has the virtual board been chosen this session? */
export function virtualChosen(store: Store | null = session()): boolean {
  try {
    return store?.getItem(CHOSEN_KEY) === '1'
  } catch {
    return false
  }
}

/** Remember (or forget) the virtual board as this session's choice. */
export function setVirtualChosen(on: boolean, store: Store | null = session()): void {
  try {
    if (on) store?.setItem(CHOSEN_KEY, '1')
    else store?.removeItem(CHOSEN_KEY)
  } catch {
    /* private mode: the dialog just asks again next Run */
  }
}

/**
 * Does the page's link ask for the virtual board (`?board=virtual`)? A class
 * bookmark or a lesson link uses it to open thirty Chromebooks straight onto
 * the virtual board with no prompt (#1400).
 */
export function linkWantsVirtual(search: string): boolean {
  try {
    return new URLSearchParams(search).get('board')?.toLowerCase() === 'virtual'
  } catch {
    return false
  }
}

/** "Raspberry Pi Pico 2 W" → "Pico 2 W": the badge has little room. */
export function shortBoardName(name: string | null | undefined): string | null {
  if (!name) return null
  return name.replace(/^Raspberry Pi\s+/i, '').trim() || null
}
