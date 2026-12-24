import type { JSX, ReactNode } from 'react'
import type { PartConnector, PartConnectorKind, PartPin, PartPinShape } from '../../../shared/part'
import { PIN_ROLE_LABEL, roleOfPin } from '../../../shared/pin-guess'
import { RoleDot } from './PartGuide'
import './PartWizard.css'

/**
 * THE GUIDED PART EDITOR: FIVE STEPS (Part creation workflow, 2026-12).
 * =============================================================================
 *
 * The "Make it better" checklist said what a part was missing. These steps say
 * what to do next, one job at a time: Photo, Pins, Sockets, Details, Share.
 * Any step can be tapped at any time, so nobody is trapped in a wizard, and
 * everything advanced is still one tap away in "Shape and layers".
 *
 * This file is the presentational half: the step rail, the footer, and the
 * pickers each step shows. `PartEditor` owns the part and decides what each
 * button does. The pure helpers ({@link PIN_LOOKS}, {@link rowOfPins},
 * {@link firstOpenStep}) are tested in `test/partWizard.test.ts`. `pw` prefix.
 */

export const WIZARD_STEPS = ['photo', 'pins', 'sockets', 'details', 'share'] as const
export type WizardStep = (typeof WIZARD_STEPS)[number]

export const WIZARD_STEP_LABEL: Record<WizardStep, string> = {
  photo: 'Photo',
  pins: 'Pins',
  sockets: 'Sockets',
  details: 'Details',
  share: 'Share'
}

/** The step to open a part on: the first with something still to do. (pure) */
export function firstOpenStep(done: Record<WizardStep, boolean>): WizardStep {
  return WIZARD_STEPS.find((s) => !done[s]) ?? 'share'
}

// --- What a pin looks like ------------------------------------------------------

export interface PinLook {
  shape: PartPinShape
  label: string
  /** One line for the tooltip: where you see this kind of pin. */
  hint: string
}

/** The pad shapes, in everyday words, in picker order. */
export const PIN_LOOKS: readonly PinLook[] = [
  { shape: 'header', label: 'Round hole', hint: 'A hole with a ring round it, for header pins' },
  { shape: 'square', label: 'Square hole', hint: 'A square pad with a hole, often pin 1' },
  { shape: 'round', label: 'Round pad', hint: 'A round pad with no hole' },
  { shape: 'castellated', label: 'Edge notch', hint: 'A half hole on the edge of the board' },
  { shape: 'smd', label: 'Flat pad', hint: 'A flat pad with no hole' }
]

/** The look every pin shares, or null when they differ (or there are none). (pure) */
export function sharedPinLook(pins: Pick<PartPin, 'shape' | 'castellated'>[]): PartPinShape | null {
  if (pins.length === 0) return null
  const of = (p: Pick<PartPin, 'shape' | 'castellated'>): PartPinShape =>
    p.shape ?? (p.castellated ? 'castellated' : 'square')
  const first = of(pins[0])
  return pins.every((p) => of(p) === first) ? first : null
}

function LookIcon({ shape }: { shape: PartPinShape }): JSX.Element {
  const pad = 'var(--gold)'
  const hole = 'var(--panel)'
  return (
    <svg className="pw-look__icon" viewBox="0 0 28 28" aria-hidden="true">
      {shape === 'header' && (
        <>
          <circle cx="14" cy="14" r="10" fill={pad} />
          <circle cx="14" cy="14" r="4.5" fill={hole} />
        </>
      )}
      {shape === 'square' && (
        <>
          <rect x="4" y="4" width="20" height="20" rx="2" fill={pad} />
          <circle cx="14" cy="14" r="4.5" fill={hole} />
        </>
      )}
      {shape === 'round' && <circle cx="14" cy="14" r="9" fill={pad} />}
      {shape === 'castellated' && <path d="M6 4h18v20H6a10 10 0 0 0 0-20z" fill={pad} />}
      {shape === 'smd' && <rect x="5" y="8" width="18" height="12" rx="2" fill={pad} />}
      {shape === 'octagonal' && (
        <>
          <path d="M9 4h10l5 5v10l-5 5H9l-5-5V9z" fill={pad} />
          <rect x="11" y="11" width="6" height="6" fill={hole} />
        </>
      )}
    </svg>
  )
}

export function PinLookPicker({
  value,
  onPick,
  label = 'What does it look like?'
}: {
  /** The current look, or null when the pins differ. */
  value: PartPinShape | null
  onPick: (shape: PartPinShape) => void
  label?: string
}): JSX.Element {
  return (
    <div className="pw-field">
      <div className="pw-q">{label}</div>
      <div className="pw-looks" role="radiogroup" aria-label={label}>
        {PIN_LOOKS.map((l) => (
          <button
            key={l.shape}
            type="button"
            role="radio"
            aria-checked={value === l.shape}
            className={`pw-look${value === l.shape ? ' is-on' : ''}`}
            title={l.hint}
            onClick={() => onPick(l.shape)}
          >
            <LookIcon shape={l.shape} />
            {l.label}
          </button>
        ))}
      </div>
    </div>
  )
}

// --- A row of pins ------------------------------------------------------------------

export interface RowPoint {
  x: number
  y: number
}

/** `count` points spaced evenly from `a` to `b` (both included). (pure) */
export function rowOfPins(a: RowPoint, b: RowPoint, count: number): RowPoint[] {
  const n = Math.max(1, Math.min(60, Math.round(count)))
  if (n === 1) return [{ x: a.x, y: a.y }]
  return Array.from({ length: n }, (_, i) => ({
    x: a.x + ((b.x - a.x) * i) / (n - 1),
    y: a.y + ((b.y - a.y) * i) / (n - 1)
  }))
}

