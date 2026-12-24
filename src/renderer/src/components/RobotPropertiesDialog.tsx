import { useEffect, useRef, useState } from 'react'
import type { JointFull, JointType, PrimitiveGeom } from './robot-assembly'
import type { ServoJointBinding } from '../../../shared/robot'
import { servoPinLabel } from './servo-bind'
import {
  effectiveLimit,
  mimicValue,
  toDisplay,
  toNative,
  unitLabel,
  type NamedPoseLike,
  type JointMeta
} from './robot-pose'
import { JointBody, JOINT_KINDS, NumField, type JointEditorProps } from './RobotJointPanel'
import { friendlyJointName } from './robot-animate'
import { SwatchPicker } from './SwatchPicker'
import { MATERIAL_NAMES, sourceLabel } from './robot-mass'
import type { MassSource } from '../../../shared/robot'
import './RobotPropertiesDialog.css'

/**
 * The thing the Properties dialog is editing (#353). A block/mesh shows its size
 * + joint; a joint shows just the joint form; a servo shows its binding editor;
 * a pose shows recall / rename / delete. Clicking any hierarchy node opens the
 * matching context here (Fusion-style), on the right.
 */
export type PropsContext =
  | { kind: 'link'; link: string }
  | { kind: 'joint'; child: string; joint: string }
  | { kind: 'servo'; pin: string }
  | { kind: 'pose'; name: string }
  | { kind: 'addjoint' }

/** A short human title for the panel's header, per context. */
function contextTitle(ctx: PropsContext): string {
  switch (ctx.kind) {
    case 'link':
      return friendlyJointName(ctx.link)
    case 'joint':
      return `${friendlyJointName(ctx.joint)} joint`
    case 'servo':
      return `Servo on ${servoPinLabel(ctx.pin)}`
    case 'pose':
      return ctx.name ? `Pose: ${ctx.name}` : 'New pose'
    case 'addjoint':
      return 'Join two parts'
  }
}

/**
 * Everything the Mass section of a link shows and edits (#555). Bundled so the
 * dialog's prop list doesn't balloon. `null` ⇒ this link can't carry a mass
 * (e.g. the context isn't a link).
 */
export interface MassEditorProps {
  /** Active resolved mass in grams (0 ⇒ unset). */
  grams: number
  source: MassSource
  /** A live mesh-volume estimate in grams, or undefined when there's no mesh. */
  estimateG?: number
  /** Estimate settings, echoed back so the controls are controlled. */
  material: string
  infill: number
  /** Estimate-quality warning (holey mesh etc.), or null when clean. */
  warning?: string | null
  /** Current centre of mass in mm (from `<inertial>`, or the mesh centroid). */
  comMm?: [number, number, number]
  /** Set a measured mass in grams; null clears it (falls back to the estimate). */
  onSetMeasured: (grams: number | null) => void
  /** Adopt the current estimate as this link's mass. */
  onUseEstimate: () => void
  onSetMaterial: (material: string) => void
  onSetInfill: (infill: number) => void
}

/**
 * The Ground-contacts editor for a link (#557) — the foot/wheel points the
 * support polygon is hulled from. Points are in the link's own frame, MM (the
 * editor's unit; stored as metres). `null` ⇒ not applicable.
 */
export interface ContactsEditorProps {
  /** This link's contact points, in mm. */
  pointsMm: Array<[number, number, number]>
  /** Add a point — at the link's lowest mesh vertex where known, else the origin. */
  onAdd: () => void
  onRemove: (index: number) => void
  onSet: (index: number, pointMm: [number, number, number]) => void
}

