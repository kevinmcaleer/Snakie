import { useEffect, useState } from 'react'
import {
  clampSimHeapBytes,
  formatSimHeap,
  simHeapNeedsRestart,
  simHeapPresetFor,
  SIM_HEAP_MAX_BYTES,
  SIM_HEAP_MIN_BYTES,
  SIM_HEAP_PRESETS
} from '../../../shared/sim-memory'
import './VirtualBoardSettings.css'

/**
 * THE VIRTUAL BOARD'S SETTINGS (#901), inside the pop-up its badge opens.
 * =============================================================================
 *
 * One setting today: the GC heap the virtual board boots with, which the
 * MicroPython WASM port really does accept (`loadMicroPython({ heapsize })` →
 * `mp_js_init(pystack, heapsize)`).
 *
 * Two things would otherwise mislead someone who came here to reproduce a board
 * running out of RAM, so both are said in the pop-up, not in a tooltip:
 *
 *  - the heap AUTO-GROWS, so this is a starting size and not a cap; and
 *  - `gc.mem_free()` reports the WASM headroom, not this number.
 *
 * A choice is kept as soon as it is made. It reaches a live interpreter only by
 * restarting it, which the pop-up offers (and says what that clears).
 */

const CUSTOM = 'custom'
const toKb = (bytes: number): string => String(Math.round(bytes / 1024))

interface VirtualBoardSettingsProps {
  /** Heap the setting currently holds (the next boot's). */
  value: number
  /** Heap the LIVE virtual board started with; null when it isn't known. */
  booted: number | null
  /** Keep a new heap for the next start. */
  onChange: (bytes: number) => void
}

export function VirtualBoardSettings({
  value,
  booted,
  onChange
}: VirtualBoardSettingsProps): JSX.Element {
  const preset = simHeapPresetFor(value)
  const [custom, setCustom] = useState(preset === null)
  // Kept as TEXT so a half-typed number ("", "1") isn't clamped under the caret.
  const [customKb, setCustomKb] = useState(toKb(value))
  useEffect(() => setCustomKb((text) => (Number(text) * 1024 === value ? text : toKb(value))), [value])

  const onCustom = (text: string): void => {
    setCustomKb(text)
    const bytes = Number(text) * 1024
    // Out-of-range numbers wait for blur, so typing 256 never keeps "2" as 16 KB.
    if (bytes >= SIM_HEAP_MIN_BYTES && bytes <= SIM_HEAP_MAX_BYTES) onChange(clampSimHeapBytes(bytes))
  }
  const settleCustom = (): void => {
    const kb = Number(customKb)
    const next = kb > 0 ? clampSimHeapBytes(kb * 1024) : value
    setCustomKb(toKb(next))
    if (next !== value) onChange(next)
  }

  return (
    <section className="vset" aria-label="Virtual board settings">
      <label className="vset__row">
        <span className="vset__label">Starting memory</span>
        <select
          className="vset__field"
          value={custom || !preset ? CUSTOM : String(preset.bytes)}
          onChange={(e) => {
            const isCustom = e.target.value === CUSTOM
            setCustom(isCustom)
            if (!isCustom) onChange(Number(e.target.value))
          }}
        >
          {SIM_HEAP_PRESETS.map((p) => (
            <option key={p.id} value={p.bytes}>
              {p.label}
            </option>
          ))}
          <option value={CUSTOM}>Custom size</option>
        </select>
      </label>
      {custom || !preset ? (
        <label className="vset__row">
          <span className="vset__label">Size in KB</span>
          <input
            type="number"
            className="vset__field vset__field--num"
            min={SIM_HEAP_MIN_BYTES / 1024}
            max={SIM_HEAP_MAX_BYTES / 1024}
            step={16}
            value={customKb}
            onChange={(e) => onCustom(e.target.value)}
            onBlur={settleCustom}
            onKeyDown={(e) => {
              if (e.key === 'Enter') settleCustom()
            }}
          />
        </label>
      ) : (
        <p className="vset__hint">{preset.hint}</p>
      )}
      {simHeapNeedsRestart(booted, value) && (
        <p className="vset__pending" role="status">
          Still running with {formatSimHeap(booted ?? value)}. Restart to use {formatSimHeap(value)}
          . That clears the files on the virtual board.
        </p>
      )}
      <details className="vset__more">
        <summary>How this differs from a real board</summary>
        <p>
          It&rsquo;s a starting size, not a limit. The first allocation that doesn&rsquo;t fit raises{' '}
          <code>MemoryError</code>, then the memory grows and a retry succeeds.
        </p>
        <p>
          <code>gc.mem_free()</code> shows about 128&nbsp;MB here, whatever you choose.
        </p>
      </details>
    </section>
  )
}
