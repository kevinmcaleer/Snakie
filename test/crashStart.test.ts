import { describe, it, expect } from 'vitest'
import {
  decideStart,
  HELD_KEY,
  LAST_FOLDER_KEY,
  STARTING_KEY
} from '../src/renderer/src/lib/crash-start'

function store(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init))
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k)
  } as unknown as Storage
}

describe('starting again after a crash', () => {
  it('opens the project as usual when the last start ended well', () => {
    expect(decideStart(store(), store({ [LAST_FOLDER_KEY]: 'PicoDuck' }))).toBeNull()
  })

  it('holds the project back when the last start never finished', () => {
    const tab = store({ [STARTING_KEY]: 'PicoDuck' })
    const kept = store({ [LAST_FOLDER_KEY]: 'PicoDuck' })
    expect(decideStart(tab, kept)).toBe('PicoDuck')
    expect(tab.getItem(STARTING_KEY)).toBeNull()
    // Still held in a new tab, and the project is not forgotten.
    expect(decideStart(store(), kept)).toBe('PicoDuck')
    expect(kept.getItem(LAST_FOLDER_KEY)).toBe('PicoDuck')
  })

  it('does not hold back a different project', () => {
    const kept = store({ [LAST_FOLDER_KEY]: 'Buggy', [HELD_KEY]: 'PicoDuck' })
    expect(decideStart(store({ [STARTING_KEY]: 'PicoDuck' }), kept)).toBeNull()
    expect(kept.getItem(HELD_KEY)).toBeNull()
  })
})
