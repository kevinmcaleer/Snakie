/**
 * ABOUT THE BOARD ITSELF: the Board tab of About this board and firmware.
 * =============================================================================
 *
 * The firmware report says what the connected board runs; the board index says
 * what that board IS (photo, maker, memory, features). This joins the two.
 *
 * The join goes by what the FIRMWARE calls itself, because that is all a board
 * can say. Two consequences the view has to be honest about:
 *
 * - A GENERIC build (`ESP32_GENERIC_S3`) is made for any board with that chip,
 *   so it identifies the chip and not the board. {@link BoardMatch.generic}
 *   keeps the generic dev kit's photo and maker from being shown as theirs.
 * - Matching is exact, never fuzzy: the wrong board's details look just as
 *   convincing as the right one's (see `board-part-link.ts`).
 *
 * Pure, so it is all tested in node.
 */
import type { BoardSize, IndexedBoard } from './board-index'
import { boardName, chipName, formatBytes, type FirmwareReport } from './firmware-report'

export interface BoardMatch {
  board: IndexedBoard
  /** The build fits any board with this chip, so only the chip is known. */
  generic: boolean
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** The one board with this full name, or null when none or several have it. */
export function boardByName(name: string | null | undefined, boards: readonly IndexedBoard[]): IndexedBoard | null {
  const want = norm(name ?? '')
  if (!want) return null
  const full = boards.filter((b) => norm(`${b.vendor} ${b.product}`) === want)
  const hits = full.length > 0 ? full : boards.filter((b) => norm(b.product) === want)
  return hits.length === 1 ? hits[0] : null
}

/** Which indexed board this firmware was built for, or null when unknown. */
export function matchBoard(r: FirmwareReport, boards: readonly IndexedBoard[]): BoardMatch | null {
  // `RPI_PICO2_W-RISCV` is the RISCV variant of `RPI_PICO2_W`.
  const id = (r.build ?? '').split('-')[0]
  // Firmware from before `sys.implementation._build` only has its name to go by.
  const board = id ? boards.find((b) => b.id === id) : boardByName(boardName(r), boards)
  return board ? { board, generic: /(^|_)GENERIC(_|$)/.test(board.id) } : null
}

export interface BoardRow {
  label: string
  value: string
}

/** `160 MHz`, `133 MHz`, `12.5 MHz`. */
export function formatFrequency(hz: number): string {
  return `${Number((hz / 1e6).toFixed(1))} MHz`
}

/**
 * The Hardware rows, and where the published figures among them came from.
 * What the board itself reported wins over the catalogue. `report` is null for
 * the virtual board, which has no hardware to read.
 */
export function boardHardware(
  report: FirmwareReport | null,
  board: IndexedBoard | null
): { rows: BoardRow[]; sources: string[] } {
  const rows: BoardRow[] = []
  const sources = new Set<string>()
  const published = (label: string, size: BoardSize | null | undefined): void => {
    if (!size) return
    rows.push({ label, value: formatBytes(size.bytes).replace('.0 ', ' ') })
    sources.add(size.source)
  }
  const chip = (report && chipName(report)) || board?.mcu.toUpperCase()
  if (chip) rows.push({ label: 'Chip', value: chip })
  if (report?.cpuHz) rows.push({ label: 'Running at', value: formatFrequency(report.cpuHz) })
  if (report?.flashSize) {
    rows.push({ label: 'Flash', value: formatBytes(report.flashSize).replace('.0 ', ' ') })
  } else {
    published('Flash', board?.flash)
  }
  published('Extra flash', board?.externalFlash)
  published('RAM', board?.ram)
  published('Extra RAM', board?.psram)
  if (report?.uniqueId) rows.push({ label: 'Unique ID', value: report.uniqueId })
  return { rows, sources: [...sources] }
}

const FEATURE_WORDS: Record<string, string> = {
  BLE: 'Bluetooth LE',
  WiFi: 'Wi-Fi',
  SDCard: 'SD card slot',
  microSD: 'microSD slot',
  'JST-SH': 'JST-SH connector',
  'JST-PH': 'JST-PH connector',
  'Battery Charging': 'Battery charging',
  'Dual-core': 'Two cores',
  'Secure Element': 'Secure element',
  'Environment Sensor': 'Environment sensor',
  'Audio Codec': 'Audio codec',
  IMU: 'Motion sensor (IMU)'
}

/**
 * What the board carries, in plain words. Memory is left to the Hardware rows,
 * except where the index knows a board has extra memory but not how much, and
 * for a generic build, where that is true of only some of the boards it fits.
 */
export function boardFeatures({ board, generic }: BoardMatch): string[] {
  const out: string[] = []
  for (const f of board.features) {
    if (f === 'External Flash') continue
    if (f === 'External RAM') {
      if (!board.psram && !generic) out.push('Extra RAM')
      continue
    }
    // "USB" beside "USB-C" says the same thing twice.
    if (f === 'USB' && board.features.includes('USB-C')) continue
    out.push(FEATURE_WORDS[f] ?? f)
  }
  return out.sort((a, b) => a.localeCompare(b))
}
