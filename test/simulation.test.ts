import { describe, it, expect } from 'vitest'
import {
  isProbeCode,
  PROBE_MARK,
  simulatedTelemetryFrame,
  simulateProbeResponse
} from '../src/shared/simulation'
import {
  isTelemetry,
  parseTelemetry
} from '../src/renderer/src/components/instrument-telemetry'
import { buildValueProbe, parseProbeOutput } from '../src/renderer/src/components/board-values'
import type { UsedPins } from '../src/renderer/src/components/parse-pins'

/**
 * The simulator (issue #135) must speak the EXACT telemetry + probe dialect the
 * renderer already parses. Rather than re-assert the wire format here, we feed
 * the simulator's output through the real consumer parsers — so these tests
 * fail if either side of the contract drifts.
 */
describe('simulatedTelemetryFrame', () => {
  it('invents no readings: only the READY heartbeat, which the renderer accepts', () => {
    for (let tick = 0; tick < 64; tick++) {
      for (const line of simulatedTelemetryFrame(tick)) {
        expect(isTelemetry(line)).toBe(true)
        expect(line).toContain('READY')
        // READY is not a reading: nothing for an instrument to show.
        expect(parseTelemetry(line)?.kind).toBe('ready')
      }
    }
  })

  it('sends nothing at all between heartbeats', () => {
    expect(simulatedTelemetryFrame(1)).toEqual([])
    expect(simulatedTelemetryFrame(15)).toEqual([])
  })

  it('emits a READY heartbeat on the first frame', () => {
    expect(simulatedTelemetryFrame(0).some((l) => l.includes('READY'))).toBe(true)
    expect(simulatedTelemetryFrame(1).some((l) => l.includes('READY'))).toBe(false)
  })
})

describe('simulateProbeResponse', () => {
  // `UsedPins` has a field literally named `constructor`, so `Partial<UsedPins>`
// declares `constructor?: string` — which every object literal already inherits
// from `Object.prototype` as a `Function`. TypeScript reports that clash on the
// CALLER, not here, so `conn({ type: 'output' })` failed with a baffling
// "Types of property 'constructor' are incompatible". The default below is the
// only `constructor` anyone wants, so exclude it from what callers may pass.
function conn(
  partial: Omit<Partial<UsedPins>, 'constructor'> & Pick<UsedPins, 'type'>
): UsedPins {
    return {
      pins: ['0'],
      variable: 'x',
      constructor: 'Pin(0)',
      ...partial
    }
  }

  it('invents no pin values for a real probe', () => {
    const conns: UsedPins[] = [
      conn({ type: 'output', variable: 'led' }),
      conn({ type: 'adc', variable: 'pot' }),
      conn({ type: 'pwm', variable: 'servo' })
    ]
    const probe = buildValueProbe(conns)
    expect(isProbeCode(probe)).toBe(true)
    expect(parseProbeOutput(simulateProbeResponse(probe, 5)).size).toBe(0)
    expect(simulateProbeResponse(`print('${PROBE_MARK}0:'+str(x))`, 0)).toBe('')
  })

  it('returns empty output for a non-probe snippet', () => {
    expect(simulateProbeResponse('print("hi")', 0)).toBe('')
    expect(isProbeCode('print("hi")')).toBe(false)
  })
})
