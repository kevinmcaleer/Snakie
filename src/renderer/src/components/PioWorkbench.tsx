import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readPioFile, type PioProgram } from '../../../shared/pio/assemble'
import {
  fifoDepth,
  get as fifoGet,
  put as fifoPut,
  readPins,
  setIrq,
  step,
  type PioState,
  type StepEvent
} from '../../../shared/pio/emulator'
import { disassemble, explainStep } from '../../../shared/pio/explain'
import { setupMachine, type SetupOverrides } from '../../../shared/pio/setup'
import { getActiveEditor, subscribeActiveEditor } from './editorBridge'
import { dispatchAction } from '../lib/action-link'
import {
  clearPioBreakpoints,
  closePioWorkbench,
  openPioWorkbench,
  setPioMarks,
  setPioView,
  usePioTab
} from '../lib/pio-tab'
import { PioCommands, PioViewSwitch } from './PioCommands'
import { PioTiming } from './PioTiming'
import {
  charOf,
  currentIndex,
  currentLine,
  formatFreq,
  formatTime,
  ghostText,
  hex,
  labelsByAddr,
  parsePutValue,
  stallAction,
  toVcd
} from './pio-workbench-logic'
import './PioWorkbench.css'

/**
 * THE PIO WORKBENCH (epic #1480, Kev's picks 2026-12-09).
 * =============================================================================
 *
 * A tab in the console sheet that steps one `@rp2.asm_pio` state machine one
 * clock cycle at a time, with no board. The editor is the listing (the line
 * about to run is highlighted there, see pio-editor.ts); this panel shows the
 * inside of the machine as a picture of where data goes (TX FIFO → OSR → X/Y →
 * pins → ISR → RX FIFO), one plain sentence for every step, and a timing
 * diagram you can rewind and measure.
 *
 * Nothing is ever greyed out: when the machine waits, Step still works and
 * says it's waiting, and the green action becomes the thing that lets it carry
 * on (put the next value your code puts, take a value, change the pin).
 */

/** Cycles kept for rewinding and the timing diagram. */
const HISTORY_MAX = 20000

const SPEEDS = [
  { id: 'slow', label: 'Slow', perSecond: 4 },
  { id: 'medium', label: 'Medium', perSecond: 40 },
  { id: 'fast', label: 'Fast', perSecond: 2000 }
] as const
type SpeedId = (typeof SPEEDS)[number]['id']

/** The open file's text, following edits (debounced) and file switches. */
export function useEditorSource(): string {
  const [source, setSource] = useState(() => getActiveEditor()?.getModel()?.getValue() ?? '')
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let subs: { dispose: () => void }[] = []
    const off = subscribeActiveEditor((editor) => {
      subs.forEach((d) => d.dispose())
      subs = []
      if (!editor) return
      const read = (): void => setSource(editor.getModel()?.getValue() ?? '')
      read()
      subs.push(
        editor.onDidChangeModel(read),
        editor.onDidChangeModelContent(() => {
          clearTimeout(timer)
          timer = setTimeout(read, 250)
        })
      )
    })
    return () => {
      off()
      clearTimeout(timer)
      subs.forEach((d) => d.dispose())
    }
  }, [])
  return source
}

export function revealLine(line: number): void {
  const ed = getActiveEditor()
  if (!ed) return
  ed.revealLineInCenterIfOutsideViewport(line)
  ed.setPosition({ lineNumber: line, column: 1 })
  ed.focus()
}

function bits(value: number, count: number): JSX.Element {
  const cells: JSX.Element[] = []
  for (let i = count - 1; i >= 0; i--) {
    const b = (value >>> i) & 1
    cells.push(
      <i key={i} className={`pio-bit${b ? ' pio-bit--1' : ''}`}>
        {b}
      </i>
    )
    if (i % 4 === 0 && i) cells.push(<i key={`g${i}`} className="pio-bit pio-bit--gap" />)
  }
  return <span className="pio-bits">{cells}</span>
}

