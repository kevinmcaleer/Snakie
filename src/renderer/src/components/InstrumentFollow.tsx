import type { JSX, ReactNode } from 'react'
// The switch shares the console bar chips' colours (`--ichip-*`).
import './InstrumentChips.css'
import './InstrumentFollow.css'

/**
 * The row at the top of an output instrument that says who is driving it:
 * "Follow code" (the program), or the person (On / Off, By hand). Every choice
 * is always pressable. The current one is the light chip, like an open chip in
 * the console bar.
 */
export function SourceSwitch<T extends string>({
  label,
  options,
  value,
  onPick
}: {
  /** What the switch is for, for screen readers: "LED control". */
  label: string
  options: readonly { id: T; label: string }[]
  /** The current choice, or null when none of them describes the state. */
  value: T | null
  onPick: (id: T) => void
}): JSX.Element {
  return (
    <div className="isrc" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`isrc__btn${value === o.id ? ' is-sel' : ''}`}
          aria-pressed={value === o.id}
          onClick={() => onPick(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A quiet button that opens the rarely needed controls below it. */
export function MoreToggle({
  open,
  onToggle,
  children
}: {
  open: boolean
  onToggle: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <button type="button" className="imore" aria-expanded={open} onClick={onToggle}>
      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {children}
    </button>
  )
}
