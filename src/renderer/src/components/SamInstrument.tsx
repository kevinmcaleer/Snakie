import { useInstrumentHandoff } from './instrument-handoff'
import { useCallback, useMemo, useState, type CSSProperties } from 'react'
import type { BoardDefinition } from '../../../shared/board'
import { InstrumentWindow, type FloatProps } from './InstrumentWindow'
import { type InstrumentDef } from './instruments-registry'
import { useBoards } from './use-boards'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useInstrumentWorkspace } from '../store/workspace'
import { SAM_DEMO, SAM_DEMO_NAME } from './sam-demo'
import { SpeakerIcon } from './ui-icons'
import { modKeys, withKeys } from '../lib/command-title'
import './SamInstrument.css'

/**
 * SAM — Software Automated Mouth (#167).
 * =============================================================================
 *
 * Type into the speech bubble, pick the buzzer/speaker pin, and SPEAK: the IDE
 * makes sure the `sam` library is on the board (installing it from
 * github:kevinmcaleer/sam — which carries the `sam_render.mpy` native
 * accelerator — when it's missing), then exec-s `SAM(pin=N).say("…")` so the
 * board synthesises the text out of that single pin. "Open demo" drops a small
 * runnable `sam_demo.py` into the editor. Library: https://github.com/kevinmcaleer/sam
 */

/** GPIO pins (number + silk label) the selected board exposes, for the pin
 *  dropdown — deduped and sorted ascending. Falls back to the first board. */
function boardGpioPins(
  boards: BoardDefinition[],
  boardId: string | null
): { gpio: number; label: string }[] {
  const def = boards.find((b) => b.id === boardId) ?? boards[0]
  const seen = new Set<number>()
  const out: { gpio: number; label: string }[] = []
  for (const h of def?.headers ?? []) {
    for (const p of h.pins) {
      if (typeof p.gpio === 'number' && !seen.has(p.gpio)) {
        seen.add(p.gpio)
        out.push({ gpio: p.gpio, label: p.label || `GP${p.gpio}` })
      }
    }
  }
  out.sort((a, b) => a.gpio - b.gpio)
  return out
}

/** The exec snippet that speaks `text` out of `pin` via the SAM library. */
function saySnippet(pin: number, text: string): string {
  // JSON.stringify yields a valid double-quoted Python string literal (the \n,
  // \", \\, \uXXXX escapes all match), so arbitrary user text is safe to embed.
  return `from sam import SAM\nSAM(pin=${pin}).say(${JSON.stringify(text)})`
}

export interface SamInstrumentProps {
  def: InstrumentDef
  onClose?: () => void
  docked?: boolean
  onToggleDock?: () => void
  float?: FloatProps
}

type SamState = 'idle' | 'installing' | 'speaking'

export function SamInstrument({ def, onClose, docked = true, onToggleDock, float }: SamInstrumentProps): JSX.Element {
  const status = useDeviceStatus()
  const connected = status.state === 'connected'
  const { openBuffer } = useInstrumentWorkspace()
  // The GPIO pins of the currently-selected board (the picker persists its id),
  // for the buzzer-pin dropdown.
  const boards = useBoards()
  const gpioPins = useMemo(() => {
    let boardId: string | null = null
    try {
      boardId = window.localStorage.getItem('snakie.board.id')
    } catch {
      boardId = null
    }
    return boardGpioPins(boards, boardId)
  }, [boards])

  const [text, setText] = useState('Hello, I am Sam')
  const [pin, setPin] = useState(0)

  // What was typed and the pin survive undocking and docking again.
  useInstrumentHandoff(
    'sam',
    () => ({ text, pin }),
    (s) => {
      setText(s.text)
      setPin(s.pin)
    }
  )
  const [state, setState] = useState<SamState>('idle')
  const [error, setError] = useState<string | null>(null)

  const busy = state !== 'idle'

  const speak = useCallback(async () => {
    if (!connected || !text.trim() || busy) return
    setError(null)
    try {
      // Ensure the SAM library (+ its sam_render.mpy accelerator) is on the board.
      // `packages.install` resolves any name / github: / https: spec on the
      // HOST and writes the files (the catalog-based `modules.install` has no
      // `sam` entry), returning {ok, log}. NOTE (#776): a repo spec resolves via
      // its `package.json`, and github:kevinmcaleer/sam has none — so this
      // reports a clear "that address does not exist" rather than installing.
      // It did not work before either (`mip` looks for the same file).
      const present = await window.api.modules.probeInstalled(['sam'])
      if (!present.includes('sam')) {
        setState('installing')
        const res = await window.api.packages.install('github:kevinmcaleer/sam')
        if (!res.ok) {
          setError(
            res.log.split('\n').filter(Boolean).pop() ?? "Couldn't install SAM."
          )
          return
        }
      }
      setState('speaking')
      const r = await window.api.device.exec(saySnippet(pin, text.trim()))
      const err = (r.stderr ?? '').trim()
      if (err) setError(err.split('\n').filter(Boolean).pop() ?? 'Speak failed.')
    } catch {
      setError('Speak failed — is the board connected?')
    } finally {
      setState('idle')
    }
  }, [connected, text, pin, busy])

  const stateLabel =
    state === 'installing' ? 'Installing SAM…' : state === 'speaking' ? 'Speaking…' : 'Ready'

  return (
    <InstrumentWindow
      name={def.name}
      helpId={`inst-${def.id}`}
      source={`PIN ${pin}`}
      docked={docked}
      onClose={onClose}
      onToggleDock={onToggleDock}
      {...float}
    >
      <div className="sam" style={{ '--accent': def.accent, '--accent-border': def.border } as CSSProperties}>
        <div className="sam__bubble">
          <textarea
            className="sam__text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type something for SAM to say…"
            rows={2}
            aria-label="Text for SAM to speak"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void speak()
              }
            }}
          />
        </div>

        <div className="sam__controls">
          <label className="sam__pin">
            <span>BUZZER PIN</span>
            <select
              value={pin}
              onChange={(e) => setPin(Number(e.target.value))}
              aria-label="Buzzer pin (GPIO)"
            >
              {gpioPins.map((p) => (
                <option key={p.gpio} value={p.gpio}>
                  {p.label === `GP${p.gpio}` ? p.label : `${p.label} (GP${p.gpio})`}
                </option>
              ))}
              {/* Keep the current value selectable even if the board doesn't list it. */}
              {!gpioPins.some((p) => p.gpio === pin) && <option value={pin}>{`GP${pin}`}</option>}
            </select>
          </label>
          <button
            type="button"
            className="sam__speak"
            onClick={() => void speak()}
            disabled={!connected || busy || !text.trim()}
            title={connected ? withKeys('Speak the text via the buzzer pin', modKeys('Enter')) : 'Connect a board first'}
          >
            {state === 'speaking' ? (
              'SPEAKING…'
            ) : state === 'installing' ? (
              'INSTALLING…'
            ) : (
              <>
                <SpeakerIcon size={13} /> SPEAK
              </>
            )}
          </button>
        </div>

        <div className="sam__foot">
          <span className={`sam__status${error ? ' sam__status--error' : ''}`}>
            {error ?? (connected ? stateLabel : 'Connect a board to speak.')}
          </span>
          <button
            type="button"
            className="sam__demo"
            onClick={() => openBuffer(SAM_DEMO_NAME, SAM_DEMO)}
            title="Open a runnable SAM demo program in the editor"
          >
            Open demo
          </button>
        </div>
      </div>
    </InstrumentWindow>
  )
}
