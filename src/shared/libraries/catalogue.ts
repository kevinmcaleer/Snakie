/**
 * THE LIBRARIES CATALOGUE: ONE RECORD FOR EVERY KIND OF LIBRARY (#1453, #1454)
 * =============================================================================
 *
 * Snakie used to have three words for one idea: "packages" (the mip/PyPI
 * installer), "modules" (the instrument drivers) and "drivers" (a part's files).
 * They are all libraries: code you put on the board so `import x` works. This
 * file merges every source into one {@link Library} record, so the catalogue,
 * the side panel, the console's error card and the editor's quick fix all
 * answer "what is x and how do I get it?" the same way.
 *
 * Sources, and what each one gives:
 *
 *  - **Snakie picks** (`packages/registry.ts`): hand-picked names and a plain
 *    description. Installed by name through the mip resolver.
 *  - **micropython-lib** (the mip index, `mip-index.ts`): name, version and
 *    description for every package micropython.org serves.
 *  - **Instrument drivers** (`modules-catalog.ts`): the driver behind each
 *    instrument, with its own tested install route.
 *  - **Part drivers** (a part's `library.module` + `drivers`): the files a part
 *    was drawn with, labelled with the part's name and picture.
 *
 * Two sources can name the same import (the SSD1306 OLED is an instrument
 * driver, a part driver and a micropython-lib package). They become ONE record,
 * keyed by the import name, carrying every label and exactly one install route:
 * a part's own files first, then the instrument's, then a pick, then the index.
 * One route per import name is what stops two catalogue entries silently
 * writing different files to the same name (#874).
 *
 * Board compatibility is not in any index (#1454). It is derived: most
 * libraries are plain Python and run anywhere; a few need Wi-Fi or Bluetooth,
 * kept in a small table here and matched against what the board says it is.
 *
 * Pure and DOM-free, so it is unit-tested in node.
 */
import { CURATED_PACKAGES } from '../packages/registry'
import { MODULES, type InstrumentId, type ModuleDef } from '../modules-catalog'
import type { MipIndexPackage } from './mip-index'

/** Where a library's record came from. Decides the source chip. */
export type LibraryOrigin = 'snakie' | 'micropython-lib' | 'instrument' | 'part' | 'pypi'

/** What a library does: the catalogue's shelves and the rail's facets. */
export type LibraryCategory =
  | 'displays'
  | 'sensors'
  | 'motors'
  | 'leds-sound'
  | 'networking'
  | 'files-data'
  | 'tools'

/** A board feature some libraries need. */
export type LibraryNeed = 'wifi' | 'bluetooth'

/** How a library is put on the board. Exactly one per library. */
export type LibraryInstall =
  /** A mip spec or index name, through the host-side resolver. */
  | { kind: 'package'; spec: string }
  /** An instrument driver from `modules-catalog`. */
  | { kind: 'module'; id: string }
  /** A part's own driver files. */
  | {
      kind: 'part'
      libraryId: string
      partId: string
      drivers: { source: string; target: string; label?: string }[]
    }

/** A part a library is the driver for. */
export interface LibraryPart {
  name: string
  libraryId: string
  partId: string
  /** The part's photo as a data URL, when it has one. */
  image?: string
}

export interface Library {
  /** The import name, lowercased: the key everything matches on. */
  id: string
  /** What the code writes after `import` (and what the card shows). */
  name: string
  /** A friendlier name when the source has one ("SSD1306 OLED"). */
  title?: string
  description: string
  /** Latest version the catalogue knows, when any source says. */
  version?: string
  origin: LibraryOrigin
  category: LibraryCategory
  needs: LibraryNeed[]
  /** Parts this library drives. */
  parts: LibraryPart[]
  /** The instrument this library powers, as a label ("Display instrument"). */
  instrument?: string
  install: LibraryInstall
  /** Shown on the Popular shelf. */
  popular?: boolean
  /** Computer-only import names this library stands in for on a board,
   *  lowercased ("scservo_sdk" for sts_servo). */
  replaces?: string[]
  /** One of Snakie's hand-picked libraries. */
  pick?: boolean
  docs?: string
}

