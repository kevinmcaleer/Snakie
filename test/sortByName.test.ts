import { describe, expect, it } from 'vitest'
import { compareNames, sortByName } from '../src/shared/sort-by-name'

describe('sortByName', () => {
  it('sorts board names alphabetically, case-insensitive and natural', () => {
    const names = [
      'Seeed Studio XIAO RP2350',
      'Pimoroni Tiny 2040',
      'raspberry Pi Pico',
      'Pimoroni Pico Plus 2',
      'Board 10',
      'Board 2',
      'Arduino UNO R4 WiFi'
    ]
    expect(sortByName(names, (n) => n)).toEqual([
      'Arduino UNO R4 WiFi',
      'Board 2',
      'Board 10',
      'Pimoroni Pico Plus 2',
      'Pimoroni Tiny 2040',
      'raspberry Pi Pico',
      'Seeed Studio XIAO RP2350'
    ])
  })

  it('leaves the input untouched and copes with missing names', () => {
    const items = [{ n: 'b' }, { n: undefined }, { n: 'A' }]
    const out = sortByName(items, (i) => i.n)
    expect(out.map((i) => i.n)).toEqual([undefined, 'A', 'b'])
    expect(items.map((i) => i.n)).toEqual(['b', undefined, 'A'])
    expect(compareNames('Pico 2', 'pico 2')).toBe(0)
  })
})
