/**
 * The guided Part editor's pieces (Part editor redesign, Snakie 2.0).
 * =============================================================================
 *
 * The editor used to open on a long form (Details, Layers, Inspector, Board).
 * These components let it open on the part instead, and ask for one thing at a
 * time:
 *
 *  - {@link PartStartSheet}: how to start a new part (photo, copy, product page,
 *    blank), with a search so nobody rebuilds a part that already exists.
 *  - {@link GuidePanel}: "Make it better", a checklist built from the
 *    completeness score, each row with the button that does it.
 *  - {@link PinCard}: tap a pin to name it; what it does is a row of chips, and
 *    Snakie guesses the chip from the name.
 *  - {@link PinNamesPanel}: type or paste every pin name in one line.
 *  - {@link CoachHint}: the one-line "what to do now" pill on the canvas.
 *
 * Everything advanced (layers, sizes in mm, corner radius, footprints) stays in
 * the existing panels, now behind "Shape and layers".
 */
import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import type { PartDefinition, PartPin } from '../../../shared/part'
import {
  PIN_ROLES,
  PIN_ROLE_LABEL,
  PIN_ROLE_TONE,
  PIN_ROW_PLACEMENTS,
  PIN_ROW_PLACEMENT_LABEL,
  applyPinRole,
  guessPinRole,
  guessReason,
  parsePinNames,
  roleOfPin,
  type PinRole,
  type PinRowPlacement
} from '../../../shared/pin-guess'
import type { ProductPageResult } from '../../../shared/product-page-fetch'
import './PartGuide.css'

/** The dot for a pin role, coloured by its tone. */
export function RoleDot({ role }: { role: PinRole }): JSX.Element {
  return <i className={`pg-dot pg-dot--${PIN_ROLE_TONE[role]}`} aria-hidden="true" />
}

// --- Coach hint ---------------------------------------------------------------

export function CoachHint({
  step,
  text,
  action,
  onClose
}: {
  step?: string
  text: string
  action?: { label: string; run: () => void }
  onClose: () => void
}): JSX.Element {
  return (
    <div className="pg-hint" role="status">
      {step && <span className="pg-hint__step">{step}</span>}
      <span className="pg-hint__text">{text}</span>
      {action && (
        <button type="button" className="pg-btn pg-btn--next pg-hint__go" onClick={action.run}>
          {action.label}
        </button>
      )}
      <button type="button" className="pg-hint__x" onClick={onClose} aria-label="Hide this tip">
        ✕
      </button>
    </div>
  )
}

// --- Progress ring --------------------------------------------------------------

function Ring({ done, total, size = 52 }: { done: number; total: number; size?: number }): JSX.Element {
  const r = size / 2 - 5
  const c = 2 * Math.PI * r
  const f = total ? done / total : 1
  return (
    <svg className="pg-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="pg-ring__track" strokeWidth="6" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        className="pg-ring__fill"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={`${c * f} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="53%" textAnchor="middle" dominantBaseline="middle" className="pg-ring__text">
        {done}/{total}
      </text>
    </svg>
  )
}

// --- Make it better ---------------------------------------------------------------

export interface GuideItem {
  id: string
  label: string
  /** What's there now, or what to do. */
  sub: string
  done: boolean
  optional?: boolean
  /** The button on the row. Without one, the row opens {@link expand}. */
  action?: { label: string; run: () => void }
  /** Inline content the row opens to (a short field, an existing section). */
  expand?: ReactNode
}

