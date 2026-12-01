/**
 * THE INSTRUMENT CATALOGUE (#1387, epic #1384): which instruments a search or
 * shelf shows, which ones to suggest for the file being edited, and whether the
 * catalogue tab is open.
 *
 * The cards are built from the instrument registry, so there is no second list
 * to keep in step: a new instrument appears here once it has `catalog` facts,
 * and a `hidden` one (#1386) never does.
 *
 * The catalogue is a centre tab that sits beside the open files rather than
 * being one of them. It is not a file: it has nothing to save or run, and Run
 * still runs the file you were editing (whose instruments the catalogue is
 * suggesting). So its open/focused state lives here, not in the workspace's
 * file list.
 */
import { useSyncExternalStore } from 'react'
import {
  INSTRUMENTS,
  deriveInUse,
  shippedInstruments,
  type InstrumentDef,
  type InstrumentShelf
} from '../components/instruments-registry'
import { parsePins, type UsedPins } from '../components/parse-pins'

/** The filter chips: everything, or one shelf. */
export type CatalogFilter = 'all' | InstrumentShelf

/** Shelf order and the words on each shelf's heading and chip. */
export const SHELVES: ReadonlyArray<{ id: InstrumentShelf; label: string }> = [
  { id: 'read', label: 'Read a sensor' },
  { id: 'drive', label: 'Drive an output' },
  { id: 'tools', label: 'Tools' }
]

/**
 * The shipped instruments matching a search and a shelf, in registry order.
 * The search looks at the name, the description and what it needs, so
 * "servo", "voltage" and "HC-SR04" all find something.
 */
export function catalogMatches(
  query: string,
  filter: CatalogFilter = 'all',
  defs: InstrumentDef[] = INSTRUMENTS
): InstrumentDef[] {
  const q = query.trim().toLowerCase()
  return shippedInstruments(defs).filter((d) => {
    if (filter !== 'all' && d.catalog.shelf !== filter) return false
    if (!q) return true
    return `${d.name} ${d.description} ${d.catalog.needs}`.toLowerCase().includes(q)
  })
}

/** How many shipped instruments each chip would show. */
export function shelfCounts(defs: InstrumentDef[] = INSTRUMENTS): Record<CatalogFilter, number> {
  const shipped = shippedInstruments(defs)
  const counts: Record<CatalogFilter, number> = { all: shipped.length, read: 0, drive: 0, tools: 0 }
  for (const d of shipped) counts[d.catalog.shelf]++
  return counts
}

/** One instrument suggested for the file, with the reason shown on its card. */
export interface Suggestion {
  id: string
  reason: string
}

/** A short "why" from the pins the code uses, e.g. `Reads ADC 26`. */
function reasonFromPins(id: string, conns: UsedPins[]): string | undefined {
  const first = (type: UsedPins['type']): UsedPins | undefined => conns.find((c) => c.type === type)
  const pin = (c: UsedPins | undefined): string => (c && c.pins[0] ? ` ${c.pins[0]}` : '')
  if (id === 'meter' || id === 'pot') {
    const adc = first('adc')
    if (adc) return `Reads ADC${pin(adc)}`
  }
  if (id === 'scope') {
    const pwm = first('pwm')
    if (pwm) return `Uses PWM${pin(pwm) ? ` on pin${pin(pwm)}` : ''}`
  }
  if (id === 'i2c-detect' || id === 'i2c-display') {
    if (first('i2c')) return 'Uses I²C'
  }
  return undefined
}

const PRINTS = /\bprint\s*\(|\.plot\s*\(/

/** A pin type the code uses that makes an instrument worth offering, beyond the
 *  rail's in-use rule: any analog read can be shown as a knob position too. */
const OFFER_FOR: Partial<Record<UsedPins['type'], string[]>> = { adc: ['pot'] }

/**
 * The instruments worth offering for this file, each with a reason (#1369's
 * "instruments that find you"). Built on the same in-use rule the rail uses, so
 * the two never disagree, plus the Plotter whenever the program prints, since
 * anything printed can be graphed. Hidden instruments are never suggested.
 */
export function suggestFor(source: string, isPython: boolean): Suggestion[] {
  if (!isPython || !source.trim()) return []
  const inUse = deriveInUse(source, isPython)
  const conns = parsePins(source)
  for (const c of conns) for (const id of OFFER_FOR[c.type] ?? []) inUse.add(id)
  const out: Suggestion[] = []
  for (const d of shippedInstruments()) {
    if (d.id === 'plotter') {
      if (PRINTS.test(source) || inUse.has('plotter'))
        out.push({ id: d.id, reason: 'Graphs what you print' })
      continue
    }
    if (!inUse.has(d.id)) continue
    out.push({ id: d.id, reason: reasonFromPins(d.id, conns) ?? 'Used in your code' })
  }
  return out
}

/* ---- the tab's state ----------------------------------------------------- */

export interface CatalogState {
  /** The tab is in the strip. */
  open: boolean
  /** The tab is the one being shown (rather than a file). */
  focused: boolean
}

const CLOSED: CatalogState = { open: false, focused: false }
let state: CatalogState = CLOSED
const listeners = new Set<() => void>()

function set(next: CatalogState): void {
  if (next.open === state.open && next.focused === state.focused) return
  state = next
  for (const l of listeners) l()
}

/** Open the catalogue tab and show it. */
export function openCatalog(): void {
  set({ open: true, focused: true })
}

/** Show a file instead; the catalogue tab stays in the strip. */
export function blurCatalog(): void {
  if (state.open) set({ open: true, focused: false })
}

/** Take the catalogue tab out of the strip. */
export function closeCatalog(): void {
  set(CLOSED)
}

export function getCatalog(): CatalogState {
  return state
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The catalogue tab's state, re-rendering on change. */
export function useInstrumentCatalog(): CatalogState {
  return useSyncExternalStore(subscribe, getCatalog, getCatalog)
}
