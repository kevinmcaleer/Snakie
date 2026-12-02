import { Fragment } from 'react'
import {
  applyErrorFix,
  dismissLastError,
  goToErrorLine,
  useLastError
} from '../lib/error-card-store'
import { useAiAccess } from '../lib/ai-access'
import { askAiAboutError } from '../lib/ask-ai'
import { dispatchMenuCommand, dispatchOpenHelp, dispatchOpenView } from './editorBridge'
import './ErrorCard.css'

/**
 * EXPLAIN THIS ERROR: THE CARD UNDER THE CONSOLE (#1409, #1367, epic #1407)
 *
 * Shown when a Run stops with a traceback. Plain words first, with no network;
 * one green action (the fix, or the line); "Ask AI about this" only where AI is
 * allowed, and absent (not greyed out) where it isn't, with a line saying
 * exactly what it sends. The board's traceback stays in the console above it.
 */
export function ErrorCard(): JSX.Element | null {
  const last = useLastError()
  const access = useAiAccess()
  if (!last || last.dismissed) return null
  const { card } = last
  const ai = access === 'on'

  if (last.fixed) {
    return (
      <div className="err-card err-card--fixed" role="status">
        <div className="err-card__title">Fixed. Run it again to check.</div>
        <div className="err-card__row">
          <button
            type="button"
            className="err-card__btn err-card__btn--go"
            onClick={() => dispatchMenuCommand('device.run')}
          >
            Run again
          </button>
          <button
            type="button"
            className="err-card__close"
            aria-label="Close"
            onClick={dismissLastError}
          >
            ✕
          </button>
        </div>
      </div>
    )
  }

  const showLine = card.line !== null
  return (
    <div className="err-card" role="alert" aria-label={`${card.error} explained`}>
      <button
        type="button"
        className="err-card__close err-card__close--corner"
        aria-label="Close the explanation"
        title="Close"
        onClick={dismissLastError}
      >
        ✕
      </button>
      <div className="err-card__kicker">
        <span className="err-card__dot" aria-hidden="true" />
        {card.error}
        {card.line !== null ? ` · line ${card.line}` : ''}
      </div>
      <div className="err-card__title">
        <Code text={card.title} />
      </div>
      <p className="err-card__body">
        <Code text={card.body} />
      </p>
      <div className="err-card__row">
        {card.fix && (
          <button
            type="button"
            className="err-card__btn err-card__btn--go"
            onClick={() => applyErrorFix()}
          >
            {card.fix.label}
          </button>
        )}
        {card.action === 'libraries' && (
          <button
            type="button"
            className={`err-card__btn${card.fix ? '' : ' err-card__btn--go'}`}
            onClick={() => dispatchOpenView('packages')}
          >
            Get libraries
          </button>
        )}
        {showLine && (
          <button
            type="button"
            className={`err-card__btn${card.fix || card.action ? '' : ' err-card__btn--go'}`}
            onClick={goToErrorLine}
          >
            Go to line {card.line}
          </button>
        )}
        {ai && (
          <button type="button" className="err-card__btn" onClick={askAiAboutError}>
            <span className="err-card__spark" aria-hidden="true">
              ✦
            </span>
            Ask AI about this
          </button>
        )}
        {card.helpId && (
          <button
            type="button"
            className="err-card__link"
            onClick={() => dispatchOpenHelp(card.helpId!)}
          >
            {card.helpLabel ?? 'Help'} ›
          </button>
        )}
      </div>
      {ai && (
        <p className="err-card__fine">
          Ask AI sends only this error and the lines just above it
          {last.fileName ? ` in ${last.fileName}` : ''}, using your own AI account.
        </p>
      )}
    </div>
  )
}

/** `backticks` in the rules' words become code. */
function Code({ text }: { text: string }): JSX.Element {
  const parts = text.split('`')
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : <Fragment key={i}>{p}</Fragment>))}
    </>
  )
}
