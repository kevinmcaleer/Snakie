import { describe, expect, it } from 'vitest'
import { existsSync } from 'fs'
import { resolve } from 'path'
import {
  INSTRUMENTS,
  isShipped,
  shippedInstruments,
  type InstrumentDef
} from '../src/renderer/src/components/instruments-registry'
import {
  blurCatalog,
  catalogMatches,
  closeCatalog,
  getCatalog,
  openCatalog,
  shelfCounts,
  suggestFor
} from '../src/renderer/src/lib/instrument-catalog'
import { STARTER_CODE } from '../src/renderer/src/store/starter-file'

const PREVIEWS = resolve(__dirname, '../src/renderer/src/assets/instrument-previews')

describe('shipped instruments (#1386)', () => {
  it('every shipped instrument has a description, catalogue facts and a preview', () => {
    for (const d of shippedInstruments()) {
      expect(d.description.trim(), d.id).not.toBe('')
      expect(['read', 'drive', 'tools'], d.id).toContain(d.catalog.shelf)
      expect(d.catalog.needs.trim(), d.id).not.toBe('')
      expect(['ready', 'board'], d.id).toContain(d.catalog.simulator)
      expect(existsSync(resolve(PREVIEWS, `${d.id}.webp`)), `${d.id}.webp`).toBe(true)
    }
  })

  it('treats a missing status as shipped and drops hidden ones', () => {
    const [a, b] = INSTRUMENTS
    const hidden: InstrumentDef = { ...b, status: 'hidden', hiddenReason: 'audit bug' }
    expect(isShipped(a)).toBe(true)
    expect(isShipped(hidden)).toBe(false)
    expect(shippedInstruments([a, hidden]).map((d) => d.id)).toEqual([a.id])
  })
})

describe('catalogMatches', () => {
  it('lists every shipped instrument with no search', () => {
    expect(catalogMatches('')).toHaveLength(shippedInstruments().length)
  })

  it('searches the name, the description and what it needs', () => {
    expect(catalogMatches('servo').map((d) => d.id)).toContain('servo')
    expect(catalogMatches('voltage').map((d) => d.id)).toContain('meter')
    expect(catalogMatches('hc-sr04').map((d) => d.id)).toEqual(['range'])
  })

  it('filters to one shelf', () => {
    const drive = catalogMatches('', 'drive')
    expect(drive.length).toBeGreaterThan(0)
    expect(drive.every((d) => d.catalog.shelf === 'drive')).toBe(true)
  })

  it('never shows a hidden instrument', () => {
    const defs = INSTRUMENTS.map((d) => (d.id === 'sam' ? { ...d, status: 'hidden' as const } : d))
    expect(catalogMatches('sam', 'all', defs).map((d) => d.id)).not.toContain('sam')
    expect(shelfCounts(defs).all).toBe(INSTRUMENTS.length - 1)
  })

  it('counts add up across the shelves', () => {
    const c = shelfCounts()
    expect(c.read + c.drive + c.tools).toBe(c.all)
  })
})

describe('suggestFor', () => {
  it('suggests nothing for an empty or non-Python file', () => {
    expect(suggestFor('', true)).toEqual([])
    expect(suggestFor('print(1)', false)).toEqual([])
  })

  it('offers the Plotter for anything that prints, with a reason', () => {
    expect(suggestFor(STARTER_CODE, true)).toContainEqual({
      id: 'plotter',
      reason: 'Graphs what you print'
    })
  })

  it('names the ADC pin a program reads', () => {
    const src = 'from machine import ADC\nknob = ADC(26)\nprint(knob.read_u16())\n'
    const got = suggestFor(src, true)
    expect(got).toContainEqual({ id: 'meter', reason: 'Reads ADC 26' })
    expect(got).toContainEqual({ id: 'pot', reason: 'Reads ADC 26' })
  })
})

describe('the catalogue tab', () => {
  it('opens focused, steps back for a file, and closes', () => {
    closeCatalog()
    expect(getCatalog()).toEqual({ open: false, focused: false })
    openCatalog()
    expect(getCatalog()).toEqual({ open: true, focused: true })
    blurCatalog()
    expect(getCatalog()).toEqual({ open: true, focused: false })
    closeCatalog()
    blurCatalog()
    expect(getCatalog()).toEqual({ open: false, focused: false })
  })
})