/** The category labels, in shelf order. */
export const CATEGORY_LABELS: Record<LibraryCategory, string> = {
  displays: 'Displays',
  sensors: 'Sensors',
  motors: 'Motors and servos',
  'leds-sound': 'LEDs and sound',
  networking: 'Networking',
  'files-data': 'Files and data',
  tools: 'Maths and tools'
}

export const CATEGORY_ORDER: readonly LibraryCategory[] = [
  'displays',
  'sensors',
  'motors',
  'leds-sound',
  'networking',
  'files-data',
  'tools'
]

/** The source chip's words. */
export const ORIGIN_LABELS: Record<LibraryOrigin, string> = {
  snakie: 'Snakie pick',
  'micropython-lib': 'micropython-lib',
  instrument: 'Snakie driver',
  part: 'Part driver',
  pypi: 'PyPI'
}

/** Instrument labels for the chip ("Display instrument"). */
const INSTRUMENT_LABELS: Record<InstrumentId, string> = {
  'i2c-display': 'Display instrument',
  range: 'Range instrument',
  imu: 'IMU instrument',
  led: 'LED instrument',
  encoder: 'Encoder instrument',
  buzzer: 'Buzzer instrument',
  gamepad: 'Gamepad instrument',
  motor: 'Motor instrument'
}

const INSTRUMENT_CATEGORY: Record<InstrumentId, LibraryCategory> = {
  'i2c-display': 'displays',
  range: 'sensors',
  imu: 'sensors',
  led: 'leds-sound',
  encoder: 'sensors',
  buzzer: 'leds-sound',
  gamepad: 'networking',
  motor: 'motors'
}

/** The Popular shelf, in order. Names that are not in the catalogue are skipped. */
export const POPULAR: readonly string[] = [
  'requests',
  'umqtt.simple',
  'microdot',
  'aioble',
  'ssd1306',
  'logging',
  'datetime'
]

/**
 * Libraries that need a board feature. Matched on the import root, so
 * `umqtt.simple` and `umqtt.robust` share one entry. Everything not here is
 * taken to be plain Python that runs on any board.
 */
const NEEDS: Record<string, LibraryNeed[]> = {
  requests: ['wifi'],
  urequests: ['wifi'],
  umqtt: ['wifi'],
  aiohttp: ['wifi'],
  ntptime: ['wifi'],
  webrepl: ['wifi'],
  microdot: ['wifi'],
  mqtt_as: ['wifi'],
  aioble: ['bluetooth'],
  'aioble-core': ['bluetooth'],
  'aioble-central': ['bluetooth'],
  'aioble-peripheral': ['bluetooth'],
  'aioble-server': ['bluetooth'],
  'aioble-client': ['bluetooth'],
  'aioble-l2cap': ['bluetooth'],
  'aioble-security': ['bluetooth'],
  espnow: ['wifi']
}

/** Words that sort a library onto a shelf, checked in category order. */
const CATEGORY_WORDS: [LibraryCategory, RegExp][] = [
  [
    'displays',
    /\b(display|oled|lcd|tft|e-?paper|e-?ink|screen|ssd1306|sh1106|st77\d\d|ili9\d+|max7219|framebuf|segment)\b/i
  ],
  ['motors', /\b(motors?|servos?|stepper|pca9685|h-?bridge|tb6612|drv88\d\d|l298)\b/i],
  [
    'leds-sound',
    /\b(leds?|neopixels?|pixels?|ws2812|apa102|dotstar|buzzer|sound|audio|tone|music|rgb)\b/i
  ],
  [
    'sensors',
    /\b(sensors?|imu|acceleromet\w*|gyro\w*|magnetomet\w*|temperature|humidity|pressure|distance|range|ultrasonic|lidar|light|colou?r|lsm\w*|lis\w*|bm[ei]\d+|bmm\d+|hts\d+|lps\d+|dht\w*|ds18x20|onewire|vl53\w*|mpu\d+|bno\d+|hcsr04|encoder|adc)\b/i
  ],
  [
    'networking',
    /\b(http|https|mqtt|wi-?fi|network|bluetooth|ble|socket|web|websockets?|requests|ntp|ssl|tls|smtp|espnow|lora|usb|aiorepl|webrepl|server|client|url)\b/i
  ],
  [
    'files-data',
    /\b(json|csv|files?|sd ?card|sdcard|base64|binascii|hash\w*|hmac|datetime|time ?zones?|logging|zip|zlib|gzip|tar|cbor|msgpack|pickle|struct|uuid|string|text|copy|calendar|record|log)\b/i
  ]
]

