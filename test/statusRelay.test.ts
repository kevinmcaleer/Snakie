import { describe, expect, it } from 'vitest'
import { getStatusRelay, publishStatus, updateReady } from '../src/renderer/src/lib/status-relay'

describe('what the hidden status bar passes on (small screens)', () => {
  it('keeps the latest version, update and firmware notice', () => {
    publishStatus({ version: '0.94.4' })
    publishStatus({ firmwareUpdate: true })
    expect(getStatusRelay()).toMatchObject({ version: '0.94.4', firmwareUpdate: true, update: null })
  })

  it('does not wake listeners when nothing changed', () => {
    const before = getStatusRelay()
    publishStatus({ version: before.version })
    expect(getStatusRelay()).toBe(before)
  })

  it('marks an update ready only when there is something to do', () => {
    expect(updateReady(null)).toBe(false)
    expect(updateReady({ state: 'available', version: '0.95.0' })).toBe(true)
    expect(updateReady({ state: 'downloaded' })).toBe(true)
    expect(updateReady({ state: 'downloading', percent: 40 })).toBe(false)
    expect(updateReady({ state: 'error' })).toBe(false)
  })
})
