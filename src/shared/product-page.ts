/**
 * Read a shop's product page into a starting point for a new part.
 * =============================================================================
 *
 * "Paste a product page" in the Part editor's start sheet fetches the page and
 * hands its HTML here. We take what nearly every shop publishes for link
 * previews (Open Graph / Twitter card tags, the page title, the meta
 * description) plus a guess at the maker, and, when the page lists them, the
 * pin names from a "Pinout" / "Pins" line. Everything is optional: a page that
 * gives us only a title still starts the part.
 *
 * Pure string work (no DOM) so the desktop main process and the web build use
 * the same parser, and it is unit tested directly.
 */

export interface ProductPageInfo {
  /** The product's name, with the shop's " | Shop name" suffix trimmed. */
  name?: string
  /** One or two sentences from the page's description. */
  description?: string
  /** The maker, when the page or its site name says. */
  manufacturer?: string
  /** An absolute URL of the main product photo. */
  imageUrl?: string
  /** Pin names, when the page prints a pin list (in order). */
  pinNames?: string[]
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function clean(s: string | undefined): string | undefined {
  if (!s) return undefined
  const t = decodeEntities(s).replace(/\s+/g, ' ').trim()
  return t || undefined
}

/** The content of the first `<meta>` whose property/name is one of `keys`. */
function meta(html: string, keys: string[]): string | undefined {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? []
  for (const key of keys) {
    for (const tag of tags) {
      const which = /\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
      if (!which || which.toLowerCase() !== key) continue
      const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag)
      const v = content?.[1] ?? content?.[2]
      if (v && v.trim()) return v
    }
  }
  return undefined
}

/** Drop a trailing " | Shop", " – Shop" or " - Shop" (only when the suffix is
 *  the site's name, or short enough to be one). */
function trimSiteSuffix(title: string, site?: string): string {
  const m = /^(.*\S)\s+[|–—-]\s+([^|–—-]{2,40})$/.exec(title)
  if (!m) return title
  const suffix = m[2].trim()
  if (site && suffix.toLowerCase() === site.toLowerCase()) return m[1]
  return suffix.split(/\s+/).length <= 3 ? m[1] : title
}

function absolute(url: string | undefined, base: string): string | undefined {
  if (!url) return undefined
  try {
    const u = new URL(decodeEntities(url.trim()), base)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}

/** Shops whose site name is also the maker of what they sell. */
const MAKER_SITES: Array<[RegExp, string]> = [
  [/adafruit/i, 'Adafruit'],
  [/pimoroni/i, 'Pimoroni'],
  [/sparkfun/i, 'SparkFun'],
  [/seeed/i, 'Seeed Studio'],
  [/raspberrypi|raspberry pi/i, 'Raspberry Pi'],
  [/waveshare/i, 'Waveshare'],
  [/dfrobot/i, 'DFRobot'],
  [/arduino/i, 'Arduino'],
  [/m5stack/i, 'M5Stack'],
  [/cytron/i, 'Cytron']
]

/**
 * Pin names from a line like "Pinout: VIN, GND, SCL, SDA" or "Pins - 3V3 / GND
 * / SDA / SCL". Only a list of 2 to 64 short, name-like entries counts, so an
 * ordinary sentence that happens to start with "Pins" is ignored.
 */
export function pinNamesFromText(text: string): string[] | undefined {
  const plain = decodeEntities(text.replace(/<[^>]+>/g, ' '))
  const re = /\b(?:pin\s*-?\s*out|pins|pin names|connections)\s*[:\-–]\s*([^\n.]{3,300})/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(plain))) {
    const items = m[1]
      .split(/\s*(?:,|\/|;|\||\band\b)\s*/i)
      .map((s) => s.trim())
      .filter(Boolean)
    const nameLike = items.every((s) => /^[A-Za-z0-9+\-_.]{1,10}$/.test(s))
    if (nameLike && items.length >= 2 && items.length <= 64) return items
  }
  return undefined
}

/** Parse a product page's HTML. `pageUrl` resolves relative image links. */
export function parseProductPage(html: string, pageUrl: string): ProductPageInfo {
  const site = clean(meta(html, ['og:site_name', 'application-name']))
  const rawTitle =
    clean(meta(html, ['og:title', 'twitter:title'])) ?? clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1])
  const name = rawTitle ? trimSiteSuffix(rawTitle, site) : undefined
  let description = clean(meta(html, ['og:description', 'description', 'twitter:description']))
  if (description && description.length > 240) {
    const cut = description.slice(0, 240)
    const stop = cut.lastIndexOf('. ')
    description = stop > 60 ? cut.slice(0, stop + 1) : `${cut.trimEnd()}…`
  }
  const imageUrl = absolute(
    meta(html, ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image']),
    pageUrl
  )
  const brand = clean(meta(html, ['product:brand', 'og:brand', 'brand']))
  let host = ''
  try {
    host = new URL(pageUrl).hostname
  } catch {
    host = ''
  }
  const manufacturer =
    brand ?? MAKER_SITES.find(([re]) => re.test(site ?? '') || re.test(host))?.[1] ?? undefined
  const body = /<body[\s\S]*$/i.exec(html)?.[0] ?? html
  const pinNames = pinNamesFromText(body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' '))
  const out: ProductPageInfo = {}
  if (name) out.name = name
  if (description) out.description = description
  if (manufacturer) out.manufacturer = manufacturer
  if (imageUrl) out.imageUrl = imageUrl
  if (pinNames) out.pinNames = pinNames
  return out
}

/** Is this something we should try to fetch? http(s) only, with a host. */
export function normaliseProductUrl(input: string): string | null {
  let t = (input ?? '').trim()
  if (!t) return null
  if (!/^[a-z]+:\/\//i.test(t)) t = `https://${t}`
  try {
    const u = new URL(t)
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname.includes('.')) return null
    return u.toString()
  } catch {
    return null
  }
}