export interface RobotPropertiesDialogProps {
  context: PropsContext
  // link / joint
  geom: PrimitiveGeom | null
  /** Every joint, so a part can list the ones it is in. */
  joints: JointFull[]
  /** The joint being edited or made (joint + addjoint contexts). */
  jointEditor: JointEditorProps | null
  onSetSize: (link: string, dims: number[]) => void
  /** Mass editor for the open link (#555), or null when not applicable. */
  massEditor?: MassEditorProps | null
  /** Ground-contact editor for the open link (#557), or null when not applicable. */
  contactsEditor?: ContactsEditorProps | null
  /** The edited link's colour (#rrggbb), or undefined for the default. */
  linkColor?: string
  /** Whether this link can be recoloured (a primitive, or an STL mesh — not DAE). */
  colorable: boolean
  /** Colours already used on the robot's links, for the quick-pick swatches. */
  usedColors: string[]
  /** Set a link's colour (#rrggbb) — recolours only that link, live + persisted. */
  onSetColor: (link: string, hex: string) => void
  /** Show a colour on the model while it is still being chosen, without saving it. */
  onPreviewColor: (link: string, hex: string) => void
  /** Rename the open joint: cascades to the servo map and poses. */
  onRenameJoint: (oldName: string, newName: string) => void
  /** True when the open part is the base. */
  isBase: boolean
  /** Open one of the part's joints. */
  onOpenJoint: (child: string, joint: string) => void
  /** Start joining two parts. */
  onAddJoint: () => void
  /** Remove the joint whose child is this link (the block re-attaches to the base). */
  onDeleteJoint: (child: string) => void
  /** Remove the open part. */
  onDeleteLink: (link: string) => void
  // servo
  servo: ServoJointBinding | null
  movableJoints: string[]
  onSetServo: (pin: string, patch: Partial<ServoJointBinding>) => void
  onDeleteServo: (pin: string) => void
  // pose
  pose: NamedPoseLike | null
  /** All pose names (to reject renaming onto an existing pose). */
  poseNames: string[]
  onRecallPose: (pose: NamedPoseLike) => void
  onRenamePose: (oldName: string, newName: string) => void
  onDeletePose: (name: string) => void
  /** Duplicate a pose under a unique "<name> copy" name (#414). */
  onDuplicatePose: (name: string) => void
  /** True while a running program's servo telemetry is driving a mapped joint —
   *  the pose editor shows a "Live ●" hint that a Capture reads that posture (#414). */
  poseLive?: boolean
  /** The movable joints + live values, so the pose editor can pose the robot with
   *  sliders (the retired pose sidebar's controls moved here — #312). */
  jointMeta: JointMeta[]
  values: Record<string, number>
  overrides: Record<string, { min?: number; max?: number }>
  onJointChange: (name: string, native: number) => void
  /** Capture the live posture as a pose. `include` (when given) writes only those
   *  joints — a PARTIAL pose that leaves the rest untouched on recall (#414). */
  onSavePose: (name: string, include?: string[]) => void
  onResetPose: () => void
  // footer
  onOk: () => void
  onCancel: () => void
}

/**
 * PROPERTIES PANEL (#352 / #353) — docked down the right of the 3-D view, holding
 * whatever is being edited: a part, a joint, a servo or a pose. For a part or a
 * joint, edits show in the 3-D view as they are made and the footer keeps them
 * (**Done**) or puts everything back (**Cancel**) from the copy RobotView took on
 * open. Servo + pose edits are held locally and only committed on **Done** (a
 * `commitRef` the body registers), so **Cancel** simply discards them.
 *
 * Mounted with a per-node `key` so switching nodes gives fresh local state.
 */
/** Round a gram value for display without trailing float noise. */
const fmtGrams = (g: number): string => (Math.round(g * 100) / 100).toString()

/**
 * The Mass section of a link's Properties (#555). Shows the active mass + where
 * it came from, a mesh-volume estimate you can tune (material + infill) and
 * adopt, and a measured override that beats everything. The centre of mass is
 * shown read-only here — a numeric override lands with the breakdown table.
 */
