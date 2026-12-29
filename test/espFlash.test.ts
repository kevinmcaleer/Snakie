import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ESP_BAUDRATE,
  DISCONNECT_TIMEOUT_MS,
  friendlyEspError,
  flashEspInBrowser,
  mapWriteProgress,
  parseOffset,
  requestEspPort,
  type EspDriver,
  type EspLoaderLike
} from '../src/renderer/src/lib/webFirmware/espFlash'
import type { FlashProgress } from '../src/main/firmware/types'

/**
 * Unit tests for the browser ESP32/ESP8266 flash flow (Web W3, issue #284).
 * `esptool-js`'s `Transport`/`ESPLoader` are stubbed behind a fake `EspDriver`
 * so this exercises the orchestration (offset parsing, progress mapping,
 * connect/flash/reset sequencing, error handling) without a real serial port.
 */

describe('parseOffset', () => {
  it('parses a hex offset string', () => {
    expect(parseOffset('0x1000')).toBe(0x1000)
    expect(parseOffset('0x0')).toBe(0)
  })

  it('falls back to 0 for empty/unparseable input', () => {
    expect(parseOffset(undefined)).toBe(0)
    expect(parseOffset('')).toBe(0)
    expect(parseOffset('not-hex')).toBe(0)
  })
})

describe('mapWriteProgress', () => {
  it('computes a percentage from written/total', () => {
    expect(mapWriteProgress(50, 200)).toEqual<FlashProgress>({
      kind: 'log',
      message: 'Flashing… 25%',
      percent: 25
    })
  })

  it('treats a zero total as 0%', () => {
    expect(mapWriteProgress(0, 0)).toEqual<FlashProgress>({
      kind: 'log',
      message: 'Flashing… 0%',
      percent: 0
    })
  })
})

describe('requestEspPort', () => {
  it('throws a friendly error when Web Serial is unavailable', async () => {
    // The vitest environment is plain Node — no `navigator.serial`.
    await expect(requestEspPort()).rejects.toThrow(/Web Serial is not available/)
  })
})

/** A fake transport handle — just needs identity for the fake driver to track. */
interface FakeTransport {
  disconnected: boolean
}

function makeFakeDriver(overrides?: {
  main?: () => Promise<string>
  writeFlash?: EspLoaderLike['writeFlash']
  after?: EspLoaderLike['after']
}): { driver: EspDriver<FakeTransport>; transport: FakeTransport } {
  const transport: FakeTransport = { disconnected: false }
  const loader: EspLoaderLike = {
    main: overrides?.main ?? (async () => 'ESP32'),
    writeFlash:
      overrides?.writeFlash ??
      (async (options) => {
        options.reportProgress?.(0, 50, 100)
        options.reportProgress?.(0, 100, 100)
      }),
    after: overrides?.after ?? (async () => {})
  }
  const driver: EspDriver<FakeTransport> = {
    createTransport: () => transport,
    createLoader: () => loader,
    disconnectTransport: async (t) => {
      t.disconnected = true
    }
  }
  return { driver, transport }
}

describe('flashEspInBrowser', () => {
  const fakePort = {} as SerialPort

  it('connects, flashes, resets, and reports success', async () => {
    const { driver, transport } = makeFakeDriver()
    const events: FlashProgress[] = []

    const result = await flashEspInBrowser(
      fakePort,
      { firmware: new Uint8Array([1, 2, 3]), offset: '0x1000' },
      (p) => events.push(p),
      driver
    )

    expect(result).toEqual({ ok: true })
    expect(transport.disconnected).toBe(true)
    expect(events.some((e) => e.message === 'Connected to: ESP32')).toBe(true)
    expect(events.some((e) => e.percent === 50)).toBe(true)
    expect(events.some((e) => e.percent === 100)).toBe(true)
    expect(events.at(-1)).toEqual({ kind: 'done', ok: true, message: 'Done.' })
  })

  it('uses the default baud rate when none is given', async () => {
    let seenBaud: number | undefined
    const transport: FakeTransport = { disconnected: false }
    const driver: EspDriver<FakeTransport> = {
      createTransport: () => transport,
      createLoader: (_t, _terminal, baudrate) => {
        seenBaud = baudrate
        return { main: async () => 'ESP32', writeFlash: async () => {}, after: async () => {} }
      },
      disconnectTransport: async () => {}
    }

    await flashEspInBrowser(fakePort, { firmware: new Uint8Array(), offset: '0x0' }, () => {}, driver)

    expect(seenBaud).toBe(DEFAULT_ESP_BAUDRATE)
  })

  it('reports failure and still disconnects when the chip never connects', async () => {
    const { driver, transport } = makeFakeDriver({
      main: async () => {
        throw new Error('No serial device selected.')
      }
    })
    const events: FlashProgress[] = []

    const result = await flashEspInBrowser(
      fakePort,
      { firmware: new Uint8Array([1]), offset: '0x1000' },
      (p) => events.push(p),
      driver
    )

    expect(result).toEqual({ ok: false, error: 'No serial device selected.' })
    expect(transport.disconnected).toBe(true)
    expect(events.at(-1)).toEqual({
      kind: 'done',
      ok: false,
      message: 'No serial device selected.'
    })
  })

  it('reports failure when writeFlash rejects', async () => {
    const { driver } = makeFakeDriver({
      writeFlash: async () => {
        throw new Error('Timed out waiting for packet header')
      }
    })

    const result = await flashEspInBrowser(
      fakePort,
      { firmware: new Uint8Array([1]), offset: '0x1000' },
      () => {},
      driver
    )

    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Timed out/)
  })

  it('does not throw when disconnecting a lost port fails', async () => {
    const driver: EspDriver<FakeTransport> = {
      createTransport: () => ({ disconnected: false }),
      createLoader: () => ({
        main: async () => 'ESP32',
        writeFlash: async () => {},
        after: async () => {}
      }),
      disconnectTransport: async () => {
        throw new Error('port already closed')
      }
    }

    const result = await flashEspInBrowser(
      fakePort,
      { firmware: new Uint8Array([1]), offset: '0x1000' },
      () => {},
      driver
    )

    expect(result).toEqual({ ok: true })
  })
})

