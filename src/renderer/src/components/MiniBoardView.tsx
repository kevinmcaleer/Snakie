import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { parsePins, PIN_TYPE_COLOR, PIN_TYPE_TAG } from './parse-pins'
import { BUILTIN_BOARDS, DEFAULT_BOARD_ID, boardIdFromReplText } from './board-defs'
import type { BoardDefinition } from '../../../shared/board'
import {
  authoredPads,
  boardBox,
  ledPoint,
  padForToken,
  padKey,
  type PadPoint
} from './board-layout'
import { PartBody, padPinNumber, partBodyBox } from './part-body'
import { boardPartFor } from './part-editor.util'
import { useBoards } from './use-boards'
import { sortByName } from '../../../shared/sort-by-name'
import { setActiveBoardName } from '../store/active-board'
import { VirtualBadge } from './VirtualBadge'
import { remapConnectionsForBoard } from '../../../shared/netlist'
import { withBoardId } from './sync-plan'
import type { RobotDefinition } from '../../../shared/robot'
import { useWorkspace } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import { useConsole } from '../store/console'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'
import { isVirtualPort } from '../../../shared/virtual-device'
import { pickFocusedName, useCodeFocus } from './code-focus'
import { getActiveEditor } from './editorBridge'
import { definitionOf } from './python-definitions'
import { useLivePins } from '../store/sim-pins-live'
import {
  boardLedSpot,
  ledGlowOpacity,
  liveLedLevel,
  liveRgbLeds,
  LED_FRAME_ZOOM,
  scrollToCentre
} from './board-led-live'
import './MiniBoardView.css'

/** Shared with BoardView/BoardGraph so the full viewer adopts the same board. */
const STORAGE_KEY = 'snakie.board.id'
/** The last fully-resolved board definition, cached at module scope so it survives
 *  a remount (every workspace switch remounts this view). `useBoards()` starts with
 *  only the BUILT-INS, so a LIBRARY board (e.g. a XIAO) isn't in the list for the
 *  first render — without this the view flashed the wrong default (pico2w) until the
 *  async library load finished (#615). The cache lets a remount paint the right
 *  board immediately. */
let cachedBoardDef: BoardDefinition | null = null
/** Virtual canvas the board is laid out within; the SVG viewBox crops to fit. */
const VW = 520
const VH = 320
const PAD_R = 6

// Pin annotation layout, ordered OUTWARD from a used pad: [number box][label]
// [variable]. A fixed-size grey square holds the GPIO number (right-aligned);
// the label then the code variable follow, mirrored per pin facing.
const NUM_BOX = 13 // square side
const STUB = 7 // pad → first element gap
const SLOT_GAP = 3 // gap between number box / label / variable
const CHAR_W = 6 // ~width of one mono glyph at the label size (extent estimate)
const LINE_H = 13 // vertical step for top/bottom-facing pins

/** A pad the code uses + how to annotate it (node-graph style). */
interface UsedPad {
  p: PadPoint
  /** Connection colour (by pin type). */
  color: string
  /** Variable the pin is assigned to (e.g. `led`), `''` if none. */
  variable: string
  /** Short pin-type tag (PWM / I²C / ADC …), matching the main board view. */
  tag: string
  /** Bus role (SDA / SCL / SCK …) for an i2c/spi pin, else undefined. */
  role?: string
}

/** Normalise a pad edge ('led' renders like a bottom pin). */
function pinEdge(e: PadPoint['edge']): 'left' | 'right' | 'top' | 'bottom' {
  return e === 'led' ? 'bottom' : e
}


/**
 * The [number box][label][variable] annotation for a used pad, laid out OUTWARD
 * from the pin: the grey GPIO box sits next to the pad, then the silk label, then
 * the code variable — mirrored for each facing (#…).
 */
