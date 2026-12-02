import { describe, it, expect, beforeEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ingestReading,
  loggerSession,
  loggerState,
  publishLogger,
  resetLogger,
  setLoggerEverything,
  startRecording,
  stopRecording,
  takeLoggerSheet,
  toggleLoggerPick
} from '../src/renderer/src/components/logger-store'
import {
  addPicked,
  csvFor,
  emptySession,
  foldPicked,
  keyWanted,
  printedPlotReading,
  rowCount,
  sourceForKey,
  sourcesSeen,
  togglePicked
} from '../src/renderer/src/components/logger-logic'
import { parseTelemetry } from '../src/renderer/src/components/instrument-telemetry'
import { RecordThis } from '../src/renderer/src/components/RecordThis'

const plot = parseTelemetry('SNK PLOT light=412')!
const meter = parseTelemetry('SNK METER adc0 1.65 V')!
const scope = parseTelemetry('SNK SCOPE ch1 0.5')!

describe('what a recording keeps', () => {
  it('maps a series to the instrument that shows it', () => {
    expect(sourceForKey('plot:light')).toBe('plotter')
    expect(sourceForKey('meter:adc0')).toBe('meter')
    expect(sourceForKey('scope:ch1')).toBe('scope')
    expect(sourceForKey('pwm:pwm.duty')).toBe('scope')
    expect(sourceForKey('mystery:x')).toBeUndefined()
  })

  it('everything keeps every series; a list keeps only its instruments', () => {
    expect(keyWanted('meter:adc0', 'all')).toBe(true)
    expect(keyWanted('meter:adc0', ['plotter'])).toBe(false)
    expect(keyWanted('plot:light', ['plotter'])).toBe(true)
    const s = emptySession()
    expect(foldPicked(s, meter, 0, ['plotter'])).toBe(0)
    expect(foldPicked(s, plot, 0, ['plotter'])).toBe(1)
    expect(sourcesSeen(s)).toEqual(['plotter'])
  })

  it('ticks and unticks', () => {
    expect(togglePicked(['plotter'], 'meter')).toEqual(['plotter', 'meter'])
    expect(togglePicked(['plotter', 'meter'], 'plotter')).toEqual(['meter'])
    expect(togglePicked('all', 'plotter')).not.toContain('plotter')
    expect(addPicked('all', 'meter')).toBe('all')
    expect(addPicked(['plotter'], 'plotter')).toEqual(['plotter'])
  })

  it('counts one row per sample time', () => {
    const s = emptySession()
    foldPicked(s, plot, 100, 'all')
    foldPicked(s, meter, 100, 'all')
    foldPicked(s, plot, 300, 'all')
    expect(rowCount(s)).toBe(2)
  })
})

describe('plain printed numbers', () => {
  it('reads a printed line the way the Plotter draws it', () => {
    expect(printedPlotReading('412', true)).toEqual({ kind: 'plot', series: [{ label: 'series 1', value: 412 }] })
    expect(printedPlotReading('temp:21.4, light:80', true)).toEqual({
      kind: 'plot',
      series: [
        { label: 'temp', value: 21.4 },
        { label: 'light', value: 80 }
      ]
    })
  })

  it('strict leaves prose alone; the Plotter by name takes what it draws', () => {
    expect(printedPlotReading('light 398', true)).toBeNull()
    expect(printedPlotReading('light 398', false)).toEqual({ kind: 'plot', series: [{ label: 'series 1', value: 398 }] })
    expect(printedPlotReading('LED on', false)).toBeNull()
    expect(printedPlotReading('SNK METER adc0 1.65 V', false)).toBeNull()
  })
})

