import type { JSX } from 'react'
import { sourcePicked } from './logger-logic'
import { startRecording, stopRecording, useLogger } from './logger-store'
import './RecordThis.css'

/** How long a recording may sit at no rows before the card says why. */
const WAITING_MS = 3000

/**
 * RECORD THIS: the footer on an instrument that shows a reading. One press
 * sends that reading to the Data logger and opens it; while a recording runs,
 * the other instruments offer to join it as another column. Stop on any card
 * ends the whole recording.
 *
 * Never greyed out: with no program running the button still starts the
 * recording, and the line beside it says what it is waiting for.
 */
export function RecordThis({
  source,
  what = 'these readings',
  inline = false
}: {
  /** The instrument's registry id (`plotter`, `meter`, `scope`). */
  source: string
  /** What is recorded, in the reader's words: "these readings", "the voltage". */
  what?: string
  /**
   * Sit inside a row the instrument already has (the Plotter's, beside Clear)
   * and leave out the explaining line, so the card gets no taller.
   */
  inline?: boolean
}): JSX.Element {
  const log = useLogger()
  const mine = sourcePicked(source, log.picks)

  if (log.recording && mine) {
    const waiting = log.rows === 0 && log.elapsedMs > WAITING_MS
    return (
      <div className={`recthis${inline ? ' recthis--inline' : ''}`} data-recording="true">
        <span className="recthis__say">
          <span className="recthis__dot recthis__dot--live" aria-hidden="true" />
          {waiting ? (
            inline ? 'Waiting for readings' : 'Waiting for readings. Press Run to start your program.'
          ) : (
            <>
              {!inline && (
                <>
                  <strong>Recording</strong> ·{' '}
                </>
              )}
              {log.rows} {log.rows === 1 ? 'row' : 'rows'}
            </>
          )}
        </span>
        <button type="button" className="recthis__btn recthis__btn--stop" onClick={() => stopRecording()}>
          <span className="recthis__sq" aria-hidden="true" />
          Stop
        </button>
      </div>
    )
  }

  const say = log.recording
    ? `Add ${what} to the recording.`
    : log.rows > 0
      ? `${log.rows} ${log.rows === 1 ? 'row is' : 'rows are'} waiting in the Data logger.`
      : `Save ${what} to a spreadsheet.`
  return (
    <div className={`recthis${inline ? ' recthis--inline' : ''}`}>
      {!inline && <span className="recthis__say">{say}</span>}
      <button type="button" className="recthis__btn" onClick={() => startRecording(source)} title={say}>
        <span className="recthis__dot" aria-hidden="true" />
        {log.recording ? 'Record this too' : 'Record this'}
      </button>
    </div>
  )
}
