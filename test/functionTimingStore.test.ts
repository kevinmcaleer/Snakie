import { describe, expect, it } from 'vitest'
import { formatUs, headline, latestByLabel, speedWords, type TimingRun } from '../src/renderer/src/lib/function-timing'

const run = (id: number, label: TimingRun['label'], medianUs?: number): TimingRun => ({
  id, file: 'f', fnName: 'g', label, args: '', board: 'Pico', virtual: false, at: id, medianUs
})

describe('timing results', () => {
  it('headlines the slowest label against the latest', () => {
    const runs = [run(1, 'bytecode', 412), run(2, 'native', 96)]
    const h = headline(runs)!
    expect(h.before!.label).toBe('bytecode')
    expect(h.after.label).toBe('native')
    expect(speedWords(412, 96)).toBe('4.3× faster')
  })
  it('one label is just a number', () => {
    expect(headline([run(1, 'bytecode', 50)])!.before).toBeUndefined()
    expect(headline([run(1, 'bytecode')])).toBeNull()
  })
  it('keeps the latest per label in ladder order', () => {
    const runs = [run(1, 'viper', 20), run(2, 'bytecode', 400), run(3, 'bytecode', 410)]
    expect(latestByLabel(runs).map((r) => r.id)).toEqual([3, 1])
  })
  it('formats durations', () => {
    expect(formatUs(0.5)).toBe('0.50 µs')
    expect(formatUs(50)).toBe('50.0 µs')
    expect(formatUs(412)).toBe('412 µs')
    expect(formatUs(1200)).toBe('1.20 ms')
    expect(speedWords(100, 98)).toBe('about the same')
  })
})