export function PioWorkbench({ compact = false }: { compact?: boolean }): JSX.Element {
  const source = useEditorSource()
  const tab = usePioTab()
  const file = useMemo(() => readPioFile(source), [source])
  const [chosen, setChosen] = useState<string | null>(tab.target)
  useEffect(() => {
    setChosen(tab.target)
  }, [tab.target, tab.ask])
  const prog: PioProgram | null =
    file.programs.find((p) => p.name === chosen) ?? file.programs[0] ?? null
  const machine = prog ? file.machines[prog.name] : undefined
  const [over, setOver] = useState<SetupOverrides>({})
  const setup = useMemo(
    () => (prog && !prog.error ? setupMachine(prog, machine, over) : null),
    [prog, machine, over]
  )
  // A new program (or new words) starts the machine again.
  const key = setup ? JSON.stringify([prog?.name, setup.config, setup.freq]) : ''
  const [history, setHistory] = useState<PioState[]>([])
  const [events, setEvents] = useState<(StepEvent | null)[]>([])
  const [externals, setExternals] = useState<number[]>([])
  const [cursor, setCursor] = useState(0)
  const [external, setExternal] = useState(0)
  const [putsUsed, setPutsUsed] = useState(0)
  const [running, setRunning] = useState(false)
  const [speed, setSpeed] = useState<SpeedId>('medium')
  const [putText, setPutText] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const reset = useCallback((): void => {
    if (!setup) {
      setHistory([])
      setEvents([])
      setExternals([])
      return
    }
    setHistory([setup.initial])
    setEvents([null])
    setExternals([0])
    setCursor(0)
    setExternal(0)
    setPutsUsed(0)
    setRunning(false)
    setNote(null)
  }, [setup])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reset, [key, tab.ask])
  useEffect(() => clearPioBreakpoints, [])

  const state = history[cursor] ?? null
  const latest = cursor === history.length - 1
  const labels = useMemo(() => (prog ? labelsByAddr(prog) : {}), [prog])
  const opNames = useMemo(
    () => (prog ? prog.instructions.map((i) => i.text.replace(/\(.*$/, '').replace(/_$/, '')) : []),
    [prog]
  )
  const puts = (prog && file.puts[prog.name]) || []

  /** Replace the state at the cursor (a put, a take, a pin), dropping any future. */
  const edit = useCallback(
    (fn: (s: PioState) => PioState | null, ext = external): boolean => {
      if (!state) return false
      const next = fn(state)
      if (!next) return false
      setHistory((h) => [...h.slice(0, cursor), next])
      setEvents((e) => e.slice(0, cursor + 1))
      setExternals((x) => [...x.slice(0, cursor), ext])
      return true
    },
    [state, cursor, external]
  )

  /** Advance `n` cycles from the cursor. Stops at a breakpoint line or a wait. */
  const advance = useCallback(
    (n: number, stopAtBreak: boolean): void => {
      if (!setup || !state || !prog) return
      const hs = history.slice(0, cursor + 1)
      const es = events.slice(0, cursor + 1)
      const xs = externals.slice(0, cursor + 1)
      let s = state
      let stopped = false
      for (let i = 0; i < n; i++) {
        const r = step(setup.config, s, external)
        s = r.state
        hs.push(s)
        es.push(r.event)
        xs.push(external)
        if (s.stall) {
          stopped = true
          break
        }
        if (stopAtBreak && s.delayLeft === 0 && s.execNext === null) {
          const line = prog.instructions[s.pc]?.line
          if (line !== undefined && tab.breakpoints.has(line)) {
            stopped = true
            setNote(`Stopped at the breakpoint on line ${line}.`)
            break
          }
        }
      }
      const drop = Math.max(0, hs.length - HISTORY_MAX)
      setHistory(drop ? hs.slice(drop) : hs)
      setEvents(drop ? es.slice(drop) : es)
      setExternals(drop ? xs.slice(drop) : xs)
      setCursor(hs.length - 1 - drop)
      if (stopped) setRunning(false)
    },
    [setup, state, prog, history, events, externals, cursor, external, tab.breakpoints]
  )

  // Run: a few cycles a frame at the chosen speed.
  const advanceRef = useRef(advance)
  advanceRef.current = advance
  useEffect(() => {
    if (!running) return
    const per = SPEEDS.find((s) => s.id === speed)!.perSecond
    let acc = 0
    let last = performance.now()
    let raf = 0
    const tick = (now: number): void => {
      acc += ((now - last) / 1000) * per
      last = now
      const n = Math.floor(acc)
      if (n > 0) {
        acc -= n
        advanceRef.current(Math.min(n, 500), true)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [running, speed])

  // The editor follows along: the line about to run, and the values at its end.
  useEffect(() => {
    if (!tab.shown || tab.view !== 'machine' || !state || !prog || !setup) {
      setPioMarks({ pcLine: null, ghost: null })
      return
    }
    setPioMarks({ pcLine: currentLine(state, prog), ghost: ghostText(state, setup, external) })
  }, [tab.shown, tab.view, state, prog, setup, external])
  // The Commands view is for writing: the machine stops where it is.
  useEffect(() => {
    if (tab.view !== 'machine') setRunning(false)
  }, [tab.view])
  useEffect(() => () => setPioMarks({ pcLine: null, ghost: null }), [])

  const doPut = (value: number): void => {
    if (!setup) return
    if (!edit((s) => fifoPut(setup.config, s, value))) {
      setNote(`The TX FIFO is full (${fifoDepth(setup.config).tx} words). Step until pull() takes one.`)
      return
    }
    setPutsUsed((n) => n + 1)
    setNote(null)
  }
  const doGet = (): void => {
    const g = state ? fifoGet(state) : null
    if (!g) {
      setNote('The RX FIFO is empty: nothing to take yet. push() fills it.')
      return
    }
    edit(() => g.state)
    const ch = charOf(g.value)
    setNote(`Took ${hex(g.value)}${ch ? ` ("${ch}")` : ''} (${g.value >>> 0}) from the RX FIFO, as sm.get() would.`)
  }
  const togglePin = (gpio: number): void => {
    const next = (external ^ (1 << gpio)) >>> 0
    setExternal(next)
    edit((s) => ({ ...s }), next)
  }

  // Keyboard, while the tab shows: F10 steps, F8 runs or pauses, Ctrl/Cmd+F8 resets.
  useEffect(() => {
    if (!tab.shown || tab.view !== 'machine') return
    const on = (e: KeyboardEvent): void => {
      if (e.key === 'F10') {
        e.preventDefault()
        setRunning(false)
        advanceRef.current(1, false)
      } else if (e.key === 'F8' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        reset()
      } else if (e.key === 'F8') {
        e.preventDefault()
        setRunning((r) => !r)
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [tab.shown, tab.view, reset])

  // ── Commands view (every PIO command, Kev's pick A) ────────────────────────
  if (tab.view === 'commands' && !prog) {
    return <PioCommands source={source} program={null} picker={null} compact={compact} />
  }

  // ── Empty and error states: always a next step ─────────────────────────────
  if (!prog) {
    return (
      <div className={`pio${compact ? ' pio--compact' : ''}`}>
        <div className="pio-empty">
          <h3>No PIO program in this file</h3>
          <p>
            The workbench steps through a function marked <code>@rp2.asm_pio</code>, one clock
            cycle at a time. Open one of these to try it, or write your own in this file.
          </p>
          <div className="pio-empty__row">
            {[
              ['pio_uart_tx', 'Serial (UART) transmit'],
              ['pio_neopixel', 'NeoPixels'],
              ['pio_square_wave', 'Square wave'],
              ['pio_blink', 'Blink']
            ].map(([id, label], i) => (
              <button
                key={id}
                type="button"
                className={`pio-btn${i === 0 ? ' pio-btn--go' : ''}`}
                onClick={() => {
                  dispatchAction({ kind: 'open-example', example: id })
                  openPioWorkbench(null)
                }}
              >
                {label}
              </button>
            ))}
            <button type="button" className="pio-btn" onClick={() => setPioView('commands')}>
              Browse PIO commands
            </button>
            <button type="button" className="pio-btn pio-btn--quiet" onClick={closePioWorkbench}>
              Close the workbench
            </button>
          </div>
        </div>
      </div>
    )
  }
  const picker =
    file.programs.length > 1 ? (
      <select
        className="pio-prog__select"
        value={prog.name}
        aria-label="Which PIO program"
        onChange={(e) => setChosen(e.target.value)}
      >
        {file.programs.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>
    ) : (
      <code>{prog.name}</code>
    )
  if (tab.view === 'commands') {
    return <PioCommands source={source} program={prog.name} picker={picker} compact={compact} />
  }
  if (prog.error || !setup || !state) {
    const err = prog.error
    return (
      <div className={`pio${compact ? ' pio--compact' : ''}`}>
        <div className="pio-bar">
          <span className="pio-prog">{picker}</span>
          <PioViewSwitch view="machine" />
          <span className="pio-sp" />
          <button type="button" className="pio-x" aria-label="Close the PIO workbench" onClick={closePioWorkbench}>
            ✕
          </button>
        </div>
        <div className="pio-say pio-say--stall">
          <span className="pio-say__t">
            {err ? (
              <>
                Line {err.line}: {err.message}
              </>
            ) : (
              'Getting the program ready…'
            )}
          </span>
          {err && (
            <button type="button" className="pio-btn pio-btn--go" onClick={() => revealLine(err.line)}>
              Show me line {err.line}
            </button>
          )}
        </div>
      </div>
    )
  }

  // ── The machine ────────────────────────────────────────────────────────────
  const cfg = setup.config
  const depth = fifoDepth(cfg)
  const ev = events[cursor]
  const before = history[cursor - 1]
  const idx = currentIndex(state)
  const instr = idx !== null ? prog.instructions[idx] : null
  const action = latest ? stallAction(state, puts, putsUsed) : null
  const sentence = ev && before ? explainStep(ev, before, state, cfg, labels, externals[cursor] ?? 0) : null
  const levelsNow = readPins(state, external)
  const outThresh = cfg.pullThresh || 32
  const inThresh = cfg.pushThresh || 32
  // Bits shown for the OSR and ISR: enough for what's in them, at least 8.
  const widthOf = (v: number): number => Math.max(8, Math.min(32, Math.ceil(Math.log2((v >>> 0) + 1) / 8) * 8))
  const shown = Math.max(widthOf(state.osr), widthOf(state.isr))
  const usesIn =
    cfg.autopush || prog.instructions.some((i) => i.word >> 13 === 2 || (i.word >> 13 === 4 && !((i.word >> 7) & 1)))
  const xyWidth = Math.max(4, Math.min(32, Math.ceil(Math.log2(Math.max(state.x, state.y, 1) + 1) / 4) * 4))

  const runAction = (a: NonNullable<typeof action>): void => {
    if (a.kind === 'put') doPut(a.value)
    else if (a.kind === 'get') doGet()
    else if (a.kind === 'pin') togglePin(a.gpio)
    else edit((s) => setIrq(s, a.flag, a.on))
  }

  return (
    <div className={`pio${compact ? ' pio--compact' : ''}`}>
      <div className="pio-bar">
        <span className="pio-prog" title={`State machine ${cfg.smId} at ${formatFreq(setup.freq)}`}>
          {picker}
          {!compact && (
            <small>
              state machine {cfg.smId} · {formatFreq(setup.freq)}
            </small>
          )}
        </span>
        <PioViewSwitch view="machine" />
        <button
          type="button"
          className={`pio-btn${action ? '' : ' pio-btn--go'}`}
          onClick={() => {
            setRunning(false)
            advance(1, false)
          }}
          title="Run one clock cycle (F10)"
        >
          <span aria-hidden="true">▶︎❙</span> Step{!compact && <kbd>F10</kbd>}
        </button>
        {!compact && (
          <button
            type="button"
            className="pio-btn"
            onClick={() => {
              setRunning(false)
              advance(8, true)
            }}
            title="Run 8 clock cycles"
          >
            Step 8
          </button>
        )}
        <button
          type="button"
          className="pio-btn"
          onClick={() => {
            if (!running && state.stall) {
              setNote('It is waiting: use the green button first, then Run.')
              return
            }
            setRunning((r) => !r)
          }}
          title="Run until a breakpoint or a wait (F8)"
          aria-pressed={running}
        >
          {running ? '❙❙ Pause' : '▶︎ Run'}
        </button>
        {!compact && (
        <select
          className="pio-speed"
          value={speed}
          aria-label="Run speed"
          onChange={(e) => setSpeed(e.target.value as SpeedId)}
        >
          {SPEEDS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        )}
        <button type="button" className="pio-btn" onClick={reset} title="Start the state machine again">
          <span aria-hidden="true">↺</span>
          {!compact && ' Reset'}
        </button>
        <span className="pio-sp" />
        {!compact && (
          <span className="pio-clock">
            cycle <b>{state.cycle}</b> · <b>{formatTime(state.cycle, setup.freq)}</b>
          </span>
        )}
        <button type="button" className="pio-x" aria-label="Close the PIO workbench" title="Close the workbench" onClick={closePioWorkbench}>
          ✕
        </button>
      </div>

      <div className={`pio-say${action ? ' pio-say--stall' : ''}`} aria-live="polite">
        {instr && (
          <button type="button" className="pio-say__code" onClick={() => revealLine(instr.line)} title={`Line ${instr.line}`}>
            {instr.text.replace(/\s*\[.*\]$/, '').replace(/\s*\.side\(.*?\)/, '')}
          </button>
        )}
        <span className="pio-say__t">
          {!latest && <b>Cycle {state.cycle} of {history[history.length - 1].cycle}. </b>}
          {note ??
            sentence ??
            (state.cycle === 0
              ? `Ready at the first instruction, line ${prog.instructions[0]?.line}. Step runs one clock cycle.`
              : '')}
        </span>
        {action && (
          <button type="button" className="pio-btn pio-btn--go" onClick={() => runAction(action)}>
            {action.label}
          </button>
        )}
        {!latest && (
          <button type="button" className="pio-btn" onClick={() => setCursor(history.length - 1)}>
            Back to now
          </button>
        )}
      </div>

      {setup.assumed.length > 0 && (
        <div className="pio-assume">
          <span>
            {machine
              ? `Couldn't read everything from line ${machine.line}, so the workbench assumes ${setup.assumed.join(' and ')}.`
              : `No StateMachine(...) uses ${prog.name} yet, so the workbench assumes ${setup.assumed.join(' and ')}.`}
          </span>
          <label>
            Clock
            <input
              type="number"
              min={1}
              defaultValue={setup.freq}
              onBlur={(e) => {
                const v = Number(e.target.value)
                if (v > 0) setOver((o) => ({ ...o, freq: v }))
              }}
            />
            Hz
          </label>
          <label>
            First pin GP
            <input
              type="number"
              min={0}
              max={29}
              defaultValue={over.basePin ?? 0}
              onBlur={(e) => {
                const v = Number(e.target.value)
                if (v >= 0 && v < 30) setOver((o) => ({ ...o, basePin: v }))
              }}
            />
          </label>
        </div>
      )}

      <div className="pio-body">
        <div className="pio-sm">
          <section className="pio-sec">
            <h4>Data in</h4>
            <div className="pio-flow">
              <span className="pio-fifo" aria-label={`TX FIFO, ${state.tx.length} of ${depth.tx}`}>
                {Array.from({ length: Math.min(depth.tx, 8) }, (_, i) => {
                  const v = state.tx[i]
                  return (
                    <i key={i} className={v !== undefined ? 'pio-fifo__f' : ''}>
                      {v !== undefined ? hex(v) : ''}
                    </i>
                  )
                })}
              </span>
              <span className="pio-arrow" aria-hidden="true">
                →
              </span>
              <span className="pio-name">TX FIFO</span>
            </div>
            <form
              className="pio-put"
              onSubmit={(e) => {
                e.preventDefault()
                const v = parsePutValue(putText)
                if (v === null) {
                  setNote('Type a number (72, 0x48, 0b1001000) or one character ("H"), then Put.')
                  return
                }
                doPut(v)
                setPutText('')
              }}
            >
              <input
                value={putText}
                onChange={(e) => setPutText(e.target.value)}
                placeholder={puts[0] ? hex(puts[putsUsed % puts.length].value) : '0x48'}
                aria-label="Value to put in the TX FIFO"
              />
              <button type="submit" className="pio-btn">
                Put
              </button>
            </form>
          </section>

          <section className="pio-sec">
            <h4>
              OSR
              <span>
                {state.osrCount >= outThresh ? 'empty' : `${state.osrCount} of ${outThresh} bits sent`}
                {cfg.outShiftRight ? ' →' : ' ←'}
              </span>
            </h4>
            <div className="pio-reg">
              {bits(state.osr, shown)}
              <b>{hex(state.osr)}</b>
            </div>
          </section>

          <section className="pio-sec">
            <h4>Scratch</h4>
            <div className="pio-box">
              <div className="pio-reg">
                <span className="pio-reg__n">X</span>
                {bits(state.x, xyWidth)}
                <b>{state.x >>> 0}</b>
              </div>
              <div className="pio-reg">
                <span className="pio-reg__n">Y</span>
                {bits(state.y, xyWidth)}
                <b>{state.y >>> 0}</b>
              </div>
            </div>
          </section>

          <section className="pio-sec">
            <h4>Pins</h4>
            <div className="pio-pins">
              {setup.pins.map((p) => {
                const on = (levelsNow >>> p.gpio) & 1
                const isOut = (state.pinDir >>> p.gpio) & 1
                return (
                  <button
                    key={p.gpio}
                    type="button"
                    className={`pio-pin${on ? ' pio-pin--on' : ''}${isOut ? '' : ' pio-pin--in'}`}
                    onClick={() => {
                      if (isOut) {
                        setNote(`GP${p.gpio} is an output: this program drives it, so tapping can't change it. Input pins have a dashed edge.`)
                        return
                      }
                      togglePin(p.gpio)
                    }}
                    title={isOut ? `GP${p.gpio}: driven by the program` : `GP${p.gpio}: tap to change what the outside world drives`}
                  >
                    <i />
                    GP{p.gpio}
                    <small>{p.roles.join(' · ')}</small>
                  </button>
                )
              })}
              {setup.pins.length === 0 && <span className="pio-dim">This program uses no pins.</span>}
            </div>
          </section>

          <section className="pio-sec">
            <h4>
              Data out
              <span>{state.isrCount ? `${state.isrCount} of ${inThresh} bits in` : ''}</span>
            </h4>
            {!usesIn && state.isr === 0 && state.rx.length === 0 ? (
              <span className="pio-dim">ISR and RX FIFO: not used by this program.</span>
            ) : (
              <>
                <div className="pio-flow">
                  <span className="pio-name">ISR</span>
                  {bits(state.isr, shown)}
                </div>
                <div className="pio-flow">
                  <span className="pio-arrow" aria-hidden="true">
                    →
                  </span>
                  <span className="pio-fifo" aria-label={`RX FIFO, ${state.rx.length} of ${depth.rx}`}>
                    {Array.from({ length: Math.min(Math.max(depth.rx, 1), 8) }, (_, i) => {
                      const v = state.rx[i]
                      return (
                        <i key={i} className={v !== undefined ? 'pio-fifo__f' : ''}>
                          {v !== undefined ? hex(v) : ''}
                        </i>
                      )
                    })}
                  </span>
                  <span className="pio-name">RX FIFO</span>
                  <button type="button" className="pio-btn pio-btn--sm" onClick={doGet}>
                    Take
                  </button>
                </div>
              </>
            )}
          </section>

          {state.irq !== 0 && (
            <section className="pio-sec">
              <h4>IRQ flags</h4>
              <div className="pio-pins">
                {Array.from({ length: 8 }, (_, f) =>
                  (state.irq >> f) & 1 ? (
                    <button key={f} type="button" className="pio-pin pio-pin--on" onClick={() => edit((s) => setIrq(s, f, false))} title="Tap to clear">
                      <i />
                      IRQ {f}
                    </button>
                  ) : null
                )}
              </div>
            </section>
          )}
        </div>

        <div className="pio-wave">
          <h4>
            Timing
            <span>{compact ? 'tap to go back to a cycle' : 'click to go back to a cycle · drag to measure'}</span>
          </h4>
          <PioTiming
            history={history}
            externals={externals}
            cursor={cursor}
            setup={setup}
            opNames={opNames}
            onPick={(i) => {
              setRunning(false)
              setCursor(i)
              setNote(null)
            }}
            compact={compact}
          />
          {!compact && (
            <div className="pio-wave__foot">
              <button
                type="button"
                className="pio-link"
                onClick={() => {
                  const vcd = toVcd(history, setup, externals, prog.name)
                  void navigator.clipboard
                    .writeText(vcd)
                    .then(() => setNote('Copied the timing diagram as VCD: paste it into a .vcd file for PulseView or GTKWave.'))
                    .catch(() => setNote("Couldn't copy: the browser said no to the clipboard."))
                }}
              >
                Copy as VCD
              </button>
              <span className="pio-dim">
                {prog.instructions.length} of 32 instructions · {disassemble(cfg.program[state.pc] ?? 0, cfg, labels)} next
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
