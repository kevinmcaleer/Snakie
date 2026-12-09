/**
 * Download an official firmware build into the web app (see
 * `shared/firmware-download.ts` for why this needs a relay).
 *
 * Tries the file itself first, then Snakie's relay. Throws when neither works,
 * and the dialog then offers a direct download link and Browse instead.
 */
import { proxiedFirmwareUrl } from '../../../../shared/firmware-download'

export async function fetchFirmwareBytes(
  url: string,
  fetcher: (url: string) => Promise<Response> = (u) => fetch(u)
): Promise<Uint8Array<ArrayBuffer>> {
  const routes = [url, proxiedFirmwareUrl(url)].filter((u): u is string => !!u)
  let last: unknown = null
  for (const route of routes) {
    try {
      const res = await fetcher(route)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length === 0) throw new Error('empty file')
      return bytes
    } catch (err) {
      last = err
    }
  }
  throw last instanceof Error ? last : new Error('Could not download the firmware')
}
