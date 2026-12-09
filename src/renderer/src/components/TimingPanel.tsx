import {
  formatUs,
  headline,
  labelWords,
  latestByLabel,
  runsFor,
  speedWords,
  useTimingState
} from '../lib/function-timing'
import { makeFasterByName, timeAgain } from './speed-actions'
import './SpeedHost.css'

/**
 * The Timing tab in the console sheet (#1477): the function last timed, its
 * latest result per emitter as bars, the headline speed-up, and earlier runs.
 * Dark in both skins, like the console it sits in.
 */
export function TimingPanel(): JSX.Element {
  const { focus, busy } = useTimingState()
  if (!focus) {
    return (
      <div className="timing" role="region" aria-label="Timing">
        <p className="timing__sub">
          Right-click a function and choose Time this function. The result shows here, and again after Make faster.
        </p>
      </div>
    )
  }
  const runs = runsFor(focus.file, focus.fnName)
  const bars = latestByLabel(runs)
  const slowest = Math.max(1, ...bars.map((r) => r.medianUs ?? 0))
  const fastest = Math.min(...bars.map((r) => r.medianUs ?? Infinity))
  const h = headline(runs)
  const last = runs[runs.length - 1]
  const where = last ? (last.virtual ? 'the virtual board' : last.board) : ''
  const nextStep = h?.after.label === 'bytecode' ? undefined : h?.after.label === 'native' ? 'viper' : undefined
  return (
    <div className="timing" role="region" aria-label="Timing">
      <div className="timing__main">
        <div>
          <h4>
            ⏱ <code>
              {focus.fnName}({last?.args ?? ''})
            </code>
            {where && ` on ${where}`}
          </h4>
          <div className="timing__sub">
            {busy
              ? `Timing ${labelWords(busy.label).toLowerCase()} on the board…`
              : `Median of 5 timed batches (${last?.calls ?? 200} calls in all). Your file is not changed.`}
            {last?.virtual && " The virtual board runs at your browser's speed, not a real board's."}
          </div>
        </div>
        {bars.map((r) => (
          <div className="timing__bar" key={r.id}>
            <span>{labelWords(r.label)}</span>
            <span className="timing__track">
              <span
                className={`timing__fill${r.medianUs === fastest && bars.length > 1 ? ' timing__fill--best' : ''}`}
                style={{ display: 'block', width: `${((r.medianUs ?? 0) / slowest) * 100}%` }}
              />
            </span>
            <span className="timing__n">{formatUs(r.medianUs ?? 0)}</span>
          </div>
        ))}
        {last?.error && <p className="timing__err">{last.error}</p>}
        <div className="timing__row">
          {h?.before && <span className="timing__big">{speedWords(h.before.medianUs!, h.after.medianUs!)}</span>}
          <span className="timing__actions">
            <button
              type="button"
              className="timing__btn"
              onClick={() => makeFasterByName(focus.file, focus.fnName, nextStep)}
            >
              {nextStep ? 'Try viper' : 'Make faster…'}
            </button>
            <button
              type="button"
              className="timing__btn timing__btn--go"
              onClick={() => timeAgain(focus.file, focus.fnName, last?.args ?? '')}
            >
              Time again
            </button>
          </span>
        </div>
      </div>
      {runs.length > 1 && (
        <div className="timing__hist" aria-label="Earlier runs">
          <b>Earlier runs</b>
          {[...runs]
            .reverse()
            .slice(0, 8)
            .map((r) => (
              <span key={r.id}>
                {new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{' '}
                {labelWords(r.label).padEnd(12)} {r.medianUs != null ? formatUs(r.medianUs) : 'failed'}
              </span>
            ))}
        </div>
      )}
    </div>
  )
}