export function GuidePanel({
  items,
  onShapeAndLayers,
  footer,
  children
}: {
  items: GuideItem[]
  onShapeAndLayers: () => void
  /** Shown under the checklist (sharing the part). */
  footer?: ReactNode
  /** Shown above the checklist (the inspector for a selected shape). */
  children?: ReactNode
}): JSX.Element {
  const [openId, setOpenId] = useState<string | null>(null)
  const counted = items.filter((i) => !i.optional)
  const done = counted.filter((i) => i.done).length
  const left = counted.length - done
  const nextId = items.find((i) => !i.done)?.id
  return (
    <aside className="pg-panel" aria-label="Make it better">
      {children}
      <div className="pg-panel__head">
        <Ring done={done} total={counted.length} />
        <div>
          <h3 className="pg-panel__title">Make it better</h3>
          <p className="pg-panel__sub">
            {left === 0
              ? 'Everything is there. Other people can use this part without guessing.'
              : left === 1
                ? 'One more step and other people can use this part without guessing.'
                : `${left} more steps and other people can use this part without guessing.`}
          </p>
        </div>
      </div>
      <ul className="pg-check">
        {items.map((it) => {
          const open = openId === it.id && !!it.expand
          const toggle = (): void => setOpenId(open ? null : it.id)
          return (
            <li
              key={it.id}
              className={`pg-check__row${it.done ? ' is-done' : ''}${it.id === nextId ? ' is-next' : ''}${open ? ' is-open' : ''}`}
            >
              <div className="pg-check__line">
                <span className="pg-check__box" aria-hidden="true">
                  {it.done ? '✓' : ''}
                </span>
                <button type="button" className="pg-check__text" onClick={it.expand ? toggle : it.action?.run}>
                  <span className="pg-check__label">{it.label}</span>
                  <span className="pg-check__sub">{it.sub}</span>
                </button>
                {it.optional && <span className="pg-check__opt">Optional</span>}
                {it.action ? (
                  <button type="button" className="pg-check__btn" onClick={it.action.run}>
                    {it.action.label}
                  </button>
                ) : it.expand ? (
                  <button type="button" className="pg-check__btn" onClick={toggle} aria-expanded={open}>
                    {open ? 'Close' : it.done ? 'Change' : 'Add'}
                  </button>
                ) : null}
              </div>
              {open && <div className="pg-check__expand">{it.expand}</div>}
            </li>
          )
        })}
      </ul>
      {footer}
      <div className="pg-panel__foot">
        Layers, size and corner radius are in{' '}
        <button type="button" className="pg-link" onClick={onShapeAndLayers}>
          Shape and layers
        </button>
      </div>
    </aside>
  )
}

// --- Pin card -----------------------------------------------------------------------

export function PinCard({
  pin,
  index,
  total,
  roleChosen,
  onRename,
  onRole,
  onPrev,
  onNext,
  onClose,
  onMore,
  nextLabel = 'Next pin'
}: {
  pin: PartPin
  index: number
  total: number
  /** The author picked the chip by hand, so renaming keeps it. */
  roleChosen: boolean
  onRename: (name: string) => void
  onRole: (role: PinRole) => void
  onPrev: () => void
  onNext: () => void
  onClose: () => void
  /** Open the full pin inspector (numbers, GPIO, capabilities, shape). */
  onMore: () => void
  nextLabel?: string
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  // A new pin → put the cursor in its name, ready to type over the placeholder.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.select()
  }, [index])
  const role = roleOfPin(pin)
  const guess = guessPinRole(pin.name ?? '')
  const reason = roleChosen
    ? `You picked ${PIN_ROLE_LABEL[role]}.`
    : guess === role || guess === null
      ? guessReason(pin.name ?? '', guess)
      : `Set to ${PIN_ROLE_LABEL[role]}. Tap another chip to change it.`
  return (
    <div className="pg-pin" role="dialog" aria-label={`Pin ${index + 1} of ${total}`}>
      <div className="pg-pin__head">
        <span>
          Pin {index + 1} of {total}
        </span>
        <button type="button" className="pg-pin__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <input
        ref={inputRef}
        className="pg-pin__name"
        value={pin.name ?? ''}
        placeholder="Pin name, as printed on the board"
        aria-label="Pin name"
        spellCheck={false}
        autoCapitalize="characters"
        onChange={(e) => onRename(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
            e.preventDefault()
            onNext()
          } else if (e.key === 'Tab' && e.shiftKey) {
            e.preventDefault()
            onPrev()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
      />
      <div className="pg-pin__q">What does it do?</div>
      <div className="pg-chips" role="radiogroup" aria-label="What does it do?">
        {PIN_ROLES.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={role === r}
            className={`pg-chip${role === r ? ' is-on' : ''}`}
            onClick={() => onRole(r)}
          >
            <RoleDot role={r} />
            {PIN_ROLE_LABEL[r]}
          </button>
        ))}
        <button type="button" className="pg-chip" onClick={onMore}>
          More…
        </button>
      </div>
      <div className="pg-pin__guess">
        <span aria-hidden="true">✦</span>
        <span>{reason}</span>
      </div>
      <div className="pg-pin__foot">
        <span className="pg-pin__keys">Enter or Tab: next pin</span>
        <button type="button" className="pg-btn" onClick={onPrev}>
          ← Back
        </button>
        <button type="button" className="pg-btn pg-btn--next" onClick={onNext}>
          {nextLabel} →
        </button>
      </div>
    </div>
  )
}

// --- Type the pin names ---------------------------------------------------------------

