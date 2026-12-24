import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import type { JointDef, JointSpec, JointType } from './robot-assembly'
import { principalAxisName, snapRoleLabel, type Vec3 } from './robot-build'
import { friendlyJointName } from './robot-animate'
import { toDisplay, toNative, unitLabel, type JointMeta } from './robot-pose'
import { servoPinLabel, type BindableServo } from './servo-bind'
import { FIXING_HEADS, type FixingHead, type JointFixing, type JointMate } from '../../../shared/robot'

/**
 * THE JOINT PANEL — everything about one joint, top to bottom in the order you
 * would say it: this part moves, it is joined to that one, it moves like this.
 * Both parts and both points can be changed at any time. While a joint is being
 * made, only the two parts show, because nothing else means anything yet.
 */

/** Which end of the joint the next click in the 3-D view is for. */
export type JointEnd = 'child' | 'parent'

export interface JointPickView {
  step: JointEnd
  parent: { link: string; role: string } | null
  child: { link: string; role: string } | null
}

export interface JointEditorProps {
  /** The open joint, or null while two parts are being joined. */
  joint: JointDef | null
  /** The part the joint moves. */
  child: string
  /** Every part in the robot. */
  links: string[]
  /** Parts that hang from the one that moves: joining to them turns the chain about. */
  below: Set<string>
  /** The armed pick, or null when no point is being picked. */
  picking: JointPickView | null
  /** What the points are, and the gap between the faces. */
  mate: JointMate | null
  /** Turn about the point, in degrees. */
  turn: number
  /** The angle or distance the joint starts at, in degrees or mm. */
  startAt: number
  fixing: JointFixing | null
  /** Other joints, which this one can copy. */
  otherJoints: string[]
  servos: BindableServo[]
  /** The pin of the servo that drives this joint. */
  drivenBy: string | null
  /** What the last change did, when it was more than the user asked for. */
  note: string | null
  onSetPart: (end: JointEnd, link: string) => void
  onPickPoint: (end: JointEnd) => void
  onSwap: () => void
  onSetJoint: (spec: JointSpec) => void
  onTry: () => void
  onDrivenBy: (pin: string | null) => void
  onSetFixing: (fixing: JointFixing | null) => void
  onSetTurn: (deg: number) => void
  onSetGap: (mm: number) => void
  onFlip: () => void
  onSetOrigin: (xyz: Vec3) => void
  onSetStart: (value: number) => void
}

const icon = (d: ReactNode): JSX.Element => (
  <svg
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {d}
  </svg>
)
const TARGET = icon(<><circle cx="12" cy="12" r="6" /><path d="M12 2v5M12 17v5M2 12h5M17 12h5" /></>)
const SWAP = icon(<path d="M8 4v15M4 15l4 4 4-4M16 20V5M12 9l4-4 4 4" />)
const PLAY = icon(<path d="M8 5l11 7-11 7z" />)
const TURN = icon(<><path d="M20 12a8 8 0 1 1-2.5-5.8" /><path d="M20 3v4h-4" /></>)
const FLIP = icon(<path d="M12 3v18M8 7l-5 10h5zM16 7l5 10h-5z" />)

