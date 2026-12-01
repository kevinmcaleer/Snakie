/**
 * INSERT QUIZ (#1423): a small form for one multiple-choice question, so a
 * teacher never has to learn the fenced `quiz` syntax. Writes the same block
 * the lessons panel and kevsrobots.com read (shared/quiz.ts).
 */
import { useState } from 'react'
import { emptyQuiz, quizDraftProblems, quizToMarkdown, type QuizDraft } from '../../../shared/course-doc'
import { IClose, IPlus, IQuiz, ITick } from './course-icons'
import './CourseBuilder.css'

export function QuizFormDialog({
  initial,
  onSave,
  onClose
}: {
  initial?: QuizDraft | null
  onSave: (markdown: string) => void
  onClose: () => void
}): JSX.Element {
  const [q, setQ] = useState<QuizDraft>(() => initial ?? emptyQuiz())
  const [tried, setTried] = useState(false)
  const problems = quizDraftProblems(q)
  const setAnswer = (i: number, patch: Partial<QuizDraft['answers'][number]>): void =>
    setQ((d) => ({
      ...d,
      answers: d.answers.map((a, j) => (j === i ? { ...a, ...patch } : patch.correct ? { ...a, correct: false } : a))
    }))
  const save = (): void => {
    setTried(true)
    if (problems.length) return
    onSave(quizToMarkdown(q))
  }
  return (
    <div className="cb-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cb-modal" role="dialog" aria-modal="true" aria-labelledby="cb-quiz-h" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="cb-modal__head">
          <h2 id="cb-quiz-h">{initial ? 'Edit quiz' : 'Insert quiz'}</h2>
          <button type="button" className="cb-icon" aria-label="Close" onClick={onClose}>
            <IClose />
          </button>
        </div>
        <div className="cb-modal__body">
          <div className="cb-field">
            <label htmlFor="cb-q-prompt">Question</label>
            <input id="cb-q-prompt" className="cb-input" autoFocus value={q.prompt} placeholder="What will this code do?" onChange={(e) => setQ({ ...q, prompt: e.target.value })} />
          </div>
          <div className="cb-field">
            <label className="cb-label" htmlFor="cb-q-code">
              Code to show <small>optional, for “what will this do?” questions</small>
            </label>
            <textarea
              id="cb-q-code"
              className="cb-input cb-input--code"
              rows={4}
              spellCheck={false}
              value={q.code}
              onChange={(e) => setQ({ ...q, code: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && !e.shiftKey) {
                  e.preventDefault()
                  const t = e.currentTarget
                  const s = t.selectionStart
                  const v = q.code.slice(0, s) + '    ' + q.code.slice(t.selectionEnd)
                  setQ({ ...q, code: v })
                  requestAnimationFrame(() => t.setSelectionRange(s + 4, s + 4))
                }
              }}
            />
          </div>
          <div className="cb-field" role="radiogroup" aria-label="Answers: pick the right one">
            <span className="cb-label">
              Answers <small>pick the right one</small>
            </span>
            {q.answers.map((a, i) => (
              <div className="cb-ansrow" key={i}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={a.correct}
                  aria-label={`Answer ${i + 1} is the right one`}
                  className={`cb-radio${a.correct ? ' is-on' : ''}`}
                  onClick={() => setAnswer(i, { correct: true })}
                />
                <input className="cb-input" value={a.text} aria-label={`Answer ${i + 1}`} placeholder={`Answer ${i + 1}`} onChange={(e) => setAnswer(i, { text: e.target.value })} />
                <span className={`cb-ansrow__ok${a.correct ? '' : ' is-off'}`}>
                  <ITick /> Correct
                </span>
                <button
                  type="button"
                  className="cb-icon"
                  title="Remove this answer"
                  aria-label={`Remove answer ${i + 1}`}
                  onClick={() => setQ((d) => ({ ...d, answers: d.answers.filter((_, j) => j !== i) }))}
                >
                  <IClose />
                </button>
              </div>
            ))}
            <button type="button" className="cb-btn cb-btn--ghost" style={{ color: 'var(--greentext)' }} onClick={() => setQ((d) => ({ ...d, answers: [...d.answers, { text: '', correct: false }] }))}>
              <IPlus />
              Add an answer
            </button>
          </div>
          <div className="cb-field">
            <label htmlFor="cb-q-ex">
              Explanation <small style={{ fontWeight: 500, color: 'var(--txt2)' }}>shown after they answer</small>
            </label>
            <input id="cb-q-ex" className="cb-input" value={q.explanation} placeholder="Why the right answer is right" onChange={(e) => setQ({ ...q, explanation: e.target.value })} />
          </div>
          {tried && problems.length > 0 && (
            <ul className="cb-problems" role="alert">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="cb-modal__foot">
          <span className="cb-grow">Saved as a quiz block in the lesson’s markdown.</span>
          <button type="button" className="cb-btn cb-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="cb-btn cb-btn--go" onClick={save}>
            <IQuiz />
            {initial ? 'Save quiz' : 'Insert quiz'}
          </button>
        </div>
      </div>
    </div>
  )
}