describe('flashEspInBrowser, once the chip is known', () => {
  const fakePort = {} as SerialPort

  function loaderFor(chipName: string, seen: { address?: number; data?: Uint8Array; eraseAll?: boolean }) {
    const driver: EspDriver<FakeTransport> = {
      createTransport: () => ({ disconnected: false }),
      createLoader: () => ({
        main: async () => `${chipName} (revision v1.0)`,
        chip: { CHIP_NAME: chipName },
        writeFlash: async (o) => {
          seen.address = o.fileArray[0].address
          seen.data = o.fileArray[0].data
          seen.eraseAll = o.eraseAll
        },
        after: async () => {}
      }),
      disconnectTransport: async () => {}
    }
    return driver
  }

  it('writes an ESP32-P4 at 0x2000 even when the dialog said 0x0', async () => {
    const seen: { address?: number } = {}
    const events: FlashProgress[] = []
    const result = await flashEspInBrowser(
      fakePort,
      { firmware: new Uint8Array([1]), offset: '0x0' },
      (p) => events.push(p),
      loaderFor('ESP32-P4', seen)
    )
    expect(result.ok).toBe(true)
    expect(seen.address).toBe(0x2000)
    expect(events.some((e) => /starts its firmware at 0x2000/.test(e.message ?? ''))).toBe(true)
  })

  it('leaves a deliberate app offset alone', async () => {
    const seen: { address?: number } = {}
    await flashEspInBrowser(
      fakePort,
      { firmware: new Uint8Array([1]), offset: '0x10000' },
      () => {},
      loaderFor('ESP32-P4', seen)
    )
    expect(seen.address).toBe(0x10000)
  })

  it('flashes the bytes onChip hands back, and passes the erase choice on', async () => {
    const seen: { data?: Uint8Array; eraseAll?: boolean } = {}
    const swapped = new Uint8Array([9, 9])
    let asked: { name?: string; description: string } | null = null
    await flashEspInBrowser(
      fakePort,
      {
        firmware: new Uint8Array([1]),
        offset: '0x2000',
        eraseAll: true,
        onChip: async (chip) => {
          asked = chip
          return swapped
        }
      },
      () => {},
      loaderFor('ESP32-P4', seen)
    )
    expect(asked).toEqual({ name: 'ESP32-P4', description: 'ESP32-P4 (revision v1.0)' })
    expect(seen.data).toBe(swapped)
    expect(seen.eraseAll).toBe(true)
  })

  it('stops before writing when onChip throws', async () => {
    const seen: { data?: Uint8Array } = {}
    const result = await flashEspInBrowser(
      fakePort,
      {
        firmware: new Uint8Array([1]),
        offset: '0x2000',
        onChip: async () => {
          throw new Error('needs the PRE_REV3 build')
        }
      },
      () => {},
      loaderFor('ESP32-P4', seen)
    )
    expect(result).toEqual({ ok: false, error: 'needs the PRE_REV3 build' })
    expect(seen.data).toBeUndefined()
  })
})

describe('flashEspInBrowser when the port is held elsewhere', () => {
  it('says what to do, and finishes even if esptool-js never lets go', async () => {
    vi.useFakeTimers()
    try {
      const driver: EspDriver<FakeTransport> = {
        createTransport: () => ({ disconnected: false }),
        createLoader: () => ({
          main: async () => {
            throw new Error("Failed to execute 'open' on 'SerialPort': The port is already open.")
          },
          writeFlash: async () => {},
          after: async () => {}
        }),
        // What esptool-js's Transport.disconnect does when another reader
        // holds the port: waits for an unlock that never comes.
        disconnectTransport: () => new Promise<void>(() => {})
      }
      const events: FlashProgress[] = []
      const run = flashEspInBrowser(
        {} as SerialPort,
        { firmware: new Uint8Array([1]), offset: '0x0' },
        (p) => events.push(p),
        driver
      )
      await vi.advanceTimersByTimeAsync(DISCONNECT_TIMEOUT_MS + 10)
      const result = await run
      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/Unplug the board, plug it back in/)
      expect(events.at(-1)?.kind).toBe('done')
    } finally {
      vi.useRealTimers()
    }
  })

  it('names another tab or app when that is what has the port', () => {
    expect(friendlyEspError("Failed to execute 'open' on 'SerialPort': Failed to open serial port.")).toMatch(
      /Another tab or app is using this board/
    )
  })

  it('passes other errors through unchanged', () => {
    expect(friendlyEspError('Timed out')).toBe('Timed out')
  })
})