describe('the shared recording', () => {
  beforeEach(() => resetLogger())

  it('Record this on the Plotter records only the Plotter', () => {
    startRecording('plotter', 1000)
    expect(loggerState().recording).toBe(true)
    expect(loggerState().picks).toEqual(['plotter'])
    ingestReading(plot, 1200)
    ingestReading(meter, 1200)
    ingestReading(plot, 1400)
    publishLogger(1400)
    expect(loggerState().rows).toBe(2)
    expect(csvFor(loggerSession())).toBe('time_s,plot:light\n0.200,412\n0.400,412\n')
  })

  it('Record this too adds a column to the running recording', () => {
    startRecording('plotter', 0)
    startRecording('meter', 100)
    expect(loggerState().picks).toEqual(['plotter', 'meter'])
    ingestReading(plot, 200)
    ingestReading(meter, 200)
    expect(csvFor(loggerSession())).toContain('time_s,plot:light,meter:adc0')
  })

  it('Stop ends the whole recording and keeps the rows', () => {
    startRecording('plotter', 0)
    startRecording('scope', 0)
    ingestReading(plot, 200)
    stopRecording(500)
    expect(loggerState().recording).toBe(false)
    expect(loggerState().rows).toBe(1)
    // Nothing is captured once stopped.
    ingestReading(scope, 600)
    expect(loggerSession().samples).toHaveLength(1)
  })

  it('recording again carries on the same sheet, with the clock where it stopped', () => {
    startRecording('plotter', 0)
    ingestReading(plot, 200)
    stopRecording(500)
    startRecording('meter', 10_000)
    expect(loggerState().picks).toEqual(['plotter', 'meter'])
    ingestReading(meter, 10_100)
    const ts = loggerSession().samples.map((s) => s.t)
    expect(ts).toEqual([200, 600])
  })

  it("the logger's own Record keeps the ticks; Everything is the default", () => {
    startRecording(undefined, 0)
    expect(loggerState().picks).toBe('all')
    ingestReading(meter, 100)
    expect(loggerSession().samples).toHaveLength(1)
    stopRecording(200)
    setLoggerEverything(false)
    expect(loggerState().picks).toEqual([])
    toggleLoggerPick('scope')
    expect(loggerState().picks).toEqual(['scope'])
  })

  it('saving hands back the sheet and starts a fresh one', () => {
    startRecording('plotter', 0)
    ingestReading(plot, 100)
    const taken = takeLoggerSheet()
    expect(taken.samples).toHaveLength(1)
    expect(loggerState()).toMatchObject({ recording: false, rows: 0, elapsedMs: 0 })
    expect(loggerSession().samples).toHaveLength(0)
  })
})

describe('the Record this footer', () => {
  beforeEach(() => resetLogger())
  const html = (source: string): string => renderToStaticMarkup(createElement(RecordThis, { source }))

  it('offers Record this at rest, never disabled', () => {
    const h = html('plotter')
    expect(h).toContain('Record this')
    expect(h).toContain('Save these readings to a spreadsheet.')
    expect(h).not.toContain('disabled')
  })

  it('shows Stop on the recorded card and Record this too on the others', () => {
    startRecording('plotter', 0)
    ingestReading(plot, 100)
    publishLogger(100)
    expect(html('plotter')).toContain('Stop')
    expect(html('plotter')).toContain('1 row')
    expect(html('meter')).toContain('Record this too')
  })

  it('says what it is waiting for when no readings arrive', () => {
    startRecording('plotter', 0)
    publishLogger(5000)
    expect(html('plotter')).toContain('Waiting for readings')
  })

  it('inline (the Plotter) is just the button, with the explanation as its title', () => {
    const h = renderToStaticMarkup(createElement(RecordThis, { source: 'plotter', inline: true }))
    expect(h).toContain('recthis--inline')
    expect(h).toContain('Record this')
    expect(h).toContain('title="Save these readings to a spreadsheet."')
    expect(h).not.toContain('recthis__say')
  })

  it('points at the logger once stopped with rows', () => {
    startRecording('plotter', 0)
    ingestReading(plot, 100)
    stopRecording(200)
    expect(html('plotter')).toContain('1 row is waiting in the Data logger.')
  })
})
