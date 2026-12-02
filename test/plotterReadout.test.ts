import { describe, it, expect } from 'vitest'
import {
  BUFFER_ROWS,
  LIVE_WINDOW_MS,
  VIEW_MIN_SAMPLES,
  VIEW_MS,
  firstVisibleRow,
  stripPrompt,
  viewWindow,
  estimateHz,
  formatHz,
  isLive,
  plotterStatus,
  sampleReadout
} from '../src/renderer/src/components/Plotter.readout'

describe('Plotter estimateHz', () => {
  it('returns 0 with fewer than two timestamps', () => {
    expect(estimateHz([])).toBe(0)
    expect(estimateHz([1000])).toBe(0)
  })

  it('returns 0 when no time elapses', () => {
    expect(estimateHz([1000, 1000, 1000])).toBe(0)
  })

  it('derives 10 Hz from 100ms-spaced samples', () => {
    // 11 timestamps, 100ms apart → 10 intervals over 1000ms → 10 Hz.
    const ts = Array.from({ length: 11 }, (_, i) => i * 100)
    expect(estimateHz(ts)).toBeCloseTo(10, 5)
  })

  it('derives 2 Hz from 500ms-spaced samples', () => {
    expect(estimateHz([0, 500, 1000])).toBeCloseTo(2, 5)
  })
})

describe('Plotter formatHz', () => {
  it('shows a dash for non-positive / non-finite rates', () => {
    expect(formatHz(0)).toBe('—')
    expect(formatHz(-3)).toBe('—')
    expect(formatHz(Infinity)).toBe('—')
  })

  it('rounds to a whole number at or above 10 Hz', () => {
    expect(formatHz(10)).toBe('10 Hz')
    expect(formatHz(10.4)).toBe('10 Hz')
    expect(formatHz(59.6)).toBe('60 Hz')
  })

  it('keeps one decimal below 10 Hz', () => {
    expect(formatHz(2)).toBe('2.0 Hz')
    expect(formatHz(4.25)).toBe('4.3 Hz')
  })
})

describe('Plotter sampleReadout', () => {
  it('pluralises the sample count', () => {
    expect(sampleReadout(0, 0)).toBe('0 samples')
    expect(sampleReadout(1, 0)).toBe('1 sample')
    expect(sampleReadout(120, 0)).toBe('120 samples')
  })

  it('appends the rate when known', () => {
    expect(sampleReadout(120, 10)).toBe('120 samples · 10 Hz')
    expect(sampleReadout(50, 2)).toBe('50 samples · 2.0 Hz')
  })
})

describe('live or idle', () => {
  it('is live only while numbers keep arriving', () => {
    expect(isLive([], 1000)).toBe(false)
    expect(isLive([900], 1000)).toBe(true)
    expect(isLive([900], 900 + LIVE_WINDOW_MS + 1)).toBe(false)
  })

  it('says idle, with what the chart shows or what to do next', () => {
    expect(plotterStatus(true, 12)).toBe('Live')
    expect(plotterStatus(false, 12)).toBe('Idle. Showing the last numbers.')
    expect(plotterStatus(false, 0)).toBe('Idle. Print a number to plot it.')
  })
})

describe('the view scrolls with time', () => {
  /** `n` readings, one every `gap` ms, starting at `t0`. */
  const stream = (n: number, gap: number, t0 = 0): number[] =>
    Array.from({ length: n }, (_, i) => t0 + i * gap)

  it('is empty with no readings', () => {
    expect(viewWindow([])).toBeNull()
  })

  it('fills in from the left until the view is full', () => {
    // 2 readings a second for 4 s: the view still starts at the first reading.
    expect(viewWindow(stream(9, 500, 1000))).toEqual({ start: 1000, span: VIEW_MS })
  })

  it('then keeps a fixed width and slides: more readings do not squeeze the trace', () => {
    const early = viewWindow(stream(100, 500))!
    const later = viewWindow(stream(400, 500))!
    expect(early.span).toBe(later.span)
    expect(later.start).toBe(399 * 500 - later.span)
  })

  it('shows the last 20 readings of a slow stream, however long they took', () => {
    const view = viewWindow(stream(100, 2000))! // one every 2 s
    expect(view.span).toBe((VIEW_MIN_SAMPLES - 1) * 2000)
    expect(view.span).toBeGreaterThan(VIEW_MS)
  })

  it('shows all it holds of a stream too fast to keep ten seconds of', () => {
    const times = stream(BUFFER_ROWS, 2) // 500 a second
    expect(viewWindow(times)).toEqual({ start: 0, span: (BUFFER_ROWS - 1) * 2 })
  })

  it('stays put when the stream goes idle (time runs to the newest reading, not the clock)', () => {
    const times = stream(50, 500)
    expect(viewWindow(times)).toEqual(viewWindow([...times]))
  })

  it('draws from the row just before the view', () => {
    const times = stream(100, 500)
    const view = viewWindow(times)!
    const first = firstVisibleRow(times, view.start)
    expect(times[first]).toBeLessThan(view.start)
    expect(times[first + 1]).toBeGreaterThanOrEqual(view.start)
    expect(firstVisibleRow(stream(5, 500), 0)).toBe(0)
  })
})

describe('the REPL prompt on a first line', () => {
  it('comes off, so `>>> SNK PLOT 1` is telemetry and not a stray number', () => {
    expect(stripPrompt('>>> SNK PLOT 1')).toBe('SNK PLOT 1')
    expect(stripPrompt('>>> >>> 12.5')).toBe('12.5')
    expect(stripPrompt('... 3')).toBe('3')
    expect(stripPrompt('temp=21.4')).toBe('temp=21.4')
  })
})
