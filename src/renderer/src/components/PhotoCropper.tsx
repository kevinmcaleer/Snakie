import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { dragCrop, fitInside, type CropHandle, type CropRect } from './photo-crop'
import './PhotoCropper.css'

const HANDLES: { id: Exclude<CropHandle, 'move'>; label: string }[] = [
  { id: 'nw', label: 'Top left corner' },
  { id: 'n', label: 'Top edge' },
  { id: 'ne', label: 'Top right corner' },
  { id: 'e', label: 'Right edge' },
  { id: 'se', label: 'Bottom right corner' },
  { id: 's', label: 'Bottom edge' },
  { id: 'sw', label: 'Bottom left corner' },
  { id: 'w', label: 'Left edge' }
]
const KEY_STEP = 0.01

/**
 * The crop frame: the whole photo, faded outside a rectangle with a handle on
 * every side and corner. Drag a handle to resize, drag inside to move, or use
 * the arrow keys on a focused handle. It only reports the rectangle; the editor
 * applies it, so the frame can be reopened and changed as often as needed.
 */
export function PhotoCropper({
  src,
  rect,
  onChange
}: {
  src: string
  rect: CropRect
  onChange: (rect: CropRect) => void
}): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const drag = useRef<{ handle: CropHandle; x: number; y: number; rect: CropRect } | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = (): void => setBox({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Room for the handles' touch areas around the photo.
  const fit = fitInside(natural.w, natural.h, box.w, box.h, 28)
  const ready = natural.w > 0 && box.w > 0

  const down = (handle: CropHandle) => (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { handle, x: e.clientX, y: e.clientY, rect }
  }
  const move = (e: ReactPointerEvent<HTMLElement>): void => {
    const d = drag.current
    if (!d || !fit.w || !fit.h) return
    onChange(dragCrop(d.rect, d.handle, (e.clientX - d.x) / fit.w, (e.clientY - d.y) / fit.h))
  }
  const up = (): void => {
    drag.current = null
  }
  const key = (handle: CropHandle) => (e: React.KeyboardEvent) => {
    const dx = e.key === 'ArrowLeft' ? -KEY_STEP : e.key === 'ArrowRight' ? KEY_STEP : 0
    const dy = e.key === 'ArrowUp' ? -KEY_STEP : e.key === 'ArrowDown' ? KEY_STEP : 0
    if (!dx && !dy) return
    e.preventDefault()
    onChange(dragCrop(rect, handle, dx, dy))
  }

  const left = fit.x + rect.x0 * fit.w
  const top = fit.y + rect.y0 * fit.h
  const width = (rect.x1 - rect.x0) * fit.w
  const height = (rect.y1 - rect.y0) * fit.h

  return (
    <div className="pcrop" ref={wrapRef}>
      <img
        className="pcrop__img"
        src={src}
        alt="The photo being cropped"
        draggable={false}
        onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        style={{ left: fit.x, top: fit.y, width: fit.w, height: fit.h, visibility: ready ? 'visible' : 'hidden' }}
      />
      {ready && (
        <>
          {/* What the crop leaves out, faded. */}
          <div className="pcrop__fade" style={{ left: fit.x, top: fit.y, width: fit.w, height: top - fit.y }} />
          <div className="pcrop__fade" style={{ left: fit.x, top: top + height, width: fit.w, height: fit.y + fit.h - top - height }} />
          <div className="pcrop__fade" style={{ left: fit.x, top, width: left - fit.x, height }} />
          <div className="pcrop__fade" style={{ left: left + width, top, width: fit.x + fit.w - left - width, height }} />
          <div
            className="pcrop__frame"
            role="group"
            aria-label="Crop frame"
            style={{ left, top, width, height }}
            onPointerDown={down('move')}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          >
            {HANDLES.map((h) => (
              <button
                key={h.id}
                type="button"
                className={`pcrop__handle pcrop__handle--${h.id}`}
                aria-label={h.label}
                onPointerDown={down(h.id)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
                onKeyDown={key(h.id)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
