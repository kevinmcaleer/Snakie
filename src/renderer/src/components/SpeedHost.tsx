import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { createContext } from '../../../shared/refactor/engine'
import { diffLines } from '../../../shared/refactor/diff'
import type { BoardCapabilities } from '../../../shared/refactor/types'
import { guideFor } from '../../../shared/refactor/guides'
import {
  makeFasterPlan,
  speedableFunctionAt,
  type SpeedOption,
  type SpeedStep,
  type SpeedTarget
} from '../../../shared/make-faster'
import {
  argSuggestions,
  requiredArgCount,
  timingHarness,
  timingLabelOf,
  type TimingLabel
} from '../../../shared/function-timing'
import { isVirtualPort } from '../../../shared/virtual-device'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { useActiveBoardName } from '../store/active-board'
import { shortBoardName } from '../lib/board-choice'
import { probeBoardCapabilities } from '../lib/board-capabilities'
import { formatUs, speedWords, timeOnBoard, type TimingRun } from '../lib/function-timing'
import { requestBoard } from './board-dialog-bus'
import { dispatchOpenHelp } from './editorBridge'
import { dispatchRefactorGuide } from './refactor-bus'
import {
  MAKE_FASTER_EVENT,
  TIME_FUNCTION_EVENT,
  type MakeFasterRequest,
  type TimeRequest
} from './speed-actions'
import './SpeedHost.css'

/**
 * The Make faster card and the Time dialog (#1476, #1477, epic #1471).
 *
 * Mounted once near the app root, like the refactoring preview. Both render
 * nothing until the editor asks (speed-actions.ts). On a wide screen they sit
 * just under the function's `def`; on a phone they are a bottom sheet.
 */
export function SpeedHost(): JSX.Element | null {
  const [faster, setFaster] = useState<MakeFasterRequest | null>(null)
  const [timing, setTiming] = useState<TimeRequest | null>(null)
  useEffect(() => {
    const onFaster = (e: Event): void => {
      setTiming(null)
      setFaster((e as CustomEvent<MakeFasterRequest>).detail)
    }
    const onTime = (e: Event): void => {
      setFaster(null)
      setTiming((e as CustomEvent<TimeRequest>).detail)
    }
    window.addEventListener(MAKE_FASTER_EVENT, onFaster)
    window.addEventListener(TIME_FUNCTION_EVENT, onTime)
    return () => {
      window.removeEventListener(MAKE_FASTER_EVENT, onFaster)
      window.removeEventListener(TIME_FUNCTION_EVENT, onTime)
    }
  }, [])
  if (faster) return <MakeFasterCard key={faster.offset + faster.source.length} req={faster} onClose={() => setFaster(null)} />
  if (timing) return <TimeDialog key={timing.offset + timing.source.length} req={timing} onClose={() => setTiming(null)} />
  return null
}

/** The board the card talks about, probing a real board once. */
function useSpeedTarget(): { target: SpeedTarget; checking: boolean; name: string; connected: boolean; virtual: boolean } {
  const status = useDeviceStatus()
  const connected = status.state === 'connected'
  const virtual = connected && isVirtualPort(status.path)
  const name = shortBoardName(useActiveBoardName()) ?? 'board'
  const [caps, setCaps] = useState<BoardCapabilities | null | undefined>(undefined)
  useEffect(() => {
    if (!connected || virtual) {
      setCaps(undefined)
      return
    }
    let live = true
    setCaps(undefined)
    probeBoardCapabilities()
      .then((c) => live && setCaps(c))
      .catch(() => live && setCaps(null))
    return () => {
      live = false
    }
  }, [connected, virtual, status.path])
  const target: SpeedTarget = !connected
    ? { kind: 'none' }
    : virtual
      ? { kind: 'virtual' }
      : caps
        ? { kind: 'board', caps, name }
        : { kind: 'none' }
  return { target, checking: connected && !virtual && caps === undefined, name, connected, virtual }
}

/** Close on Escape. */
function useEscape(onClose: () => void): void {
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [onClose])
}

/** Where a card goes: under the def, moved up as far as it needs to fit. */
function placeAt(anchor: { x: number; y: number } | undefined, width: number, height: number): CSSProperties {
  const left = anchor
    ? Math.max(8, Math.min(anchor.x, window.innerWidth - width - 12))
    : Math.max(8, (window.innerWidth - width) / 2)
  const want = anchor ? anchor.y : window.innerHeight * 0.15
  const top = Math.max(8, Math.min(want, window.innerHeight - height - 12))
  return { left, top, maxHeight: window.innerHeight - 16 }
}

