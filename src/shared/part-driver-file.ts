/**
 * Finding a part's driver file when the installed part folder doesn't have it.
 *
 * The Drivers chip copies a part's bundled driver (`servo.py` for the SG90) from
 * `<parts>/<library>/<part>/` onto the board. Desktop 0.94.0 shipped the Standard
 * library without its `.py` files (the installer's allow-list had no `*.py`), so
 * the file was never there and the chip showed a raw ENOENT path. The installer
 * is fixed, but an install seeded from that build keeps a folder without the
 * file, so main now looks further before giving up:
 *
 *   1. the part folder itself (the normal case);
 *   2. for a Standard part, Snakie's own bundled copy (or the catalogue's newer
 *      Verified copy), which a fixed build ships;
 *   3. for a Standard or Community part, the same file in the parts catalogue
 *      on GitHub, which is where those parts are published.
 *
 * A file found in 2 or 3 is also written back into the part folder, so the next
 * install (and the Part editor) find it. Only when all of them fail does the
 * card say so, in words, with a next step.
 *
 * Pure and DOM-free, so the order and the wording are tested.
 */
import { COMMUNITY_LIBRARY_ID, catalogueFileUrl } from './part-community'

/** The bundled Standard library's id (mirrors `STANDARD_LIBRARY_ID` in main). */
export const STANDARD_LIBRARY_ID = 'snakie-standard'

/** Where else to look for a missing driver file, in order. */
export interface DriverFileFallbacks {
  /** Look in Snakie's bundled Standard library (and the catalogue's newer copy). */
  bundled: boolean
  /** The parts catalogue URL to fetch, or null when the part isn't published there. */
  catalogueUrl: string | null
}

/** A bare file name inside a part folder (one folder deep at most), nothing else. */
const PLAIN_FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)?$/

/** The fallbacks for one driver file of one part. */
export function driverFileFallbacks(libraryId: string, partId: string, file: string): DriverFileFallbacks {
  const f = String(file ?? '').trim()
  const plain = PLAIN_FILE.test(f) && !f.includes('..')
  const bundled = libraryId === STANDARD_LIBRARY_ID && plain
  const published = libraryId === STANDARD_LIBRARY_ID || libraryId === COMMUNITY_LIBRARY_ID
  return {
    bundled,
    catalogueUrl: published && plain && partId ? catalogueFileUrl(partId, f) : null
  }
}

/** True for a "file isn't there" error from node's fs. */
export function isMissingFileError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * What the Drivers card says when the driver file can't be found anywhere. No
 * paths or error codes: what happened, then what to do next.
 */
export function missingDriverFileMessage(file: string, opts: { triedCatalogue: boolean }): string {
  const name = String(file ?? '').split('/').pop() || 'the driver file'
  return opts.triedCatalogue
    ? `Snakie's copy of this part is missing ${name}, and it couldn't download it from the parts catalogue. Check you're online, then press Retry install.`
    : `This part's folder doesn't have ${name}, so there's nothing to copy to the board. Press Show parts, open this part and add ${name} under Drivers, then press Retry install.`
}
