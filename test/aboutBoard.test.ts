import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { boardByName, boardFeatures, boardHardware, formatFrequency, matchBoard } from '../src/shared/about-board'
import { parseBoardIndex } from '../src/shared/board-index'
import { withOverlay } from '../src/shared/board-overlay'
import {
  firmwareReportSnippet,
  firmwareReportText,
  parseFirmwareReport,
  REPORT_PREFIX,
  type FirmwareReport
} from '../src/shared/firmware-report'

/** The Board tab, against the board index Snakie actually ships. */
const boards = withOverlay(
  parseBoardIndex(JSON.parse(readFileSync('src/renderer/public/boards/boards.json', 'utf-8')))!.boards
)

const xiao: FirmwareReport = {
  sysname: 'esp32',
  machine: 'Seeed XIAO ESP32C6 with ESP32-C6',
  build: 'SEEED_XIAO_ESP32C6',
  cpuHz: 160_000_000,
  flashSize: 4 * 1024 * 1024,
  uniqueId: 'aa:bb:cc:dd:ee:ff'
}

describe('matchBoard', () => {
  it('finds the board its firmware was built for', () => {
    const m = matchBoard(xiao, boards)!
    expect(m.board.product).toBe('XIAO ESP32C6')
    expect(m.generic).toBe(false)
  })

  it('reads a variant build as its board', () => {
    expect(matchBoard({ build: 'RPI_PICO2_W-RISCV' }, boards)?.board.id).toBe('RPI_PICO2_W')
  })

  it('knows a generic build names the chip, not the board', () => {
    expect(matchBoard({ build: 'ESP32_GENERIC_S3-SPIRAM_OCT' }, boards)?.generic).toBe(true)
    expect(matchBoard({ build: 'ESP8266_GENERIC' }, boards)?.generic).toBe(true)
  })

  it('goes by the exact name on firmware too old to state its build', () => {
    expect(matchBoard({ machine: 'Raspberry Pi Pico W with RP2040' }, boards)?.board.id).toBe('RPI_PICO_W')
  })

  it('says nothing rather than guess', () => {
    expect(matchBoard({ build: 'MY_OWN_BOARD', machine: 'Raspberry Pi Pico with RP2040' }, boards)).toBeNull()
    expect(matchBoard({ machine: 'Pico something with RP2040' }, boards)).toBeNull()
    expect(matchBoard({}, boards)).toBeNull()
  })

  it('finds the board the virtual board acts like', () => {
    expect(boardByName('Raspberry Pi Pico 2 W', boards)?.id).toBe('RPI_PICO2_W')
    expect(boardByName(null, boards)).toBeNull()
  })
})

describe('boardHardware', () => {
  const values = (h: ReturnType<typeof boardHardware>): Record<string, string> =>
    Object.fromEntries(h.rows.map((r) => [r.label, r.value]))

  it('puts what the board said before the catalogue, and names sources only for the rest', () => {
    const h = boardHardware({ ...xiao, flashSize: 8 * 1024 * 1024 }, matchBoard(xiao, boards)!.board)
    expect(values(h)).toEqual({
      Chip: 'ESP32-C6',
      'Running at': '160 MHz',
      Flash: '8 MB',
      RAM: '512 KB',
      'Unique ID': 'aa:bb:cc:dd:ee:ff'
    })
    expect(h.sources).toEqual(['Espressif ESP32-C6 datasheet (HP SRAM)'])
  })

  it('still answers with no catalogue entry, and with no report', () => {
    expect(values(boardHardware(xiao, null)).Chip).toBe('ESP32-C6')
    expect(values(boardHardware(null, boardByName('Raspberry Pi Pico 2 W', boards)))).toEqual({
      Chip: 'RP2350',
      Flash: '4 MB',
      RAM: '520 KB'
    })
  })

  it('formats clocks', () => {
    expect(formatFrequency(150_000_000)).toBe('150 MHz')
    expect(formatFrequency(12_500_000)).toBe('12.5 MHz')
  })
})

describe('boardFeatures', () => {
  it('uses plain words and leaves memory to the hardware rows', () => {
    expect(boardFeatures(matchBoard(xiao, boards)!)).toEqual([
      'Battery charging',
      'Bluetooth LE',
      'USB-C',
      'Wi-Fi'
    ])
  })

  it('does not promise extra RAM for a generic build', () => {
    expect(boardFeatures(matchBoard({ build: 'ESP32_GENERIC_S3' }, boards)!)).toEqual(['Bluetooth LE', 'Wi-Fi'])
  })
})

describe('the probe', () => {
  it('reads clock, ID and flash size, and cleans up after itself', () => {
    const s = firmwareReportSnippet()
    expect(s).toContain('.unique_id()')
    expect(s).toContain('del _snk_m')
    const r = parseFirmwareReport(`${REPORT_PREFIX}{"cpuHz": 160000000, "uniqueId": "aa:bb", "flashSize": 4194304}`)!
    expect(r).toMatchObject({ cpuHz: 160_000_000, uniqueId: 'aa:bb', flashSize: 4194304 })
  })

  it('keeps the unique ID out of the copied report', () => {
    const text = firmwareReportText(xiao, null, [])
    expect(text).toContain('160 MHz')
    expect(text).not.toContain('aa:bb')
  })
})
