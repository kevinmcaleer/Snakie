import { describe, expect, it } from 'vitest'
import { rulerLength, rulerStep, rulerTicks } from '../src/renderer/src/components/part-ruler'

describe('part editor rulers', () => {
  it('picks a step that keeps numbered ticks apart', () => {
    expect(rulerStep(40)).toBe(1)
    expect(rulerStep(20)).toBe(2)
    expect(rulerStep(8)).toBe(5)
    expect(rulerStep(4)).toBe(10)
    expect(rulerStep(0.5)).toBe(100)
    expect(rulerStep(0)).toBe(500)
  })

  it('numbers every 5 mm with a tick per millimetre on a 25 mm board', () => {
    const t = rulerTicks(25, 12)
    expect(t.filter((x) => x.major).map((x) => x.mm)).toEqual([0, 5, 10, 15, 20, 25])
    expect(t).toHaveLength(26)
  })

  it('stops at the last whole tick inside the board', () => {
    const t = rulerTicks(17.8, 12)
    expect(t[t.length - 1].mm).toBe(17)
    expect(t.filter((x) => x.major).map((x) => x.mm)).toEqual([0, 5, 10, 15])
  })

  it('splits a step into minor ticks', () => {
    const t = rulerTicks(100, 3.5)
    expect(t.every((x) => x.major)).toBe(false)
    expect(t[1].mm).toBe(2)
    expect(rulerTicks(100, 20)[1].mm).toBe(1)
  })

  it('has nothing to draw without a size', () => {
    expect(rulerTicks(0, 10)).toEqual([])
    expect(rulerTicks(25, 0)).toEqual([])
  })

  it('writes the full length to one decimal', () => {
    expect(rulerLength(25.4)).toBe('25.4 mm')
    expect(rulerLength(17.78)).toBe('17.8 mm')
    expect(rulerLength(25)).toBe('25 mm')
  })
})
