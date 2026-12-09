import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ThumbChip } from '../../../shared/asm-thumb'
import { findCall, guessArg, type ArgGuess } from '../../../shared/thumb/call'
import {
  RETURN_TO_PYTHON,
  bitsToFloat,
  describeAddress,
  initialState,
  returnValue,
  step,
  type ThumbArg,
  type ThumbCore,
  type ThumbState,
  type ThumbStepEvent
} from '../../../shared/thumb/emulator'
import { explainStep, ghostFor, printable, regName, showValue } from '../../../shared/thumb/explain'
import { readThumbFile, type ThumbProgram } from '../../../shared/thumb/program'
import { dispatchAction } from '../lib/action-link'
import { clearAsmBreakpoints, closeAsmWorkbench, openAsmWorkbench, setAsmMarks, useAsmTab } from '../lib/asm-tab'
import { currentThumbChip } from './asm-thumb-editor'
import { AsmTiming } from './AsmTiming'
import { getActiveEditor } from './editorBridge'
import { revealLine, useEditorSource } from './PioWorkbench'
import { formatFreq, formatTime } from './pio-workbench-logic'
import './PioWorkbench.css'
import './AsmWorkbench.css'

/**
 * THE ASSEMBLER WORKBENCH (epic #1471, Kev's picks 2026-12-09: "an assembler
 * workbench that works in the exact same way and layout as the PIO workbench").
 * =============================================================================
 *
 * A tab in the console sheet that steps one `@micropython.asm_thumb` function
 * one instruction at a time in Snakie's Arm emulator, with no board. The editor
 * is the listing (asm-workbench-editor.ts highlights the line about to run and
 * shows the values it will use); this panel shows the registers grouped by what
 * they're for (arguments in, working, flags, where it is), the buffer the
 * function reads as a strip of bytes, one plain sentence for every step, and a
 * timing strip you can rewind and measure.
 *
 * The function is called the way the file calls it (the first call found,
 * worked out from the assignments above it), and the values can be changed.
 * Anything that would crash a real board stops on its line with a sentence and,
 * where there's an obvious one, a fix.
 *
 * Nothing is ever greyed out: Step always does something, and says why when it
 * can't go further.
 */

const HISTORY_MAX = 20000

const SPEEDS = [
  { id: 'slow', label: 'Slow', perSecond: 3 },
  { id: 'medium', label: 'Medium', perSecond: 30 },
  { id: 'fast', label: 'Fast', perSecond: 3000 }
] as const
type SpeedId = (typeof SPEEDS)[number]['id']

const CHIPS: { id: ThumbCore; label: string; long: string; clock: number }[] = [
  { id: 'm0plus', label: 'Pico · Cortex-M0+', long: 'Pico (RP2040) · Cortex-M0+', clock: 125_000_000 },
  { id: 'm33', label: 'Pico 2 · Cortex-M33', long: 'Pico 2 (RP2350) · Cortex-M33', clock: 150_000_000 }
]

const EXAMPLES: [string, string][] = [
  ['asm_checksum', 'Add up a buffer'],
  ['asm_add', 'Add two numbers'],
  ['asm_count_bits', 'Count the 1 bits'],
  ['asm_reverse', 'Reverse a bytearray']
]

function coreFor(chip: ThumbChip): ThumbCore {
  return chip === 'armv6m' ? 'm0plus' : 'm33'
}

/** Registers a program names (so the panel shows those, not all sixteen). */
function usedRegs(prog: ThumbProgram): { low: number[]; floats: number[] } {
  const low = new Set<number>()
  const floats = new Set<number>()
  for (const i of prog.instrs) {
    for (const a of i.args) {
      if (a.kind === 'reg' && a.reg! <= 12) low.add(a.reg!)
      if (a.kind === 'addr' && a.reg! <= 12) low.add(a.reg!)
      if (a.kind === 'list') a.regs!.filter((r) => r <= 12).forEach((r) => low.add(r))
      if (a.kind === 'freg') floats.add(a.reg!)
    }
  }
  return { low: [...low].sort((a, b) => a - b), floats: [...floats].sort((a, b) => a - b) }
}