function PinAnnotation({
  u,
  focus,
  onClick
}: {
  u: UsedPad
  /** 'on' when the editor's cursor is on this pin's variable, 'off' when it is on another's. */
  focus?: 'on' | 'off'
  onClick?: () => void
}): JSX.Element {
  const px = u.p.x
  const py = u.p.y
  // Prefer the physical board pin number; fall back to GPIO for built-in boards
  // that don't carry pin numbers (so the box is never blank).
  // Zero-pad single-digit numbers (1 → "01") so the pin column + capability
  // badges line up (matches boxedPinLabel on the breadboard/board view).
  const num = padPinNumber(String(u.p.pad.number ?? u.p.pad.gpio ?? ''))
  const label = u.p.pad.label
  const variable = u.variable
  const labelW = label.length * CHAR_W
  const edge = pinEdge(u.p.edge)

  const box = (bx: number, by: number): JSX.Element => (
    <>
      <rect x={bx} y={by} width={NUM_BOX} height={NUM_BOX} rx={2} className="mini-board__numbox" />
      {num && (
        <text
          x={bx + NUM_BOX / 2}
          y={by + NUM_BOX / 2}
          textAnchor="middle"
          dominantBaseline="central"
          className="mini-board__num"
        >
          {num}
        </text>
      )}
    </>
  )

  let body: JSX.Element
  if (edge === 'left') {
    const bx = px - STUB - NUM_BOX
    const labelX = bx - SLOT_GAP
    const varX = labelX - labelW - SLOT_GAP
    body = (
      <>
        <line x1={px} y1={py} x2={bx + NUM_BOX} y2={py} stroke={u.color} strokeWidth="1.2" opacity="0.65" />
        {box(bx, py - NUM_BOX / 2)}
        <text x={labelX} y={py + 3.5} textAnchor="end" className="mini-board__label">{label}</text>
        {variable && <text x={varX} y={py + 3.5} textAnchor="end" className="mini-board__var" fill={u.color}>{variable}</text>}
      </>
    )
  } else if (edge === 'right') {
    const bx = px + STUB
    const labelX = bx + NUM_BOX + SLOT_GAP
    const varX = labelX + labelW + SLOT_GAP
    body = (
      <>
        <line x1={px} y1={py} x2={bx} y2={py} stroke={u.color} strokeWidth="1.2" opacity="0.65" />
        {box(bx, py - NUM_BOX / 2)}
        <text x={labelX} y={py + 3.5} textAnchor="start" className="mini-board__label">{label}</text>
        {variable && <text x={varX} y={py + 3.5} textAnchor="start" className="mini-board__var" fill={u.color}>{variable}</text>}
      </>
    )
  } else if (edge === 'top') {
    const bx = px - NUM_BOX / 2
    const by = py - STUB - NUM_BOX
    const labelY = by - SLOT_GAP
    body = (
      <>
        <line x1={px} y1={py} x2={px} y2={by + NUM_BOX} stroke={u.color} strokeWidth="1.2" opacity="0.65" />
        {box(bx, by)}
        <text x={px} y={labelY} textAnchor="middle" className="mini-board__label">{label}</text>
        {variable && <text x={px} y={labelY - LINE_H} textAnchor="middle" className="mini-board__var" fill={u.color}>{variable}</text>}
      </>
    )
  } else {
    const bx = px - NUM_BOX / 2
    const by = py + STUB
    const labelY = by + NUM_BOX + LINE_H - 4
    body = (
      <>
        <line x1={px} y1={py} x2={px} y2={by} stroke={u.color} strokeWidth="1.2" opacity="0.65" />
        {box(bx, by)}
        <text x={px} y={labelY} textAnchor="middle" className="mini-board__label">{label}</text>
        {variable && <text x={px} y={labelY + LINE_H} textAnchor="middle" className="mini-board__var" fill={u.color}>{variable}</text>}
      </>
    )
  }

  return (
    <g
      className={focus === 'on' ? 'pcv__pin--focus' : focus === 'off' ? 'pcv__pin--dim' : undefined}
      onClick={onClick}
      style={onClick ? { cursor: 'pointer' } : undefined}
    >
      {body}
      <circle cx={px} cy={py} r={PAD_R} fill={u.color} stroke="#fff" strokeWidth="1.8" />
      {focus === 'on' && (
        <circle cx={px} cy={py} r={PAD_R * 2} className="pcv__focus-ring" stroke={u.color} />
      )}
      {onClick && <circle cx={px} cy={py} r={PAD_R * 1.8} fill="transparent" className="pcv__pin-hit" />}
    </g>
  )
}

/**
 * The mini board viewport height (px). `DEFAULT` is the current size and the size
 * every launch opens at — the drag handle below the board resizes the split with
 * the instrument deck for the session only, and is intentionally NOT persisted.
 */
const DEFAULT_MINI_SCROLL_H = 190

/** Touch: how long a press must last to count as press-and-hold (ms). */
export const PINOUT_HOLD_MS = 350
/** Touch: how far (px) a finger may drift and still count as a tap/hold, not a pan. */
export const TOUCH_TAP_SLOP = 10
/** True when a touch moved little enough to be a tap or hold rather than a pan. */
export function isTouchTap(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) <= TOUCH_TAP_SLOP
}
const MIN_MINI_SCROLL_H = 90
const MAX_MINI_SCROLL_H = 640

/** What the floating board's chip shows about the board (#1403). */
export interface BoardSummary {
  name: string
  simulated: boolean
  /** The board LED right now; null when nothing is driving it. */
  ledOn: boolean | null
}

/**
 * MINI BOARD VIEW (#168) — a compact node-graph board atop the instruments panel.
 *
 * Shows ONLY the microcontroller + the pads the active file's code uses (no pin
 * table / node cards / toolbar — that's the full Board Viewer, one click away via
 * the expand button). Auto-swaps the board type when the REPL banner names a known
 * board. Self-contained (no BoardGraph import) so it doesn't pull the board-window
 * subsystem into the main-window bundle.
 */