/**
 * How many pins fit between two points at the standard 2.54 mm spacing, for a
 * first guess the author can change. `mm` is the board's size. (pure)
 */
export function guessRowCount(a: RowPoint, b: RowPoint, mm: { width: number; height: number }): number {
  const dx = (b.x - a.x) * (mm.width || 0)
  const dy = (b.y - a.y) * (mm.height || 0)
  const len = Math.hypot(dx, dy)
  if (!Number.isFinite(len) || len <= 0) return 2
  return Math.max(2, Math.min(60, Math.round(len / 2.54) + 1))
}

// --- Sockets ------------------------------------------------------------------------

export interface SocketChoice {
  kind: PartConnectorKind
  label: string
  sub: string
  /** How many contacts to draw on its icon. */
  contacts: number
}

export const SOCKET_CHOICES: readonly SocketChoice[] = [
  { kind: 'qwiic', label: 'Qwiic / STEMMA QT', sub: '4 pin, I2C', contacts: 4 },
  { kind: 'grove', label: 'Grove', sub: '4 pin', contacts: 4 },
  { kind: 'jst', label: 'JST', sub: 'Battery or motor', contacts: 2 },
  { kind: 'terminal', label: 'Screw terminal', sub: 'Bare wires', contacts: 3 },
  { kind: 'dupont', label: 'Pin header', sub: 'Jumper wires', contacts: 3 }
]

/** A socket's name for the list: its kind, in the picker's words. (pure) */
export function socketName(c: Pick<PartConnector, 'kind'>): string {
  return SOCKET_CHOICES.find((s) => s.kind === c.kind)?.label ?? 'Socket'
}

function SocketIcon({ contacts }: { contacts: number }): JSX.Element {
  return (
    <svg className="pw-kind__icon" viewBox="0 0 34 26" aria-hidden="true">
      <rect x="2" y="4" width="30" height="18" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      {Array.from({ length: contacts }, (_, i) => (
        <rect key={i} x={17 - (contacts * 5 - 2) / 2 + i * 5} y="10" width="3" height="8" fill="currentColor" />
      ))}
    </svg>
  )
}

export function SocketPicker({
  pending,
  onPick
}: {
  /** The kind waiting for a tap on the board, if any. */
  pending: PartConnectorKind | null
  onPick: (kind: PartConnectorKind) => void
}): JSX.Element {
  return (
    <div className="pw-kinds">
      {SOCKET_CHOICES.map((s) => (
        <button
          key={s.kind}
          type="button"
          className={`pw-kind${pending === s.kind ? ' is-on' : ''}`}
          aria-pressed={pending === s.kind}
          onClick={() => onPick(s.kind)}
        >
          <SocketIcon contacts={s.contacts} />
          <span>
            <b>{s.label}</b>
            <small>{s.sub}</small>
          </span>
        </button>
      ))}
    </div>
  )
}

// --- Lists --------------------------------------------------------------------------

export function PinList({
  pins,
  selected,
  onPick
}: {
  pins: PartPin[]
  selected: number
  onPick: (index: number) => void
}): JSX.Element {
  return (
    <ul className="pw-list" aria-label="Pins">
      {pins.map((p, i) => {
        const role = roleOfPin(p)
        return (
          <li key={i}>
            <button
              type="button"
              className={`pw-list__row${selected === i ? ' is-on' : ''}`}
              onClick={() => onPick(i)}
            >
              <span className="pw-list__n">{i + 1}</span>
              <span className="pw-list__name">{p.name || 'No name yet'}</span>
              <RoleDot role={role} />
              <span className="pw-list__sub">{PIN_ROLE_LABEL[role]}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

// --- The shell ----------------------------------------------------------------------

export function WizardPanel({
  step,
  done,
  onStep,
  children,
  footer
}: {
  step: WizardStep
  /** Which steps have what they need (a tick on the rail). */
  done: Record<WizardStep, boolean>
  onStep: (s: WizardStep) => void
  children: ReactNode
  footer: ReactNode
}): JSX.Element {
  return (
    <aside className="pg-panel pw" aria-label="Make a part, step by step">
      <nav className="pw-steps" aria-label="Steps">
        {WIZARD_STEPS.map((s, i) => (
          <button
            key={s}
            type="button"
            className={`pw-step${s === step ? ' is-on' : ''}${done[s] ? ' is-done' : ''}`}
            aria-current={s === step ? 'step' : undefined}
            onClick={() => onStep(s)}
          >
            <span className="pw-step__n" aria-hidden="true">
              {done[s] && s !== step ? '✓' : i + 1}
            </span>
            <span className="pw-step__label">{WIZARD_STEP_LABEL[s]}</span>
          </button>
        ))}
      </nav>
      <div className="pw-pane">{children}</div>
      <div className="pw-nav">{footer}</div>
    </aside>
  )
}

/** A step's heading and one line of what to do. */
export function StepHead({ title, lead }: { title: string; lead?: ReactNode }): JSX.Element {
  return (
    <div className="pw-head">
      <h3 className="pw-title">{title}</h3>
      {lead && <p className="pw-lead">{lead}</p>}
    </div>
  )
}

/** A big, labelled choice inside a step (not the green one: that is Next). */
export function StepAction({
  label,
  sub,
  onClick,
  on
}: {
  label: string
  sub?: string
  onClick: () => void
  on?: boolean
}): JSX.Element {
  return (
    <button type="button" className={`pw-action${on ? ' is-on' : ''}`} aria-pressed={on} onClick={onClick}>
      <b>{label}</b>
      {sub && <small>{sub}</small>}
    </button>
  )
}