/** The shelf a library goes on, from its name and description. */
export function categorize(name: string, description: string): LibraryCategory {
  const text = `${name.replace(/[._-]/g, ' ')} ${description}`
  for (const [cat, re] of CATEGORY_WORDS) if (re.test(text)) return cat
  return 'tools'
}

/** The board features a library needs. */
export function needsOf(name: string): LibraryNeed[] {
  const lower = name.toLowerCase()
  return NEEDS[lower] ?? NEEDS[lower.split('.')[0]] ?? []
}

/** A part as the catalogue needs it: its name, picture and driver. */
export interface CataloguePartInput {
  libraryId: string
  id: string
  name: string
  imageData?: string
  library?: { module?: string; url?: string; docs?: string; replaces?: string[] }
  /** Names its help page imports from the library (`Servo`). */
  members?: string[]
  drivers?: { source: string; target: string; label?: string }[]
  description?: string
  version?: string
}

export interface BuildCatalogueInput {
  /** micropython-lib, live or from the snapshot. */
  index?: readonly MipIndexPackage[]
  /** Instrument drivers for the board's dialect (default: all MicroPython ones). */
  modules?: readonly ModuleDef[]
  /** Every installed part that names a library. */
  parts?: readonly CataloguePartInput[]
}

/** Route preference: a part's files, then an instrument's, then a pick, then the index. */
const ROUTE_RANK: Record<LibraryInstall['kind'], number> = { part: 0, module: 1, package: 2 }

function moduleVersion(def: ModuleDef): string | undefined {
  return def.source.kind === 'bundled' ? def.source.version : undefined
}

/**
 * Merge every source into one list, one record per import name, sorted by name.
 * Later sources add labels (parts, instrument) to an existing record; the
 * install route is the best-ranked one seen.
 */
