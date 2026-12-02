import { useCallback, useState, type CSSProperties } from 'react'
import { reporter } from '../lib/report-error'
import { InstrumentWindow, type FloatProps } from './InstrumentWindow'
import { type InstrumentDef } from './instruments-registry'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useLivePins } from '../store/sim-pins-live'
import { isVirtualPort } from '../../../shared/virtual-device'
import { ledGlowOpacity } from './board-led-live'
import { MoreToggle, SourceSwitch } from './InstrumentFollow'
import { useInstrumentHandoff } from './instrument-handoff'
import {
  followLedLevel,
  ledCaption,
  ledLevelText,
  type InstrumentSource
} from './instrument-follow'
import {
  LED_TARGET,
  digitalPayload,
  pwmPayload,
  rgbPayload,
  stripPayload,
  animPayload,
  hexToRgb,
  rgbToHex,
  formatLevel,
  type LedMode
} from './led-logic'
import './LedInstrument.css'

/**
 * LED INSTRUMENT (#114) — the WRITE panel for digital / PWM / RGB / strip outputs.
 * =============================================================================
 *
 * Drives an LED output from the UI by WRITING IDE→board control lines
 * (`SNKCMD led <payload>\n`, issue #115) through
 * `window.api.device.sendControl('led', payload)`. The payload strings are built
 * by the pure {@link ./led-logic} module so they MATCH the on-device `Led`
 * receiver grammar (`on`/`off`, `pwm <0..1>`, `rgb <r> <g> <b>`), with a
 * forward-compatible `strip …` / `anim …` extension for a NeoPixel/WS2812 strip.
 *
 * The card opens on **Follow code**: the bulb mirrors what the running program
 * does with the board's LED (the simulator reports its pins; a real board does
 * not, and the card says so). **On** and **Off** take over, and Follow code
 * hands the LED back. Dimming, colour and a NeoPixel strip sit behind
 * "Brightness and colour", as most programs never need them. What you set by
 * hand is reflected locally (optimistic), since the board doesn't echo its LED
 * state back.
 *
 * Renders through the shared {@link InstrumentWindow} chrome, themed to the
 * registry's `led` accent via the `--accent` / `--accent-border` custom
 * properties, and closes with the same close→hide model.
 *
 * Sends are fire-and-forget (a control write never enters the raw REPL, so it
 * doesn't interrupt a running program); a rejected send is swallowed (the board
 * may simply not be connected — the optimistic UI still updates).
 */

export interface LedInstrumentProps {
  /** The registry def driving the name, accent and source pill. */
  def: InstrumentDef
  /** Close (hide) this instrument — same close→hide model as the other dock windows. */
  onClose?: () => void
  /** Whether the window is docked (always true in the dock today). */
  docked?: boolean
  /** Float ⟷ dock toggle (the dock-to-side key) + drag placement when floating. */
  onToggleDock?: () => void
  float?: FloatProps
}

/** Number of pixels in the demo NeoPixel strip. */
const STRIP_LEN = 8
/** The default per-pixel colour for a fresh strip. */
const STRIP_DEFAULT = '#1a1d22'

