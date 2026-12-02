import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  cardTitle,
  chipLabel,
  primaryLabel,
  type BoardLibOffer
} from '../src/renderer/src/components/BoardLibChip'

const read = (p: string): string => readFileSync(p, 'utf8')

const offer = (over: Partial<BoardLibOffer> = {}): BoardLibOffer => ({
  key: 'instruments',
  name: 'instrument',
  outdated: true,
  installing: false,
  error: null,
  detail: '',
  onInstall: () => {},
  onDismiss: () => {},
  ...over
})

/**
 * The library offers (#108, #1003) are a chip in the toolbar whose card floats
 * over the app. As full-width rows above the toolbar they pushed the code down.
 */
describe('board libraries chip', () => {
  it('lives in the toolbar, and nothing renders a notice row above it', () => {
    const shell = read('src/renderer/src/components/AppShell.tsx')
    expect(shell).toContain('<BoardLibChip')
    expect(shell).not.toContain('<NoticeStack')
    expect(shell).not.toContain('InstrumentLibBanner')
    expect(read('src/renderer/src/components/Toolbar.tsx')).toContain('{boardNotices}')
  })

  it('floats its card instead of taking space in the layout', () => {
    const css = read('src/renderer/src/components/BoardLibChip.css')
    expect(css).toMatch(/\.libchip__pop \{[^}]*position: fixed;/)
  })

  it('is not amber: a newer library is not a warning', () => {
    const css = read('src/renderer/src/components/BoardLibChip.css')
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/gold|amber|#d99a16/i)
  })

  it('names the offer in plain words', () => {
    expect(chipLabel([offer()])).toBe('Library update')
    expect(chipLabel([offer({ outdated: false })])).toBe('Board libraries')
    expect(cardTitle([offer()])).toBe('A newer Snakie instrument library is ready')
    expect(cardTitle([offer({ outdated: false, name: 'turtle' })])).toBe(
      'The Snakie turtle library isn’t on your board'
    )
    expect(cardTitle([offer(), offer({ key: 'turtle', name: 'turtle' })])).toBe(
      'Newer Snakie libraries are ready'
    )
  })

  it('has one primary action that says what it does', () => {
    expect(primaryLabel([offer()])).toBe('Update library')
    expect(primaryLabel([offer(), offer({ key: 'turtle' })])).toBe('Update both')
    expect(primaryLabel([offer({ outdated: false })])).toBe('Install library')
    expect(primaryLabel([offer({ installing: true })])).toBe('Updating…')
    expect(primaryLabel([offer({ error: 'timeout' })])).toBe('Try again')
  })

  it('waits for the board to be idle before checking library versions', () => {
    const shell = read('src/renderer/src/components/AppShell.tsx')
    expect(shell).toContain("if (!connected || programRunning || libState !== 'unknown') return")
    expect(shell).toContain(
      "if (!connected || programRunning || turtleLibState !== 'unknown') return"
    )
  })
})
