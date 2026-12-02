import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { reporter } from '../lib/report-error'
import { InstrumentWindow, PhosphorScreen, type FloatProps } from './InstrumentWindow'
import { useLivePins } from '../store/sim-pins-live'
import { MoreToggle, SourceSwitch } from './InstrumentFollow'
import { useInstrumentHandoff } from './instrument-handoff'
import { followServo, servoCaption, type InstrumentSource } from './instrument-follow'
import { type InstrumentDef } from './instruments-registry'
import { useTelemetryStream } from './instrument-telemetry-subscribe'
import { useWorkspaceOptional } from '../store/workspace'
import {
  SERVO_TARGET,
  SERVO_MIN_DEG,
  SERVO_MAX_DEG,
  anglePayload,
  pinPayload,
  detachPayload,
  parseServoPin,
  angleToDuty,
  dutyToAngle,
  sweepAngle
} from './servo-logic'
import './ServoInstrument.css'

/**
 * SERVO INSTRUMENT — the WRITE panel for a hobby servo (SG90 etc.).
 * =============================================================================
 *
 * The card opens on **Follow code**: the top-down dial mirrors the servo the
 * running program drives (the simulator's PWM pin, or a `SNK PWM servo …`
 * reading from a real board). Dragging the arm, moving the slider or pressing
 * **Sweep** takes over (**By hand**); Follow code hands the servo back. Limits,
 * the signal pin and Detach sit behind "Limits and pin".
 *
 * Every change by hand WRITES an IDE→board control line
 * (`SNKCMD servo <payload>\n`) via `window.api.device.sendControl('servo', …)` —
 * `angle <deg>` / `pin <n>` / `detach` — built by the pure {@link ./servo-logic}
 * so the payloads match the on-device `Servo` receiver (`instruments.py`). Sends
 * are fire-and-forget + throttled while dragging/sweeping; the dial reflects the
 * commanded angle optimistically.
 */

export interface ServoInstrumentProps {
  def: InstrumentDef
  onClose?: () => void
  docked?: boolean
  onToggleDock?: () => void
  float?: FloatProps
}

// Dial geometry (viewBox units). The pivot sits low-centre; the arm sweeps the
// top semicircle: 0° = left, 90° = up, 180° = right.
const CX = 100
const CY = 98
const R = 76
const ARM = R * 0.82

function clamp(n: number, lo: number, hi: number): number {
  return !Number.isFinite(n) ? lo : n < lo ? lo : n > hi ? hi : n
}

/** Point on the sweep arc for a servo angle (deg): tip of the arm at radius `rad`. */
function armPoint(deg: number, rad: number): { x: number; y: number } {
  const t = (clamp(deg, 0, 180) * Math.PI) / 180
  return { x: CX - rad * Math.cos(t), y: CY - rad * Math.sin(t) }
}

