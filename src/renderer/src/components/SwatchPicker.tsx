import { useEffect, useRef, useState } from 'react'
import './SwatchPicker.css'

/** A colour well (native `<input type="color">`) + quick-pick swatches of the colours
 *  already in use. Shared by the Part Editor and the Robot View's link-colour control.
 *
 *  The browser reports every step of a drag inside the picker. With `onPreview` those
 *  steps go there and `onChange` is called once, with the colour that was settled on;
 *  without it, `onChange` gets every step. */
export function SwatchPicker({
  value,
  fallback,
  used,
  onChange,
  onPreview,
  ariaLabel
}: {
  value?: string
  fallback: string
  used: string[]
  onChange: (c: string) => void
  onPreview?: (c: string) => void
  ariaLabel?: string
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  // The colour being dragged over, until it is settled on.
  const [draft, setDraft] = useState<string | null>(null)
  const settleRef = useRef<(() => void) | null>(null)

  // React's onChange is the native `input` event. The native `change` event, which
  // means the picker was closed or let go of, has to be listened for directly.
  useEffect(() => {
    const el = inputRef.current
    const settle = (): void => settleRef.current?.()
    el?.addEventListener('change', settle)
    return () => {
      el?.removeEventListener('change', settle)
      settle() // closed mid-drag, such as by selecting another part: keep the colour
    }
  }, [])

  const pick = (c: string): void => {
    if (!onPreview) return onChange(c)
    setDraft(c)
    settleRef.current = () => {
      settleRef.current = null
      setDraft(null)
      onChange(c)
    }
    onPreview(c)
  }

  const shown = draft ?? value ?? ''
  return (
    <div className="swatchpick">
      <input
        ref={inputRef}
        type="color"
        value={/^#[0-9a-f]{6}$/i.test(shown) ? shown : fallback}
        onChange={(e) => pick(e.target.value)}
        aria-label={ariaLabel}
      />
      {used.length > 0 && (
        <div className="swatchpick__row">
          {used.map((c) => (
            <button
              key={c}
              type="button"
              className="swatchpick__chip"
              style={{ background: c }}
              title={c}
              aria-label={`Use ${c}`}
              onClick={() => onChange(c)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
