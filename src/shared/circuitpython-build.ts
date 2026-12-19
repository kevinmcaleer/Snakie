/**
 * The newest CircuitPython build for one board, for the WEB flasher.
 * =============================================================================
 *
 * The desktop flasher reads Thonny's CircuitPython catalogs in the main process
 * and matches the board there. The web app has no main process, but it can read
 * the same files itself: raw.githubusercontent.com answers with
 * `Access-Control-Allow-Origin: *` and is already in the web CSP (checked
 * 2026-12-19). So a Board Finder pick of "Flash CircuitPython" can fetch the
 * board's own build in the browser, the same way a MicroPython pick does.
 *
 * Pure and DOM-free: the fetching lives in `lib/webFirmware/`.
 */
import { boardIdFromDownloadUrl, isStableRelease, sameBoardId } from './firmware-runtime'
import { isNewerVersion } from './version-compare'

/** Thonny's CircuitPython catalogs a browser can flash from: UF2 drive copy
 *  first (no offset to get wrong), then esptool `.bin` builds. */
export const CIRCUITPYTHON_WEB_CATALOGS: readonly string[] = [
  'https://raw.githubusercontent.com/thonny/thonny/master/data/circuitpython-variants-uf2.json',
  'https://raw.githubusercontent.com/thonny/thonny/master/data/circuitpython-variants-esptool.json'
]

export interface CircuitPythonBuild {
  url: string
  version: string
  /** e.g. `Raspberry Pi Pico 2`, from the catalog entry. */
  label: string
}

/**
 * The newest stable build published for `boardId`, or null.
 *
 * `catalogs` are the raw JSON arrays in preference order: a board found in an
 * earlier catalog wins, so a board published both as a `.uf2` and a `.bin`
 * flashes by drive copy. The board is matched by the id in its download URLs,
 * which is the id CircuitPython files its builds under.
 */
export function circuitPythonBuildFor(
  catalogs: readonly unknown[][],
  boardId: string
): CircuitPythonBuild | null {
  for (const entries of catalogs) {
    let best: CircuitPythonBuild | null = null
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue
      const e = entry as { vendor?: unknown; model?: unknown; downloads?: unknown }
      if (!Array.isArray(e.downloads)) continue
      for (const d of e.downloads as Array<{ url?: unknown; version?: unknown }>) {
        const url = typeof d?.url === 'string' ? d.url : ''
        const version = typeof d?.version === 'string' ? d.version : ''
        if (!url || !version || !isStableRelease(version)) continue
        if (!sameBoardId(boardIdFromDownloadUrl(url), boardId)) continue
        if (best && !isNewerVersion(version, best.version)) continue
        const label = [e.vendor, e.model].filter((s) => typeof s === 'string' && s).join(' ')
        best = { url, version, label: label || boardId }
      }
    }
    if (best) return best
  }
  return null
}