/** How a joint can move, in the words BetterCAD uses too. */
export const JOINT_KINDS: Array<{ id: JointType; label: string; hint: string; icon: JSX.Element }> = [
  {
    id: 'fixed',
    label: 'Fixed',
    hint: 'Held in place, no movement',
    icon: icon(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>)
  },
  {
    id: 'revolute',
    label: 'Hinge',
    hint: 'Turns between two angles',
    icon: icon(<><circle cx="6" cy="18" r="2.5" /><path d="M8.5 18H21M8 16L17 7M17.5 14.5A12 12 0 0 0 14.5 9.8" /></>)
  },
  {
    id: 'continuous',
    label: 'Wheel',
    hint: 'Turns all the way round, without limits',
    icon: icon(<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2" /><path d="M12 3.5V10M12 14v6.5M3.5 12H10M14 12h6.5" /></>)
  },
  {
    id: 'prismatic',
    label: 'Slider',
    hint: 'Slides in a straight line between two stops',
    icon: icon(<><path d="M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3" /><rect x="9" y="7" width="6" height="10" rx="1.5" /></>)
  }
]

const AXES: Array<{ id: 'x' | 'y' | 'z'; vec: Vec3 }> = [
  { id: 'x', vec: [1, 0, 0] },
  { id: 'y', vec: [0, 1, 0] },
  { id: 'z', vec: [0, 0, 1] }
]

const HEAD_LABEL: Record<FixingHead, string> = {
  socket: 'Socket head',
  button: 'Button head',
  countersunk: 'Countersunk',
  pan: 'Pan head',
  insert: 'Threaded insert'
}
const THREADS = [1.6, 2, 2.5, 3, 4, 5, 6, 8]

/** "2 × M2 × 8 mm", as you would write it on a parts list. */
export const fixingText = (f: JointFixing): string => `${f.count} × M${f.d} × ${f.length} mm`

const tidy = (n: number): number => Math.round(n * 100) / 100

/** A number that applies as you type. Half-typed values ("-", "") wait, and the
 *  field only takes a new value from outside while you are not in it. */
export function NumField({
  label,
  value,
  unit,
  step = 1,
  min,
  title,
  onCommit
}: {
  label: string
  value: number
  unit?: string
  step?: number
  min?: number
  title?: string
  onCommit: (n: number) => void
}): JSX.Element {
  const [text, setText] = useState(String(tidy(value)))
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setText(String(tidy(value)))
  }, [value])
  return (
    <label className="robotprops__num" title={title}>
      <span>{label}</span>
      <input
        type="number"
        value={text}
        step={step}
        min={min}
        onFocus={() => (editing.current = true)}
        onChange={(e) => {
          setText(e.target.value)
          const n = Number(e.target.value)
          if (e.target.value.trim() && Number.isFinite(n) && (min === undefined || n >= min)) onCommit(n)
        }}
        onBlur={() => {
          editing.current = false
          setText(String(tidy(value)))
        }}
      />
      {unit && <u>{unit}</u>}
    </label>
  )
}

