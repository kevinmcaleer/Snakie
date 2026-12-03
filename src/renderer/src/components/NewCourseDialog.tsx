/**
 * "Make a course" (#1561): a name and a starting point before the builder
 * opens, instead of dropping the teacher into an untitled blank course.
 *
 *   - A copy of one of Snakie's courses (the quickest way to a first class)
 *   - A blank course (one lesson with the usual steps)
 *   - A course zip (one they or a colleague downloaded)
 * and which board pupils will use, so Run goes to the virtual board with no
 * question when the class has no kit.
 */
import { useState } from 'react'
import { useCourseBuilder, docFromBundled } from '../store/course-builder'
import { useTutorials } from '../store/tutorials'
import { newCourse } from '../../../shared/course-doc'
import { readCourseZip } from './TeacherCoursesCard'
import { IClose } from './course-icons'
import './CourseBuilder.css'
import './CourseBuilderPage.css'

type Start = 'copy' | 'blank' | 'zip'

export function NewCourseDialog({ onClose, initialStart = 'copy' }: { onClose: () => void; initialStart?: Start }): JSX.Element {
  const b = useCourseBuilder()
  const t = useTutorials()
  const [title, setTitle] = useState('')
  const [start, setStart] = useState<Start>(initialStart)
  const [copyId, setCopyId] = useState(t.courses[0]?.id ?? '')
  const [board, setBoard] = useState<'virtual' | 'any'>('virtual')
  const [error, setError] = useState<string | null>(null)

  const make = async (): Promise<void> => {
    setError(null)
    const name = title.trim()
    let doc
    if (start === 'zip') {
      const r = await readCourseZip()
      if (!r) return
      if ('error' in r) return setError(r.error)
      doc = r
    } else if (start === 'copy') {
      const c = t.courses.find((x) => x.id === copyId) ?? t.courses[0]
      doc = c ? docFromBundled(c) : newCourse()
    } else {
      doc = newCourse()
    }
    b.addCourse({ ...doc, title: name || doc.title, board, updatedAt: Date.now() })
    onClose()
  }

  const opt = (value: Start, head: string, hint: JSX.Element | string): JSX.Element => (
    <label className={`cb-opt${start === value ? ' is-on' : ''}`}>
      <input type="radio" name="cb-new-start" checked={start === value} onChange={() => setStart(value)} />
      <span>
        <b>{head}</b>
        <small>{hint}</small>
      </span>
    </label>
  )

  return (
    <div className="cb-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="cb-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cb-new-h"
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="cb-modal__head">
          <h2 id="cb-new-h">Make a course</h2>
          <button type="button" className="cb-icon" aria-label="Close" onClick={onClose}>
            <IClose />
          </button>
        </div>
        <div className="cb-modal__body">
          <div className="cb-field">
            <label htmlFor="cb-new-title">What’s it called?</label>
            <input
              id="cb-new-title"
              className="cb-input"
              value={title}
              placeholder="Year 8 robotics"
              autoFocus
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void make()}
            />
          </div>
          <div className="cb-field" role="radiogroup" aria-label="Start from">
            <span className="cb-label">Start from</span>
            {opt(
              'copy',
              'A copy of one of Snakie’s courses',
              <>
                <select
                  className="cb-input cb-input--inline"
                  aria-label="Course to copy"
                  value={copyId}
                  onFocus={() => setStart('copy')}
                  onChange={(e) => {
                    setCopyId(e.target.value)
                    setStart('copy')
                  }}
                >
                  {t.courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.lessons.length} lessons)
                    </option>
                  ))}
                </select>
                Reorder, cut and change its lessons.
              </>
            )}
            {opt('blank', 'A blank course', 'One empty lesson with the usual steps: what you’ll do, try it, challenge.')}
            {opt('zip', 'A course zip', 'One you or a colleague downloaded from Snakie. You’ll pick the file next.')}
          </div>
          <div className="cb-field">
            <span className="cb-label">Pupils will use</span>
            <span className="cb-seg" role="radiogroup" aria-label="Pupils will use">
              <button type="button" role="radio" aria-checked={board === 'virtual'} className={board === 'virtual' ? 'is-on' : ''} onClick={() => setBoard('virtual')}>
                The virtual board
              </button>
              <button type="button" role="radio" aria-checked={board === 'any'} className={board === 'any' ? 'is-on' : ''} onClick={() => setBoard('any')}>
                A real board or the virtual one
              </button>
            </span>
            <p className="cb-hint">
              {board === 'virtual'
                ? 'Run goes straight to the virtual board, so a class with no kit never sees a question.'
                : 'Pupils with a board plugged in use it; everyone else gets the virtual board.'}
            </p>
          </div>
          {error && (
            <p className="cb-entry__err" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="cb-modal__foot">
          <span className="cb-grow" />
          <button type="button" className="cb-btn cb-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="cb-btn cb-btn--go" onClick={() => void make()}>
            {start === 'zip' ? 'Choose the zip' : 'Make the course'}
          </button>
        </div>
      </div>
    </div>
  )
}