export function MiniBoardView({
  source,
  isPython,
  onPopOut,
  onSummary,
  fitBoth = false,
  lead
}: {
  source: string
  isPython: boolean
  /** Fit the whole board in a large viewer (#1404): at 1× it fits the width AND
   *  the height, and a run doesn't zoom in on the LED (it is already big). */
  fitBoth?: boolean
  /** Shown first in the head row: the big viewer puts its Board / 3D toggle here. */
  lead?: ReactNode
  /** Reports the board's name, whether it is simulated and its live LED, for
   *  the floating board's chip (#1403), which shows them without the board. */
  onSummary?: (summary: BoardSummary) => void
  /** When set, the pop-out button switches to the Electronics workspace instead of
   *  opening the standalone Board View window (used inside the MiniViewer). */
  onPopOut?: () => void
}): JSX.Element {
  const consoleStore = useConsole()
  // Connected to the built-in simulator rather than real hardware (#135)? Surface
  // it here so the board's pins/values are clearly understood as simulated.
  const deviceStatus = useDeviceStatus()
  const simulated = deviceStatus.state === 'connected' && isVirtualPort(deviceStatus.path)
  // Boards from the installed parts libraries (microcontroller parts), built-ins
  // as a fallback — the same source the full Board Viewer uses (#52).
  const boards = useBoards()
  // The open project folder — so this view reads/writes the SAME board authority
  // (`robot.yml`'s `board`) that the full Board View uses (#…), keeping the mini
  // board, the Board View and the Code workspace all on one board.
  const { currentFolder } = useWorkspace()
  const { requestBoardSwap } = useWorkspaceLayout()
  const [boardId, setBoardId] = useState<string>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) ?? DEFAULT_BOARD_ID
    } catch {
      return DEFAULT_BOARD_ID
    }
  })
  // Live refs so the once-registered listeners below read the latest values.
  const boardIdRef = useRef(boardId)
  boardIdRef.current = boardId
  // Whether the project's robot.yml pins a board — the authoritative choice. When
  // set, a REPL-detected board must NOT override it (the authored board wins).
  const robotBoardRef = useRef<string | null>(null)

  // Adopt a board inferred from REPL text, and PROPAGATE it (localStorage +
  // cross-view broadcast) so the Board View follows too. Guarded to KNOWN boards,
  // only on a real change, and NEVER over an authored `robot.yml` board.
  const adopt = useRef<(text: string) => void>(() => {})
  adopt.current = (text: string): void => {
    if (robotBoardRef.current) return // authored board wins over REPL detection
    const id = boardIdFromReplText(text, boards)
    if (id && id !== boardIdRef.current && boards.some((b) => b.id === id)) {
      setBoardId(id)
      try {
        window.localStorage.setItem(STORAGE_KEY, id)
      } catch {
        // ignore storage failures
      }
      window.api.board.selectBoard?.(id)
    }
  }

  // Adopt the project's authored board (robot.yml `board`) — the shared source of
  // truth — on mount and whenever robot.yml changes in any window. Keeps the mini
  // board in step with the Board View without waiting for a broadcast.
  useEffect(() => {
    let live = true
    const adoptFromRobot = async (): Promise<void> => {
      try {
        const def = await window.api.robot.load(currentFolder ?? undefined)
        const b = typeof def.board === 'string' && def.board ? def.board : null
        robotBoardRef.current = b
        if (live && b && b !== boardIdRef.current && boards.some((x) => x.id === b)) {
          setBoardId(b)
          try {
            window.localStorage.setItem(STORAGE_KEY, b)
          } catch {
            // ignore storage failures
          }
        }
      } catch {
        // no/unreadable robot.yml — leave the localStorage/broadcast choice as-is
      }
    }
    void adoptFromRobot()
    const off = window.api.robot.onChanged(() => void adoptFromRobot())
    return () => {
      live = false
      off()
    }
  }, [currentFolder, boards])

  // Follow the full Board Viewer: when the user picks a different board there, it
  // broadcasts the id (via main) so this mini view switches to the same board.
  // The same broadcast makes useBoards() re-read the library list, so a board that
  // was just created/duplicated (and so wasn't in `boards` yet) resolves on the
  // next render rather than falling back to the first board.
  useEffect(() => {
    const off = window.api.board.onSelectBoard((id) => {
      setBoardId(id)
      try {
        window.localStorage.setItem(STORAGE_KEY, id)
      } catch {
        // ignore storage failures
      }
    })
    return off
  }, [])

  // Seed from whatever the console already holds (the board may have connected
  // before this mounted), then watch new device output for a boot banner.
  useEffect(() => {
    adopt.current(consoleStore.getAll())
    const decoder = new TextDecoder()
    let tail = ''
    const unsub = window.api.device.onData((chunk) => {
      tail = (tail + decoder.decode(chunk, { stream: true })).slice(-8192)
      // The banner always contains "MicroPython"; skip the regex on ordinary output.
      if (/micropython/i.test(tail)) adopt.current(tail)
    })
    return unsub
  }, [consoleStore])

  // Resolve the board for `boardId`. If it isn't in the (initially built-ins-only)
  // list yet, prefer the module-cached def when it matches — so a remount shows the
  // right board immediately instead of flashing the default (#615). Only fall back
  // to a built-in when we have no better match at all.
  const found = boards.find((b) => b.id === boardId)
  const def = found ?? (cachedBoardDef?.id === boardId ? cachedBoardDef : undefined) ?? boards[0] ?? BUILTIN_BOARDS[0]
  if (found) cachedBoardDef = found

  // User picked a microcontroller from the header dropdown: adopt it, persist it,
  // broadcast (via main) so the full Board Viewer + other consumers follow, AND —
  // when a project is open — write it into robot.yml (the shared authority) so the
  // pick sticks for the wiring and can't be reverted by the robot.board adoption.
  const selectBoard = (id: string): void => {
    if (id === boardId) return
    void (async () => {
      // Load the wiring so we can re-map it onto the new board — and decide whether
      // the swap is clean (no project ⇒ nothing to re-map).
      let robotDef: RobotDefinition | null = null
      if (currentFolder) {
        try {
          robotDef = await window.api.robot.load(currentFolder)
        } catch {
          robotDef = null
        }
      }
      const oldBoard = boards.find((b) => b.id === (robotDef?.board ?? boardId)) ?? null
      const newBoard = boards.find((b) => b.id === id) ?? null
      const conns = robotDef?.connections ?? []
      const remap =
        robotDef && oldBoard && newBoard && conns.length > 0
          ? remapConnectionsForBoard(conns, oldBoard, newBoard)
          : null

      // Hand the swap to the Electronics view (for its confirm dialog) when wires
      // would be dropped — OR when there ARE wires but we couldn't compute the remap
      // here (e.g. the old board isn't resolvable), so we never silently dangle them.
      if (conns.length > 0 && (!remap || remap.removed.length > 0)) {
        requestBoardSwap(id)
        return
      }

      // A clean swap (or nothing to re-map): adopt it here and stay in the mini view.
      setBoardId(id)
      try {
        window.localStorage.setItem(STORAGE_KEY, id)
      } catch {
        // ignore storage failures
      }
      window.api.board.selectBoard?.(id)
      if (robotDef && currentFolder) {
        robotBoardRef.current = id
        const next = remap
          ? { ...withBoardId(robotDef, id), connections: remap.connections }
          : withBoardId(robotDef, id)
        if (robotDef.board !== id || remap) {
          try {
            await window.api.robot.save(currentFolder, next)
          } catch {
            // best-effort — the broadcast/localStorage still keep the views in sync
          }
        }
      }
    })()
  }

  // The installed libraries, so we can resolve the board's SOURCE part and draw it
  // with its REAL authored body (image + shapes + pins) — exactly like the Part
  // Editor / full Board Viewer — instead of the stylised PCB. Reloads on a board
  // broadcast (a freshly-created board may not be loaded yet).
  const [libraries, setLibraries] = useState<Parameters<typeof boardPartFor>[0]>([])
  useEffect(() => {
    let alive = true
    const load = (): void => {
      void window.api.parts
        .listLibraries()
        .then((libs) => {
          if (alive) setLibraries(libs)
        })
        .catch(() => undefined)
    }
    load()
    const off = window.api.board.onSelectBoard(() => load())
    return () => {
      alive = false
      off()
    }
  }, [])
  const boardPart = useMemo(() => boardPartFor(libraries, def.id), [libraries, def.id])

  // Size the board box. A part-backed board draws its REAL authored body (image +
  // pins) via PartBody with `preserveAspectRatio="none"`, so the box MUST take the
  // PART's real aspect — identical to the full Board Viewer (WiringCanvas). Using
  // the board-definition aspect here stretched the image + pins vertically whenever
  // the two aspects differed (visible as overlapping pins on image-backed boards).
  const box = useMemo(
    () =>
      boardPart
        ? partBodyBox(boardPart, { maxW: VW - 150, maxH: VH - 80, viewW: VW, viewH: VH })
        : boardBox(def.aspect, { cx: VW / 2, cy: VH / 2, maxW: VW - 150, maxH: VH - 80 }),
    [boardPart, def.aspect]
  )
  // When the source part placed its pins freely (real x/y on the pads), draw them
  // at those positions — same distribution as the full board view (shared
  // `authoredPads`) — instead of stacking them along their header's edge.
  const pads = useMemo<PadPoint[]>(() => authoredPads(def, box), [def, box])

  // Pads the parsed code resolves to, keyed by pad for an O(1) lookup while
  // drawing every pad (idle pads stay visible but dimmed).
  const { usedByKey, usedList, ledLit } = useMemo(() => {
    const conns = isPython ? parsePins(source) : []
    const map = new Map<string, UsedPad>()
    let led = false
    for (const conn of conns) {
      const color = PIN_TYPE_COLOR[conn.type]
      const tag = PIN_TYPE_TAG[conn.type]
      conn.pins.forEach((tok, i) => {
        const p = padForToken(tok, def, pads, box)
        if (p.edge === 'led') led = true
        const key = padKey(p)
        if (!map.has(key)) map.set(key, { p, color, variable: conn.variable, tag, role: conn.roles?.[i] })
      })
    }
    return { usedByKey: map, usedList: [...map.values()], ledLit: led }
  }, [source, isPython, def, pads, box])

  // Used pins → PartBody's pinVariables (keyed by pin flat-index == pad index), so
  // the authored body shows the code variable on the pins the program uses.
  const pinVars = useMemo(() => {
    const m = new Map<number, { variable: string; color: string }>()
    pads.forEach((p, i) => {
      const u = usedByKey.get(padKey(p))
      if (u?.variable) m.set(i, { variable: u.variable, color: u.color })
    })
    return m
  }, [pads, usedByKey])

  // The board's own LED, live (#1362): lit while the running program has it on,
  // and framed for the first part of the run so the blink is the first thing a
  // learner sees. Only the simulator reports pins, so a real board is unchanged.
  const live = useLivePins()
  // 0..1: on/off is full or nothing, a PWM duty dims it (the fade example).
  const ledLevel = useMemo(() => liveLedLevel(live.pins.values(), def, boardPart), [live.pins, def, boardPart])
  const ledOn = ledLevel === null ? null : ledLevel > 0
  const ledGlow = ledLevel === null ? 0 : ledGlowOpacity(ledLevel)
  const ledSpot = useMemo(() => boardLedSpot(def, boardPart, box), [def, boardPart, box])
  // Onboard RGB LEDs (XIAO RP2040, Tiny 2350) light in the colour the program mixes.
  const rgbLeds = useMemo(() => liveRgbLeds(live.pins.values(), boardPart, box), [live.pins, boardPart, box])
  // How many times the LED has changed this run, so the note can say "blinking".
  const ledFlips = useRef({ run: -1, last: null as boolean | null, count: 0 })
  if (ledFlips.current.run !== live.run) ledFlips.current = { run: live.run, last: null, count: 0 }
  if (ledOn !== null && ledOn !== ledFlips.current.last) {
    if (ledFlips.current.last !== null) ledFlips.current.count += 1
    ledFlips.current.last = ledOn
  }
  const ledBlinking = ledFlips.current.count >= 2
  // A PWM fade never switches the LED off, so it is "fading", not "blinking":
  // count the changes of a part-way brightness this run.
  const ledDims = useRef({ run: -1, last: null as number | null, count: 0 })
  if (ledDims.current.run !== live.run) ledDims.current = { run: live.run, last: null, count: 0 }
  if (ledLevel !== null && ledLevel !== ledDims.current.last) {
    if (ledDims.current.last !== null && ledLevel > 0 && ledLevel < 1) ledDims.current.count += 1
    ledDims.current.last = ledLevel
  }
  const ledFading = ledDims.current.count >= 3

  const summaryRef = useRef(onSummary)
  summaryRef.current = onSummary
  useEffect(() => {
    summaryRef.current?.({ name: def.name, simulated, ledOn })
  }, [def.name, simulated, ledOn])
  // The virtual board acts like the board shown here (#1396).
  useEffect(() => setActiveBoardName(def.name), [def.name])

  // Code ↔ board link: the pins whose variable the editor's mouse or cursor is on.
  const codeFocus = useCodeFocus()
  const focusedName = useMemo(
    () => pickFocusedName(codeFocus, (n) => usedList.some((u) => u.variable === n)),
    [codeFocus, usedList]
  )
  const focusedPins = useMemo(() => {
    const set = new Set<number>()
    if (!focusedName) return set
    pinVars.forEach((v, i) => {
      if (v.variable === focusedName) set.add(i)
    })
    return set
  }, [pinVars, focusedName])
  const anyFocused = !!focusedName && usedList.some((u) => u.variable === focusedName)

  // Bring the spotlighted pin into the mini board's viewport: the board is
  // usually zoomed past its own height, so the pin can be scrolled out of sight.
  // Only this scroller moves — `scrollIntoView` would scroll the page too.
  useEffect(() => {
    if (!anyFocused) return
    const scroller = scrollRef.current
    const el = scroller?.querySelector('.pcv__pin--focus')
    if (!scroller || !el) return
    const s = scroller.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const margin = 12
    let dy = 0
    if (r.top < s.top + margin) dy = r.top - s.top - margin
    else if (r.bottom > s.bottom - margin) dy = r.bottom - s.bottom + margin
    let dx = 0
    if (r.left < s.left + margin) dx = r.left - s.left - margin
    else if (r.right > s.right - margin) dx = r.right - s.right + margin
    if (dx || dy) scroller.scrollBy({ left: dx, top: dy, behavior: 'smooth' })
  }, [anyFocused, focusedName, focusedPins])

  // And back: clicking a used pin puts the editor's cursor on the line that
  // defines its variable (which in turn spotlights the pin).
  const revealVariable = useCallback(
    (variable: string) => {
      const editor = getActiveEditor()
      if (!editor || !variable) return
      const def = definitionOf(source, variable, Number.MAX_SAFE_INTEGER)
      if (!def) return
      editor.setPosition({ lineNumber: def.line, column: def.column })
      editor.revealLineInCenterIfOutsideViewport(def.line)
      editor.focus()
    },
    [source]
  )

  // Full pinout (#…): the mini board is normally a USED-pin summary, which isn't
  // enough to answer "am I on the right I²C pins?" without opening the Board
  // Viewer. Hovering the board reveals every pin's number, name, GP<n> and
  // capability badges; the toolbar toggle pins that on so it stays up while you
  // read it (and is remembered between sessions).
  const [pinoutPinned, setPinoutPinned] = useLocalStorage('snakie.miniboard.pinout', false)
  const [pinoutHover, setPinoutHover] = useState(false)
  const showPinout = pinoutPinned || pinoutHover

  // Touch has no hover: a finger fires pointerenter on press and pointerleave on
  // lift, so the labels would only flash. On touch, a TAP toggles them and a
  // press-and-hold shows them as soon as the hold registers (they stay until the
  // next tap). A drag that turns into a scroll/pan cancels, so panning a zoomed
  // board never toggles anything.
  const touchRef = useRef<{ x: number; y: number; held: boolean; timer: number } | null>(null)
  const endTouch = (): void => {
    if (touchRef.current) window.clearTimeout(touchRef.current.timer)
    touchRef.current = null
  }
  useEffect(() => endTouch, [])
  const onBoardPointerDown = (e: ReactPointerEvent): void => {
    if (e.pointerType !== 'touch') return
    endTouch()
    const t = { x: e.clientX, y: e.clientY, held: false, timer: 0 }
    t.timer = window.setTimeout(() => {
      t.held = true
      setPinoutHover(true)
    }, PINOUT_HOLD_MS)
    touchRef.current = t
  }
  const onBoardPointerMove = (e: ReactPointerEvent): void => {
    const t = touchRef.current
    if (e.pointerType !== 'touch' || !t) return
    if (!isTouchTap(e.clientX - t.x, e.clientY - t.y)) endTouch()
  }
  const onBoardPointerUp = (e: ReactPointerEvent): void => {
    const t = touchRef.current
    if (e.pointerType !== 'touch' || !t) return
    const tap = !t.held && isTouchTap(e.clientX - t.x, e.clientY - t.y)
    endTouch()
    if (tap) setPinoutHover((v) => !v)
  }

  // Frame whatever is actually drawn — measured from the live content's bounding
  // box (so the authored body's image/shapes + every boxed pin label is included
  // and nothing clips), then scaled to fill the dock (CSS). Falls back to the
  // board box before the first measure.
  const contentRef = useRef<SVGGElement>(null)
  const [frame, setFrame] = useState(() => ({ x: box.x, y: box.y, w: box.w, h: box.h }))
  useLayoutEffect(() => {
    const g = contentRef.current
    if (!g) return
    // Only the TOGGLE re-frames. A hover reveal keeps the current frame so the
    // board doesn't resize under the pointer every time you pass over it — the
    // labels may run past the frame for that moment, which is the trade. The SVG
    // is overflow:visible (see the CSS) so run-past labels still SHOW wherever
    // the panel has room (e.g. zoomed out), clipped only by the scroll wrap.
    // Skipping rather than measuring matters because any other dependency
    // changing mid-hover would otherwise lock in the (larger) labelled bounds and
    // keep them after the pointer leaves; ending the hover re-runs this and corrects.
    if (pinoutHover && !pinoutPinned) return
    try {
      const b = g.getBBox()
      if (b.width > 0 && b.height > 0) setFrame({ x: b.x, y: b.y, w: b.width, h: b.height })
    } catch {
      // getBBox can throw if the content isn't laid out yet — keep the fallback.
    }
    // `pinoutPinned` is a dependency because a pinned pinout draws well outside
    // the board outline — the frame has to grow to fit it or the labels clip.
  }, [boardPart, def, source, isPython, pinVars, box, pinoutPinned, pinoutHover])
  const M = 12
  const viewBox = {
    str: `${frame.x - M} ${frame.y - M} ${frame.w + M * 2} ${frame.h + M * 2}`,
    w: frame.w + M * 2,
    h: frame.h + M * 2
  }

  const led = ledPoint(box)
  const gradId = `mini-pcb-${def.id}`

  // Hover-revealed zoom + a measured width so the board fills the dock at 1× and
  // can be zoomed in and scrolled. Aspect is always preserved (no distortion):
  // the SVG is sized in px to the viewBox ratio, so it scales, never stretches.
  const scrollRef = useRef<HTMLDivElement>(null)
  const [wrapW, setWrapW] = useState(240)
  const [wrapH, setWrapH] = useState(0)
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (r && r.width > 0) setWrapW(r.width)
      if (r && r.height > 0) setWrapH(r.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // The zoom buttons set a TARGET; the board eases to it (grows / shrinks)
  // rather than jumping, and keeps whatever was in the middle of the view in the
  // middle while it does.
  const shownZoom = useAnimatedNumber(zoom, 220)
  const prevZoomRef = useRef(shownZoom)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const prev = prevZoomRef.current
    prevZoomRef.current = shownZoom
    if (!el || prev === shownZoom || prev <= 0) return
    const ratio = shownZoom / prev
    el.scrollLeft = (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2
    el.scrollTop = (el.scrollTop + el.clientHeight / 2) * ratio - el.clientHeight / 2
  }, [shownZoom])
  const aspect = viewBox.h / viewBox.w
  // A large viewer fits the whole board at 1× (a little margin for the labels).
  const baseW = fitBoth && wrapH > 0 ? Math.min(wrapW, (wrapH * 0.94) / aspect) : wrapW
  const svgW = Math.max(1, baseW * shownZoom)
  const svgH = Math.max(1, svgW * aspect)
  const setZoomClamped = (z: number): void => setZoom(Math.min(5, Math.max(0.5, z)))

  // Frame the LED (#1362). When a run first drives the LED, zoom in on it and
  // keep it centred; the view goes back to how it was as soon as the user moves
  // it (or the run ends), and that run is not framed again.
  const [spotlit, setSpotlit] = useState(false)
  const doneRun = useRef(-1)
  const before = useRef<{ zoom: number; left: number; top: number } | null>(null)
  const restoreScroll = useRef<{ left: number; top: number } | null>(null)
  const canFrame = !fitBoth && live.running && ledOn !== null && !!ledSpot
  useEffect(() => {
    if (!canFrame || spotlit || doneRun.current === live.run) return
    const el = scrollRef.current
    before.current = { zoom, left: el?.scrollLeft ?? 0, top: el?.scrollTop ?? 0 }
    if (zoom < LED_FRAME_ZOOM) setZoom(LED_FRAME_ZOOM)
    setSpotlit(true)
  }, [canFrame, spotlit, live.run, zoom])
  const endSpotlight = useCallback(
    (restore: boolean): void => {
      doneRun.current = live.run
      setSpotlit(false)
      const prev = before.current
      before.current = null
      if (restore && prev) {
        restoreScroll.current = { left: prev.left, top: prev.top }
        setZoom(prev.zoom)
      }
    },
    [live.run]
  )
  // The run ended (Stop, or the board went away): back to the normal view.
  useEffect(() => {
    if (spotlit && !live.running) endSpotlight(true)
  }, [spotlit, live.running, endSpotlight])
  // While framed, keep the LED in the middle as the zoom eases in.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (spotlit && ledSpot) {
      const to = scrollToCentre(
        ledSpot,
        { x: frame.x - M, y: frame.y - M, w: viewBox.w, h: viewBox.h },
        { w: svgW, h: svgH },
        { w: el.clientWidth, h: el.clientHeight }
      )
      el.scrollLeft = to.left
      el.scrollTop = to.top
      return
    }
    // Unframed: once the zoom has eased back, put the scroll back too.
    const back = restoreScroll.current
    if (back && Math.abs(shownZoom - zoom) < 1e-3) {
      el.scrollLeft = back.left
      el.scrollTop = back.top
      restoreScroll.current = null
    }
  }, [spotlit, ledSpot, frame, viewBox.w, viewBox.h, svgW, svgH, shownZoom, zoom])
  /** The user took hold of the view: stop framing the LED. */
  const userMoved = (): void => {
    if (spotlit) endSpotlight(true)
  }

  // Resizable split between the mini board and the instrument deck below it. The
  // handle drags the board viewport's height; kept in component state only (never
  // persisted) so every launch opens at DEFAULT_MINI_SCROLL_H — the current size.
  const [scrollH, setScrollH] = useState(DEFAULT_MINI_SCROLL_H)
  const resizeRef = useRef<{ startY: number; startH: number } | null>(null)
  const onResizeDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    resizeRef.current = { startY: e.clientY, startH: scrollH }
  }
  const onResizeMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = resizeRef.current
    if (!drag) return
    const next = drag.startH + (e.clientY - drag.startY)
    setScrollH(Math.min(MAX_MINI_SCROLL_H, Math.max(MIN_MINI_SCROLL_H, next)))
  }
  const onResizeUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    resizeRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }
  const resetSize = (): void => setScrollH(DEFAULT_MINI_SCROLL_H)

  return (
    <section className="mini-board" aria-label="Board pins in use">
      <div className="mini-board__head">
        {lead}
        {/* Pick the microcontroller right where its name shows. Broadcasts the
            choice (via main) so the full Board Viewer follows, and persists it. */}
        <select
          className="mini-board__name mini-board__board-select"
          value={def.id}
          onChange={(e) => selectBoard(e.target.value)}
          title={`${def.name} · ${def.mcu} — change the microcontroller`}
          aria-label="Select microcontroller"
        >
          {sortByName(boards, (b) => b.name).map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        {simulated && <VirtualBadge small />}
        {/* The full board lives in the Electronics workspace. Without an
            `onPopOut` (the plain instrument-dock mount) this used to open the
            deprecated pop-out window; it now asks the main window to switch, the
            same thing the MiniViewer's own handler does (#775). */}
        <button
          type="button"
          className="mini-board__open"
          title="Open the Electronics workspace"
          aria-label="Open the Electronics workspace"
          onClick={() => (onPopOut ? onPopOut() : window.api.workspace.show('board'))}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M14 4h6v6M20 4l-8 8M10 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {/* The board viewport and the controls that sit over it, in ONE box (#774).
          The zoom bar is positioned against THIS, not against the whole section,
          so it can never render outside the element whose hover reveals it — the
          failure mode that made the buttons respond only along their top edge. */}
      <div className="mini-board__stage">
      <div
        className="mini-board__scroll"
        ref={scrollRef}
        style={{ height: scrollH }}
        onPointerEnter={(e) => e.pointerType !== 'touch' && setPinoutHover(true)}
        onPointerLeave={(e) => e.pointerType !== 'touch' && setPinoutHover(false)}
        onPointerDown={(e) => {
          userMoved()
          onBoardPointerDown(e)
        }}
        onWheel={userMoved}
        onPointerMove={onBoardPointerMove}
        onPointerUp={onBoardPointerUp}
        onPointerCancel={endTouch}
        onContextMenu={(e) => e.preventDefault()}
      >
      <svg
        className="mini-board__svg"
        viewBox={viewBox.str}
        width={svgW}
        height={svgH}
        role="img"
        aria-label={`${def.name} with ${usedList.length} pins in use`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={def.pcbColor || '#1f7a44'} />
            <stop offset="1" stopColor="#13592f" />
          </linearGradient>
        </defs>

        <g ref={contentRef}>
          {boardPart ? (
            /* Part-backed board → draw its REAL authored body (image + shapes +
               pins), identical to the Part Editor / full Board Viewer. Box ONLY the
               pins the code USES (pinVars keys) so a dense board's number boxes don't
               overlap — the mini board is a used-pin summary. */
            <PartBody
              part={boardPart}
              box={box}
              boxedPins={showPinout ? true : new Set(pinVars.keys())}
              pinVariables={pinVars}
              focusedPins={focusedPins}
              onPinClick={isPython ? (i) => revealVariable(pinVars.get(i)?.variable ?? '') : undefined}
              capsPins={showPinout ? 'all' : undefined}
            />
          ) : (
            /* Built-in board (no source part) → the stylised PCB fallback. */
            <>
              <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="14" fill={`url(#${gradId})`} stroke="#0c3a23" strokeWidth="1.5" />
              <rect
                x={box.x + 8}
                y={box.y + 8}
                width={box.w - 16}
                height={box.h - 16}
                rx="10"
                fill="none"
                stroke="rgba(255,255,255,.28)"
                strokeWidth="1"
                strokeDasharray="2 5"
              />
              <rect x={box.x + box.w / 2 - 34} y={box.y + box.h / 2 - 22} width="68" height="44" rx="5" fill="#15171b" stroke="#2a2d33" strokeWidth="1" />
              <text x={box.x + box.w / 2} y={box.y + box.h / 2 + 4} textAnchor="middle" className="mini-board__mcu">
                {def.mcu}
              </text>
              {(ledLit || ledOn !== null) && (
                <circle
                  cx={led.x}
                  cy={led.y}
                  r="5"
                  fill="#46e06a"
                  opacity={ledOn === null ? 1 : 0.25 + 0.75 * ledGlow}
                  stroke="rgba(0,0,0,.5)"
                  strokeWidth="1"
                />
              )}
              {pads.map((p, i) => {
                const u = usedByKey.get(padKey(p))
                if (!u) {
                  return <circle key={`p${i}`} cx={p.x} cy={p.y} r={2.6} className="mini-board__hole" />
                }
                return (
                  <PinAnnotation
                    key={`p${i}`}
                    u={u}
                    focus={anyFocused ? (u.variable === focusedName ? 'on' : 'off') : undefined}
                    onClick={u.variable ? () => revealVariable(u.variable) : undefined}
                  />
                )
              })}
            </>
          )}
        </g>
        {/* The live LED (#1362), over the board and outside the measured
            content so lighting it never re-frames the view. */}
        {ledSpot && ledOn !== null && (
          <g
            className={`mini-board__led${ledOn ? ' is-on' : ''}${spotlit ? ' is-framed' : ''}`}
            aria-hidden="true"
            style={{ pointerEvents: 'none' }}
          >
            {/* The dark LED underneath shows through a dimmed (PWM) glow. */}
            {ledSpot.drawn && (ledLevel ?? 0) < 1 && (
              <circle cx={ledSpot.x} cy={ledSpot.y} r={5.5} className="mini-board__led-off" />
            )}
            {ledOn && (
              <g opacity={ledGlow} data-level={ledLevel?.toFixed(3)}>
                <circle cx={ledSpot.x} cy={ledSpot.y} r={14} className="mini-board__led-halo" />
                <circle cx={ledSpot.x} cy={ledSpot.y} r={7} className="mini-board__led-glow" />
                <circle cx={ledSpot.x} cy={ledSpot.y} r={3} className="mini-board__led-core" />
              </g>
            )}
            {spotlit && <circle cx={ledSpot.x} cy={ledSpot.y} r={18} className="mini-board__led-ring" />}
          </g>
        )}
        {rgbLeds.map((l, i) => (
          <g
            key={`rgb-${i}`}
            className="mini-board__led mini-board__led--rgb"
            aria-hidden="true"
            style={{ pointerEvents: 'none' }}
            opacity={ledGlowOpacity(l.level)}
            data-rgb={`${l.r.toFixed(2)},${l.g.toFixed(2)},${l.b.toFixed(2)}`}
          >
            <circle cx={l.x} cy={l.y} r={14} className="mini-board__led-halo" style={{ fill: l.color }} />
            <circle cx={l.x} cy={l.y} r={7} className="mini-board__led-glow" style={{ fill: l.color }} />
            <circle cx={l.x} cy={l.y} r={3} className="mini-board__led-core" />
          </g>
        ))}
      </svg>
      </div>
      {spotlit && (
        <p className="mini-board__led-note" role="status">
          <span
            className={`mini-board__led-dot${ledOn ? ' is-on' : ''}`}
            style={ledOn && ledGlow < 1 ? { opacity: 0.35 + 0.65 * ledGlow } : undefined}
            aria-hidden="true"
          />
          {ledFading
            ? 'Look, the LED is fading'
            : ledBlinking
              ? 'Look, the LED is blinking'
              : ledOn
                ? 'The LED is on'
                : 'The LED is off'}
        </p>
      )}
      {/* Zoom controls — FADED until the user hovers the mini board (keeps it
          clean), but always hit-testable: gating `pointer-events` on a hover made
          the hit area depend on the reveal, and a control you can only click
          while something else is hovered is fragile by construction (#774). */}
      <div className="mini-board__zoom" aria-label="Zoom and pinout controls">
        {/* Keep the full pinout up. Hovering the board shows it anyway; this pins
            it so it stays while you read off which pins your I²C is on. */}
        <button
          type="button"
          className={`mini-board__zoom-btn${pinoutPinned ? ' is-on' : ''}`}
          title={pinoutPinned ? 'Hide pin labels' : 'Keep pin labels shown (they also appear on hover)'}
          aria-label="Show pin labels"
          aria-pressed={pinoutPinned}
          onClick={() => setPinoutPinned(!pinoutPinned)}
        >
          <svg viewBox="0 0 14 14" width="11" height="11" aria-hidden="true" focusable="false">
            <path d="M4.3 2.2v9.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" fill="none" />
            <path
              d="M4.3 4.2h6.2M4.3 7h6.2M4.3 9.8h6.2"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        </button>
        <button
          type="button"
          className="mini-board__zoom-btn"
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => {
            if (spotlit) endSpotlight(false)
            setZoomClamped(zoom / 1.25)
          }}
        >
          −
        </button>
        <button
          type="button"
          className="mini-board__zoom-btn"
          title="Fit width"
          aria-label="Fit width"
          onClick={() => {
            if (spotlit) endSpotlight(false)
            setZoom(1)
          }}
        >
          ⤢
        </button>
        <button
          type="button"
          className="mini-board__zoom-btn"
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => {
            if (spotlit) endSpotlight(false)
            setZoomClamped(zoom * 1.25)
          }}
        >
          +
        </button>
      </div>
      </div>
      {usedList.length === 0 && (
        <p className="mini-board__hint">{isPython ? 'No pins used in this file yet.' : 'Open a MicroPython (.py) file to see its pins.'}</p>
      )}
      {/* Drag the split between the board and the instrument deck. Double-click to
          reset to the default size. Per-session only (never persisted). */}
      <div
        className="mini-board__resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the board view — drag, or double-click to reset"
        title="Drag to resize · double-click to reset"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        onDoubleClick={resetSize}
      >
        <span className="mini-board__resize-grip" aria-hidden="true" />
      </div>
    </section>
  )
}
