import { useInstrumentHandoff } from './instrument-handoff'
import { useCallback, useState } from 'react'
import { InstrumentWindow, type FloatProps } from './InstrumentWindow'
import { type InstrumentDef } from './instruments-registry'
import {
  loggerSession,
  loggerState,
  seedLogger,
  setLoggerEverything,
  startRecording,
  stopRecording,
  takeLoggerSheet,
  toggleLoggerPick,
  useLogger
} from './logger-store'
import {
  LOG_SOURCES,
  rowCount,
  sourcesSeen,
  seriesKeys,
  seriesSamples,
  paperRows,
  pointsFor,
  csvFor,
  csvFilename,
  type LogSession
} from './logger-logic'
import './DataLoggerInstrument.css'

/**
 * DATA LOGGER (#242) — a vintage **dot-matrix printer** that writes the robot's
 * measurements onto tractor-feed paper.
 * =============================================================================
 *
 * Hit **RECORD** and every numeric `SNK` telemetry reading (meter, plot, dist,
 * imu, env…) is captured with a timestamp and "printed" onto continuous paper
 * scrolling out of the printer: a strip-chart per series plus periodic printed
 * value rows in a dotty printhead font. **TEAR OFF** exports the session as a
 * spreadsheet-ready CSV (the `time_s` + one-column-per-series wide format) and
 * starts a fresh sheet. All the session/CSV/paper geometry is the pure,
 * unit-tested {@link ./logger-logic}; this component is the printer chrome +
 * capture wiring.
 *
 * On-brand for the retro theme and instantly legible to kids: the robot is
 * literally *writing down* what it measures. Works fully offline against the
 * Simulated device, so a hardware-free classroom still gets real data logging.
 */

export interface DataLoggerProps {
  def: InstrumentDef
  onClose?: () => void
  docked?: boolean
  onToggleDock?: () => void
  float?: FloatProps
  /**
   * Seed a session (mirrors the scope's `samples` seam, #256): lets render
   * tests exercise the printed paper without a live stream (effects don't run
   * under static markup).
   */
  initialSession?: LogSession
}

/** The instruments that carry a Record this button; always in the list. */
const RECORD_THIS_SOURCES = ['plotter', 'meter', 'scope']
/** Printed-row cadence on the paper (ms of recording per printed line). */
const PRINT_INTERVAL_MS = 1000
/** Strip-chart box (viewBox units). */
const CHART_W = 260
const CHART_H = 54

const TRACE_COLORS = ['#3a3a3a', '#5a4a2a', '#2a3a4a', '#3a2a3a', '#2a4a3a', '#4a3a2a']