function MassForm({ mass }: { mass: MassEditorProps }): JSX.Element {
  const {
    grams,
    source,
    estimateG,
    material,
    infill,
    warning,
    comMm,
    onSetMeasured,
    onUseEstimate,
    onSetMaterial,
    onSetInfill
  } = mass
  const [measured, setMeasured] = useState(source === 'measured' && grams > 0 ? fmtGrams(grams) : '')

  const commitMeasured = (): void => {
    const t = measured.trim()
    if (t === '') return onSetMeasured(null)
    const n = Number(t)
    if (Number.isFinite(n) && n > 0) onSetMeasured(n)
  }

  return (
    <section className="robotprops__section">
      <h3 className="robotprops__label">
        Weight
        <span className="robotprops__aside">
          {grams > 0 ? `${fmtGrams(grams)} g, ${sourceLabel(source).toLowerCase()}` : 'Not set'}
        </span>
      </h3>
      <label className="robotprops__line" title="Weighed on a scale. This beats the estimate">
        <span>Weighed</span>
        <span className="robotprops__num">
          <input
            type="number"
            min={0}
            step="0.1"
            value={measured}
            placeholder="Weigh it"
            onChange={(e) => setMeasured(e.target.value)}
            onBlur={commitMeasured}
            onKeyDown={(e) => e.key === 'Enter' && commitMeasured()}
            aria-label="Measured mass in grams"
          />
          <u>g</u>
        </span>
      </label>
      {estimateG !== undefined ? (
        <>
          <label className="robotprops__line" title="What the print is made of">
            <span>Material</span>
            <select
              className="robotprops__sel"
              value={material}
              onChange={(e) => onSetMaterial(e.target.value)}
              aria-label="Material"
            >
              {MATERIAL_NAMES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="robotprops__line" title="How solid the print is (a print is mostly air)">
            <span>Infill {Math.round(infill * 100)}%</span>
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={Math.round(infill * 100)}
              onChange={(e) => onSetInfill(Number(e.target.value) / 100)}
              aria-label="Infill"
            />
          </label>
          <div className="robotprops__massest">
            <span>The model suggests {fmtGrams(estimateG)} g.</span>
            {source !== 'estimated' && (
              <button type="button" className="robotprops__btn" onClick={onUseEstimate}>
                Use {fmtGrams(estimateG)} g
              </button>
            )}
          </div>
        </>
      ) : (
        <p className="robotprops__note">There’s no model to estimate from, so type in what it weighs.</p>
      )}
      {warning && <p className="robotprops__note robotprops__note--warn">{warning}</p>}
      {comMm && grams > 0 && (
        <p className="robotprops__note">Balances at {comMm.map((n) => Math.round(n)).join(', ')} mm</p>
      )}
    </section>
  )
}

/**
 * The Ground-contacts section (#557): the points on a link that touch the floor,
 * so the support polygon has vertices. Each is x/y/z in mm; "Add" drops one at
 * the link's lowest point (or origin) to nudge, and each row deletes.
 */
function ContactsForm({ contacts }: { contacts: ContactsEditorProps }): JSX.Element {
  const { pointsMm, onAdd, onRemove, onSet } = contacts
  return (
    <section className="robotprops__section">
      <h3 className="robotprops__label">Touches the floor</h3>
      {pointsMm.length === 0 && (
        <p className="robotprops__note">Mark the points where a foot or wheel meets the floor.</p>
      )}
      {pointsMm.map((p, i) => (
        <div className="robotprops__contactrow" key={i}>
          {(['X', 'Y', 'Z'] as const).map((axis, a) => (
            <NumField
              key={axis}
              label={axis}
              value={p[a]}
              title={`Point ${i + 1}, ${axis} in mm`}
              onCommit={(n) => {
                const next: [number, number, number] = [...p]
                next[a] = n
                onSet(i, next)
              }}
            />
          ))}
          <button
            type="button"
            className="robotprops__contactdel"
            onClick={() => onRemove(i)}
            title="Remove this contact point"
            aria-label={`Remove contact ${i + 1}`}
          >
            ✕
          </button>
        </div>
      ))}
      <button type="button" className="robotprops__btn" onClick={onAdd}>
        Add a contact point
      </button>
    </section>
  )
}

export function RobotPropertiesDialog(props: RobotPropertiesDialogProps): JSX.Element {
  const { context, onOk, onCancel } = props

  // Bodies with a local draft (servo/pose/addjoint) register a commit here; OK
  // runs it. A commit that returns `false` (an invalid Add-Joint pick) keeps the
  // dialog open instead of closing as if it succeeded.
  const commitRef = useRef<(() => void | boolean) | null>(null)

  // A joint's new name, typed in the header and kept until Done.
  const [renaming, setRenaming] = useState<string | null>(null)
  const title = contextTitle(context)
  const handleOk = (): void => {
    if (commitRef.current?.() === false) return // invalid — keep the dialog open
    onOk()
  }

  return (
    <aside
      className={`robotprops${props.jointEditor?.picking ? ' is-picking' : ''}`}
      role="dialog"
      aria-label={title}
    >
      <div className="robotprops__head">
        {context.kind === 'joint' && renaming !== null ? (
          <input
            className="robotprops__text"
            value={renaming}
            autoFocus
            aria-label="Joint name"
            title="The name your code and poses use for this joint"
            onChange={(e) => setRenaming(e.target.value)}
          />
        ) : (
          <h2 className="robotprops__title" title={title}>
            {title}
          </h2>
        )}
        {context.kind === 'joint' && renaming === null && (
          <button
            type="button"
            className="robotprops__iconbtn"
            onClick={() => setRenaming(context.joint)}
            aria-label="Rename this joint"
            title="Rename this joint"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 20l1-4L16 5l3 3L8 19z" />
            </svg>
          </button>
        )}
      </div>
      <div className="robotprops__body">
        {context.kind === 'link' && <LinkBody {...props} link={context.link} />}
        {props.jointEditor && (
          <JointBody
            editor={props.jointEditor}
            commitRef={commitRef}
            renamed={renaming}
            onRename={props.onRenameJoint}
          />
        )}
        {context.kind === 'servo' && (
          <ServoBody {...props} pin={context.pin} commitRef={commitRef} />
        )}
        {context.kind === 'pose' && (
          <PoseBody {...props} name={context.name} commitRef={commitRef} />
        )}
      </div>
      <div className="robotprops__foot">
        {context.kind === 'joint' && (
          <button
            type="button"
            className="robotprops__btn robotprops__btn--danger"
            title="Take the two parts apart. The one that moved is put beside the base"
            onClick={() => {
              props.onDeleteJoint(context.child)
              onOk()
            }}
          >
            Remove joint
          </button>
        )}
        {context.kind === 'link' && (
          <button
            type="button"
            className="robotprops__btn robotprops__btn--danger"
            onClick={() => props.onDeleteLink(context.link)}
          >
            Remove part
          </button>
        )}
        {context.kind === 'servo' && (
          <button
            type="button"
            className="robotprops__btn robotprops__btn--danger"
            onClick={() => {
              props.onDeleteServo(context.pin)
              onOk()
            }}
          >
            Delete
          </button>
        )}
        {context.kind === 'pose' && props.pose && (
          <>
            <button
              type="button"
              className="robotprops__btn"
              onClick={() => props.pose && props.onRecallPose(props.pose)}
            >
              Recall
            </button>
            <button
              type="button"
              className="robotprops__btn"
              onClick={() => props.onDuplicatePose(context.name)}
              title="Copy this pose under a new name"
            >
              Duplicate
            </button>
            <button
              type="button"
              className="robotprops__btn robotprops__btn--danger"
              onClick={() => {
                props.onDeletePose(context.name)
                onOk()
              }}
            >
              Delete
            </button>
          </>
        )}
        <span className="robotprops__foot-spacer" />
        <button type="button" className="robotprops__btn" onClick={onCancel}>
          Cancel
        </button>
        {context.kind !== 'addjoint' && (
          <button type="button" className="robotprops__btn robotprops__btn--ok" onClick={handleOk}>
            Done
          </button>
        )}
      </div>
    </aside>
  )
}

const SIZE_LABELS: Record<PrimitiveGeom['kind'], string[]> = {
  box: ['Long', 'Wide', 'High'],
  cylinder: ['Radius', 'Length'],
  sphere: ['Radius']
}

/** A box, tube or ball's size in mm. Never under 1 mm, which would be invisible. */
function SizeForm({ geom, onChange }: { geom: PrimitiveGeom; onChange: (dims: number[]) => void }): JSX.Element {
  return (
    <div className="robotprops__row">
      {SIZE_LABELS[geom.kind].map((label, i) => (
        <NumField
          key={label}
          label={label}
          value={geom.dims[i] * 1000}
          min={1}
          title={`${label}, in mm`}
          onCommit={(n) => onChange(geom.dims.map((d, k) => (k === i ? n / 1000 : d)))}
        />
      ))}
    </div>
  )
}

const JOINED: Partial<Record<JointType, { on: string; carries: string }>> = {
  fixed: { on: 'Fixed to', carries: 'is fixed to it' },
  revolute: { on: 'Hinges on', carries: 'hinges on it' },
  continuous: { on: 'Turns on', carries: 'turns on it' },
  prismatic: { on: 'Slides on', carries: 'slides on it' }
}

/** A part: the joints it is in, then its own size, weight and colour. Edits apply
 *  live (URDF); RobotView reverts via snapshot on Cancel. */
function LinkBody({
  link,
  geom,
  joints,
  isBase,
  onOpenJoint,
  onAddJoint,
  onSetSize,
  massEditor,
  contactsEditor,
  linkColor,
  colorable,
  usedColors,
  onSetColor,
  onPreviewColor
}: RobotPropertiesDialogProps & { link: string }): JSX.Element {
  const mine = joints.filter((j) => !j.loose && (j.child === link || j.parent === link))
  return (
    <>
      <section className="robotprops__section">
        <h3 className="robotprops__label">
          Joints
          <button type="button" className="robotprops__textbtn" onClick={onAddJoint}>
            Join to a part
          </button>
        </h3>
        {isBase && (
          <p className="robotprops__note">This is the base: the rest of the robot is joined on to it.</p>
        )}
        {!isBase && !mine.some((j) => j.child === link) && (
          <p className="robotprops__note">Not joined to anything yet, so it moves on its own.</p>
        )}
        {mine.map((j) => {
          const words = JOINED[j.type] ?? JOINED.fixed!
          return (
            <button
              key={j.name}
              type="button"
              className="robotprops__jointbtn"
              onClick={() => onOpenJoint(j.child, j.name)}
              title={`Edit the ${friendlyJointName(j.name)} joint`}
            >
              {JOINT_KINDS.find((k) => k.id === j.type)?.icon}
              <span>
                {j.child === link
                  ? `${words.on} ${friendlyJointName(j.parent)}`
                  : `${friendlyJointName(j.child)} ${words.carries}`}
              </span>
              <u>Edit</u>
            </button>
          )
        })}
      </section>
      {geom && (
        <section className="robotprops__section">
          <h3 className="robotprops__label">Size (mm)</h3>
          <SizeForm geom={geom} onChange={(d) => onSetSize(link, d)} />
        </section>
      )}
      {massEditor && <MassForm mass={massEditor} />}
      {contactsEditor && <ContactsForm contacts={contactsEditor} />}
      {/* Collada meshes carry their own materials, so there is nothing to recolour. */}
      {colorable && (
        <section className="robotprops__section">
          <h3 className="robotprops__label">Colour</h3>
          <SwatchPicker
            value={linkColor}
            fallback="#9ea6b0"
            used={usedColors}
            onPreview={(c) => onPreviewColor(link, c)}
            onChange={(c) => onSetColor(link, c)}
            ariaLabel={`Colour of ${friendlyJointName(link)}`}
          />
        </section>
      )}
    </>
  )
}

/** The servo binding body: joint mapping + servo/joint ranges + invert. Held in
 *  local draft state, committed on OK via `commitRef` (so Cancel discards). */
function ServoBody({
  pin,
  servo,
  movableJoints,
  onSetServo,
  commitRef
}: RobotPropertiesDialogProps & {
  pin: string
  commitRef: React.MutableRefObject<(() => void | boolean) | null>
}): JSX.Element {
  const [joint, setJoint] = useState(servo?.joint ?? movableJoints[0] ?? '')
  const [invert, setInvert] = useState(!!servo?.invert)
  // Numeric ranges are held as RAW STRINGS so a user can clear a field or type a
  // leading "-" (a negative joint range) without it snapping to 0 mid-keystroke;
  // they're coerced back to numbers on commit.
  const [fields, setFields] = useState<Record<'servoMin' | 'servoMax' | 'jointMin' | 'jointMax', string>>({
    servoMin: String(servo?.servoMin ?? 0),
    servoMax: String(servo?.servoMax ?? 180),
    jointMin: String(servo?.jointMin ?? 0),
    jointMax: String(servo?.jointMax ?? 0)
  })
  // OK commits the whole draft as a patch (empty / partial fields fall back to 0).
  commitRef.current = () => {
    const n = (s: string): number => {
      const v = Number(s)
      return Number.isFinite(v) ? v : 0
    }
    onSetServo(pin, {
      joint,
      servoMin: n(fields.servoMin),
      servoMax: n(fields.servoMax),
      jointMin: n(fields.jointMin),
      jointMax: n(fields.jointMax),
      invert
    })
  }
  // Include the current joint even if it's no longer movable, so it's not dropped.
  const options = !joint || movableJoints.includes(joint) ? movableJoints : [joint, ...movableJoints]

  const num = (label: string, key: keyof typeof fields): JSX.Element => (
    <label className="robotprops__num">
      <span>{label}</span>
      <input
        type="number"
        value={fields[key]}
        onChange={(e) => setFields((f) => ({ ...f, [key]: e.target.value }))}
      />
    </label>
  )

  return (
    <>
      <section className="robotprops__section">
        <h3 className="robotprops__label">Drives</h3>
        <select className="robotprops__sel" value={joint} onChange={(e) => setJoint(e.target.value)}>
          {options.length === 0 && <option value="">Make a hinge, wheel or slider first</option>}
          {options.map((j) => (
            <option key={j} value={j}>
              {friendlyJointName(j)}
            </option>
          ))}
        </select>
      </section>
      <section className="robotprops__section">
        <h3 className="robotprops__label">Servo angle (°)</h3>
        <div className="robotprops__row">
          {num('From', 'servoMin')}
          {num('To', 'servoMax')}
        </div>
      </section>
      <section className="robotprops__section">
        <h3 className="robotprops__label">Moves the joint</h3>
        <div className="robotprops__row">
          {num('From', 'jointMin')}
          {num('To', 'jointMax')}
        </div>
      </section>
      <label className="robotprops__check">
        <input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} />
        <span>Turn the other way</span>
      </label>
    </>
  )
}

