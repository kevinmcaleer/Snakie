import { useState, type JSX } from 'react'
import type { CompletenessItem, PartCompleteness } from '../../../shared/part-completeness'
import type { PartDefinition } from '../../../shared/part'
import { BETTERCAD_URL, contributeCopy, inviteVerb, suggestionUrl } from './part-contribute'
import './catalogue-tokens.css'
import './PartContribute.css'

/**
 * INVITING PEOPLE TO FINISH A PART (epic #1436, mockups 3A–3C).
 * =============================================================================
 *
 * Two pieces. `HelpFinish` sits on the part page: a ring for how complete the
 * part is and the few things still missing, each with its own Add. Pressing one
 * opens `ContributeSheet`, which offers the ways to add it: in the part editor
 * (your own copy), as a suggestion on the parts catalogue (a prefilled GitHub
 * issue, so it works without signing in to Snakie), or, for a 3-D model, in
 * BetterCAD. Unique `pcon__` BEM prefix.
 */

const open = (url: string): void => {
  void window.api?.openExternal?.(url).catch(() => undefined)
}

/** The completeness ring: done of total, drawn as an arc. */
export function CompletenessRing({ done, total }: { done: number; total: number }): JSX.Element {
  const c = 2 * Math.PI * 15
  return (
    <svg
      className="pcon__ring"
      viewBox="0 0 36 36"
      role="img"
      aria-label={`${done} of ${total} details added`}
    >
      <circle cx="18" cy="18" r="15" className="pcon__ring-track" />
      <circle
        cx="18"
        cy="18"
        r="15"
        className="pcon__ring-arc"
        strokeDasharray={`${(c * done) / Math.max(total, 1)} ${c}`}
        transform="rotate(-90 18 18)"
      />
      <text x="18" y="22" textAnchor="middle" className="pcon__ring-text">
        {done}/{total}
      </text>
    </svg>
  )
}

/** "Help finish this part": shown on the part page while anything is missing. */
export function HelpFinish({
  score,
  onInvite
}: {
  score: PartCompleteness
  onInvite: (item: CompletenessItem) => void
}): JSX.Element | null {
  if (score.missing.length === 0) return null
  const doneLabels = score.items.filter((i) => i.done).map((i) => i.label.toLowerCase())
  const n = score.missing.length
  return (
    <div className="pcon__finish">
      <div className="pcon__finish-head">
        <CompletenessRing done={score.done} total={score.total} />
        <div>
          <h3 className="pcon__finish-title">Help finish this part</h3>
          <p className="pcon__finish-sub">
            {n === 1 ? 'One thing would make it complete.' : `${n} things would make it complete.`}{' '}
            Anyone can add them.
          </p>
        </div>
      </div>
      <ul className="pcon__rows">
        {score.missing.map((m) => (
          <li className="pcon__row" key={m.id}>
            <span className="pcon__todo" aria-hidden="true" />
            <span className="pcon__row-lab">
              {m.label}
              <small>{contributeCopy(m.id).why}</small>
            </span>
            <button type="button" className="pcon__row-btn" onClick={() => onInvite(m)}>
              {inviteVerb(m.id)}
            </button>
          </li>
        ))}
      </ul>
      {doneLabels.length > 0 && (
        <p className="pcon__done">
          <span aria-hidden="true">✓</span> Already has: {doneLabels.join(', ')}
        </p>
      )}
    </div>
  )
}

type Way = 'editor' | 'suggest' | 'bettercad'

/** The sheet behind every Add: the ways to add this one thing. */
export function ContributeSheet({
  part,
  item,
  onClose,
  onEditCopy
}: {
  part: PartDefinition
  item: CompletenessItem
  onClose: () => void
  /** Open the user's own copy of the part in the part editor. */
  onEditCopy: () => void
}): JSX.Element {
  const copy = contributeCopy(item.id)
  const [way, setWay] = useState<Way>('editor')
  const [note, setNote] = useState('')
  const [sent, setSent] = useState(false)
  const ways: { id: Way; title: string; text: string }[] = [
    {
      id: 'editor',
      title: copy.kind === 'file' ? 'I have a file' : 'Do it in the part editor',
      text:
        copy.kind === 'file'
          ? `Opens your own copy of ${part.name} in the part editor, where you can add it and see it in place.`
          : `Opens your own copy of ${part.name} in the part editor, with everything it already has.`
    },
    {
      id: 'suggest',
      title: copy.suggestLabel,
      text: 'Send it to the parts catalogue as a suggestion. Kev checks it, and you’re credited on the part.'
    },
    ...(item.id === 'model-3d'
      ? [
          {
            id: 'bettercad' as const,
            title: 'Model it in BetterCAD',
            text: 'Draw it from the board outline and holes, then add it here.'
          }
        ]
      : [])
  ]
  const go = (): void => {
    if (way === 'editor') onEditCopy()
    else if (way === 'bettercad') open(BETTERCAD_URL)
    else {
      open(suggestionUrl(part, item, note))
      setSent(true)
    }
  }
  return (
    <div className="pcon__scrim" onClick={onClose}>
      <div
        className="pcon__sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`${item.invite}: ${part.name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pcon__head">
          {part.imageData ? (
            <img src={part.imageData} alt="" />
          ) : (
            <i style={{ background: part.pcbColor || '#2f6b4e' }} />
          )}
          <div>
            <h2 className="pcon__title">
              {item.invite} for {part.name}
            </h2>
            <p className="pcon__why">{copy.why}</p>
          </div>
        </div>
        <div className="pcon__ways" role="radiogroup" aria-label="How to add it">
          {ways.map((w) => (
            <button
              type="button"
              role="radio"
              aria-checked={way === w.id}
              key={w.id}
              className={`pcon__way${way === w.id ? ' is-on' : ''}`}
              onClick={() => setWay(w.id)}
            >
              <span className="pcon__dot" aria-hidden="true" />
              <span>
                <b>{w.title}</b>
                <small>{w.text}</small>
              </span>
            </button>
          ))}
          {way === 'suggest' && (
            <textarea
              className="pcon__note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={copy.placeholder}
              rows={3}
              aria-label={copy.placeholder}
            />
          )}
        </div>
        {sent && (
          <p className="pcon__sent" role="status">
            GitHub should be open with your suggestion written in. Press Submit there to send it.
            Thank you!
          </p>
        )}
        <div className="pcon__foot">
          <span className="pcon__foot-note">
            {way === 'suggest'
              ? 'Opens GitHub with it filled in. You can drop a file onto it there.'
              : 'Nothing is shared until you choose to.'}
          </span>
          <button type="button" className="pcon__later" onClick={onClose}>
            Not now
          </button>
          <button type="button" className="pcon__go" onClick={go}>
            {way === 'editor'
              ? 'Open the part editor'
              : way === 'bettercad'
                ? 'Open BetterCAD'
                : sent
                  ? 'Open it again'
                  : 'Write the suggestion'}
          </button>
        </div>
      </div>
    </div>
  )
}
