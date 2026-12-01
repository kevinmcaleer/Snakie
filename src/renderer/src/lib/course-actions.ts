/**
 * Course builder helpers (#1421) that touch the browser: files in and out,
 * the QR code, and opening a course in the lessons panel.
 */
import qrcode from 'qrcode-generator'
import { krCourseZipUrl } from '../../../shared/kevsrobots-account'

/** Save bytes as a download (works in the web app and in Electron's renderer). */
export function downloadBytes(bytes: Uint8Array, filename: string, type = 'application/zip'): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/** Ask for one file. Resolves null when the picker is closed. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.style.display = 'none'
    input.addEventListener('change', () => {
      resolve(input.files?.[0] ?? null)
      input.remove()
    })
    input.addEventListener('cancel', () => {
      resolve(null)
      input.remove()
    })
    document.body.append(input)
    input.click()
  })
}

export async function fileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer())
}

/** A QR code for `text` as an SVG string (black on white, quiet zone included). */
export function qrSvg(text: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  const q = 4
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`
  const s = n + q * 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges" role="img" aria-label="QR code for ${text.replace(/[<>&"]/g, '')}"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`
}

/** The QR code as a PNG, for "Save QR code". */
export async function qrPng(text: string, px = 1024): Promise<Uint8Array> {
  const svg = qrSvg(text)
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = px
  const ctx = canvas.getContext('2d')
  if (!ctx) return new Uint8Array()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, 0, 0, px, px)
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
  return blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array()
}

/** Ask the shell to show the Learn panel (where courses and the builder live). */
export const OPEN_LEARN_EVENT = 'snakie:open-learn'
export function openLearnPanel(): void {
  window.dispatchEvent(new Event(OPEN_LEARN_EVENT))
}

/** The web app's address, for links pupils open. */
export const SNAKIE_WEB_URL = 'https://app.snakie.org/'

/** A class link that opens a course zip at a URL (GitHub or anywhere the app may fetch from). */
export function courseLinkForZip(zipUrl: string): string {
  // Only what would break the query is escaped, so the link stays readable.
  return `${SNAKIE_WEB_URL}?course=${zipUrl.trim().replace(/[%&#?+ ]/g, (c) => encodeURIComponent(c))}`
}

/** Turn a github.com "blob" link into the raw file link the app can fetch. */
export function rawGithubUrl(url: string): string {
  const m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.trim())
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url.trim()
}

/** Where a `?course=` value points, or null when it isn't one Snakie can open. */
export function courseZipSource(value: string | null): { url: string; id: string } | null {
  const v = (value ?? '').trim()
  if (!v) return null
  const kr = /^kr:([A-Za-z0-9_-]{3,32})$/.exec(v)
  if (kr) return { url: krCourseZipUrl(kr[1]), id: `kr-${kr[1]}` }
  const url = rawGithubUrl(v)
  if (/^https:\/\/(raw\.githubusercontent\.com|gist\.githubusercontent\.com|projects\.kevsrobots\.com)\//.test(url))
    return { url, id: `link-${url.replace(/[^a-z0-9]+/gi, '-').slice(-40)}` }
  return null
}