export function buildCatalogue(input: BuildCatalogueInput = {}): Library[] {
  const byId = new Map<string, Library>()

  const add = (lib: Library): void => {
    const have = byId.get(lib.id)
    if (!have) {
      byId.set(lib.id, lib)
      return
    }
    // Keep the richer description and the newest version we were told about.
    if (!have.description && lib.description) have.description = lib.description
    if (!have.version && lib.version) have.version = lib.version
    if (!have.title && lib.title) have.title = lib.title
    if (!have.instrument && lib.instrument) have.instrument = lib.instrument
    if (!have.docs && lib.docs) have.docs = lib.docs
    for (const p of lib.parts)
      if (!have.parts.some((q) => q.libraryId === p.libraryId && q.partId === p.partId))
        have.parts.push(p)
    if (ROUTE_RANK[lib.install.kind] < ROUTE_RANK[have.install.kind]) {
      have.install = lib.install
      have.origin = lib.origin
    }
    if (lib.popular) have.popular = true
    if (lib.pick) have.pick = true
    for (const r of lib.replaces ?? []) {
      have.replaces ??= []
      if (!have.replaces.includes(r)) have.replaces.push(r)
    }
  }

  // micropython-lib first: the broadest, plainest records.
  for (const p of input.index ?? []) {
    const name = p.name.trim()
    if (!name) continue
    add({
      id: name.toLowerCase(),
      name,
      description: p.description ?? '',
      version: p.version,
      origin: 'micropython-lib',
      category: categorize(name, p.description ?? ''),
      needs: needsOf(name),
      parts: [],
      install: { kind: 'package', spec: name }
    })
  }

  // Snakie picks: a pick outranks the index's plain record for the same name.
  for (const p of CURATED_PACKAGES) {
    const id = p.name.toLowerCase()
    const description = p.description
      .replace(/\s*\(micropython-lib\)\.?$/, '.')
      .replace(/\.\.$/, '.')
    const existing = byId.get(id)
    if (existing) {
      existing.pick = true
      if (!existing.description) existing.description = description
      continue
    }
    add({
      id,
      name: p.name,
      description,
      version: p.version,
      origin: 'snakie',
      category: categorize(p.name, p.description),
      needs: needsOf(p.name),
      parts: [],
      pick: true,
      install: { kind: 'package', spec: p.name }
    })
  }

  // Instrument drivers.
  for (const def of input.modules ?? MODULES.filter((m) => m.source.kind !== 'bundle')) {
    const id = def.importName.toLowerCase()
    add({
      id,
      name: def.importName,
      title: def.name,
      description: def.description,
      version: moduleVersion(def),
      origin: 'instrument',
      category: def.instrument
        ? INSTRUMENT_CATEGORY[def.instrument]
        : categorize(def.importName, def.description),
      needs: needsOf(def.importName),
      parts: [],
      instrument: def.instrument ? INSTRUMENT_LABELS[def.instrument] : undefined,
      install: { kind: 'module', id: def.id }
    })
  }

  // Part drivers: labelled with every part that uses them.
  for (const part of input.parts ?? []) {
    const mod = part.library?.module?.trim()
    if (!mod) continue
    const drivers = part.drivers ?? []
    const route: LibraryInstall | null =
      drivers.length > 0
        ? { kind: 'part', libraryId: part.libraryId, partId: part.id, drivers }
        : part.library?.url
          ? { kind: 'package', spec: part.library.url }
          : null
    const label: LibraryPart = {
      name: part.name,
      libraryId: part.libraryId,
      partId: part.id,
      image: part.imageData
    }
    const id = mod.toLowerCase()
    const replaces = (part.library?.replaces ?? [])
      .map((r) => String(r).trim().toLowerCase())
      .filter(Boolean)
    if (!route) {
      // A part that names a module with no route of its own still labels the
      // record the index or an instrument made.
      byId.get(id)?.parts.push(label)
      continue
    }
    add({
      id,
      name: mod,
      description: drivers[0]?.label
        ? `${drivers[0].label} for the ${part.name}.`
        : `The library the ${part.name} uses.`,
      origin: 'part',
      category: categorize(mod, `${part.name} ${part.description ?? ''}`),
      needs: needsOf(mod),
      parts: [label],
      install: route,
      docs: part.library?.docs,
      ...(replaces.length ? { replaces } : {})
    })
  }

  for (const name of POPULAR) {
    const lib = byId.get(name.toLowerCase())
    if (lib) lib.popular = true
  }

  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The library an `import x` names: the exact id, then its root ("umqtt" → umqtt.simple). */
export function libraryForImport(
  catalogue: readonly Library[],
  importName: string
): Library | null {
  const want = importName.trim().toLowerCase()
  if (!want) return null
  const exact = catalogue.find((l) => l.id === want)
  if (exact) return exact
  const root = want.split('.')[0]
  const byRoot = catalogue.filter((l) => l.id.split('.')[0] === root)
  if (byRoot.length === 0) return null
  return byRoot.find((l) => l.popular) ?? byRoot.find((l) => /\.simple$/.test(l.id)) ?? byRoot[0]
}

/**
 * The board library that stands in for a computer-only import (`scservo_sdk`
 * -> `sts_servo`), or null. Only asked once {@link libraryForImport} found
 * nothing, so a real library of that name always wins.
 */
export function libraryReplacing(
  catalogue: readonly Library[],
  importName: string
): Library | null {
  const want = importName.trim().toLowerCase()
  if (!want) return null
  const root = want.split('.')[0]
  return catalogue.find((l) => l.replaces?.some((r) => r === want || r === root)) ?? null
}

/** Search names, titles, descriptions, part names and instruments. Best matches first. */
export function searchLibraries(catalogue: readonly Library[], query: string): Library[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...catalogue]
  const scored: [Library, number][] = []
  for (const lib of catalogue) {
    const name = lib.name.toLowerCase()
    const hay = [
      name,
      lib.title ?? '',
      lib.description,
      lib.instrument ?? '',
      CATEGORY_LABELS[lib.category],
      ...lib.parts.map((p) => p.name),
      ...(lib.replaces ?? [])
    ]
      .join(' ')
      .toLowerCase()
    let score = 0
    for (const w of words) {
      if (!hay.includes(w)) {
        score = -1
        break
      }
      if (name === w) score += 10
      else if (name.startsWith(w)) score += 5
      else if (name.includes(w)) score += 3
      else score += 1
    }
    if (score >= 0) scored.push([lib, score + (lib.popular ? 1 : 0)])
  }
  return scored.sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name)).map(([l]) => l)
}

