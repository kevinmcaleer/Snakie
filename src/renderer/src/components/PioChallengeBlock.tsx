/**
 * A PIO CHALLENGE IN A LESSON (epic #1480, Learning PIO, Kev's pick A).
 *
 * "Blink at 2 Hz": the goals as a list, checked by running the program in the
 * editor through the PIO emulator (shared/pio/challenge.ts). A miss says what
 * was measured and by how much, then shows the hint. "Show me one way" opens
 * a working answer beside the learner's own file to compare. The footer's
 * green button runs the check until it passes (lib/pio-challenge.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { challengeGoals, checkPioChallenge, parsePioChallenge } from '../../../shared/pio/challenge'
import { registerChallenge, setChallengeResult, useChallengeResult } from '../lib/pio-challenge'
import { getActiveEditor } from './editorBridge'
import { useWorkspace } from '../store/workspace'
import { useTutorials } from '../store/tutorials'
import { openPioWorkbench } from '../lib/pio-tab'

const Tick = (): JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M3 8.5l3.2 3L13 4.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/** `code` in a hint or a check, as <code>. */
function Words({ text }: { text: string }): JSX.Element {
  return (
    <>
      {text
        .split(/(`[^`]+`)/)
        .map((part, i) =>
          part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
            <code key={i}>{part.slice(1, -1)}</code>
          ) : (
            <span key={i}>{part}</span>
          )
        )}
    </>
  )
}

export function PioChallengeBlock({ source, id }: { source: string; id: string }): JSX.Element {
  const c = useMemo(() => parsePioChallenge(source), [source])
  // Same key in the side panel and the phone sheet: one result for both.
  const key = `${id}:${source}`
  const goals = useMemo(() => challengeGoals(c), [c])
  const result = useChallengeResult(key)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(false)
  const { openBuffer } = useWorkspace()
  const t = useTutorials()
  const box = useRef<HTMLDivElement>(null)

  const run = useCallback((): void => {
    const code = getActiveEditor()?.getModel()?.getValue() ?? ''
    setBusy(true)
    // Let "Checking…" paint first: a slow program can take a moment.
    setTimeout(() => {
      setChallengeResult(key, checkPioChallenge(c, code))
      setBusy(false)
      box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 30)
  }, [c, key])

  useEffect(() => registerChallenge({ key, button: c.button, run }), [key, c.button, run])

  const showAnswer = (): void => {
    if (!c.answer) return
    openBuffer('one-way.py', c.answer)
    setShown(true)
  }

  const rows = result?.checks.length
    ? result.checks
    : goals.map((text) => ({ ok: null as boolean | null, text }))

  return (
    <div className={`lsn-chal${result?.passed ? ' is-passed' : ''}`} ref={box}>
      <p className="lsn-quiz__cap">Challenge · Snakie checks the timing for you</p>
      {result?.passed && (
        <p className="lsn-chal__pass" role="status">
          <Tick />
          <span>
            <b>You did it.</b> {result.summary.replace(/^You did it\.\s*/, '')}
          </span>
        </p>
      )}
      {result?.problem && (
        <p className="lsn-chal__problem" role="status">
          {result.problem}
        </p>
      )}
      <ul className="lsn-chal__list" aria-live="polite">
        {rows.map((r) => (
          <li key={r.text} className={r.ok === null ? '' : r.ok ? 'is-ok' : 'is-miss'}>
            <span className="lsn-chal__dot" aria-hidden="true">
              {r.ok === null ? '' : r.ok ? <Tick /> : '!'}
            </span>
            <span>
              <Words text={r.text} />
            </span>
          </li>
        ))}
      </ul>
      {result?.note && <p className="lsn-chal__note">{result.note}</p>}
      {result && !result.passed && c.hint && (
        <p className="lsn-chal__hint">
          <b>Hint.</b> <Words text={c.hint} />
        </p>
      )}
      {busy && <p className="lsn-chal__note">Checking…</p>}
      <div className="lsn-chal__acts">
        <button type="button" className="lsn-chal__btn" onClick={() => openPioWorkbench(null)}>
          Step through it
        </button>
        {c.answer && (
          <button type="button" className="lsn-chal__btn" onClick={showAnswer}>
            Show me one way
          </button>
        )}
        {!result?.passed && (
          <button type="button" className="lsn-link" onClick={t.next}>
            Skip for now
          </button>
        )}
      </div>
      {shown && (
        <p className="lsn-chal__note">
          One way is open as one-way.py, beside your file. Compare them, then switch back to yours.
        </p>
      )}
      {c.errors.length > 0 && (
        <p className="lsn-chal__note">
          This challenge has lines Snakie doesn&apos;t understand: {c.errors.join('; ')}
        </p>
      )}
    </div>
  )
}