const fmtDeg = (v: number): string => (Math.abs(v) < 10 ? v.toFixed(1) : Math.round(v).toString())

/** A directly-editable joint value (display units), paired with the pose slider so the
 *  user can type an exact angle/offset. Applies LIVE as it changes; re-seeds from the
 *  slider's value when it moves — but not while the field is focused, so typing isn't
 *  clobbered by rounding. Clamped to the joint's limits on commit. */
function PoseNum({
  value,
  min,
  max,
  step,
  onCommit
}: {
  value: number
  min: number
  max: number
  step: number
  onCommit: (v: number) => void
}): JSX.Element {
  const [v, setV] = useState(fmtDeg(value))
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setV(fmtDeg(value))
  }, [value])
  const clamp = (n: number): number => Math.min(Math.max(n, min), max)
  return (
    <input
      className="robotprops__poj-num"
      type="number"
      min={min}
      max={max}
      step={step}
      value={v}
      onFocus={() => (editing.current = true)}
      onChange={(e) => {
        setV(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onCommit(clamp(n))
      }}
      onBlur={() => {
        editing.current = false
        const n = Number(v)
        onCommit(Number.isFinite(n) ? clamp(n) : value)
      }}
    />
  )
}

/** The pose editor (#312 — the retired pose sidebar's controls moved here): a name,
 *  a live joint SLIDER per movable joint (drag to pose the robot), and Save / Reset.
 *  Recall / Delete + the OK rename live in the footer. Opening an existing pose recalls
 *  it first, so the sliders start on its saved values. */
