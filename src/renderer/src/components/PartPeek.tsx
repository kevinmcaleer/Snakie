import { useLayoutEffect, useRef, useState, type JSX, type PointerEvent as ReactPointerEvent } from 'react'
import { PartTierChip } from './PartTierChip'
import { partGlance, partKeyPins } from './part-details'
import { runsMicroPython, WIRING_ONLY } from '../../../shared/part-community'
import { partHasRearImage, type PartDefinition } from '../../../shared/part'
import type { PartTier } from '../../../shared/part-tier'
import './catalogue-tokens.css'
import './PartPeek.css'

/**
 * THE PEEK CARD — the middle of the catalogue's three stages.
 * =============================================================================
 *
 * Grid → peek → full page, the way a streaming app browses: rest the pointer on a
 * card for a moment (or tap it) and it grows into this preview, with the facts
 * you'd decide on, a + that drops the part into the picks tray at the top, and a
 * chevron that opens the full product page. Esc, or moving away, puts it back.
 *
 * On a touch screen it is a bottom sheet instead: there is no pointer to move
 * away, and a sheet is what a thumb expects. Unique `ppk__` BEM prefix.
 */

export interface PartPeekProps {
  part: PartDefinition
  tier: PartTier
  /** In the picks tray already. */
  picked: boolean
  onTogglePick: () => void
  /** Open the full product page. */
  onMore: () => void
  onClose: () => void
  /** The card it grows out of, in pixels inside the catalogue panel. Absent ⇒ the
   *  bottom-sheet form. */
  anchor?: { left: number; top: number; width: number; height: number } | null
  /** The panel's size, so a peek near an edge stays inside it. */
  bounds?: { width: number; height: number }
  /** Keep the peek open while the pointer is over it. */
  onPointerEnter?: (e: ReactPointerEvent) => void
  onPointerLeave?: (e: ReactPointerEvent) => void
}

export const PEEK_WIDTH = 340

export function PartPeek({
  part,
  tier,
  picked,
  onTogglePick,
  onMore,
  onClose,
  anchor,
  bounds,
  onPointerEnter,
  onPointerLeave
}: PartPeekProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const sheet = !anchor
  const [face, setFace] = useState<'front' | 'rear'>('front')
  const rear = partHasRearImage(part) ? part.rear?.imageData : undefined
  const img = face === 'rear' && rear ? rear : part.imageData
  const glance = partGlance(part, 3)
  const { pins, more } = partKeyPins(part)
  const by = [part.family, part.manufacturer].filter(Boolean).join(' · ')

  // Centre over the card, then keep the whole peek inside the panel once its real
  // height is known.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    if (!anchor || !bounds) return
    const h = ref.current?.offsetHeight ?? 420
    const left = Math.min(Math.max(anchor.left + anchor.width / 2 - PEEK_WIDTH / 2, 12), bounds.width - PEEK_WIDTH - 12)
    const top = Math.min(Math.max(anchor.top - 24, 12), Math.max(12, bounds.height - h - 12))
    setPos({ left, top })
  }, [anchor, bounds])

  return (
    <div
      ref={ref}
      className={`ppk${sheet ? ' ppk--sheet' : ''}`}
      role="dialog"
      aria-label={`${part.name} preview`}
      style={sheet ? undefined : { left: pos?.left ?? -9999, top: pos?.top ?? 0, width: PEEK_WIDTH }}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {sheet && <button type="button" className="ppk__grip" onClick={onClose} aria-label="Close the preview" />}
      <div className="ppk__photo">
        {img ? (
          <img src={img} alt="" draggable={false} />
        ) : (
          <span className="ppk__noimg" style={{ background: part.pcbColor || '#2f6b4e' }} aria-hidden="true">
            {(part.name || '?').slice(0, 2).toUpperCase()}
          </span>
        )}
        {rear && (
          <div className="ppk__faces" role="group" aria-label="Which side">
            {(['front', 'rear'] as const).map((f) => (
              <button
                key={f}
                type="button"
                className={`ppk__face${face === f ? ' is-on' : ''}`}
                aria-pressed={face === f}
                onClick={() => setFace(f)}
              >
                {f === 'front' ? 'Front' : 'Back'}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="ppk__body">
        <h3 className="ppk__name">{part.name}</h3>
        <div className="ppk__by">
          {by && <span>{by}</span>}
          <PartTierChip tier={tier} />
        </div>
        {part.description && <p className="ppk__desc">{part.description}</p>}
        {glance.length > 0 && (
          <div className="ppk__facts">
            {glance.map((g) => (
              <span className="ppk__fact" key={g.label}>
                {g.value} <small>{g.label}</small>
              </span>
            ))}
          </div>
        )}
        {pins.length > 0 && (
          <div className="ppk__pins" aria-label="Pins you'll wire">
            {pins.map((p) => (
              <span key={p.name} className={`ppk__pin ppk__pin--${p.kind}`}>
                {p.name}
              </span>
            ))}
            {more > 0 && <span className="ppk__more-pins">+ {more} more</span>}
          </div>
        )}
        {!runsMicroPython(part) && <p className="ppk__note">{WIRING_ONLY}</p>}
        <div className="ppk__acts">
          <button
            type="button"
            className={`ppk__pick${picked ? ' is-on' : ''}`}
            aria-pressed={picked}
            onClick={onTogglePick}
            title={picked ? 'Take it out of your picks' : 'Add it to your picks at the top'}
          >
            {picked ? '✓ Picked' : '+ Add'}
          </button>
          <span className="ppk__spacer" />
          <button
            type="button"
            className="ppk__open pcat__more"
            onClick={onMore}
            aria-label={`More about ${part.name}`}
            title="More about it"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M6 9.5l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        <p className="ppk__hint">
          {sheet ? 'Tap the bar or outside to close' : <>Move away or press <kbd>Esc</kbd> to close</>}
        </p>
      </div>
    </div>
  )
}
