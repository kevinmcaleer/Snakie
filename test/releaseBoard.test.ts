import { describe, expect, it } from 'vitest'
import {
  releaseBoardForFlash,
  RECONNECT_WAITS_MS
} from '../src/renderer/src/lib/webFirmware/releaseBoard'

/** Snakie lets go of the board it is connected to before a flash, and reconnects after. */
function deps(over: Partial<Parameters<typeof releaseBoardForFlash<string>>[0]> = {}) {
  const calls: string[] = []
  return {
    calls,
    d: {
      heldPath: 'webserial://0',
      portForPath: async (p: string) => `port-for-${p}`,
      disconnect: async () => {
        calls.push('disconnect')
      },
      connect: async (p: string) => {
        calls.push(`connect ${p}`)
      },
      sleep: async () => {},
      ...over
    }
  }
}

describe('releaseBoardForFlash', () => {
  it('hands back the held port, disconnects, and reconnects to the same path', async () => {
    const { d, calls } = deps()
    const r = await releaseBoardForFlash(d)
    expect(r.port).toBe('port-for-webserial://0')
    expect(r.path).toBe('webserial://0')
    expect(calls).toEqual(['disconnect'])
    expect(await r.reconnect()).toBe(true)
    expect(calls).toEqual(['disconnect', 'connect webserial://0'])
  })

  it('leaves alone a connection to a different port', async () => {
    const { d, calls } = deps({ heldPath: '/dev/ttyACM0', targetPath: '/dev/ttyUSB0' })
    const r = await releaseBoardForFlash(d)
    expect(r.path).toBeNull()
    expect(calls).toEqual([])
    expect(await r.reconnect()).toBe(false)
  })

  it('does nothing when Snakie holds no port', async () => {
    const { d, calls } = deps({ heldPath: null })
    const r = await releaseBoardForFlash(d)
    expect(r.port).toBeNull()
    expect(calls).toEqual([])
  })

  it('releases on desktop when the target is the held port', async () => {
    const { d, calls } = deps({
      heldPath: '/dev/ttyACM0',
      targetPath: '/dev/ttyACM0',
      portForPath: undefined
    })
    const r = await releaseBoardForFlash(d)
    expect(r.path).toBe('/dev/ttyACM0')
    expect(r.port).toBeNull()
    expect(calls).toEqual(['disconnect'])
  })

  it('keeps trying while the board restarts, then gives up with false', async () => {
    let tries = 0
    const { d } = deps({
      connect: async () => {
        tries++
        throw new Error('not yet')
      }
    })
    const r = await releaseBoardForFlash(d)
    expect(await r.reconnect()).toBe(false)
    expect(tries).toBe(RECONNECT_WAITS_MS.length)
  })
})
