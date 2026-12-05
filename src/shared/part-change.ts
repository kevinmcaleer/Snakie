/**
 * Is a change to a catalogue part ADDITIVE or CHANGING? (#1451, epic #1445)
 * =============================================================================
 *
 * The rule that keeps the shared catalogue trustworthy with little admin: you can
 * add to a part freely (a photo, a 3D model, a how-to, a new pin), but you cannot
 * change what people's projects already rely on (an existing pin's name or
 * number, a bus address, the driver) without the part's author or a maintainer
 * agreeing.
 *
 * Both sides run this: the catalogue's merge job (bundled into snakie-parts'
 * `tools/part-checker.mjs` by `npm run parts:checker`) decides whether to merge
 * or hold, and Snakie tells a contributor before they send that a change will
 * wait, and why. The comparison is on PARSED parts.yml, so key order, quoting
 * and whitespace never count.
 *
 * Pure: plain objects in, plain objects out.
 */

/** A file in the part's folder and a fingerprint of its bytes. */
export interface ChangeFile {
  path: string
  sha: string
}

/** What a change added, in words a credit line can use ("3D model by Priya"). */
export type CreditWhat =
  | 'the part'
  | 'photo'
  | 'back photo'
  | '3D model'
  | 'pinout'
  | 'how-to'
  | 'driver'
  | 'blocks'
  | 'details'
  | 'size and weight'

export interface PartChange {
  /** `new`: the part isn't in the catalogue yet. `additive`: only adds or
   *  improves. `changing`: touches something projects rely on. `none`: nothing
   *  that matters changed. */
  kind: 'new' | 'additive' | 'changing' | 'none'
  /** What it adds or improves, for the credit. */
  added: CreditWhat[]
  /** Why it is held, one plain sentence each (empty unless `changing`). */
  held: string[]
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b)

/** JSON with sorted keys, so key order never reads as a change. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Obj
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v ?? null)
}

interface PinFacts {
  name: string
  where: string
  /** What wiring and code rely on. A change to any of these is held. */
  wiring: string
  /** Everything else about the pin (where it's drawn, its label offset). */
  all: string
}

/** Every pin on the part, from its headers and its connectors. */
function pinsOf(part: Obj): PinFacts[] {
  const out: PinFacts[] = []
  const add = (p: unknown, where: string): void => {
    const pin = obj(p)
    const name = String(pin.name ?? '').trim()
    if (!name) return
    out.push({
      name,
      where,
      wiring: stable({
        number: pin.number,
        gpio: pin.gpio,
        type: pin.type,
        capabilities: pin.capabilities,
        signals: pin.signals,
        buses: pin.buses
      }),
      all: stable(pin)
    })
  }
  arr(part.headers).forEach((h, i) => arr(obj(h).pins).forEach((p) => add(p, `header ${i + 1}`)))
  arr(part.connectors).forEach((c) => {
    const con = obj(c)
    arr(con.pins).forEach((p) => add(p, String(con.label ?? con.kind ?? 'connector')))
  })
  return out
}

/** Name → its pins (a name can repeat: eight GND pins on a Pico). */
function byName(pins: PinFacts[]): Map<string, PinFacts[]> {
  const m = new Map<string, PinFacts[]>()
  for (const p of pins) m.set(p.name, [...(m.get(p.name) ?? []), p])
  return m
}

const isPhoto = (p: string): boolean => /\.(png|jpe?g|webp|svg)$/i.test(p)
const isModel = (p: string): boolean => /\.(stl|glb)$/i.test(p)
const isCode = (p: string): boolean => /\.(py|mpy)$/i.test(p)

/** Which credit a changed file earns. */
function fileWhat(path: string, part: Obj): CreditWhat | null {
  const rear = obj(part.rear)
  if (isPhoto(path) && (path === rear.image || /^(rear|back)\./i.test(path))) return 'back photo'
  if (isPhoto(path)) return 'photo'
  if (isModel(path)) return '3D model'
  if (isCode(path)) return 'driver'
  if (/^blocks\.ya?ml$/i.test(path)) return 'blocks'
  if (/\.md$/i.test(path)) return 'how-to'
  return null
}

const DETAIL_KEYS = ['name', 'description', 'manufacturer', 'family', 'tags', 'partNumber', 'properties', 'aliases', 'worksWith']
const SIZE_KEYS = ['dimensions', 'mass_g']