export function ServoInstrument({
  def,
  onClose,
  docked = true,
  onToggleDock,
  float
}: ServoInstrumentProps): JSX.Element {
  // Who drives the servo: the program (the default), or the person.
  const [source, setSource] = useState<InstrumentSource>('follow')
  const [more, setMore] = useState(false)
  const [handAngle, setAngle] = useState(90) // optimistic commanded angle
  const [minA, setMinA] = useState(SERVO_MIN_DEG)
  const [maxA, setMaxA] = useState(SERVO_MAX_DEG)
  const [pin, setPin] = useState(16)
  const [sweeping, setSweeping] = useState(false)
  const [measured, setMeasured] = useState<number | undefined>(undefined)
  const lastSent = useRef(0)
  const dialRef = useRef<SVGSVGElement>(null)
  const phase = useRef(0)

  // Follow the active file's servo pin (`inst.start(servo_pin=0)` / `Servo(16)`)
  // so the panel's PIN matches the code — until the user picks a pin by hand. The
  // workspace is absent in a detached OS window (no provider), so read it safely.
  const ws = useWorkspaceOptional()
  const filePin = useMemo(
    () => parseServoPin(ws?.openFiles.find((f) => f.id === ws.activeId)?.content ?? ''),
    [ws]
  )
  const userSetPin = useRef(false)
  useEffect(() => {
    if (filePin !== undefined && !userSetPin.current) setPin(filePin)
  }, [filePin])

  // Where the arm was left, and who was driving, survive undocking and docking again.
  useInstrumentHandoff(
    'servo',
    () => ({ source, more, handAngle, minA, maxA, pin, userPin: userSetPin.current }),
    (s) => {
      setSource(s.source)
      setMore(s.more)
      setAngle(s.handAngle)
      setMinA(s.minA)
      setMaxA(s.maxA)
      userSetPin.current = s.userPin
      setPin(s.pin)
    }
  )

  /** Send a servo payload; throttle rapid streams (drag / sweep) like the gamepad. */
  const send = useCallback((payload: string, throttle = false): void => {
    if (throttle) {
      const now = Date.now()
      if (now - lastSent.current < 40) return
      lastSent.current = now
    }
    void window.api.device.sendControl(SERVO_TARGET, payload).catch(reporter('servo send'))
  }, [])

  /** Set + command an angle, clamped to the current limits. */
  const commit = useCallback(
    (deg: number, throttle = false): void => {
      const a = clamp(Math.round(deg), minA, maxA)
      setSource('hand')
      setAngle(a)
      send(anglePayload(a), throttle)
    },
    [minA, maxA, send]
  )

  // Passive read-back: a `SNK PWM servo <freq> <duty>` reading → a MEASURED angle.
  useTelemetryStream((r) => {
    if (r.kind === 'pwm' && r.ch === SERVO_TARGET) setMeasured(Math.round(dutyToAngle(r.duty)))
  })

  // Auto-sweep: ping-pong between the limits while SWEEP is engaged (~25 Hz).
  useEffect(() => {
    if (!sweeping) return
    phase.current = 0
    const id = window.setInterval(() => {
      phase.current = (phase.current + 0.02) % 1 // ~2 s per full there-and-back
      commit(sweepAngle(minA, maxA, phase.current), true)
    }, 40)
    return () => window.clearInterval(id)
  }, [sweeping, minA, maxA, commit])

  // Keep the commanded angle inside the limits if they tighten.
  useEffect(() => {
    setAngle((a) => clamp(a, minA, maxA))
  }, [minA, maxA])

  const onPin = (n: number): void => {
    userSetPin.current = true // a manual pick wins over the file-parsed pin
    const g = Math.trunc(clamp(n, 0, 40))
    setPin(g)
    send(pinPayload(g))
  }

  // Drag the dial (the knob): map the pointer to a servo angle on the top arc.
  const dialAngle = (e: ReactPointerEvent): number | null => {
    const svg = dialRef.current
    if (!svg) return null
    const ctm = svg.getScreenCTM()
    if (!ctm) return null
    const p = svg.createSVGPoint()
    p.x = e.clientX
    p.y = e.clientY
    const q = p.matrixTransform(ctm.inverse())
    const deg = (Math.atan2(CY - q.y, CX - q.x) * 180) / Math.PI
    return clamp(deg, 0, 180)
  }
  const dragging = useRef(false)
  const onDialDown = (e: ReactPointerEvent<SVGSVGElement>): void => {
    setSweeping(false) // grabbing the arm stops a sweep
    e.preventDefault() // don't start a text selection of the SVG labels
    dragging.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    const d = dialAngle(e)
    if (d !== null) commit(d, true)
  }
  const onDialMove = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (!dragging.current) return
    const d = dialAngle(e)
    if (d !== null) commit(d, true)
  }
  const onDialUp = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId)
    if (!dragging.current) return
    dragging.current = false
    commit(handAngle) // a final un-throttled send so the last position always lands
  }

  // Follow code: the program's servo, from the simulator's pins or the board's
  // own reading. Until one shows up the dial rests where it was last set.
  const live = useLivePins()
  const sim = followServo(live.pins.values(), pin)
  const following = source === 'follow'
  const liveAngle = sim ? sim.angle : measured
  const angle = following && liveAngle !== undefined ? liveAngle : handAngle
  const shownPin = sim ? sim.pin : pin

  const pulseMs = (angleToDuty(angle) * 20).toFixed(2) // duty(0..1) × 20 ms period
  const tip = armPoint(angle, ARM)
  const measTip = measured !== undefined ? armPoint(measured, ARM) : null
  const lo = armPoint(minA, R)
  const hi = armPoint(maxA, R)
  // Active range arc (min→max). Large-arc flag when the span exceeds 180° (never here).
  const rangePath = `M ${lo.x.toFixed(1)} ${lo.y.toFixed(1)} A ${R} ${R} 0 0 1 ${hi.x.toFixed(1)} ${hi.y.toFixed(1)}`

  return (
    <InstrumentWindow
      name={def.name.toUpperCase()}
      helpId={`inst-${def.id}`}
      source={`GP${shownPin} · ${pulseMs} ms`}
      docked={docked}
      onClose={onClose}
      onToggleDock={onToggleDock}
      {...float}
    >
      <div
        className="servopanel"
        style={{ '--accent': def.accent, '--accent-border': def.border } as CSSProperties}
      >
        <SourceSwitch
          label="Servo control"
          options={[
            { id: 'follow', label: 'Follow code' },
            { id: 'hand', label: 'By hand' }
          ]}
          value={source}
          onPick={(id) => {
            if (id === 'follow') setSweeping(false)
            else setAngle(angle) // carry on from where the program left the arm
            setSource(id)
          }}
        />

        <PhosphorScreen className="servopanel__screen">
          <svg
            ref={dialRef}
            className="servopanel__dial"
            viewBox="0 0 200 132"
            role="img"
            aria-label={`Servo angle ${angle} degrees`}
            onPointerDown={onDialDown}
            onPointerMove={onDialMove}
            onPointerUp={onDialUp}
            onPointerCancel={onDialUp}
          >
            {/* Full sweep track (0–180°). */}
            <path
              className="servopanel__track"
              d={`M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`}
            />
            {/* Active range (min→max limits). */}
            <path className="servopanel__range" d={rangePath} />
            {/* 0/90/180 tick labels. */}
            {[0, 90, 180].map((tk) => {
              const a = armPoint(tk, R + 9)
              return (
                <text
                  key={tk}
                  className="servopanel__tick"
                  x={a.x}
                  y={a.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {tk}
                </text>
              )
            })}
            {/* The servo body (top-down) below the pivot. */}
            <rect
              className="servopanel__body"
              x={CX - 34}
              y={CY - 2}
              width={68}
              height={30}
              rx={4}
            />
            {/* By hand: the board's own reading as a ghost arm, if it sends one. */}
            {!following && measTip && (
              <line
                className="servopanel__arm servopanel__arm--ghost"
                x1={CX}
                y1={CY}
                x2={measTip.x}
                y2={measTip.y}
              />
            )}
            {/* The commanded arm — the draggable knob. */}
            <line className="servopanel__arm" x1={CX} y1={CY} x2={tip.x} y2={tip.y} />
            <circle className="servopanel__knob" cx={tip.x} cy={tip.y} r={7} />
            <circle className="servopanel__hub" cx={CX} cy={CY} r={9} />
            <text className="servopanel__angle" x={CX} y={CY + 22} textAnchor="middle">
              {angle}°
            </text>
          </svg>
        </PhosphorScreen>

        {/* Angle slider (precise) + SWEEP. */}
        <div className="servopanel__row">
          <input
            className="servopanel__slider"
            type="range"
            min={minA}
            max={maxA}
            step={1}
            value={angle}
            onChange={(e) => {
              setSweeping(false) // moving the slider stops a sweep
              commit(Number(e.currentTarget.value))
            }}
            aria-label="Servo angle"
          />
          <button
            type="button"
            className={`servopanel__sweep ${sweeping ? 'is-on' : ''}`}
            onClick={() => {
              setSource('hand')
              setSweeping((s) => !s)
            }}
            aria-pressed={sweeping}
            title="Sweep between the min and max limits"
          >
            {sweeping ? 'Stop' : 'Sweep'}
          </button>
        </div>

        <div className="servopanel__foot">
          <p className="servopanel__caption" aria-live="polite">
            {servoCaption({ source, live: liveAngle !== undefined, running: live.running })}
          </p>
          <MoreToggle open={more} onToggle={() => setMore((m) => !m)}>
            Limits and pin
          </MoreToggle>
        </div>

        {/* Limits + pin + detach. */}
        {more && (
          <div className="servopanel__opts">
            <label className="servopanel__opt">
              <span>Min</span>
              <input
                type="number"
                min={SERVO_MIN_DEG}
                max={maxA}
                value={minA}
                onChange={(e) => setMinA(clamp(Number(e.currentTarget.value), SERVO_MIN_DEG, maxA))}
              />
            </label>
            <label className="servopanel__opt">
              <span>Max</span>
              <input
                type="number"
                min={minA}
                max={SERVO_MAX_DEG}
                value={maxA}
                onChange={(e) => setMaxA(clamp(Number(e.currentTarget.value), minA, SERVO_MAX_DEG))}
              />
            </label>
            <label className="servopanel__opt">
              <span>Pin</span>
              <input
                type="number"
                min={0}
                max={40}
                value={pin}
                onChange={(e) => onPin(Number(e.currentTarget.value))}
              />
            </label>
            <button
              type="button"
              className="servopanel__detach"
              onClick={() => send(detachPayload())}
              title="Release the servo (stop holding torque)"
            >
              Detach
            </button>
          </div>
        )}
      </div>
    </InstrumentWindow>
  )
}