/** The next backward conditional branch at or after `pc` that jumps to `pc` or before: the loop we're in. */
function loopBranch(prog: ThumbProgram, pc: number): number | null {
  for (let i = pc; i < prog.instrs.length; i++) {
    const ins = prog.instrs[i]
    if (!/^b(eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/.test(ins.op)) continue
    const to = prog.labels[ins.args[0]?.name ?? '']
    if (to !== undefined && to <= pc) return i
  }
  return null
}

/** Replace the op name on a line (a fault's fix). */
function applyOpFix(line: number, op: string): boolean {
  const ed = getActiveEditor()
  const model = ed?.getModel()
  if (!ed || !model) return false
  const text = model.getLineContent(line)
  const m = /^(\s*)([A-Za-z_]\w*)\s*\(/.exec(text)
  if (!m) return false
  const col = m[1].length + 1
  ed.executeEdits('snakie.asm-workbench', [
    { range: { startLineNumber: line, startColumn: col, endLineNumber: line, endColumn: col + m[2].length }, text: op }
  ])
  ed.pushUndoStop()
  return true
}

export function AsmWorkbench({ compact = false }: { compact?: boolean }): JSX.Element {
  const source = useEditorSource()
  const tab = useAsmTab()
  const [core, setCore] = useState<ThumbCore>(() => coreFor(currentThumbChip()))
  const chipInfo = CHIPS.find((c) => c.id === core)!
  const [freq, setFreq] = useState<number | null>(null)
  const clock = freq ?? chipInfo.clock
  const progs = useMemo(() => readThumbFile(source, core === 'm0plus' ? 'armv6m' : 'armv7m'), [source, core])
  const [chosen, setChosen] = useState<string | null>(tab.target)
  useEffect(() => {
    setChosen(tab.target)
  }, [tab.target, tab.ask])
  const prog: ThumbProgram | null = progs.find((p) => p.name === chosen) ?? progs[0] ?? null

  // ── What it's called with ──────────────────────────────────────────────────
  const [typed, setTyped] = useState<Record<string, string[]>>({})
  const inside = useCallback((line: number) => !!prog && line >= prog.defLine - 1 && line <= prog.bodyEnd, [prog])
  const call = useMemo(() => (prog ? findCall(source, prog.name, inside) : null), [source, prog, inside])
  const guesses: ArgGuess[] = useMemo(() => {
    if (!prog) return []
    const own = typed[prog.name]
    const line = call?.line ?? source.split('\n').length + 1
    return Array.from({ length: prog.params }, (_, i) => {
      const expr = own?.[i] ?? call?.args[i] ?? '0'
      return guessArg(source, line, expr, inside)
    })
  }, [prog, typed, call, source, inside])
  const args: ThumbArg[] = guesses.map((g) => g.value ?? 0)

  // ── The machine ────────────────────────────────────────────────────────────
  const start = useMemo(() => (prog && !prog.error ? initialState(args) : null), [prog, JSON.stringify(guesses.map((g) => [g.expr, typeof g.value === 'number' ? g.value : g.value ? Array.from(g.value.bytes) : null]))]) // eslint-disable-line react-hooks/exhaustive-deps
  const key = prog && start ? JSON.stringify([prog.name, prog.instrs.map((i) => i.text), core, start.r]) : ''
  const [history, setHistory] = useState<ThumbState[]>([])
  const [events, setEvents] = useState<(ThumbStepEvent | null)[]>([])
  const [cursor, setCursor] = useState(0)
  const [running, setRunning] = useState(false)
  const [speed, setSpeed] = useState<SpeedId>('medium')
  const [note, setNote] = useState<string | null>(null)
  const reset = useCallback((): void => {
    setHistory(start ? [start] : [])
    setEvents([null])
    setCursor(0)
    setRunning(false)
    setNote(null)
  }, [start])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reset, [key, tab.ask])
  useEffect(() => clearAsmBreakpoints, [])

  const state = history[cursor] ?? null
  const latest = cursor === history.length - 1
  const opNames = useMemo(() => (prog ? prog.instrs.map((i) => i.op) : []), [prog])

  /** Advance up to `n` instructions from the cursor; `until` stops after a step that matches. */
  const advance = useCallback(
    (n: number, stopAtBreak: boolean, until?: (ev: ThumbStepEvent) => boolean): void => {
      if (!prog || !state) return
      if (state.done) {
        setRunning(false)
        setNote(`Finished: Python got r0 = ${String(returnValue(prog, state))} after ${state.cycle.toLocaleString('en-GB')} cycles. Reset to go again.`)
        return
      }
      if (state.fault) {
        setRunning(false)
        setNote(`Stopped on line ${state.fault.line}. Fix that line, or Reset to start again.`)
        return
      }
      const hs = history.slice(0, cursor + 1)
      const es = events.slice(0, cursor + 1)
      let s = state
      let stopped = false
      for (let i = 0; i < n; i++) {
        const r = step(prog, core, s)
        if (!r.event) break
        s = r.state
        hs.push(s)
        es.push(r.event)
        if (s.done || s.fault || until?.(r.event)) {
          stopped = true
          break
        }
        if (stopAtBreak) {
          const line = prog.instrs[s.pc]?.line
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
      setCursor(hs.length - 1 - drop)
      if (stopped) setRunning(false)
    },
    [prog, state, history, events, cursor, core, tab.breakpoints]
  )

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

  const stepOverLoop = (): void => {
    if (!prog || !state) return
    setRunning(false)
    const b = loopBranch(prog, state.pc)
    if (b === null) {
      setNote('Not inside a loop here, so this ran one instruction.')
      advance(1, false)
      return
    }
    setNote(null)
    advance(200000, true, (ev) => ev.index === b && ev.taken === false)
  }

  // The editor follows along.
  useEffect(() => {
    if (!tab.shown || !state || !prog || prog.error) {
      setAsmMarks({ pcLine: null, ghost: null })
      return
    }
    const line = state.fault ? state.fault.line : (prog.instrs[state.pc]?.line ?? null)
    const ghost = state.fault ? `← ${state.fault.message.split('. ')[0]}` : ghostFor(prog, state)
    setAsmMarks({ pcLine: line, ghost })
  }, [tab.shown, state, prog])
  useEffect(() => () => setAsmMarks({ pcLine: null, ghost: null }), [])

  // Keyboard, while the tab shows: F10 steps, F8 runs or pauses, Ctrl/Cmd+F8 resets.
  useEffect(() => {
    if (!tab.shown) return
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
  }, [tab.shown, reset])

  const cls = `pio asmw${compact ? ' pio--compact' : ''}`

  // ── Empty and error states: always a next step ─────────────────────────────
  if (!prog) {
    return (
      <div className={cls}>
        <div className="pio-empty">
          <h3>No assembler function in this file</h3>
          <p>
            The workbench steps through a function marked <code>@micropython.asm_thumb</code>, one Arm
            instruction at a time. Open one of these to try it, or write your own in this file.
          </p>
          <div className="pio-empty__row">
            {EXAMPLES.map(([id, label], i) => (
              <button
                key={id}
                type="button"
                className={`pio-btn${i === 0 ? ' pio-btn--go' : ''}`}
                onClick={() => {
                  dispatchAction({ kind: 'open-example', example: id })
                  openAsmWorkbench(null)
                }}
              >
                {label}
              </button>
            ))}
            <button type="button" className="pio-btn pio-btn--quiet" onClick={closeAsmWorkbench}>
              Close the workbench
            </button>
          </div>
        </div>
      </div>
    )
  }
  const picker =
    progs.length > 1 ? (
      <select className="pio-prog__select" value={prog.name} aria-label="Which function" onChange={(e) => setChosen(e.target.value)}>
        {progs.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>
    ) : (
      <code>{prog.name}</code>
    )
  const chipSelect = (
    <label>
      Chip
      <select
        className="pio-speed"
        value={core}
        onChange={(e) => {
          setCore(e.target.value as ThumbCore)
          setFreq(null)
        }}
      >
        {CHIPS.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  )
  if (prog.error || !state) {
    const err = prog.error
    return (
      <div className={cls}>
        <div className="pio-bar">
          <span className="pio-prog">{picker}</span>
          <span className="pio-sp" />
          <button type="button" className="pio-x" aria-label="Close the assembler workbench" onClick={closeAsmWorkbench}>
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
              'Getting the function ready…'
            )}
          </span>
          {err && (
            <button type="button" className="pio-btn pio-btn--go" onClick={() => revealLine(err.line)}>
              Show me line {err.line}
            </button>
          )}
        </div>
        {err && <div className="pio-assume">{chipSelect}<span>Some instructions only exist on the Pico 2: switch the chip if that is the board you mean.</span></div>}
      </div>
    )
  }

  // ── Everything about the current step ──────────────────────────────────────
  const ev = events[cursor]
  const before = history[cursor - 1]
  const instr = state.fault ? prog.instrs.find((i) => i.line === state.fault!.line) ?? null : ev && ev.index < prog.instrs.length ? prog.instrs[ev.index] : null
  const sentence = ev && before ? explainStep(prog, ev, before, state) : null
  const fix = latest && state.fault?.fix
  const used = usedRegs(prog)
  const params = Array.from({ length: prog.params }, (_, i) => i)
  const working = used.low.filter((r) => r >= prog.params)
  const changedNow = new Set<number>(before ? state.r.map((v, i) => (v !== before.r[i] ? i : -1)).filter((i) => i >= 0) : [])
  const argBuf = state.regions.find((r) => r.kind === 'arg')
  const start0 = history[0]
  const lastLine = prog.instrs[prog.instrs.length - 1]?.line ?? prog.bodyEnd

  const describeReg = (n: number): string => {
    const v = state.r[n]
    const hit = state.regions.find((r) => r.kind === 'arg' && v >= r.base && v <= r.base + r.bytes.length)
    if (hit) {
      const off = v - hit.base
      return off === hit.bytes.length ? `${hit.name} + ${off} · the end` : `${hit.name}${off ? ` + ${off}` : ''}`
    }
    if (n < prog.params && start0 && start0.r[n] !== v) return `was ${showValue(start0.r[n])}`
    if (ev?.access && !ev.access.write && prog.instrs[ev.index]?.args[0]?.reg === n) {
      const ch = ev.access.size === 1 ? printable(ev.access.value) : null
      return ch ? `last byte read, '${ch}'` : 'last value read'
    }
    return ''
  }
  const regRow = (n: number): JSX.Element => {
    const v = state.r[n]
    const isAddr = state.regions.some((r) => r.kind === 'arg' && v >= r.base && v <= r.base + r.bytes.length)
    return (
      <div key={n} className={`asmw-reg${changedNow.has(n) ? ' asmw-reg--now' : ''}`}>
        <span className="asmw-reg__n">{regName(n)}</span>
        <b>{isAddr ? `0x${(v >>> 0).toString(16).padStart(8, '0')}` : showValue(v)}</b>
        <small>{describeReg(n)}</small>
      </div>
    )
  }

  // Bytes of the first buffer: a window around the last access.
  let strip: JSX.Element | null = null
  if (argBuf) {
    const accessed = new Set<number>()
    for (let i = 1; i <= cursor; i++) {
      const a = events[i]?.access
      if (a && a.region === argBuf.name) for (let k = 0; k < a.size; k++) accessed.add(a.offset! + k)
    }
    const at = ev?.access && ev.access.region === argBuf.name ? ev.access.offset! : -1
    const show = compact ? 12 : 26
    const from = Math.max(0, Math.min(argBuf.bytes.length - show, at - Math.floor(show / 3)))
    const cells: JSX.Element[] = []
    for (let i = from; i < Math.min(argBuf.bytes.length, from + show); i++) {
      const v = argBuf.bytes[i]
      const ch = printable(v)
      cells.push(
        <i key={i} className={`asmw-byte${accessed.has(i) ? ' asmw-byte--seen' : ''}${i === at ? ' asmw-byte--now' : ''}`} title={`${argBuf.name}[${i}] = ${v}`}>
          <b>{ch ?? '·'}</b>
          {v}
        </i>
      )
    }
    const more = argBuf.bytes.length - (from + cells.length)
    strip = (
      <section className="pio-sec asmw-mem">
        <h4>
          Memory · <code>{argBuf.name}</code>
          <span>
            0x{argBuf.base.toString(16)} · {argBuf.bytes.length} bytes{accessed.size ? ` · ${ev?.access?.write ? 'written' : 'read'} so far in green` : ''}
          </span>
        </h4>
        <div className="asmw-strip">
          {from > 0 && <span className="pio-dim">{from} before …</span>}
          {cells}
          {more > 0 && <span className="pio-dim">… {more} more</span>}
        </div>
      </section>
    )
  }

  const flagWords = state.z ? 'Z is on: the last result was zero.' : state.n ? 'N is on: the last result was negative.' : 'Z is off: the last result wasn\'t zero.'
  const lrWords = state.r[14] === RETURN_TO_PYTHON ? 'Python' : `line ${prog.instrs[((state.r[14] & ~1) - 0x10008000) / 2]?.line ?? '?'}`

  const copyRegisters = (): void => {
    const lines = [
      `${prog.name} · ${chipInfo.long} · cycle ${state.cycle}`,
      ...Array.from({ length: 13 }, (_, n) => `${regName(n).padEnd(4)} 0x${(state.r[n] >>> 0).toString(16).padStart(8, '0')}  ${showValue(state.r[n])}`),
      `sp   0x${(state.r[13] >>> 0).toString(16).padStart(8, '0')}`,
      `lr   ${lrWords}`,
      `flags N=${+state.n} Z=${+state.z} C=${+state.c} V=${+state.v}`
    ]
    void navigator.clipboard
      .writeText(lines.join('\n'))
      .then(() => setNote('Copied every register as text.'))
      .catch(() => setNote("Couldn't copy: the browser said no to the clipboard."))
  }

  const sayText =
    note ??
    sentence ??
    (state.cycle === 0 && !state.steps
      ? `Ready at the first instruction, line ${prog.instrs[0]?.line ?? prog.bodyStart}. Step runs one instruction.`
      : '')

  return (
    <div className={cls}>
      <div className="pio-bar">
        <span className="pio-prog" title={`${chipInfo.long} at ${formatFreq(clock)}`}>
          {picker}
          {!compact && (
            <small>
              {chipInfo.label} · {formatFreq(clock)}
            </small>
          )}
        </span>
        <button
          type="button"
          className={`pio-btn${state.done || state.fault ? '' : ' pio-btn--go'}`}
          onClick={() => {
            setRunning(false)
            setNote(null)
            advance(1, false)
          }}
          title="Run one instruction (F10)"
        >
          <span aria-hidden="true">▶︎❙</span> Step{!compact && <kbd>F10</kbd>}
        </button>
        {!compact && (
          <button type="button" className="pio-btn" onClick={stepOverLoop} title="Run until this loop finishes">
            Step over loop
          </button>
        )}
        <button
          type="button"
          className="pio-btn"
          onClick={() => {
            if (!running && (state.done || state.fault)) {
              advance(1, false)
              return
            }
            setNote(null)
            setRunning((r) => !r)
          }}
          title="Run until a breakpoint or the end (F8)"
          aria-pressed={running}
        >
          {running ? '❙❙ Pause' : '▶︎ Run'}
        </button>
        {!compact && (
          <select className="pio-speed" value={speed} aria-label="Run speed" onChange={(e) => setSpeed(e.target.value as SpeedId)}>
            {SPEEDS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        )}
        <button type="button" className={`pio-btn${state.done ? ' pio-btn--go' : ''}`} onClick={reset} title="Start the function again">
          <span aria-hidden="true">↺</span>
          {!compact && ' Reset'}
        </button>
        <span className="pio-sp" />
        {!compact && (
          <span className="pio-clock">
            cycle <b>{state.cycle.toLocaleString('en-GB')}</b> · <b>{formatTime(state.cycle, clock)}</b>
          </span>
        )}
        <button type="button" className="pio-x" aria-label="Close the assembler workbench" title="Close the workbench" onClick={closeAsmWorkbench}>
          ✕
        </button>
      </div>

      <div className={`pio-say${state.fault && latest ? ' pio-say--stall' : ''}`} aria-live="polite">
        {instr && (
          <button type="button" className="pio-say__code" onClick={() => revealLine(instr.line)} title={`Line ${instr.line}`}>
            {instr.text}
          </button>
        )}
        <span className="pio-say__t">
          {!latest && (
            <b>
              Step {cursor} of {history.length - 1}.{' '}
            </b>
          )}
          {sayText}
        </span>
        {fix && (
          <button
            type="button"
            className="pio-btn pio-btn--go"
            onClick={() => {
              if (applyOpFix(fix.line, fix.op)) setNote(`Changed line ${fix.line} to ${fix.op}. Step again from the start.`)
            }}
          >
            {fix.title}
          </button>
        )}
        {state.fault && latest && !fix && (
          <button type="button" className="pio-btn pio-btn--go" onClick={() => revealLine(state.fault!.line)}>
            Show me line {state.fault.line}
          </button>
        )}
        {!latest && (
          <button type="button" className="pio-btn" onClick={() => setCursor(history.length - 1)}>
            Back to now
          </button>
        )}
      </div>

      <div className="pio-assume asmw-call">
        <span>
          {call ? (
            <>
              Called as <code>{call.text}</code> on line {call.line}
              {guesses.length ? ', so ' : '.'}
            </>
          ) : (
            <>No call to {prog.name}() in this file yet{guesses.length ? ', so it gets ' : '.'}</>
          )}
          {guesses.map((g, i) => {
            const v = g.value
            const words =
              v === null
                ? `r${i} is 0 (${g.problem})`
                : typeof v === 'number'
                  ? `r${i} is ${v}`
                  : `r${i} points at ${v.name === 'buffer' ? g.expr : v.name} (${v.bytes.length} bytes)`
            return (
              <Fragment key={i}>
                {i ? (i === guesses.length - 1 ? ' and ' : ', ') : ''}
                {words}
              </Fragment>
            )
          })}
          {guesses.length ? '.' : ''}
        </span>
        {!compact &&
          guesses.map((g, i) => (
            <label key={i} title="Any number, a name set above the call, or a bytearray(...)">
              r{i}
              <input
                key={`${prog.name}-${i}-${g.expr}`}
                className={g.problem ? 'asmw-input--bad' : ''}
                defaultValue={g.expr}
                spellCheck={false}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                }}
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (!v || v === g.expr) return
                  setTyped((t) => {
                    const own = [...(t[prog.name] ?? guesses.map((x) => x.expr))]
                    own[i] = v
                    return { ...t, [prog.name]: own }
                  })
                }}
              />
            </label>
          ))}
        {chipSelect}
        {!compact && (
          <label>
            Clock
            <input
              type="number"
              min={1}
              key={`${core}-${clock}`}
              defaultValue={clock}
              onBlur={(e) => {
                const v = Number(e.target.value)
                if (v > 0) setFreq(v)
              }}
            />
            Hz
          </label>
        )}
      </div>

      <div className="pio-body">
        <div className="pio-sm asmw-regs">
          {params.length > 0 && (
            <section className="pio-sec">
              <h4>
                Arguments in<span>r0–r{prog.params - 1} arrive here</span>
              </h4>
              <div className="pio-box">{params.map(regRow)}</div>
            </section>
          )}
          <section className="pio-sec">
            <h4>
              Working<span>r4–r7 saved for you</span>
            </h4>
            <div className="pio-box">
              {working.map(regRow)}
              {working.length === 0 && <span className="pio-dim">Only the argument registers are used.</span>}
            </div>
          </section>
          {used.floats.length > 0 && (
            <section className="pio-sec">
              <h4>
                Floats<span>s0–s31</span>
              </h4>
              <div className="pio-box">
                {used.floats.map((n) => (
                  <div key={n} className="asmw-reg">
                    <span className="asmw-reg__n">s{n}</span>
                    <b>{Number(bitsToFloat(state.s[n]).toPrecision(7))}</b>
                    <small />
                  </div>
                ))}
              </div>
            </section>
          )}
          <section className="pio-sec">
            <h4>
              Flags<span>set by cmp, sub, add…</span>
            </h4>
            <div className="pio-pins">
              {(['z', 'n', 'c', 'v'] as const).map((f) => (
                <span key={f} className={`pio-pin asmw-flag${state[f] ? ' pio-pin--on' : ''}`} title={{ z: 'Zero', n: 'Negative', c: 'Carry', v: 'Overflow' }[f]}>
                  <i />
                  {f.toUpperCase()}
                  {!compact && <small>{{ z: 'zero', n: 'negative', c: 'carry', v: 'overflow' }[f]}</small>}
                </span>
              ))}
            </div>
            <p className="pio-dim asmw-flagwords">{flagWords}</p>
          </section>
          <section className="pio-sec">
            <h4>Where it is</h4>
            <div className="pio-box">
              <div className="asmw-reg">
                <span className="asmw-reg__n">pc</span>
                <b>{state.done ? 'returned' : `line ${state.fault?.line ?? prog.instrs[state.pc]?.line ?? lastLine}`}</b>
                <small>{state.done ? 'back in Python' : state.fault ? `stopped on ${instr?.op ?? ''}` : 'about to run'}</small>
              </div>
              <div className="asmw-reg">
                <span className="asmw-reg__n">lr</span>
                <b>{lrWords}</b>
                <small>where bx(lr) goes back to</small>
              </div>
              <div className="asmw-reg">
                <span className="asmw-reg__n">sp</span>
                <b>0x{(state.r[13] >>> 0).toString(16)}</b>
                <small>{state.r[13] === start0?.r[13] ? 'stack, untouched' : describeAddress(state, state.r[13])}</small>
              </div>
            </div>
          </section>
          {state.done && (
            <section className="pio-sec asmw-result">
              <h4>Python gets</h4>
              <div className="asmw-reg asmw-reg--now">
                <span className="asmw-reg__n">r0</span>
                <b>{String(returnValue(prog, state))}</b>
                <small>
                  {state.cycle.toLocaleString('en-GB')} cycles · {formatTime(state.cycle, clock)}
                </small>
              </div>
            </section>
          )}
          {strip}
        </div>

        <div className="pio-wave">
          <h4>
            Timing
            <span>{compact ? 'tap to go back to a step' : 'click to go back to a step · drag to measure'}</span>
          </h4>
          <AsmTiming
            history={history}
            cursor={cursor}
            freq={clock}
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
              <button type="button" className="pio-link" onClick={copyRegisters}>
                Copy registers as text
              </button>
              <span className="pio-dim">
                {prog.instrs.length} instructions · {state.done ? 'returned' : `${prog.instrs[state.pc]?.text ?? ''} next`} · cycle counts from the {core === 'm33' ? 'Cortex-M33' : 'Cortex-M0+'} manual
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
