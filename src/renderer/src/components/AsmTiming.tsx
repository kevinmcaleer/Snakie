import { useEffect, useRef, useState } from 'react'
import type { ThumbState } from '../../../shared/thumb/emulator'
import { regName, showValue } from '../../../shared/thumb/explain'
import { formatFreq, formatTime } from './pio-workbench-logic'

/**
 * The assembler workbench's timing strip, drawn like the PIO one (#1480): the
 * registers the function changes, the Z flag and the instruction running, one
 * column per clock cycle, drawn only up to now. Click to go back to a step;
 * drag to measure a loop.
 */
export function AsmTiming({
  history,
  cursor,
  freq,
  opNames,
  onPick,
  compact = false
}: {
  history: readonly ThumbState[]
  cursor: number
  freq: number
  /** Short name of each instruction ("ldrb", "bne"), by index. */
  opNames: readonly string[]
  /** Pick a step (an index into history). */
  onPick: (index: number) => void
  compact?: boolean
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 600, h: 160 })
  const [measure, setMeasure] = useState<{ a: number; b: number } | null>(null)
  const drag = useRef<{ x: number; a: number } | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The low registers this run changed, in order: those are the story.
  const changed: number[] = []
  for (let n = 0; n <= 12; n++) {
    if (history.some((s) => s.r[n] !== history[0]?.r[n])) changed.push(n)
  }
  const regs = changed.slice(0, compact ? 2 : 3)
  const rows: { kind: 'reg' | 'z' | 'pc'; reg?: number; label: string }[] = [
    ...regs.map((n) => ({ kind: 'reg' as const, reg: n, label: regName(n) })),
    ...(compact ? [] : [{ kind: 'z' as const, label: 'Z' }]),
    { kind: 'pc', label: 'PC' }
  ]
  const W = size.w
  const H = size.h
  const L = 40
  const R = 8
  const axis = 18
  const rh = Math.max(20, Math.min(30, (H - axis - 6) / rows.length))
  const top = 4
  const lastStep = history.length - 1
  const lastCycle = history[lastStep]?.cycle ?? 0
  const span = Math.max(48, Math.min(200, Math.floor((W - L - R) / 5)))
  const curCycle = history[cursor]?.cycle ?? 0
  let end = Math.max(lastCycle, span - 1)
  let start = Math.max(0, end - span + 1)
  if (curCycle < start) {
    start = Math.max(0, curCycle - 4)
    end = start + span - 1
  }
  const cx = (c: number): number => L + ((c - start) / span) * (W - L - R)
  const yb = top + rows.length * rh
  /** The step running at a cycle: the last state that started at or before it. */
  const stepAt = (c: number): number => {
    let lo = 0
    let hi = lastStep
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (history[mid].cycle <= c) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const toCycle = (clientX: number): number => {
    const r = box.current!.getBoundingClientRect()
    const c = Math.floor(start + ((clientX - r.left - L) / (W - L - R)) * span)
    return Math.max(0, Math.min(lastCycle, c))
  }
  const parts: JSX.Element[] = []
  for (let c = Math.ceil(start / 8) * 8; c <= end; c += 8) {
    parts.push(<line key={`g${c}`} x1={cx(c)} x2={cx(c)} y1={top} y2={yb} className="pio-t__grid" />)
  }
  // Steps on screen (each lasts from its cycle to the next state's).
  const first = stepAt(start)
  rows.forEach((row, ri) => {
    const y0 = top + ri * rh
    const hi = y0 + 5
    const lo = y0 + rh - 6
    const mid = (hi + lo) / 2
    parts.push(
      <text key={`l${ri}`} x={0} y={mid + 4} className="pio-t__label">
        {row.label}
      </text>
    )
    if (row.kind === 'z') {
      let d = ''
      for (let i = first; i < lastStep; i++) {
        const a = Math.max(start, history[i].cycle)
        const b = Math.min(end + 1, history[i + 1].cycle)
        if (b <= a) continue
        const y = history[i + 1].z ? hi : lo
        d += `${d ? 'L' : 'M'}${cx(a)},${y} L${cx(b)},${y} `
      }
      if (d) parts.push(<path key={`z${ri}`} d={d} className="pio-t__wave" />)
      return
    }
    // Buses: one box per run of the same value. A step's value is the state after it.
    const val = (i: number): string =>
      row.kind === 'reg' ? showValue(history[Math.min(i + 1, lastStep)].r[row.reg!]) : (opNames[history[i].pc] ?? '')
    let a = first
    for (let i = first + 1; i <= lastStep; i++) {
      const brk = i === lastStep || val(i) !== val(a) || row.kind === 'pc'
      if (!brk) continue
      const c1 = Math.max(start, history[a].cycle)
      const c2 = Math.min(end + 1, history[i].cycle)
      const x1 = cx(c1) + 1
      const x2 = cx(c2) - 1
      if (x2 > x1) {
        parts.push(
          <path
            key={`b${ri}-${a}`}
            d={`M${x1},${mid} L${Math.min(x1 + 3, x2)},${hi} L${Math.max(x2 - 3, x1)},${hi} L${x2},${mid} L${Math.max(x2 - 3, x1)},${lo} L${Math.min(x1 + 3, x2)},${lo} Z`}
            className="pio-t__bus"
          />
        )
        const text = val(a)
        if (x2 - x1 > text.length * 6.5 + 6) {
          parts.push(
            <text key={`t${ri}-${a}`} x={(x1 + x2) / 2} y={mid + 4} className="pio-t__busv">
              {text}
            </text>
          )
        }
      }
      a = i
    }
  })
  for (let c = Math.ceil(start / 16) * 16; c <= end; c += 16) {
    if (cx(c) > W - 50) continue
    parts.push(
      <text key={`a${c}`} x={cx(c)} y={yb + 13} className="pio-t__axis">
        {c}
      </text>
    )
  }
  if (W > 360) {
    parts.push(
      <text key="unit" x={W - R} y={yb + 13} className="pio-t__axis pio-t__axis--end">
        cycles
      </text>
    )
  }
  const nowX = cx(Math.min(lastCycle, end + 1))
  if (lastCycle < end) {
    parts.push(<rect key="future" x={nowX + 3} y={top} width={Math.max(0, cx(end + 1) - nowX - 3)} height={yb - top} rx={4} className="pio-t__future" />)
    if (cx(end + 1) - nowX > 150) {
      parts.push(
        <text key="ft" x={(nowX + cx(end + 1)) / 2} y={(top + yb) / 2 + 4} className="pio-t__hint">
          Step or Run to draw the rest
        </text>
      )
    }
  }
  if (curCycle >= start && curCycle <= end + 1) {
    parts.push(<line key="cur" x1={cx(curCycle)} x2={cx(curCycle)} y1={top - 2} y2={yb} className={cursor === lastStep ? 'pio-t__now' : 'pio-t__then'} />)
  }
  if (measure && measure.a !== measure.b) {
    const a = Math.min(measure.a, measure.b)
    const b = Math.max(measure.a, measure.b)
    const n = b - a
    const label = `${n} cycle${n === 1 ? '' : 's'} · ${formatTime(n, freq)} · ${formatFreq(freq / n)}`
    const mx = (cx(a) + cx(b)) / 2
    const lw = label.length * 6.4 + 14
    const lx = Math.max(L, Math.min(W - R - lw, mx - lw / 2))
    parts.push(
      <g key="m">
        <line x1={cx(a)} x2={cx(a)} y1={top} y2={yb} className="pio-t__cursor" />
        <line x1={cx(b)} x2={cx(b)} y1={top} y2={yb} className="pio-t__cursor" />
        <rect x={lx} y={yb - 22} width={lw} height={19} rx={5} className="pio-t__mbox" />
        <text x={lx + lw / 2} y={yb - 9} className="pio-t__mtext">
          {label}
        </text>
      </g>
    )
  }
  return (
    <div
      ref={box}
      className="pio-t"
      role="img"
      aria-label={`Timing diagram, cycles ${start} to ${Math.min(lastCycle, end)}. Click a cycle to go back to it; drag to measure.`}
      onPointerDown={(e) => {
        if (!history.length) return
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, a: toCycle(e.clientX) }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d || Math.abs(e.clientX - d.x) < 4) return
        setMeasure({ a: d.a, b: toCycle(e.clientX) })
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        if (!d) return
        if (Math.abs(e.clientX - d.x) < 4) {
          setMeasure(null)
          // The state after the step running at that cycle.
          onPick(Math.min(lastStep, stepAt(toCycle(e.clientX)) + 1))
        }
      }}
    >
      <svg width={W} height={H} aria-hidden="true">
        {parts}
      </svg>
    </div>
  )
}