/** One end of the joint: which part, and the point on it. */
function End({ end, editor }: { end: JointEnd; editor: JointEditorProps }): JSX.Element {
  const { joint, child, links, below, picking, mate } = editor
  const link = joint ? (end === 'child' ? child : joint.parent) : (picking?.[end]?.link ?? '')
  const other = joint ? (end === 'child' ? joint.parent : child) : ''
  const armed = picking?.step === end
  const role = joint ? mate?.[end] : picking?.[end]?.role
  const free = links.filter((l) => l !== other && !(end === 'parent' && below.has(l)))
  const turning = end === 'parent' ? links.filter((l) => below.has(l) && l !== child) : other ? [other] : []
  return (
    <section className="robotprops__section">
      <h3 className="robotprops__label">
        <i className={`robotprops__dot robotprops__dot--${end}`} aria-hidden="true" />
        {end === 'child' ? 'Part that moves' : 'Joined to'}
        {end === 'parent' && joint && (
          <button
            type="button"
            className="robotprops__textbtn"
            onClick={editor.onSwap}
            title="The other part moves instead. Nothing changes place"
          >
            {SWAP} Swap round
          </button>
        )}
      </h3>
      {joint && (
        <label className="robotprops__line">
          <span>Part</span>
          <select className="robotprops__sel" value={link} onChange={(e) => editor.onSetPart(end, e.target.value)}>
            {free.map((l) => (
              <option key={l} value={l}>
                {friendlyJointName(l)}
              </option>
            ))}
            {turning.length > 0 && (
              <optgroup
                label={
                  end === 'child'
                    ? 'Swaps the two parts round'
                    : `Hangs from ${friendlyJointName(child)}, so they swap round`
                }
              >
                {turning.map((l) => (
                  <option key={l} value={l}>
                    {friendlyJointName(l)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
      )}
      <div className="robotprops__line">
        <span>{joint ? 'Point' : 'Part'}</span>
        <button
          type="button"
          className={`robotprops__pick${armed ? ' is-arming' : ''}`}
          onClick={() => editor.onPickPoint(end)}
          aria-pressed={armed}
          title="Pick the point in the 3D view"
        >
          <span>
            {armed
              ? 'Click a point in the 3D view'
              : joint
                ? role
                  ? capital(snapRoleLabel(role))
                  : 'Where it is now'
                : link
                  ? friendlyJointName(link)
                  : 'Pick this next'}
          </span>
          {TARGET}
        </button>
      </div>
    </section>
  )
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** From, to: the limits of a hinge or slider. */
function Limits({ joint, set }: { joint: JointDef; set: (patch: Partial<JointSpec>) => void }): JSX.Element {
  const type = joint.type as JointMeta['type']
  const unit = unitLabel(type)
  const lower = joint.limit?.lower ?? 0
  const upper = joint.limit?.upper ?? 0
  return (
    <>
      <div className="robotprops__row">
        <NumField
          label="From"
          value={toDisplay(type, lower)}
          unit={unit}
          onCommit={(n) => set({ lower: toNative(type, n) })}
        />
        <NumField
          label="To"
          value={toDisplay(type, upper)}
          unit={unit}
          onCommit={(n) => set({ upper: toNative(type, n) })}
        />
      </div>
      {lower >= upper && (
        <p className="robotprops__note robotprops__note--warn">
          It can’t move yet: make “To” bigger than “From”.
        </p>
      )}
    </>
  )
}

function DrivenBy({ editor }: { editor: JointEditorProps }): JSX.Element {
  const { servos, drivenBy, onDrivenBy } = editor
  const [unwired, setUnwired] = useState<string | null>(null)
  const known = servos.some((s) => s.pin === drivenBy)
  if (servos.length === 0 && !drivenBy) {
    return <p className="robotprops__note">Add a servo in Electronics and you can pick it here to drive this joint.</p>
  }
  return (
    <>
      <label className="robotprops__line">
        <span>Driven by</span>
        <select
          className="robotprops__sel"
          value={drivenBy ?? ''}
          onChange={(e) => {
            const servo = servos.find((s) => `id:${s.id}` === e.target.value)
            setUnwired(servo ? servo.label : null)
            if (!servo) onDrivenBy(e.target.value || null)
          }}
        >
          <option value="">No servo</option>
          {servos.map((s) => (
            <option key={s.id} value={s.pin ?? `id:${s.id}`}>
              {s.label} ({s.pin ? servoPinLabel(s.pin) : 'not wired yet'})
            </option>
          ))}
          {drivenBy && !known && <option value={drivenBy}>{servoPinLabel(drivenBy)}</option>}
        </select>
      </label>
      {unwired && (
        <p className="robotprops__note">
          Wire {unwired}’s signal to a pin in Electronics first, then pick it here.
        </p>
      )}
    </>
  )
}

/** The screws that hold the joint. Only a record: placing them is for Projects. */
function HeldWith({ editor }: { editor: JointEditorProps }): JSX.Element {
  const { fixing, onSetFixing } = editor
  const set = (patch: Partial<JointFixing>): void => {
    if (fixing) onSetFixing({ ...fixing, ...patch })
  }
  const threads = fixing && !THREADS.includes(fixing.d) ? [...THREADS, fixing.d].sort((a, b) => a - b) : THREADS
  return (
    <section className="robotprops__section">
      <h3 className="robotprops__label">
        Held with
        {fixing && (
          <button type="button" className="robotprops__textbtn" onClick={() => onSetFixing(null)}>
            Remove
          </button>
        )}
      </h3>
      {fixing ? (
        <>
          <div className="robotprops__row">
            <NumField
              label="How many"
              value={fixing.count}
              min={1}
              onCommit={(n) => set({ count: Math.round(n) })}
            />
            <select
              className="robotprops__sel"
              value={fixing.d}
              aria-label="Thread size"
              onChange={(e) => set({ d: Number(e.target.value) })}
            >
              {threads.map((d) => (
                <option key={d} value={d}>
                  M{d}
                </option>
              ))}
            </select>
          </div>
          <div className="robotprops__row">
            <NumField label="Length" value={fixing.length} unit="mm" min={1} onCommit={(n) => set({ length: n })} />
            <select
              className="robotprops__sel"
              value={fixing.head}
              aria-label="Kind of screw"
              onChange={(e) => set({ head: e.target.value as FixingHead })}
            >
              {FIXING_HEADS.map((h) => (
                <option key={h} value={h}>
                  {HEAD_LABEL[h]}
                </option>
              ))}
            </select>
          </div>
          <p className="robotprops__note">{fixingText(fixing)}, saved with the robot.</p>
        </>
      ) : (
        <button
          type="button"
          className="robotprops__btn"
          onClick={() => onSetFixing({ count: 2, d: 2, length: 8, head: 'pan' })}
        >
          Add screws
        </button>
      )}
    </section>
  )
}

/** The exact numbers, for anyone who wants them. */
function Exact({ joint, editor, set }: {
  joint: JointDef
  editor: JointEditorProps
  set: (patch: Partial<JointSpec>) => void
}): JSX.Element {
  const type = joint.type as JointMeta['type']
  const moves = joint.type !== 'fixed'
  const axis = principalAxisName(joint.axis)
  const mm = joint.xyz.map((n) => tidy(n * 1000))
  return (
    <details className="robotprops__fold">
      <summary>
        Exact position{moves && ' and axis'} <span>{mm.map((n) => Math.round(n)).join(', ')} mm</span>
      </summary>
      <div className="robotprops__row">
        {(['X', 'Y', 'Z'] as const).map((name, i) => (
          <NumField
            key={name}
            label={name}
            value={mm[i]}
            title={`${name}, in mm from ${friendlyJointName(joint.parent)}'s own origin`}
            onCommit={(n) => {
              const next = [...joint.xyz] as Vec3
              next[i] = n / 1000
              editor.onSetOrigin(next)
            }}
          />
        ))}
      </div>
      {moves && (
        <div className="robotprops__line">
          <span>{joint.type === 'prismatic' ? 'Slides along' : 'Turns about'}</span>
          <div className="robotprops__segs" role="group" aria-label="Axis">
            {AXES.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`robotprops__seg${axis === a.id ? ' is-on' : ''}`}
                aria-pressed={axis === a.id}
                onClick={() => set({ axis: a.vec })}
              >
                {a.id.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}
      {moves && axis === 'custom' && (
        <p className="robotprops__note">It lines up with the face you picked, which isn’t straight along X, Y or Z.</p>
      )}
      {moves && (
        <NumField
          label="Starts at"
          value={editor.startAt}
          unit={unitLabel(type)}
          title="Where the joint sits when the robot is opened or reset"
          onCommit={editor.onSetStart}
        />
      )}
    </details>
  )
}

function CopyJoint({ joint, others, set }: {
  joint: JointDef
  others: string[]
  set: (patch: Partial<JointSpec>) => void
}): JSX.Element {
  const type = joint.type as JointMeta['type']
  const m = joint.mimic
  return (
    <details className="robotprops__fold">
      <summary>
        Copy another joint <span>{m ? friendlyJointName(m.joint) : 'None'}</span>
      </summary>
      {others.length === 0 ? (
        <p className="robotprops__note">Join another part first, then this joint can move along with it.</p>
      ) : (
        <select
          className="robotprops__sel"
          value={m?.joint ?? ''}
          aria-label="Joint to copy"
          onChange={(e) =>
            set({
              mimic: e.target.value
                ? { joint: e.target.value, multiplier: m?.multiplier ?? 1, offset: m?.offset ?? 0 }
                : null
            })
          }
        >
          <option value="">None</option>
          {others.map((n) => (
            <option key={n} value={n}>
              {friendlyJointName(n)}
            </option>
          ))}
        </select>
      )}
      {m && (
        <div className="robotprops__row">
          <NumField
            label="Times"
            value={m.multiplier}
            step={0.1}
            title="2 moves twice as far, -1 moves the other way"
            onCommit={(n) => set({ mimic: { ...m, multiplier: n } })}
          />
          <NumField
            label="Plus"
            value={toDisplay(type, m.offset)}
            unit={unitLabel(type)}
            onCommit={(n) => set({ mimic: { ...m, offset: toNative(type, n) } })}
          />
        </div>
      )}
    </details>
  )
}

export function JointBody({
  editor,
  commitRef,
  renamed,
  onRename
}: {
  editor: JointEditorProps
  /** Run by Done: the name only changes then, so Cancel leaves it alone. */
  commitRef: MutableRefObject<(() => void | boolean) | null>
  renamed: string | null
  onRename: (from: string, to: string) => void
}): JSX.Element {
  const { joint } = editor
  commitRef.current = () => {
    if (!joint) return false // still picking: the tip in the 3-D view says what is next
    const to = renamed?.trim()
    if (to && to !== joint.name) onRename(joint.name, to)
    return undefined
  }
  if (!joint) {
    return (
      <>
        <End end="child" editor={editor} />
        <End end="parent" editor={editor} />
        <p className="robotprops__note">
          Pick a point on the part that moves, then the point it joins on to. Then you choose how it moves.
        </p>
      </>
    )
  }
  const set = (patch: Partial<JointSpec>): void =>
    editor.onSetJoint({
      type: joint.type,
      axis: joint.axis ?? undefined,
      lower: joint.limit?.lower,
      upper: joint.limit?.upper,
      mimic: joint.mimic,
      ...patch
    })
  const moves = joint.type !== 'fixed'
  const turnBy = (deg: number): number => ((((editor.turn + deg + 180) % 360) + 360) % 360) - 180
  return (
    <>
      {editor.note && (
        <p className="robotprops__said" role="status">
          {editor.note}
        </p>
      )}
      <End end="child" editor={editor} />
      <End end="parent" editor={editor} />
      <section className="robotprops__section">
        <h3 className="robotprops__label">
          How it moves
          <button type="button" className="robotprops__textbtn" onClick={editor.onTry}>
            {PLAY} Try it
          </button>
        </h3>
        <div className="robotprops__segs robotprops__segs--tall" role="group" aria-label="How it moves">
          {JOINT_KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              className={`robotprops__seg${joint.type === k.id ? ' is-on' : ''}`}
              aria-pressed={joint.type === k.id}
              title={k.hint}
              onClick={() => joint.type !== k.id && set({ type: k.id, lower: undefined, upper: undefined })}
            >
              {k.icon}
              {k.label}
            </button>
          ))}
        </div>
        {(joint.type === 'revolute' || joint.type === 'prismatic') && <Limits joint={joint} set={set} />}
        {moves && <DrivenBy editor={editor} />}
      </section>
      <HeldWith editor={editor} />
      <section className="robotprops__section">
        <h3 className="robotprops__label">Line up</h3>
        <div className="robotprops__row">
          <NumField label="Turn" value={editor.turn} unit="°" step={15} onCommit={editor.onSetTurn} />
          <NumField
            label="Gap"
            value={editor.mate?.gap ?? 0}
            unit="mm"
            step={0.5}
            title="Space between the two faces"
            onCommit={editor.onSetGap}
          />
        </div>
        <div className="robotprops__row">
          <button type="button" className="robotprops__btn" onClick={() => editor.onSetTurn(turnBy(90))}>
            {TURN} Turn 90°
          </button>
          <button type="button" className="robotprops__btn" onClick={editor.onFlip}>
            {FLIP} Flip over
          </button>
        </div>
      </section>
      <section className="robotprops__section">
        <Exact joint={joint} editor={editor} set={set} />
        {moves && <CopyJoint joint={joint} others={editor.otherJoints} set={set} />}
      </section>
    </>
  )
}
