import { describe, it, expect } from 'vitest'
import {
  HANDOFF_FRESH_MS,
  leaveHandoff,
  takeHandoff
} from '../src/renderer/src/components/instrument-handoff'

/** Two windows share one localStorage: both sides use this. */
function sharedStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const data = new Map<string, string>()
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }
}

describe('instrument handoff across docking', () => {
  it('the card that takes over gets what the last one left', () => {
    const store = sharedStorage()
    const trace = { series: [{ name: 'temp', values: [20, 21, 22] }], times: [1, 2, 3] }
    leaveHandoff(store, 'plotter', trace, 1_000) // the docked Plotter goes away
    expect(takeHandoff(store, 'plotter', 1_400)).toEqual(trace) // its window opens
  })

  it('works both ways: undock, then dock again', () => {
    const store = sharedStorage()
    leaveHandoff(store, 'led', { source: 'hand', on: true }, 1_000)
    expect(takeHandoff(store, 'led', 1_200)).toEqual({ source: 'hand', on: true })
    leaveHandoff(store, 'led', { source: 'follow', on: true }, 60_000) // the window closes
    expect(takeHandoff(store, 'led', 60_100)).toEqual({ source: 'follow', on: true })
  })

  it('keeps each instrument to itself', () => {
    const store = sharedStorage()
    leaveHandoff(store, 'servo', { angle: 45 }, 1_000)
    expect(takeHandoff(store, 'plotter', 1_100)).toBeNull()
  })

  it('is a handoff, not a memory: an old snapshot is not picked up', () => {
    const store = sharedStorage()
    leaveHandoff(store, 'plotter', { times: [1] }, 1_000)
    expect(takeHandoff(store, 'plotter', 1_000 + HANDOFF_FRESH_MS + 1)).toBeNull()
  })

  it('shrugs off junk and missing storage', () => {
    const store = sharedStorage()
    store.setItem('snakie.instrument.handoff.plotter', 'not json')
    expect(takeHandoff(store, 'plotter', 1)).toBeNull()
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      }
    }
    expect(() => leaveHandoff(broken, 'plotter', {}, 1)).not.toThrow()
    expect(takeHandoff(broken, 'plotter', 1)).toBeNull()
  })
})
