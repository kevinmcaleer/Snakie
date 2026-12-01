/** Course settings (#1422): title, description and which lessons pupils see. */
import { useState } from 'react'
import { useCourseBuilder } from '../store/course-builder'
import type { PupilsSee } from '../../../shared/course-doc'
import { IClose } from './course-icons'
import './CourseBuilder.css'

export function CourseSettingsDialog({ onClose }: { onClose: () => void }): JSX.Element | null {
  const b = useCourseBuilder()
  const doc = b.open
  const [title, setTitle] = useState(doc?.title ?? '')
  const [description, setDescription] = useState(doc?.description ?? '')
  const [see, setSee] = useState<PupilsSee>(doc?.pupilsSee ?? 'flag')
  if (!doc) return null
  const save = (): void => {
    b.update((d) => ({ ...d, title: title.trim() || d.title, description: description.trim(), pupilsSee: see }))
    onClose()
  }
  return (
    <div className="cb-scrim" onMouseDown={(e) => e.target === e.currentTarget && save()}>
      <div className="cb-modal" role="dialog" aria-modal="true" aria-labelledby="cb-settings-h" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="cb-modal__head">
          <h2 id="cb-settings-h">Course settings</h2>
          <button type="button" className="cb-icon" aria-label="Close" onClick={onClose}>
            <IClose />
          </button>
        </div>
        <div className="cb-modal__body">
          <div className="cb-field">
            <label htmlFor="cb-set-title">Title</label>
            <input id="cb-set-title" className="cb-input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </div>
          <div className="cb-field">
            <label htmlFor="cb-set-desc">Description</label>
            <textarea id="cb-set-desc" className="cb-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What pupils will make, and how long it takes" />
          </div>
          <div className="cb-field">
            <span className="cb-label">Which lessons pupils see</span>
            <span className="cb-seg" role="radiogroup" aria-label="Which lessons pupils see">
              <button type="button" role="radio" aria-checked={see === 'flag'} className={see === 'flag' ? 'is-on' : ''} onClick={() => setSee('flag')}>
                Up to the flag
              </button>
              <button type="button" role="radio" aria-checked={see === 'all'} className={see === 'all' ? 'is-on' : ''} onClick={() => setSee('all')}>
                All of them
              </button>
            </span>
            <p className="cb-hint">
              {see === 'flag'
                ? 'Lessons after the flag are left out of what pupils download, so they can’t be opened early.'
                : 'Every lesson you haven’t hidden goes to pupils.'}
            </p>
          </div>
        </div>
        <div className="cb-modal__foot">
          <span className="cb-grow" />
          <button type="button" className="cb-btn cb-btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="cb-btn cb-btn--go" onClick={save}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