function PoseBody({
  name,
  pose,
  poseNames,
  poseLive,
  onRenamePose,
  jointMeta,
  values,
  overrides,
  onJointChange,
  onSavePose,
  onResetPose,
  commitRef
}: RobotPropertiesDialogProps & {
  name: string
  commitRef: React.MutableRefObject<(() => void | boolean) | null>
}): JSX.Element {
  const [draftName, setDraftName] = useState(name)
  const trimmed = draftName.trim()
  // A name that already belongs to a DIFFERENT pose would overwrite it.
  const clash = trimmed !== name && poseNames.includes(trimmed)
  const movable = jointMeta.filter((j) => !j.isMimic)
  const mimics = jointMeta.filter((j) => j.isMimic)

  // Which joints this capture INCLUDES (#414). Default: all movable joints on;
  // when editing an existing PARTIAL pose, start from the joints it actually
  // stored so re-capturing keeps its shape.
  const [included, setIncluded] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    const saved = pose?.values
    for (const j of movable) init[j.name] = saved ? Object.prototype.hasOwnProperty.call(saved, j.name) : true
    return init
  })
  const includedNames = movable.filter((j) => included[j.name] !== false).map((j) => j.name)
  const allIncluded = includedNames.length === movable.length
  const partial = includedNames.length > 0 && !allIncluded

  // Save the current joint values as this pose. For an EXISTING pose the values are
  // saved under its ORIGINAL name (so a name-field edit never duplicates it); the
  // rename is a separate op via OK. For a NEW pose, Save creates it under the name.
  // Only the INCLUDED joints are written (a partial pose); when all are on we pass
  // no filter so the stored shape stays "full".
  const [missing, setMissing] = useState<string | null>(null)
  const saveValues = (): void => {
    const need = !(name || trimmed)
      ? 'Give the pose a name first, at the top.'
      : includedNames.length === 0
        ? 'Tick at least one joint to save.'
        : null
    setMissing(need)
    if (!need) onSavePose(name || trimmed, allIncluded ? undefined : includedNames)
  }
  // Footer OK: save a NEW pose (else it'd discard silently), or rename an EXISTING
  // pose whose name was changed. (Editing an existing pose's values is the Save button.)
  // Mirror the Capture button's guard — never persist an empty (0-joint) pose.
  commitRef.current = () => {
    if (!name && trimmed && includedNames.length > 0)
      onSavePose(trimmed, allIncluded ? undefined : includedNames)
    else if (name && trimmed && trimmed !== name && !clash) onRenamePose(name, trimmed)
  }
  return (
    <>
      <section className="robotprops__section">
        <h3 className="robotprops__label">Name</h3>
        <input
          className={`robotprops__text${clash ? ' is-invalid' : ''}`}
          placeholder="Name this pose"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
          }}
        />
      </section>
      {clash && (
        <p className="robotprops__note robotprops__note--warn">
          A pose named “{trimmed}” already exists, so saving replaces it.
        </p>
      )}
      <section className="robotprops__section">
        <div className="robotprops__poserow">
          <span className="robotprops__label">Drag to pose</span>
          {poseLive && (
            <span className="robotprops__live" title="A running program's servos are driving these joints — Capture reads the live posture">
              <span className="robotprops__live-dot" aria-hidden="true" />
              Live
            </span>
          )}
          <span className="robotprops__foot-spacer" />
          {movable.length > 1 && (
            <button
              type="button"
              className="robotprops__chip"
              onClick={() => {
                const next = !allIncluded
                setIncluded(Object.fromEntries(movable.map((j) => [j.name, next])))
              }}
              title={allIncluded ? 'Exclude all joints (then pick which to capture)' : 'Include every joint'}
            >
              {allIncluded ? 'None' : 'All'}
            </button>
          )}
          <button
            type="button"
            className="robotprops__chip"
            onClick={onResetPose}
            title="Reset all joints to the default pose"
          >
            Reset
          </button>
        </div>
        {partial && (
          <p className="robotprops__note">
            Partial pose — only the {includedNames.length} ticked joint
            {includedNames.length > 1 ? 's' : ''} will be captured; the rest stay where they are on recall.
          </p>
        )}
        {movable.length === 0 ? (
          <p className="robotprops__note">This robot has no movable joints.</p>
        ) : (
          <div className="robotprops__poses-joints">
            {movable.map((j) => {
              const lim = effectiveLimit(j, overrides[j.name])
              const dLower = toDisplay(j.type, lim.lower)
              const dUpper = toDisplay(j.type, lim.upper)
              const dVal = toDisplay(j.type, values[j.name] ?? 0)
              const step = j.type === 'prismatic' ? 0.5 : 1
              const inc = included[j.name] !== false
              return (
                <div className={`robotprops__poj${inc ? '' : ' robotprops__poj--excluded'}`} key={j.name}>
                  <div className="robotprops__poj-head">
                    <label className="robotprops__poj-inc" title={inc ? 'Included in this pose' : 'Excluded — left untouched on recall'}>
                      <input
                        type="checkbox"
                        checked={inc}
                        onChange={(e) => setIncluded((prev) => ({ ...prev, [j.name]: e.target.checked }))}
                        aria-label={`Include ${j.name}`}
                      />
                    </label>
                    <span className="robotprops__poj-name" title={j.name}>
                      {j.name}
                    </span>
                    <span className="robotprops__poj-valwrap">
                      <PoseNum
                        value={dVal}
                        min={dLower}
                        max={dUpper}
                        step={step}
                        onCommit={(v) => onJointChange(j.name, toNative(j.type, v))}
                      />
                      <span className="robotprops__poj-unit">{unitLabel(j.type)}</span>
                    </span>
                  </div>
                  <input
                    className="robotprops__poj-slider"
                    type="range"
                    aria-label={j.name}
                    min={dLower}
                    max={dUpper}
                    step={step}
                    value={Math.min(Math.max(dVal, dLower), dUpper)}
                    onChange={(e) => onJointChange(j.name, toNative(j.type, Number(e.target.value)))}
                  />
                </div>
              )
            })}
            {mimics.map((j) => {
              const dVal = toDisplay(j.type, mimicValue(j, values[j.master ?? ''] ?? 0))
              return (
                <div className="robotprops__poj robotprops__poj--mimic" key={j.name}>
                  <div className="robotprops__poj-head">
                    <span className="robotprops__poj-name" title={j.name}>
                      {j.name}
                    </span>
                    <span className="robotprops__poj-val">
                      {fmtDeg(dVal)}
                      {unitLabel(j.type)}
                    </span>
                  </div>
                  <span className="robotprops__poj-mimic">follows {j.master}</span>
                </div>
              )
            })}
          </div>
        )}
        <button type="button" className="robotprops__btn robotprops__savepose" onClick={saveValues}>
          {name ? 'Save this position' : 'Save as a new pose'}
        </button>
        {missing && <p className="robotprops__note robotprops__note--warn">{missing}</p>}
      </section>
    </>
  )
}

export default RobotPropertiesDialog