export function PinNamesPanel({
  existingCount,
  initialText = '',
  onApply,
  onCancel
}: {
  existingCount: number
  initialText?: string
  onApply: (pins: PartPin[], names: string[], placement: PinRowPlacement) => void
  onCancel: () => void
}): JSX.Element {
  const [text, setText] = useState(initialText)
  const [placement, setPlacement] = useState<PinRowPlacement>('bottom')
  const [overrides, setOverrides] = useState<Record<number, PinRole>>({})
  const names = useMemo(() => parsePinNames(text), [text])
  const rows = names.map((name, i) => {
    const role = overrides[i] ?? guessPinRole(name) ?? 'io'
    return { name, role }
  })
  const taRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => taRef.current?.focus(), [])
  const apply = (): void => {
    if (!rows.length) {
      taRef.current?.focus()
      return
    }
    const pins = rows.map((r, i) => applyPinRole({ name: r.name, type: 'io', number: i + 1 }, r.role))
    onApply(pins, names, placement)
  }
  return (
    <aside className="pg-panel pg-names" aria-label="Type the pin names">
      <div className="pg-names__head">
        <h3 className="pg-panel__title">Type the pin names</h3>
        <button type="button" className="pg-pin__x" onClick={onCancel} aria-label="Close">
          ✕
        </button>
      </div>
      <p className="pg-panel__sub">
        In order, as printed on the board. Commas, spaces or new lines all work, so you can paste them from a datasheet.
      </p>
      <textarea
        ref={taRef}
        className="pg-names__ta"
        value={text}
        placeholder="VCC, GND, SCL, SDA"
        spellCheck={false}
        aria-label="Pin names"
        onChange={(e) => {
          setText(e.target.value)
          setOverrides({})
        }}
      />
      <div className="pg-pin__q">Where are they?</div>
      <div className="pg-chips" role="radiogroup" aria-label="Where are they?">
        {PIN_ROW_PLACEMENTS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={placement === p}
            className={`pg-chip${placement === p ? ' is-on' : ''}`}
            onClick={() => setPlacement(p)}
          >
            {PIN_ROW_PLACEMENT_LABEL[p]}
          </button>
        ))}
      </div>
      {rows.length > 0 && (
        <>
          <div className="pg-pin__q">
            Snakie&apos;s guesses <span className="pg-muted">(change any that are wrong)</span>
          </div>
          <ol className="pg-names__list">
            {rows.map((r, i) => (
              <li key={`${i}-${r.name}`}>
                <span className="pg-names__n">{i + 1}</span>
                <RoleDot role={r.role} />
                <span className="pg-names__nm">{r.name}</span>
                <select
                  className="pg-names__role"
                  value={r.role}
                  aria-label={`What ${r.name} does`}
                  onChange={(e) => setOverrides((o) => ({ ...o, [i]: e.target.value as PinRole }))}
                >
                  {PIN_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {PIN_ROLE_LABEL[role]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="pg-names__foot">
        {rows.length === 0 ? (
          <span className="pg-muted">Type a name to see the pins appear.</span>
        ) : existingCount > 0 ? (
          <span className="pg-muted">This replaces the {existingCount} pins the part has now.</span>
        ) : null}
        <button type="button" className="pg-btn pg-btn--go" onClick={apply}>
          {rows.length ? `Add ${rows.length} pin${rows.length === 1 ? '' : 's'}` : 'Add pins'}
        </button>
      </div>
    </aside>
  )
}

// --- Start sheet ---------------------------------------------------------------------

export interface StartPart {
  libraryId: string
  libraryName: string
  part: PartDefinition
}

type StartWay = 'photo' | 'copy' | 'product' | 'blank'

export function PartStartSheet({
  parts,
  onPhoto,
  onCopy,
  onProduct,
  onTypePins,
  onBlank,
  onClose,
  fetchProductPage
}: {
  parts: StartPart[]
  onPhoto: (dataUrl: string) => void
  onCopy: (p: StartPart) => void
  onProduct: (res: ProductPageResult) => void
  /** The way out when a shop can't be read and there's no photo. */
  onTypePins: () => void
  onBlank: () => void
  onClose: () => void
  fetchProductPage?: (url: string) => Promise<ProductPageResult>
}): JSX.Element {
  const [way, setWay] = useState<StartWay | null>(null)
  const [query, setQuery] = useState('')
  const [url, setUrl] = useState('')
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useEffect(() => {
    if (way === 'product') urlRef.current?.focus()
    if (way === 'copy') searchRef.current?.focus()
  }, [way])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return parts
      .filter((p) => `${p.part.name} ${p.part.id} ${p.part.manufacturer ?? ''}`.toLowerCase().includes(q))
      .slice(0, 8)
  }, [parts, query])

  const pickPhoto = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' && onPhoto(reader.result)
    reader.onerror = () => setProblem('Snakie couldn’t read that photo. Try a PNG or JPEG.')
    reader.readAsDataURL(file)
  }

  const read = async (): Promise<void> => {
    if (!url.trim()) {
      urlRef.current?.focus()
      return
    }
    if (!fetchProductPage) {
      setProblem('Reading product pages needs the app to be fully loaded. Try again in a moment.')
      return
    }
    setReading(true)
    setProblem(null)
    try {
      const res = await fetchProductPage(url)
      if (res.ok) onProduct(res)
      else setProblem(res.error ?? 'Snakie couldn’t read that page.')
    } finally {
      setReading(false)
    }
  }

  const ways: Array<[StartWay, string, string, string]> = [
    ['photo', '📷', 'Start from a photo', 'Drop in a photo of the board, then click each pin on it.'],
    ['copy', '⧉', 'Copy a part like it', 'Start from a part in the library and change what differs.'],
    ['product', '🔗', 'Paste a product page', 'Snakie reads the name, photo and pin names from the shop page.'],
    ['blank', '▭', 'Draw a blank board', 'Set the size and add the pins yourself.']
  ]
  const choose = (w: StartWay): void => {
    setProblem(null)
    if (w === 'photo') fileRef.current?.click()
    else if (w === 'blank') onBlank()
    setWay(w)
  }

  return (
    <div className="pg-start" role="dialog" aria-modal="true" aria-label="Make a new part">
      <div className="pg-start__scrim" onClick={onClose} aria-hidden="true" />
      <div className="pg-start__sheet">
        <div className="pg-start__grip" aria-hidden="true" />
        <div className="pg-start__top">
          <h2 className="pg-start__title">Make a new part</h2>
          <button type="button" className="pg-pin__x" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <p className="pg-start__lead">How would you like to start? You can change everything later.</p>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ display: 'none' }}
          onChange={pickPhoto}
        />
        <div className="pg-ways">
          {ways.map(([w, icon, title, sub]) => (
            <button
              key={w}
              type="button"
              className={`pg-way${w === 'photo' ? ' is-rec' : ''}${way === w ? ' is-on' : ''}`}
              onClick={() => choose(w)}
            >
              <span className="pg-way__icon" aria-hidden="true">
                {icon}
              </span>
              <span className="pg-way__body">
                <span className="pg-way__title">
                  {title}
                  {w === 'photo' && <span className="pg-way__tag">Quickest</span>}
                </span>
                <span className="pg-way__sub">{sub}</span>
              </span>
            </button>
          ))}
        </div>

        {way === 'product' && (
          <form
            className="pg-start__url"
            onSubmit={(e) => {
              e.preventDefault()
              void read()
            }}
          >
            <input
              ref={urlRef}
              className="pg-input"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://shop.example.com/products/bme280"
              aria-label="Product page address"
              inputMode="url"
            />
            <button type="submit" className="pg-btn pg-btn--go" disabled={reading} aria-busy={reading}>
              {reading ? 'Reading…' : 'Read the page'}
            </button>
          </form>
        )}

        {problem && (
          <div className="pg-start__problem" role="alert">
            <p>{problem}</p>
            {way === 'product' && (
              <div className="pg-start__next">
                <span className="pg-muted">You can still start from what you have:</span>
                <button type="button" className="pg-btn" onClick={() => choose('photo')}>
                  Use a saved photo
                </button>
                <button type="button" className="pg-btn" onClick={onTypePins}>
                  Type the pin names
                </button>
              </div>
            )}
          </div>
        )}

        <label className="pg-start__search">
          <span aria-hidden="true">⌕</span>
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={way === 'copy' ? 'Search the library for a part like it' : 'Or search: BME280, HC-SR04, Pico…'}
            aria-label="Search the parts library"
          />
        </label>
        {query.trim() !== '' && (
          <div className="pg-start__results">
            {matches.length ? (
              <>
                <span className="pg-muted">Already in the library. Pick one to start from a copy:</span>
                <div className="pg-chips">
                  {matches.map((m) => (
                    <button
                      key={`${m.libraryId}/${m.part.id}`}
                      type="button"
                      className="pg-chip"
                      onClick={() => onCopy(m)}
                      title={`${m.part.name} in ${m.libraryName}`}
                    >
                      {m.part.name}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <span className="pg-muted">Nothing called that yet, so you&apos;re making the first one.</span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
