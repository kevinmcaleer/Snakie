import { describe, expect, it, beforeEach } from 'vitest'
import {
  livePins,
  notePinEvent,
  noteProgramRun,
  resetLivePinsForTest
} from '../src/renderer/src/store/sim-pins-live'

describe('live simulator pins (#1362)', () => {
  beforeEach(() => resetLivePinsForTest())

  it('starts each run clean and clears on Stop', () => {
    noteProgramRun(true)
    expect(livePins().running).toBe(true)
    const run = livePins().run
    notePinEvent({ kind: 'p', pin: 'LED', value: 1 })
    notePinEvent({ kind: 'p', pin: 'LED', value: 0 })
    expect(livePins().pins.get('LED')?.value).toBe(0)
    // Stop restarts the simulator, which leaves every pin off.
    noteProgramRun(false)
    expect(livePins().running).toBe(false)
    expect(livePins().pins.size).toBe(0)
    noteProgramRun(true)
    expect(livePins().run).toBe(run + 1)
    expect(livePins().pins.size).toBe(0)
  })
})
