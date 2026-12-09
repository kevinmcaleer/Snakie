import { useEffect, useRef, useState } from 'react'
import type { PioState } from '../../../shared/pio/emulator'
import { readPins } from '../../../shared/pio/emulator'
import type { MachineSetup } from '../../../shared/pio/setup'
import { formatFreq, formatTime } from './pio-workbench-logic'

/**
 * The PIO timing diagram (epic #1480, #1485): every pin the machine uses, X and
 * the program counter, one column per clock cycle, drawn only up to now (the
 * simulator never guesses the future). Click a cycle to go back to it; drag to
 * measure a pulse or a period.
 */
export function PioTiming({
  history,
  externals,
  cursor,
  setup,
  opNames,
  onPick,
  compact = false
}: {
  history: readonly PioState[]
  externals: readonly number[]
  cursor: number
  setup: MachineSetup
  /** Short name of each instruction ("out", "jmp"), by address. */
  opNames: readonly string[]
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

  const pins = setup.pins.slice(0, compact ? 2 : 5)
  const rows: { kind: 'pin' | 'x' | 'pc'; gpio?: number; label: string }[] = [
    ...pins.map((p) => ({ kind: 'pin' as const, gpio: p.gpio, label: `GP${p.gpio}` })),
    ...(compact ? [] : [{ kind: 'x' as const, label: 'X' }]),
    { kind: 'pc', label: 'PC' }
  ]
  const W = size.w
  const H = size.h
  const L = 40
  const R = 8
  const axis = 18
  const rh = Math.max(20, Math.min(30, (H - axis - 6) / rows.length))
  const top = 4
  const last = history.length - 1
  const span = Math.max(48, Math.min(200, Math.floor((W - L - R) / 5)))
  let end = Math.max(last, span - 1)
  let start = Math.max(0, end - span + 1)
  if (cursor < start) {
    start = Math.max(0, cursor - 4)
    end = start + span - 1
  }
  const cx = (c: number): number => L + ((c - start) / span) * (W - L - R)
  const yb = top + rows.length * rh
  const toCycle = (clientX: number): number => {
    const r = box.current!.getBoundingClientRect()
    const c = Math.floor(start + ((clientX - r.left - L) / (W - L - R)) * span)
    return Math.max(0, Math.min(last, c))
  }
  const parts: JSX.Element[] = []
  for (let c = Math.ceil(start / 8) * 8; c <= end; c += 8) {
    parts.push(<line key={`g${c}`} x1={cx(c)} x2={cx(c)} y1={top} y2={yb} className="pio-t__grid" />)
  }
  rows.forEach((row, i) => {
    const y0 = top + i * rh
    const hi = y0 + 5
    const lo = y0 + rh - 6
    const mid = (hi + lo) / 2
    parts.push(
      <text key={`l${i}`} x={0} y={mid + 4} className="pio-t__label">
        {row.label}
      </text>
    )
    if (row.kind === 'pin') {
      let d = ''
      for (let c = start; c <= Math.min(last, end); c++) {
        const v = (readPins(history[c], externals[c] ?? 0) >>> row.gpio!) & 1
        const y = v ? hi : lo
        d += `${d ? 'L' : 'M'}${cx(c)},${y} L${cx(c + 1)},${y} `
      }
      if (d) parts.push(<path key={`p${i}`} d={d} className="pio-t__wave" />)
    } else {
      const val = (c: number): string =>
        row.kind === 'x'
          ? String(history[c].x >>> 0)
          : (opNames[history[c].lastPc ?? history[c].pc] ?? '')
      let a = start
      const stop = Math.min(last, end)
      for (let c = start + 1; c <= stop + 1; c++) {
        if (c === stop + 1 || val(c) !== val(a)) {
          const x1 = cx(a) + 1
          const x2 = cx(c) - 1
          if (x2 > x1) {
            parts.push(
              <path
                key={`b${i}-${a}`}
                d={`M${x1},${mid} L${Math.min(x1 + 3, x2)},${hi} L${Math.max(x2 - 3, x1)},${hi} L${x2},${mid} L${Math.max(x2 - 3, x1)},${lo} L${Math.min(x1 + 3, x2)},${lo} Z`}
                className="pio-t__bus"
              />
            )
            const text = val(a)
            if (x2 - x1 > text.length * 6.5 + 6) {
              parts.push(
                <text key={`t${i}-${a}`} x={(x1 + x2) / 2} y={mid + 4} className="pio-t__busv">
                  {text}
                </text>
              )
            }
          }
          a = c
        }
      }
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
  // Now, and what isn't drawn yet.
  const nowX = cx(Math.min(last, end) + 1)
  if (last < end) {
    parts.push(<rect key="future" x={nowX + 3} y={top} width={Math.max(0, cx(end + 1) - nowX - 3)} height={yb - top} rx={4} className="pio-t__future" />)
    if (cx(end + 1) - nowX > 150) {
      parts.push(
        <text key="ft" x={(nowX + cx(end + 1)) / 2} y={(top + yb) / 2 + 4} className="pio-t__hint">
          Step or Run to draw the rest
        </text>
      )
    }
  }
  if (cursor >= start && cursor <= end) {
    parts.push(<line key="cur" x1={cx(cursor + 1)} x2={cx(cursor + 1)} y1={top - 2} y2={yb} className={cursor === last ? 'pio-t__now' : 'pio-t__then'} />)
  }
  if (measure && measure.a !== measure.b) {
    const a = Math.min(measure.a, measure.b)
    const b = Math.max(measure.a, measure.b)
    const n = b - a
    const label = `${n} cycle${n === 1 ? '' : 's'} · ${formatTime(n, setup.freq)} · ${formatFreq(setup.freq / n)}`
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
      aria-label={`Timing diagram, cycles ${start} to ${Math.min(last, end)}. Click a cycle to go back to it; drag to measure.`}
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
          onPick(toCycle(e.clientX))
        }
      }}
    >
      <svg width={W} height={H} aria-hidden="true">
        {parts}
      </svg>
    </div>
  )
}