export function DataLoggerInstrument({
  def,
  onClose,
  docked = true,
  onToggleDock,
  float,
  initialSession
}: DataLoggerProps): JSX.Element {
  // The recording lives in the shared logger store, so Record this on another
  // instrument drives the same sheet and it keeps running while this card is
  // closed. The store re-renders us a few times a second while it records.
  const log = useLogger()
  const recording = log.recording
  const [nudge, setNudge] = useState<string | null>(null)

  // The sheet lives in this window's store, so an undocked logger would open
  // empty. The card hands the sheet over, and the new window carries on
  // recording if it was. The main window keeps its own sheet throughout, so
  // docking again shows the whole recording.
  useInstrumentHandoff<{ samples: LogSession['samples']; recording: boolean; picks: 'all' | readonly string[] }>(
    'logger',
    () => ({ samples: loggerSession().samples, recording: loggerState().recording, picks: loggerState().picks }),
    (s) => {
      if (!Array.isArray(s.samples)) return
      if (loggerSession().samples.length > 0 || loggerState().recording) return // this window has its own sheet
      seedLogger({ samples: s.samples })
      setLoggerEverything(s.picks === 'all')
      if (s.picks !== 'all') for (const id of s.picks) toggleLoggerPick(id)
      if (s.recording) startRecording()
    }
  )

  const toggleRecord = useCallback((): void => {
    setNudge(null)
    if (loggerState().recording) stopRecording()
    else if (loggerState().picks !== 'all' && loggerState().picks.length === 0) {
      setNudge('Tick something to record first, or Everything.')
    } else startRecording()
  }, [])

  const tearOff = useCallback((): void => {
    if (loggerSession().samples.length === 0) {
      // Never a dead button: say what to do instead.
      setNudge('Nothing recorded yet. Press Record, then run your program.')
      return
    }
    setNudge(null)
    const csv = csvFor(takeLoggerSheet())
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = csvFilename(stamp)
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      // Download blocked (rare): the sheet still starts fresh.
    }
  }, [])

  const session = initialSession ?? loggerSession()
  const sheet = log.sheet
  const keys = seriesKeys(session)
  const hasData = session.samples.length > 0
  const duration = hasData ? session.samples[session.samples.length - 1].t : 0
  const rows = paperRows(session, PRINT_INTERVAL_MS)
  const rowTotal = initialSession ? rowCount(initialSession) : log.rows
  const sourcePill = recording || hasData ? `${rowTotal} ${rowTotal === 1 ? 'row' : 'rows'}` : 'ready'
  // The "What to record" list: the three instruments with a Record this button,
  // plus any other instrument that is ticked or already has readings here.
  const seen = sourcesSeen(session)
  const options = LOG_SOURCES.filter(
    (src) =>
      RECORD_THIS_SOURCES.includes(src.id) ||
      seen.includes(src.id) ||
      (log.picks !== 'all' && log.picks.includes(src.id))
  )

  // The empty state is NOT an early return: RECORD must always be reachable so
  // you can arm the logger BEFORE any telemetry arrives. The printer head is
  // always shown; only the PAPER swaps between the how-to hint and the chart.
  const empty = !hasData && !recording

  return (
    <InstrumentWindow
      name={def.name.toUpperCase()}
      helpId={`inst-${def.id}`}
      source={sourcePill}
      docked={docked}
      onClose={onClose}
      onToggleDock={onToggleDock}
      {...float}
    >
      <div className="dlog">
        {/* The printer head: status lamp + the transport controls. */}
        <div className="dlog__head">
          <span className={`dlog__lamp${recording ? ' is-rec' : ''}`} aria-hidden="true" />
          <div className="dlog__controls">
            <button
              type="button"
              className={`dlog__btn dlog__btn--rec${recording ? ' is-active' : ''}`}
              onClick={toggleRecord}
              aria-pressed={recording}
              title={recording ? 'Stop recording' : 'Record what is ticked below'}
            >
              {recording ? '■ Stop' : hasData ? '● Record more' : '● Record'}
            </button>
            <button
              type="button"
              className="dlog__btn dlog__btn--tear"
              onClick={tearOff}
              title="Save this sheet as a spreadsheet (CSV) and start a fresh one"
            >
              Save spreadsheet
            </button>
          </div>
        </div>

        {/* What to record: Everything is all that the program sends; ticking an
            instrument keeps just its readings (Record this ticks its own). */}
        <div className="dlog__what" role="group" aria-label="What to record">
          <span className="dlog__what-label">What to record</span>
          <button
            type="button"
            className="dlog__pick"
            aria-pressed={log.picks === 'all'}
            onClick={() => {
              setNudge(null)
              setLoggerEverything(log.picks !== 'all')
            }}
          >
            Everything
          </button>
          {options.map((src) => (
            <button
              key={src.id}
              type="button"
              className="dlog__pick"
              aria-pressed={log.picks !== 'all' && log.picks.includes(src.id)}
              onClick={() => {
                setNudge(null)
                toggleLoggerPick(src.id)
              }}
            >
              {src.label}
            </button>
          ))}
          {nudge && (
            <span className="dlog__nudge" role="status">
              {nudge}
            </span>
          )}
        </div>

        {/* Tractor-feed paper: sprocket holes down each edge, the strip-chart at
            the top, printed value rows below, freshest at the bottom. */}
        <div className="dlog__paper-frame">
          <div className="dlog__sprockets dlog__sprockets--l" aria-hidden="true" />
          {empty ? (
            <div className="dlog__paper dlog__paper--empty">
              <div className="dlog__hint">
                <p className="dlog__hint-title">Nothing logged yet</p>
                <p className="dlog__hint-line">
                  The logger prints every reading your program streams — meter volts,
                  plotted values, distances, temperature — as a chart you can tear off
                  as a CSV.
                </p>
                <p className="dlog__hint-line">
                  Press <strong>Record this</strong> on the Plotter, or{' '}
                  <strong>Record</strong> here, then run a program that sends readings:
                </p>
                <pre className="dlog__hint-code">
                  <code>{'import instruments as inst\n\ninst.plot(temp=t, light=l)\ninst.update()'}</code>
                </pre>
              </div>
            </div>
          ) : (
            <div className="dlog__paper" key={sheet}>
            <svg
              className="dlog__chart"
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              preserveAspectRatio="none"
              role="img"
              aria-label="Recorded strip chart"
            >
              {/* Faint feed lines. */}
              {[0.25, 0.5, 0.75].map((f) => (
                <line
                  key={f}
                  className="dlog__gridline"
                  x1={0}
                  x2={CHART_W}
                  y1={CHART_H * f}
                  y2={CHART_H * f}
                />
              ))}
              {keys.map((k, i) => {
                const pts = pointsFor(seriesSamples(session, k), duration || 1, CHART_W, CHART_H)
                return pts ? (
                  <polyline
                    key={k}
                    className="dlog__trace"
                    points={pts}
                    stroke={TRACE_COLORS[i % TRACE_COLORS.length]}
                  />
                ) : null
              })}
            </svg>

            <div className="dlog__print">
              {rows.length === 0 ? (
                <p className="dlog__row dlog__row--muted">— waiting for readings —</p>
              ) : (
                rows.slice(-40).map((r) => (
                  <p className="dlog__row" key={r.t}>
                    {r.text}
                  </p>
                ))
              )}
              {recording && <p className="dlog__row dlog__caret">▮</p>}
            </div>
            </div>
          )}
          <div className="dlog__sprockets dlog__sprockets--r" aria-hidden="true" />
        </div>
      </div>
    </InstrumentWindow>
  )
}