/**
 * Compare the catalogue's copy of a part (`before`, or null for a new part) with
 * the one being sent. `files` are the folder's files with a fingerprint each.
 */
export function classifyPartChange(
  before: unknown,
  after: unknown,
  beforeFiles: ChangeFile[],
  afterFiles: ChangeFile[]
): PartChange {
  const added = new Set<CreditWhat>()
  const held: string[] = []
  const b = obj(before)
  const a = obj(after)
  if (before == null) {
    added.add('the part')
    return { kind: 'new', added: [...added], held }
  }

  // --- Pins -----------------------------------------------------------------
  const oldPins = byName(pinsOf(b))
  const newPins = byName(pinsOf(a))
  for (const [name, olds] of oldPins) {
    const news = newPins.get(name) ?? []
    if (news.length < olds.length) {
      held.push(
        news.length === 0
          ? `It removes or renames the pin ${name}, and projects are wired to it.`
          : `It removes one of the ${name} pins.`
      )
      continue
    }
    const left = [...news]
    for (const o of olds) {
      const i = left.findIndex((n) => n.wiring === o.wiring)
      if (i >= 0) {
        if (left[i].all !== o.all) added.add('pinout')
        left.splice(i, 1)
      } else {
        held.push(`It changes what the ${name} pin is (its number, type or bus), which wiring relies on.`)
        left.splice(0, 1)
      }
    }
    if (left.length) added.add('pinout')
  }
  for (const name of newPins.keys()) if (!oldPins.has(name)) added.add('pinout')

  // --- Bus addresses, driver, library, voltage, footprint -------------------
  const oldAddr = arr(b.i2cAddresses).map(String)
  const newAddr = new Set(arr(a.i2cAddresses).map(String))
  if (oldAddr.some((x) => !newAddr.has(x))) held.push("It changes the part's I2C address, which code relies on.")
  else if (newAddr.size > oldAddr.length) added.add('details')
  if (b.library !== undefined && !same(b.library, a.library)) held.push("It changes the part's code library.")
  else if (b.library === undefined && a.library !== undefined) added.add('driver')
  const oldDrivers = arr(b.drivers).map(stable)
  const newDrivers = new Set(arr(a.drivers).map(stable))
  if (oldDrivers.some((d) => !newDrivers.has(d))) held.push('It changes the driver installed on the board.')
  else if (newDrivers.size > oldDrivers.length) added.add('driver')
  if (b.voltage !== undefined && !same(b.voltage, a.voltage)) held.push("It changes the part's voltage, which keeps boards safe.")
  else if (b.voltage === undefined && a.voltage !== undefined) added.add('details')
  if (b.footprint !== undefined && !same(b.footprint, a.footprint)) held.push('It changes which carriers the board plugs into.')

  // --- Plain details ---------------------------------------------------------
  if (DETAIL_KEYS.some((k) => !same(b[k], a[k]))) added.add('details')
  if (SIZE_KEYS.some((k) => !same(b[k], a[k]))) added.add('size and weight')
  if (!same(b.rear, a.rear) && a.rear !== undefined) added.add('back photo')
  if (!same(b.mesh, a.mesh) && a.mesh !== undefined) added.add('3D model')

  // --- Files -----------------------------------------------------------------
  const oldF = new Map(beforeFiles.map((f) => [f.path, f.sha]))
  const newF = new Map(afterFiles.map((f) => [f.path, f.sha]))
  for (const [path, sha] of newF) {
    if (/^parts\.ya?ml$/i.test(path) || oldF.get(path) === sha) continue
    const what = fileWhat(path, a)
    if (oldF.has(path) && (what === 'driver' || what === 'blocks')) {
      held.push(what === 'driver' ? `It changes the driver file ${path}.` : 'It changes the blocks people build programs from.')
    } else if (what) added.add(what)
  }
  for (const path of oldF.keys()) {
    if (newF.has(path)) continue
    const what = fileWhat(path, b)
    if (what === 'driver' || what === 'blocks') held.push(`It removes ${path}.`)
  }

  // Anything else that differs (the outline, the drawing) is an improvement.
  const kind = held.length ? 'changing' : added.size || !same(b, a) ? 'additive' : 'none'
  if (kind === 'additive' && added.size === 0) added.add('details')
  return { kind, added: [...added], held: [...new Set(held)] }
}
