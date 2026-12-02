/**
 * Fetch a shop's product page (and its main photo) for the Part editor's
 * "Paste a product page" start. Transport-agnostic: the desktop passes
 * Electron's `net.fetch`, the web build the browser's `fetch`, so both share
 * the size limits, the parsing and the plain-words errors.
 */
import { normaliseProductUrl, parseProductPage, type ProductPageInfo } from './product-page'

export interface ProductPageResult {
  ok: boolean
  info?: ProductPageInfo
  /** The main photo as a data URL, when the page had one we could download. */
  imageData?: string
  /** Why it failed, in plain words. */
  error?: string
  /** True when the site refused to be read from here (CORS on the web). */
  blocked?: boolean
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

const MAX_HTML = 3 * 1024 * 1024
const MAX_IMAGE = 8 * 1024 * 1024

async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const len = Number(res.headers.get('content-length') ?? 0)
  if (len > max) return null
  const buf = new Uint8Array(await res.arrayBuffer())
  return buf.byteLength > max ? null : buf
}

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

export async function fetchProductPage(input: string, doFetch: Fetch): Promise<ProductPageResult> {
  const url = normaliseProductUrl(input)
  if (!url) return { ok: false, error: 'That doesn’t look like a web address. Copy it from the shop page’s address bar.' }
  let res: Response
  try {
    res = await doFetch(url, { headers: { Accept: 'text/html,application/xhtml+xml' }, redirect: 'follow' })
  } catch {
    return {
      ok: false,
      blocked: true,
      error: 'Snakie couldn’t read that page from here. The shop may block it, or you may be offline.'
    }
  }
  if (!res.ok) return { ok: false, error: `The shop answered ${res.status}, so Snakie couldn’t read the page.` }
  const bytes = await readCapped(res, MAX_HTML)
  if (!bytes) return { ok: false, error: 'That page is too big to read.' }
  const info = parseProductPage(new TextDecoder().decode(bytes), res.url || url)
  let imageData: string | undefined
  if (info.imageUrl) {
    try {
      const img = await doFetch(info.imageUrl, { headers: { Accept: 'image/*' } })
      const type = (img.headers.get('content-type') ?? '').split(';')[0].trim()
      if (img.ok && /^image\/(png|jpeg|webp|gif)$/.test(type)) {
        const raw = await readCapped(img, MAX_IMAGE)
        if (raw) imageData = `data:${type};base64,${toBase64(raw)}`
      }
    } catch {
      // The photo is a bonus: the name and pins still start the part.
    }
  }
  if (!info.name && !imageData && !info.pinNames)
    return { ok: false, error: 'Snakie read the page but found no product name or photo on it.' }
  return { ok: true, info, imageData }
}
