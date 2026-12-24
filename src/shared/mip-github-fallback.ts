/**
 * WHEN GITHUB STOPS SERVING SINGLE FILES — take the whole repo instead.
 * =============================================================================
 *
 * A `github:` package is downloaded one file at a time from
 * raw.githubusercontent.com, and that host limits how many files one network
 * may ask for: past the limit it answers HTTP 429 for a while. The Arduino
 * Modulino library is over 20 files, so a busy home or a classroom can run out
 * part way through, and every retry starts from the first file again.
 *
 * GitHub's archive host serves the same repo as ONE zip with no such limit (it
 * is how "Open from GitHub" works too, see `github-repo.ts`). So the first time
 * a file is refused, {@link withGithubArchive} downloads the repo's zip and
 * reads that file, and every later refused file of the repo, out of it.
 *
 * The desktop asks GitHub for the zip directly; a web page can't (no CORS
 * header), so it goes through Snakie's GitHub Worker. Only the zip's URL
 * differs, so it is a parameter.
 */
import { unzipSync } from 'fflate'
import { MAX_ZIP_BYTES } from './github-repo'
import { MipResolveError, type MipFetch } from './mip-resolve'

/** One file of a GitHub repo, as its raw URL names it. */
export interface RawGithubFile {
  owner: string
  repo: string
  ref: string
  path: string
}

/** Read `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>`; null for any other URL. */
export function parseRawGithubUrl(url: string): RawGithubFile | null {
  const m = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/([^?#]+)$/i.exec(url)
  if (!m) return null
  return { owner: m[1], repo: m[2], ref: m[3], path: m[4] }
}

/** Where to download a repo's zip from. */
export type ZipUrlFor = (owner: string, repo: string, ref: string) => string

async function downloadZip(url: string, timeoutMs: number): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (Number(res.headers.get('Content-Length') || 0) > MAX_ZIP_BYTES) throw new Error('too big')
  const zip = new Uint8Array(await res.arrayBuffer())
  if (zip.length > MAX_ZIP_BYTES) throw new Error('too big')
  return zip
}

/** One file's text out of a GitHub zip (whose entries sit under a `<repo>-<ref>/` folder). */
function textFromZip(zip: Uint8Array, path: string): string | null {
  const found = Object.values(
    unzipSync(zip, { filter: (f) => f.name.slice(f.name.indexOf('/') + 1) === path })
  )
  return found.length > 0 ? new TextDecoder().decode(found[0]) : null
}

/**
 * Wrap `base` so a GitHub file it finds `busy` is read from the repo's zip.
 *
 * Make one per install: a zip is kept for as long as the returned function is,
 * so 20 refused files cost one download. If the zip can't be had either, the
 * ORIGINAL failure is thrown, because that is the one worth explaining.
 */
export function withGithubArchive(
  base: MipFetch,
  zipUrlFor: ZipUrlFor,
  timeoutMs = 60_000
): MipFetch {
  const zips = new Map<string, Promise<Uint8Array>>()
  return async (url: string): Promise<string> => {
    const file = parseRawGithubUrl(url)
    if (!file) return base(url)
    const zipUrl = zipUrlFor(file.owner, file.repo, file.ref)
    const fromZip = async (): Promise<string | null> => {
      let zip = zips.get(zipUrl)
      if (!zip) {
        zip = downloadZip(zipUrl, timeoutMs)
        zips.set(zipUrl, zip)
      }
      try {
        return textFromZip(await zip, decodeURIComponent(file.path))
      } catch {
        return null
      }
    }
    // The zip is already here, so don't spend another refused request first.
    if (zips.has(zipUrl)) {
      const text = await fromZip()
      if (text !== null) return text
    }
    try {
      return await base(url)
    } catch (err) {
      if (!(err instanceof MipResolveError) || err.kind !== 'busy') throw err
      const text = await fromZip()
      if (text === null) throw err
      return text
    }
  }
}
