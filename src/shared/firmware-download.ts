/**
 * Getting a firmware file into the WEB app without a trip to Downloads.
 * =============================================================================
 *
 * The desktop app downloads builds in the main process, where CORS does not
 * apply. A browser tab cannot: micropython.org serves its `.uf2`/`.bin` files
 * without an `Access-Control-Allow-Origin` header, so `fetch()` from
 * app.snakie.org fails (checked 2026-12-09). The web flasher therefore asked
 * for a file, which meant leaving Snakie, finding the right build among
 * hundreds, and coming back.
 *
 * Two routes, tried in order:
 *   1. the file itself, in case the host ever does send CORS headers;
 *   2. Snakie's small firmware relay (`workers/firmware-proxy`), which fetches
 *      only from the official firmware folders and adds the header.
 * When both fail the dialog falls back to a direct download link plus Browse,
 * so there is always a next step.
 *
 * Also here: matching what About this firmware learned about the board to a
 * flasher board profile, so "Flash new firmware" opens on the right board.
 */
import { BOARD_PROFILES, type BoardProfile } from './board-profiles'

/** Snakie's firmware relay (Cloudflare Worker, `workers/firmware-proxy`). */
export const FIRMWARE_PROXY = 'https://snakie-firmware.kevinmcaleer.workers.dev'

/** The only places the relay will fetch from, and so the only URLs worth
 *  sending it. Anything else goes direct or not at all. */
const OFFICIAL_FIRMWARE = [
  /^https:\/\/micropython\.org\/resources\/firmware\/[A-Za-z0-9._-]+\.(uf2|bin|hex|zip|dfu)$/,
  /^https:\/\/downloads\.circuitpython\.org\/bin\/[A-Za-z0-9._/-]+\.(uf2|bin|hex|zip)$/
]

/** Whether the relay will fetch this URL. */
export function isOfficialFirmwareUrl(url: string): boolean {
  return OFFICIAL_FIRMWARE.some((re) => re.test(url)) && !url.includes('..')
}

/** The relay's address for an official firmware URL, or null for any other. */
export function proxiedFirmwareUrl(url: string, proxy = FIRMWARE_PROXY): string | null {
  return isOfficialFirmwareUrl(url) ? `${proxy}/firmware?url=${encodeURIComponent(url)}` : null
}

/** `RPI_PICO-20260824-v1.29.0.uf2` from its URL — the name the save picker suggests. */
export function firmwareFileName(url: string): string {
  const last = url.split(/[?#]/)[0].split('/').pop() ?? ''
  return last || 'firmware.uf2'
}

/** What About this firmware read from the board, as far as naming it goes. */
export interface FlashBoardHint {
  /** `os.uname().machine`, e.g. `Raspberry Pi Pico with RP2040`. */
  machine?: string
  /** `sys.implementation._build`, e.g. `RPI_PICO_W` (absent before 1.22). */
  build?: string
}

/**
 * The flasher profile for a board the firmware described, or undefined.
 *
 * The BUILD name is exact where the board has one (1.22 and later). Older
 * firmware only gives the `machine` string, so that is matched on the board
 * name before " with ": the LONGEST profile label it equals wins, so a
 * "Raspberry Pi Pico W" is never taken for a plain Pico. Only an exact name
 * counts: a guess would pre-select another board's build.
 */
export function profileForHint(
  hint: FlashBoardHint | undefined,
  profiles: readonly BoardProfile[] = BOARD_PROFILES
): BoardProfile | undefined {
  if (!hint) return undefined
  const name = (hint.machine ?? '').replace(/\s+with\s+.*$/i, '').trim().toLowerCase()
  const byName = name ? profiles.find((p) => p.label.toLowerCase() === name) : undefined
  // `_build` carries the variant after a dash (`RPI_PICO2-RISCV`): the board is
  // the part before it.
  const build = (hint.build ?? '').trim().toUpperCase().replace(/-.*$/, '')
  if (build) {
    // Several profiles can share one build (a Cytron Maker Pi RP2040 runs the
    // Pico's), so the name breaks the tie when it agrees; otherwise the first,
    // which is the board the build is named after.
    const byBuild = profiles.filter((p) => p.micropythonBoard === build)
    if (byBuild.length > 0) return byBuild.find((p) => p === byName) ?? byBuild[0]
  }
  return byName
}
