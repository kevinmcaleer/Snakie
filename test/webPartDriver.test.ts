// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- the ambient types for the virtual module
/// <reference path="../src/renderer/src/web/web-env.d.ts" />
import { afterEach, describe, expect, it, vi } from 'vitest'

/** The browser build's driver files: the bundled copy first, then the catalogue. */
vi.mock('virtual:snakie-standard-parts', () => ({
  default: [{ id: 'snakie-standard', name: 'Standard Parts', parts: [] }],
  driverSources: { 'sg90/servo.py': btoa('class Servo: pass') },
  meshUrls: {},
  bundledHashes: {}
}))

const { createWebPartsApi } = await import('../src/renderer/src/web/web-parts')

type Read = (lib: string, part: string, file: string) => Promise<{
  ok: boolean
  bytes?: Uint8Array
  error?: string
}>
const read = createWebPartsApi().readDriverSourceBytes as Read
const text = (b?: Uint8Array): string => new TextDecoder().decode(b)

afterEach(() => vi.unstubAllGlobals())

describe('installing a part driver on the web', () => {
  it('uses the bundled file without going online', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    expect(text((await read('snakie-standard', 'sg90', 'servo.py')).bytes)).toBe('class Servo: pass')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("fetches a Community part's file from the catalogue", async () => {
    const fetcher = vi.fn(async () => new Response('class VL53L4CX: pass'))
    vi.stubGlobal('fetch', fetcher)
    const res = await read('snakie-community', 'vl53l4cx', 'vl53l4cx.py')
    expect(text(res.bytes)).toBe('class VL53L4CX: pass')
    expect(String((fetcher.mock.calls as unknown[][])[0][0])).toMatch(
      /snakie-parts\/main\/parts\/vl53l4cx\/vl53l4cx\.py$/
    )
  })

  it('says what to do when the catalogue has no such file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    const res = await read('snakie-community', 'vl53l4cx', 'nope.py')
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/Retry install/)
  })

  it("never looks in the catalogue for a part of the person's own", async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    expect((await read('my-parts', 'sg90', 'servo.py')).ok).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
  })
})