export function LedInstrument({
  def,
  onClose,
  docked = true,
  onToggleDock,
  float
}: LedInstrumentProps): JSX.Element {
  // Who drives the LED: the program (the default), or the person.
  const [source, setSource] = useState<InstrumentSource>('follow')
  const [more, setMore] = useState(false)
  /** The tab showing under "Brightness and colour". */
  const [extra, setExtra] = useState<Exclude<LedMode, 'digital'>>('pwm')
  /** What was last set by hand. */
  const [mode, setMode] = useState<LedMode>('digital')
  const live = useLivePins()
  const status = useDeviceStatus()
  const realBoard = status.state === 'connected' && !isVirtualPort(status.path)
  const liveLevel = followLedLevel(live.pins.values())
  // Optimistic output state, one slice per mode.
  const [on, setOn] = useState(false)
  const [level, setLevel] = useState(0.5)
  const [color, setColor] = useState('#ff6b5e')
  const [pixels, setPixels] = useState<string[]>(() =>
    Array.from({ length: STRIP_LEN }, () => STRIP_DEFAULT)
  )
  const [selPixel, setSelPixel] = useState(0)
  const [anim, setAnim] = useState<string | null>(null)

  // What was set by hand survives undocking and docking again.
  useInstrumentHandoff(
    'led',
    () => ({ source, more, extra, mode, on, level, color, pixels, selPixel, anim }),
    (s) => {
      setSource(s.source)
      setMore(s.more)
      setExtra(s.extra)
      setMode(s.mode)
      setOn(s.on)
      setLevel(s.level)
      setColor(s.color)
      setPixels(s.pixels)
      setSelPixel(s.selPixel)
      setAnim(s.anim)
    }
  )

  /** Send a `led` payload; swallow a rejection (board may be disconnected). */
  const send = useCallback((payload: string): void => {
    void window.api.device.sendControl(LED_TARGET, payload).catch(reporter('led send'))
  }, [])

  // --- Mode actions (each updates optimistic state AND writes the payload) ---

  /** On or Off pressed: take over from the program. */
  const switchTo = useCallback(
    (next: boolean): void => {
      setSource('hand')
      setMode('digital')
      setOn(next)
      setAnim(null)
      send(digitalPayload(next))
    },
    [send]
  )

  const onLevel = useCallback(
    (v: number): void => {
      setSource('hand')
      setMode('pwm')
      setLevel(v)
      send(pwmPayload(v))
    },
    [send]
  )

  const onColor = useCallback(
    (hex: string): void => {
      setSource('hand')
      setMode('rgb')
      setColor(hex)
      send(rgbPayload(hexToRgb(hex)))
    },
    [send]
  )

  const paintPixel = useCallback(
    (idx: number, hex: string): void => {
      setSource('hand')
      setMode('strip')
      setPixels((prev) => {
        const next = prev.slice()
        next[idx] = hex
        send(stripPayload(next))
        return next
      })
      setAnim(null)
    },
    [send]
  )

  const runAnim = useCallback(
    (name: string): void => {
      setSource('hand')
      setMode('strip')
      setAnim(name)
      send(animPayload(name))
    },
    [send]
  )

  // --- Derived readout + screen glow ----------------------------------------

  const OFF = '#15171a'
  const following = source === 'follow'
  const glow = following
    ? liveLevel
      ? `color-mix(in srgb, ${def.accent} ${Math.round(ledGlowOpacity(liveLevel) * 100)}%, ${OFF})`
      : OFF
    : mode === 'rgb'
      ? color
      : mode === 'strip'
        ? (pixels[selPixel] ?? STRIP_DEFAULT)
        : mode === 'pwm'
          ? rgbToHex({
              r: Math.round(level * 255),
              g: Math.round(level * 70),
              b: Math.round(level * 50)
            })
          : on
            ? def.accent
            : OFF

  const valueText = following
    ? liveLevel === null
      ? 'Waiting'
      : ledLevelText(liveLevel)
    : mode === 'digital'
      ? on
        ? 'On'
        : 'Off'
      : mode === 'pwm'
        ? `${Math.round(level * 100)}%`
        : mode === 'rgb'
          ? color.toUpperCase()
          : anim
            ? anim[0].toUpperCase() + anim.slice(1)
            : 'Strip'

  const lit = following ? !!liveLevel : mode === 'digital' ? on : mode === 'pwm' ? level > 0 : true
  const choice = following ? 'follow' : mode === 'digital' ? (on ? 'on' : 'off') : null

  return (
    <InstrumentWindow
      name={def.name.toUpperCase()}
      helpId={`inst-${def.id}`}
      source={following ? 'Follows code' : 'By hand'}
      docked={docked}
      onClose={onClose}
      onToggleDock={onToggleDock}
      {...float}
    >
      <div
        className="ledpanel"
        style={
          {
            '--accent': def.accent,
            '--accent-border': def.border,
            '--glow': glow
          } as CSSProperties
        }
      >
        <SourceSwitch
          label="LED control"
          options={[
            { id: 'follow', label: 'Follow code' },
            { id: 'on', label: 'On' },
            { id: 'off', label: 'Off' }
          ]}
          value={choice}
          onPick={(id) => (id === 'follow' ? setSource('follow') : switchTo(id === 'on'))}
        />

        {/* The bulb, its state in words, and what is driving it. */}
        <div className="istate" aria-live="polite">
          <span className={`ledpanel__bulb${lit ? ' is-lit' : ''}`} aria-hidden="true" />
          <div className="istate__text">
            <span className="istate__value">{valueText}</span>
            <span className="istate__caption">
              {ledCaption({ source, level: liveLevel, running: live.running, realBoard })}
            </span>
          </div>
        </div>

        <MoreToggle open={more} onToggle={() => setMore((m) => !m)}>
          Brightness and colour
        </MoreToggle>

        {more && (
          <div className="ledpanel__modes" role="tablist" aria-label="LED output">
            {(['pwm', 'rgb', 'strip'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={extra === m}
                className={`ledpanel__mode ${extra === m ? 'ledpanel__mode--active' : ''}`}
                onClick={() => setExtra(m)}
              >
                {m === 'pwm' ? 'Brightness' : m === 'rgb' ? 'Colour' : 'Strip'}
              </button>
            ))}
          </div>
        )}

        {/* The rarely needed controls. Using one takes over from the program. */}
        {more && (
          <div className="ledpanel__controls">
            {extra === 'pwm' && (
              <label className="ledpanel__slider">
                <span className="ledpanel__slider-lbl">Brightness</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={level}
                  onChange={(e) => onLevel(Number(e.currentTarget.value))}
                  aria-label="PWM brightness"
                />
                <span className="ledpanel__slider-val">{formatLevel(level)}</span>
              </label>
            )}

            {extra === 'rgb' && (
              <label className="ledpanel__color">
                <span className="ledpanel__color-lbl">Colour</span>
                <input
                  type="color"
                  value={color}
                  onChange={(e) => onColor(e.currentTarget.value)}
                  aria-label="RGB colour"
                />
                <span className="ledpanel__color-val">{color.toUpperCase()}</span>
              </label>
            )}

            {extra === 'strip' && (
              <div className="ledpanel__strip">
                <div className="ledpanel__pixels" role="group" aria-label="NeoPixel strip">
                  {pixels.map((px, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`ledpanel__px ${i === selPixel ? 'ledpanel__px--sel' : ''}`}
                      style={{ '--px': px } as CSSProperties}
                      aria-label={`Pixel ${i + 1}`}
                      aria-pressed={i === selPixel}
                      onClick={() => setSelPixel(i)}
                    />
                  ))}
                </div>
                <div className="ledpanel__strip-row">
                  <label className="ledpanel__color ledpanel__color--inline">
                    <span className="ledpanel__color-lbl">Pixel {selPixel + 1}</span>
                    <input
                      type="color"
                      value={pixels[selPixel] ?? STRIP_DEFAULT}
                      onChange={(e) => paintPixel(selPixel, e.currentTarget.value)}
                      aria-label={`Pixel ${selPixel + 1} colour`}
                    />
                  </label>
                  <div className="ledpanel__anims" role="group" aria-label="Strip animations">
                    <button
                      type="button"
                      className={`ledpanel__anim ${anim === 'rainbow' ? 'ledpanel__anim--on' : ''}`}
                      onClick={() => runAnim('rainbow')}
                    >
                      Rainbow
                    </button>
                    <button
                      type="button"
                      className={`ledpanel__anim ${anim === 'chase' ? 'ledpanel__anim--on' : ''}`}
                      onClick={() => runAnim('chase')}
                    >
                      Chase
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </InstrumentWindow>
  )
}