function Sheet({
  label,
  anchor,
  width,
  onClose,
  children
}: {
  label: string
  anchor?: { x: number; y: number }
  width: number
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  const ref = useFocusTrap<HTMLDivElement>(true)
  useEscape(onClose)
  // Measure the card so it can move up to stay whole on screen.
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => setHeight(el.scrollHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return (
    <>
      <div className="speed-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        className="speed-card"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={{ width, ...placeAt(anchor, width, height) }}
      >
        {children}
      </div>
    </>
  )
}

/** The few lines a rewrite changes, as + / − rows. */
function MiniDiff({ before, after }: { before: string; after: string }): JSX.Element {
  const rows = useMemo(() => {
    const out: { kind: string; text: string }[] = []
    for (const h of diffLines(before, after, 1)) {
      for (const l of h.lines) out.push({ kind: l.kind, text: l.text })
      if (out.length > 14) break
    }
    return out.slice(0, 14)
  }, [before, after])
  return (
    <pre className="speed-diff" aria-label="What changes">
      {rows.map((r, i) => (
        <span key={i} className={`speed-diff__${r.kind}`}>
          {r.kind === 'add' ? '+ ' : r.kind === 'remove' ? '− ' : '  '}
          {r.text}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}

/** Timing words: `412 µs → 96 µs · 4.3× faster`. */
function compareWords(before?: TimingRun, after?: TimingRun): string | null {
  if (!before?.medianUs || !after?.medianUs) return null
  return `${formatUs(before.medianUs)} → ${formatUs(after.medianUs)} · ${speedWords(before.medianUs, after.medianUs)}`
}

const STEP_LABEL: Record<SpeedStep, TimingLabel> = { native: 'native', viper: 'viper', asm: 'assembler' }

function MakeFasterCard({ req, onClose }: { req: MakeFasterRequest; onClose: () => void }): JSX.Element | null {
  const ctx = useMemo(() => createContext(req.source, { fileName: req.fileName }), [req.source, req.fileName])
  const fn = useMemo(() => (ctx ? speedableFunctionAt(ctx, req.offset) : null), [ctx, req.offset])
  const { target, checking, name, virtual } = useSpeedTarget()
  const plan = useMemo(() => (ctx && fn ? makeFasterPlan(ctx, fn, target) : null), [ctx, fn, target])
  const [picked, setPicked] = useState<SpeedStep | null>(req.prefer ?? null)
  const [args, setArgs] = useState<string>(() => (ctx && fn ? (argSuggestions(ctx, fn)[0]?.args ?? '') : ''))
  const [timed, setTimed] = useState<{ before?: TimingRun; after?: TimingRun; busy: boolean } | null>(null)
  const [stale, setStale] = useState(false)
  if (!ctx || !fn || !plan) return null
  const step = picked ?? plan.recommended
  const opt = plan.options.find((o) => o.step === step)!
  const needArgs = requiredArgCount(fn) > 0
  const better = plan.options.find((o) => o.step !== opt.step && o.after != null && o.support === 'yes')

  const apply = (o: SpeedOption): void => {
    if (!o.edits) return
    if (req.commit(o.edits)) onClose()
    else setStale(true)
  }
  const showHow = (): void => {
    onClose()
    dispatchRefactorGuide({
      ruleId: opt.step === 'viper' ? 'convert-to-viper' : opt.step === 'asm' ? 'inline-assembler-hint' : 'try-native-emitter',
      title: `${opt.title} for ${fn.name}()`,
      message: opt.why ?? opt.summary,
      helpArticle: opt.helpArticle,
      guide: guideFor(opt.step === 'viper' ? 'convert-to-viper' : opt.step === 'asm' ? 'inline-assembler-hint' : 'try-native-emitter'),
      reason: 'declined'
    })
  }
  const connect = (): void => {
    void requestBoard('notfound')
  }
  const timeBoth = async (): Promise<void> => {
    if (!opt.after || timed?.busy) return
    if (target.kind === 'none' && !checking) {
      const ok = await requestBoard('notfound')
      if (!ok) return
    }
    const afterCtx = createContext(opt.after)
    if (!afterCtx) return
    setTimed({ busy: true })
    const job = {
      file: req.file,
      fnName: fn.name,
      args,
      board: name,
      virtual
    }
    const before = await timeOnBoard({ ...job, label: timingLabelOf(fn), harness: timingHarness(ctx) })
    const after = await timeOnBoard({ ...job, label: STEP_LABEL[opt.step], harness: timingHarness(afterCtx) })
    setTimed({ before, after, busy: false })
  }

  // The footer: one green button, the next best step.
  let primary: { label: string; run: () => void }
  let secondary: { label: string; run: () => void } | null = null
  if (!opt.after) {
    primary = { label: 'Show me how', run: showHow }
  } else if (target.kind === 'none' && !checking) {
    primary = { label: 'Connect board', run: connect }
    secondary = { label: 'Apply without checking', run: () => apply(opt) }
  } else if (opt.support === 'no' && better) {
    primary = { label: `Use ${better.title.toLowerCase()} instead`, run: () => apply(better) }
    secondary = { label: `Apply ${opt.title.toLowerCase()} anyway`, run: () => apply(opt) }
  } else if (opt.support === 'no' && virtual) {
    primary = { label: 'Connect a real board', run: connect }
    secondary = { label: 'Apply anyway', run: () => apply(opt) }
  } else if (opt.support === 'no') {
    primary = { label: 'Apply anyway', run: () => apply(opt) }
  } else {
    primary = { label: 'Apply', run: () => apply(opt) }
  }
  const timedWords = timed && !timed.busy ? compareWords(timed.before, timed.after) : null
  const timedError = timed && !timed.busy ? (timed.after?.error ?? timed.before?.error) : null

  return (
    <Sheet label={`Make ${fn.name}() faster`} anchor={req.anchor} width={470} onClose={onClose}>
      <div className="speed-card__hd">
        <h3>
          Make <code>{fn.name}()</code> faster
        </h3>
        <button type="button" className="speed-card__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="speed-card__bd">
        <p className={`speed-board${target.kind === 'board' ? ' speed-board--ok' : ''}`}>
          <i aria-hidden="true" />
          {checking ? `Checking what your ${name} can run…` : plan.boardLine}
        </p>
        <div role="radiogroup" aria-label="How to make it faster" className="speed-opts">
          {plan.options.map((o) => (
            <button
              key={o.step}
              type="button"
              role="radio"
              aria-checked={o.step === step}
              className={`speed-opt${o.step === step ? ' speed-opt--on' : ''}`}
              onClick={() => {
                setPicked(o.step)
                setTimed(null)
              }}
            >
              <span className="speed-opt__r" aria-hidden="true" />
              <span className="speed-opt__txt">
                <b>{o.title}</b>
                {o.step === plan.recommended && plan.current == null && o.step === 'native' && (
                  <span className="speed-opt__tag">Best first step</span>
                )}
                {plan.current === o.step && <span className="speed-opt__tag speed-opt__tag--now">Now</span>}
                <span className="speed-opt__s">{o.summary}</span>
              </span>
              <span className="speed-opt__gain">{o.gain}</span>
            </button>
          ))}
        </div>
        {opt.warning && (
          <p className="speed-warn" role="note">
            <span aria-hidden="true">⚠</span>
            <span>{opt.warning}</span>
          </p>
        )}
        {opt.after ? (
          <MiniDiff before={req.source} after={opt.after} />
        ) : (
          <p className="speed-why">{opt.why}</p>
        )}
        {needArgs && opt.after && target.kind === 'board' && (
          <label className="speed-args">
            <span>
              To time it, call <code>{fn.name}(</code>
            </span>
            <input value={args} onChange={(e) => setArgs(e.target.value)} placeholder="bytearray(64)" spellCheck={false} />
            <code>)</code>
          </label>
        )}
        {timed?.busy && <p className="speed-timed">Timing on the board…</p>}
        {timedWords && (
          <p className="speed-timed">
            ⏱ <b>{timedWords}</b>
          </p>
        )}
        {timedError && <p className="speed-warn">{timedError}</p>}
        {stale && <p className="speed-warn">The file changed since this opened. Close and choose Make faster again.</p>}
        <button type="button" className="speed-link" onClick={() => dispatchOpenHelp(opt.helpArticle)}>
          How native, viper and assembler differ
        </button>
      </div>
      <div className="speed-card__ft">
        <span className="speed-card__note">Undo any time</span>
        {opt.after && target.kind === 'board' && (
          <button type="button" className="btn btn--ghost" onClick={() => void timeBoth()}>
            ⏱ Time before and after
          </button>
        )}
        {secondary && (
          <button type="button" className="btn btn--ghost" onClick={secondary.run}>
            {secondary.label}
          </button>
        )}
        <button type="button" className="btn btn--primary" onClick={primary.run}>
          {primary.label}
        </button>
      </div>
    </Sheet>
  )
}

function TimeDialog({ req, onClose }: { req: TimeRequest; onClose: () => void }): JSX.Element | null {
  const ctx = useMemo(() => createContext(req.source), [req.source])
  const fn = useMemo(() => (ctx ? speedableFunctionAt(ctx, req.offset) : null), [ctx, req.offset])
  const { connected, virtual, name } = useSpeedTarget()
  const suggestions = useMemo(() => (ctx && fn ? argSuggestions(ctx, fn) : []), [ctx, fn])
  const need = fn ? requiredArgCount(fn) : 0
  const [choice, setChoice] = useState<number>(0)
  const [custom, setCustom] = useState('')
  const quick = req.args != null || need === 0

  const run = async (args: string): Promise<void> => {
    if (!ctx || !fn) return
    if (!connected) {
      const ok = await requestBoard('notfound')
      if (!ok) return
    }
    onClose()
    await timeOnBoard({
      file: req.file,
      fnName: fn.name,
      label: timingLabelOf(fn),
      harness: timingHarness(ctx),
      args,
      board: name,
      virtual
    })
  }

  // Nothing to ask: time it straight away (asking the board first if needed).
  useEffect(() => {
    if (quick && fn) void run(req.args ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!ctx || !fn || quick) return null

  const args = choice < suggestions.length ? suggestions[choice].args : custom
  return (
    <Sheet label={`Time ${fn.name}()`} anchor={req.anchor} width={430} onClose={onClose}>
      <div className="speed-card__hd">
        <h3>
          Time <code>{fn.name}()</code>
        </h3>
        <button type="button" className="speed-card__x" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="speed-card__bd">
        <p>
          It needs {need === 1 ? 'a value' : 'values'} for{' '}
          <code>{fn.params.filter((p) => p.kind === 'normal' && p.default == null).map((p) => p.name).join(', ')}</code>
          {suggestions.length > 0 ? '. Snakie found some in your file:' : '. Type what to call it with:'}
        </p>
        <div role="radiogroup" aria-label="Arguments" className="speed-opts">
          {suggestions.map((s, i) => (
            <button
              key={s.args}
              type="button"
              role="radio"
              aria-checked={choice === i}
              className={`speed-opt${choice === i ? ' speed-opt--on' : ''}`}
              onClick={() => setChoice(i)}
            >
              <span className="speed-opt__r" aria-hidden="true" />
              <span className="speed-opt__txt">
                <b>
                  <code>{s.args}</code>
                </b>{' '}
                <span className="speed-opt__s speed-opt__s--inline">
                  from line {s.line}, <code>{s.call}</code>
                </span>
              </span>
            </button>
          ))}
          <div
            role="radio"
            aria-checked={choice === suggestions.length}
            tabIndex={0}
            className={`speed-opt${choice === suggestions.length ? ' speed-opt--on' : ''}`}
            onClick={() => setChoice(suggestions.length)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') setChoice(suggestions.length)
            }}
          >
            <span className="speed-opt__r" aria-hidden="true" />
            <span className="speed-opt__txt">
              <b>{suggestions.length > 0 ? 'Something else' : 'Call it with'}</b>
              <input
                className="speed-opt__input"
                value={custom}
                onFocus={() => setChoice(suggestions.length)}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="bytearray(64)"
                spellCheck={false}
                aria-label="Arguments"
              />
            </span>
          </div>
        </div>
        <p className={`speed-board${connected ? ' speed-board--ok' : ''}`}>
          <i aria-hidden="true" />
          {!connected
            ? 'Connect a board first: the timing runs on it.'
            : virtual
              ? "Runs it many times on the virtual board, stopping anything running. That's your browser's speed, not a real board's."
              : `Runs it many times on your ${name}, stopping anything running. Your file is not changed.`}
        </p>
      </div>
      <div className="speed-card__ft">
        <button type="button" className="btn btn--primary" onClick={() => void run(args)}>
          {connected ? '⏱ Time it' : 'Connect and time'}
        </button>
      </div>
    </Sheet>
  )
}