// --- Boards -----------------------------------------------------------------

/** What Snakie can tell about a board from the name it reports. */
export interface BoardCaps {
  /** A short name for buttons: "Pico 2 W". */
  short: string
  wifi: boolean | null
  bluetooth: boolean | null
}

/**
 * Read a board's features from `sys.implementation._machine`, e.g.
 * `Raspberry Pi Pico 2 W with RP2350`. `null` means "can't tell" (no board,
 * or a name we don't recognise), which the catalogue treats as "maybe".
 */
export function boardCaps(machine: string | undefined | null): BoardCaps | null {
  const m = (machine ?? '').trim()
  if (!m) return null
  const short = m
    .replace(/\s+with\s+.*$/i, '')
    .replace(/^Raspberry Pi\s+/i, '')
    .replace(/^Arduino\s+/i, '')
    .replace(/^Adafruit\s+/i, '')
    .trim()
  const esp32 = /esp32/i.test(m)
  const s2 = /esp32-?s2/i.test(m)
  const picoW = /\bpico\s*(2\s*)?w\b|\bpicow\b|cyw43/i.test(m)
  const connect =
    /rp2040 connect|nano esp32|nano 33 (iot|ble)|nicla|portenta|giga|uno r4 wifi/i.test(m)
  const esp8266 = /esp8266/i.test(m)
  const nrf = /nrf5\d/i.test(m)
  const plainRp = /rp2040|rp2350|\bpico\b|stm32|samd|teensy|mimxrt/i.test(m)
  const wifi = esp32 || picoW || connect || esp8266 ? true : plainRp || nrf ? false : null
  const bluetooth =
    (esp32 && !s2) || picoW || connect || nrf ? true : plainRp || esp8266 || s2 ? false : null
  return { short: short || m, wifi, bluetooth }
}

/** How a card describes a library's fit with the board: one chip. */
export interface CompatChip {
  tone: 'ok' | 'info'
  text: string
  /** False when the board plainly can't run it (it stays installable; this only labels). */
  fits: boolean
}

export function compatibility(lib: Library, board: BoardCaps | null): CompatChip {
  const need = lib.needs[0]
  const feature = need === 'wifi' ? 'Wi-Fi' : need === 'bluetooth' ? 'Bluetooth' : null
  if (!feature) {
    return { tone: 'ok', text: board ? 'Works on your board' : 'Works on any board', fits: true }
  }
  const has = board ? (need === 'wifi' ? board.wifi : board.bluetooth) : null
  if (has === true) return { tone: 'ok', text: `Your ${board!.short} has ${feature}`, fits: true }
  if (has === false)
    return { tone: 'info', text: `Needs ${feature}: your ${board!.short} has none`, fits: false }
  return { tone: 'info', text: `Needs ${feature}`, fits: true }
}
