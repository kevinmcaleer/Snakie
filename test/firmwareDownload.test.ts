import { describe, expect, it } from 'vitest'
import {
  firmwareFileName,
  isOfficialFirmwareUrl,
  profileForHint,
  proxiedFirmwareUrl
} from '../src/shared/firmware-download'
import { fetchFirmwareBytes } from '../src/renderer/src/lib/webFirmware/fetchFirmware'

const PICO = 'https://micropython.org/resources/firmware/RPI_PICO-20260824-v1.29.0.uf2'

describe('profileForHint (About this firmware -> flasher board)', () => {
  it('names a Pico from old firmware that only gives os.uname().machine', () => {
    expect(profileForHint({ machine: 'Raspberry Pi Pico with RP2040' })?.id).toBe('pico')
  })
  it('never takes a Pico W for a plain Pico', () => {
    expect(profileForHint({ machine: 'Raspberry Pi Pico W with RP2040' })?.id).toBe('pico-w')
  })
  it('prefers the exact build name, dropping a variant suffix', () => {
    expect(profileForHint({ build: 'RPI_PICO2-RISCV' })?.id).toBe('pico2')
    expect(profileForHint({ build: 'RPI_PICO_W', machine: 'something else' })?.id).toBe('pico-w')
  })
  it('guesses nothing for an unknown board', () => {
    expect(profileForHint({ machine: 'Mystery board with RP2040' })).toBeUndefined()
    expect(profileForHint(undefined)).toBeUndefined()
  })
})

describe('firmware relay URLs', () => {
  it('only relays the official firmware folders', () => {
    expect(isOfficialFirmwareUrl(PICO)).toBe(true)
    expect(isOfficialFirmwareUrl('https://example.com/RPI_PICO.uf2')).toBe(false)
    expect(isOfficialFirmwareUrl('https://micropython.org/resources/firmware/../x.uf2')).toBe(false)
    expect(proxiedFirmwareUrl('https://evil.test/x.uf2')).toBeNull()
    expect(proxiedFirmwareUrl(PICO, 'https://relay')).toBe(
      `https://relay/firmware?url=${encodeURIComponent(PICO)}`
    )
  })
  it('names the file after the build', () => {
    expect(firmwareFileName(PICO)).toBe('RPI_PICO-20260824-v1.29.0.uf2')
  })
})

describe('fetchFirmwareBytes', () => {
  const ok = (n: number): Response => new Response(new Uint8Array(n))
  it('uses the file itself when the browser may', async () => {
    const seen: string[] = []
    const bytes = await fetchFirmwareBytes(PICO, async (u) => (seen.push(u), ok(4)))
    expect(bytes.length).toBe(4)
    expect(seen).toEqual([PICO])
  })
  it('falls back to the relay when CORS blocks the file', async () => {
    const seen: string[] = []
    const bytes = await fetchFirmwareBytes(PICO, async (u) => {
      seen.push(u)
      if (u === PICO) throw new TypeError('Failed to fetch')
      return ok(8)
    })
    expect(bytes.length).toBe(8)
    expect(seen[1]).toContain('/firmware?url=')
  })
  it('throws when neither works, so the dialog can offer a download link', async () => {
    await expect(
      fetchFirmwareBytes(PICO, async () => new Response('', { status: 502 }))
    ).rejects.toThrow()
  })
})

describe('web CSP', () => {
  it('lets the web flasher reach the firmware relay', async () => {
    const { webConnectSrc } = await import('../src/renderer/src/web/web-hosts')
    const { FIRMWARE_PROXY } = await import('../src/shared/firmware-download')
    expect(webConnectSrc()).toContain(FIRMWARE_PROXY)
  })
})
