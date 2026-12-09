/**
 * Guided firmware flashing for RP2 boards (Kev's picks, 2026-12-09: all A).
 * =============================================================================
 *
 * Five steps, one at a time: Get ready, Flashing mode, Choose drive, Flash,
 * Check. This file is the DOM-free half: which chip a board is, what its boot
 * drive is called, whether a picked drive really is that boot drive, and how to
 * ask a running board to restart into it. `GuidedFlash.tsx` is the UI.
 */
import type { BoardProfile } from './board-profiles'

export type Rp2Chip = 'rp2040' | 'rp2350'

export const GUIDED_STEPS = ['Get ready', 'Flashing mode', 'Choose drive', 'Flash', 'Check'] as const
export type GuidedStep = 0 | 1 | 2 | 3 | 4

/** The chip on an RP2 board profile. Both share `chipFamily: 'rp2'`, so the
 *  board's own name decides (Pico 2, RP2350 in the build name). */
export function rp2ChipFor(profile: Pick<BoardProfile, 'label' | 'micropythonBoard'> | undefined): Rp2Chip {
  const s = `${profile?.micropythonBoard ?? ''} ${profile?.label ?? ''}`
  return /rp2350|pico\s?2|PICO2/i.test(s) ? 'rp2350' : 'rp2040'
}

/** The name the boot drive shows up as. */
export function bootDriveName(chip: Rp2Chip): string {
  return chip === 'rp2350' ? 'RP2350' : 'RPI-RP2'
}

/**
 * Restart a running MicroPython board into its UF2 bootloader, so nobody has
 * to hold BOOTSEL while plugging it in. `machine.bootloader()` exists on the rp2
 * port; the board drops off USB straight away, so the caller must not wait for
 * an answer.
 */
export const BOOTLOADER_SNIPPET = 'import machine\nmachine.bootloader()\n'

export interface DriveCheck {
  ok: boolean
  /** What the drive says it is (`Board-ID`), when it says. */
  boardId?: string
  /** `Model` line, e.g. `Raspberry Pi RP2`. */
  model?: string
  /** Why it is not the right drive, in words for the dialog. */
  problem?: string
}

/**
 * Is this the boot drive we want? Reads the bootloader's own `INFO_UF2.TXT`.
 * `info` is null when the folder has no such file, i.e. it is not a UF2 drive
 * at all (a Downloads folder, a USB stick).
 */
export function checkBootDrive(folderName: string, info: string | null, chip: Rp2Chip): DriveCheck {
  const want = bootDriveName(chip)
  if (info === null) {
    return {
      ok: false,
      problem: `${folderName || 'That folder'} isn't the board's drive. Snakie didn't write anything.`
    }
  }
  const field = (k: string): string | undefined =>
    new RegExp(`^${k}:\\s*(.+)$`, 'mi').exec(info)?.[1]?.trim()
  const boardId = field('Board-ID')
  const model = field('Model')
  const is2350 = /RP2350/i.test(`${boardId ?? ''} ${model ?? ''}`)
  const is2040 = /RPI-RP2\b/i.test(boardId ?? '') || (/Raspberry Pi RP2\b/i.test(model ?? '') && !is2350)
  const found: Rp2Chip | null = is2350 ? 'rp2350' : is2040 ? 'rp2040' : null
  if (!found) {
    return {
      ok: false,
      boardId,
      model,
      problem: `${folderName} is a different board's drive (${boardId ?? model ?? 'unknown'}), not ${want}. Snakie didn't write anything.`
    }
  }
  if (found !== chip) {
    return {
      ok: false,
      boardId,
      model,
      problem: `That's an ${found === 'rp2350' ? 'RP2350' : 'RP2040'} board, but this firmware is for ${chip === 'rp2350' ? 'RP2350' : 'RP2040'}. Choose the right board, or pick its build in Change board or version.`
    }
  }
  return { ok: true, boardId, model }
}

/** Write `bytes` in pieces so the dialog can show real progress. */
export function chunks(total: number, size = 64 * 1024): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (let i = 0; i < total; i += size) out.push([i, Math.min(total, i + size)])
  return out
}
