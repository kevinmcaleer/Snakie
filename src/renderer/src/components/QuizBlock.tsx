/**
 * QUIZ BLOCK (#1419): a fenced `quiz` answered in the lesson panel.
 *
 * Works offline: the answers are in the lesson. A wrong pick is marked with a
 * cross, words and a dashed border (never colour alone) and every answer stays
 * tappable, so the learner simply tries again. A right pick shows the
 * explanation. Results go to the tutorials store, which is the one hook the
 * class view (classroom epic) can read later; nothing leaves the device.
 */
import { useMemo, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { parseQuiz } from '../../../shared/quiz'
import { useTutorials } from '../store/tutorials'

const KEYS = 'ABCDEFGH'

/** Inline markdown (`code`, **bold**) in prompts, answers and explanations. */
function Inline({ text }: { text: string }): JSX.Element {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parseInline(text ?? '', { async: false }) as string),
    [text]
  )
  return <span dangerouslySetInnerHTML={{ __html: html }} />
}

const Tick = (): JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const Cross = (): JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
)

export function QuizBlock({ source, idPrefix }: { source: string; idPrefix: string }): JSX.Element {
  const { questions, problems } = useMemo(() => parseQuiz(source), [source])
  const { answerQuiz } = useTutorials()
  // Per question: the answers picked so far, in order.
  const [picked, setPicked] = useState<Record<number, number[]>>({})

  if (problems.length) {
    return (
      <div className="lsn-quiz lsn-quiz--broken" role="note">
        <p className="lsn-quiz__cap">This quiz needs fixing before it can be answered</p>
        <ul>
          {problems.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
        <pre className="lsn-quiz__raw">{source}</pre>
      </div>
    )
  }

  return (
    <div className="lsn-quiz">
      <p className="lsn-quiz__cap">
        Quick quiz · {questions.length} question{questions.length === 1 ? '' : 's'}
      </p>
      {questions.map((q, qi) => {
        const picks = picked[qi] ?? []
        const last = picks[picks.length - 1]
        const solved = last !== undefined && q.answers[last]?.correct
        const pick = (ai: number): void => {
          setPicked((m) => ({ ...m, [qi]: [...(m[qi] ?? []), ai] }))
          // Right first time is what counts as "got it".
          answerQuiz(`${idPrefix}:${qi}`, q.answers[ai].correct && picks.length === 0)
        }
        return (
          <div className="lsn-quiz__q" key={qi} role="group" aria-label={q.prompt}>
            <p className="lsn-quiz__prompt">
              <Inline text={q.prompt} />
            </p>
            {q.code && <pre className="lsn-quiz__code">{q.code}</pre>}
            {q.answers.map((a, ai) => {
              const chosen = picks.includes(ai)
              const state = chosen ? (a.correct ? 'right' : 'wrong') : ''
              return (
                <button
                  key={ai}
                  type="button"
                  className={`lsn-ans${state ? ` is-${state}` : ''}`}
                  onClick={() => pick(ai)}
                  aria-pressed={chosen}
                >
                  <span className="lsn-ans__key" aria-hidden="true">
                    {KEYS[ai] ?? ai + 1}
                  </span>
                  <span className="lsn-ans__text">
                    <Inline text={a.text} />
                  </span>
                  {state === 'right' && (
                    <span className="lsn-ans__mark">
                      <Tick />
                      Right
                    </span>
                  )}
                  {state === 'wrong' && (
                    <span className="lsn-ans__mark">
                      <Cross />
                      Not this one
                    </span>
                  )}
                </button>
              )
            })}
            <div aria-live="polite">
              {solved ? (
                <div className="lsn-fb lsn-fb--right">
                  <Tick />
                  <div>
                    <b>That&apos;s right.</b> {q.explanation && <Inline text={q.explanation} />}
                  </div>
                </div>
              ) : last !== undefined ? (
                <div className="lsn-fb lsn-fb--wrong">
                  <Cross />
                  <div>
                    <b>Not quite. Try another answer.</b>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}
