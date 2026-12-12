import { describe, expect, it } from 'vitest'
import {
  boardCaps,
  buildCatalogue,
  categorize,
  compatibility,
  libraryForImport,
  libraryReplacing,
  needsOf,
  searchLibraries
} from '../src/shared/libraries/catalogue'
import { parseMipIndex, snapshotIndex } from '../src/shared/libraries/mip-index'

const INDEX = parseMipIndex({
  packages: [
    { name: 'ssd1306', version: '0.1.0', description: 'SSD1306 OLED driver.' },
    { name: 'umqtt.simple', version: '1.6.0', description: 'Lightweight MQTT client.' },
    { name: 'umqtt.robust', version: '1.0.2', description: 'MQTT client that reconnects.' },
    { name: 'aioble', version: '0.6.1', description: 'Asyncio Bluetooth Low Energy.' },
    { name: 'lsm6dsox', version: '1.0.1', description: 'LSM6DSOX IMU driver.' },
    { name: 'base64', version: '3.3.6' },
    { description: 'no name: dropped' },
    { name: 'ssd1306', version: '9.9.9' }
  ]
})

describe('parseMipIndex', () => {
  it('keeps named entries once, sorted, with only the fields it reads', () => {
    expect(INDEX.packages.map((p) => p.name)).toEqual([
      'aioble',
      'base64',
      'lsm6dsox',
      'ssd1306',
      'umqtt.robust',
      'umqtt.simple'
    ])
    expect(INDEX.packages.find((p) => p.name === 'ssd1306')?.version).toBe('0.1.0')
    expect(INDEX.packages.find((p) => p.name === 'base64')?.description).toBeUndefined()
  })

  it('gives an empty list for anything that is not an index', () => {
    expect(parseMipIndex(null).packages).toEqual([])
    expect(parseMipIndex({ packages: 'nope' }).packages).toEqual([])
  })

  it('reads the bundled snapshot', () => {
    expect(Array.isArray(snapshotIndex().packages)).toBe(true)
  })
})

describe('buildCatalogue', () => {
  const cat = buildCatalogue({
    index: INDEX.packages,
    parts: [
      {
        libraryId: 'standard',
        id: 'oled-096',
        name: '0.96" OLED',
        library: { module: 'ssd1306' },
        drivers: [{ source: 'ssd1306.py', target: 'lib/ssd1306.py', label: 'SSD1306 driver' }]
      },
      {
        libraryId: 'standard',
        id: 'bme280',
        name: 'BME280',
        library: { module: 'bme280' },
        drivers: [{ source: 'bme280.py', target: 'lib/bme280.py', label: 'BME280 driver' }]
      }
    ]
  })
  const by = (id: string): ReturnType<typeof buildCatalogue>[number] | undefined =>
    cat.find((l) => l.id === id)

  it('has one record per import name', () => {
    const ids = cat.map((l) => l.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('merges the index, instrument and part records for one import, preferring the part route', () => {
    const oled = by('ssd1306')!
    expect(oled.install.kind).toBe('part')
    expect(oled.origin).toBe('part')
    expect(oled.version).toBe('0.1.0')
    expect(oled.instrument).toBe('Display instrument')
    expect(oled.parts.map((p) => p.name)).toEqual(['0.96" OLED'])
    expect(oled.category).toBe('displays')
  })

  it('labels a part-only library with its part', () => {
    const bme = by('bme280')!
    expect(bme.parts[0].name).toBe('BME280')
    expect(bme.description).toContain('BME280')
    expect(bme.category).toBe('sensors')
  })

  it('marks Snakie picks and the popular shelf', () => {
    expect(by('umqtt.simple')?.pick).toBe(true)
    expect(by('umqtt.simple')?.popular).toBe(true)
    expect(by('lsm6dsox')?.pick).toBeFalsy()
  })

  it('installs index packages by name', () => {
    expect(by('base64')?.install).toEqual({ kind: 'package', spec: 'base64' })
  })
})

describe('categories and needs', () => {
  it('sorts libraries onto shelves from their words', () => {
    expect(categorize('st7789', 'Colour TFT display driver')).toBe('displays')
    expect(categorize('pca9685', '16-channel servo driver')).toBe('motors')
    expect(categorize('umqtt.simple', 'MQTT client')).toBe('networking')
    expect(categorize('base64', '')).toBe('files-data')
    expect(categorize('cmath', 'complex maths')).toBe('tools')
  })

  it('knows which need Wi-Fi or Bluetooth', () => {
    expect(needsOf('umqtt.robust')).toEqual(['wifi'])
    expect(needsOf('aioble')).toEqual(['bluetooth'])
    expect(needsOf('ssd1306')).toEqual([])
  })
})

describe('libraryForImport', () => {
  const cat = buildCatalogue({ index: INDEX.packages })
  it('finds the exact name, then the library for a root import', () => {
    expect(libraryForImport(cat, 'ssd1306')?.id).toBe('ssd1306')
    expect(libraryForImport(cat, 'umqtt')?.id).toBe('umqtt.simple')
    expect(libraryForImport(cat, 'robotkit')).toBeNull()
  })
})

describe('libraryReplacing', () => {
  // The STS3215's board driver stands in for Feetech's computer-only SDK.
  const cat = buildCatalogue({
    parts: [
      {
        libraryId: 'snakie-standard',
        id: 'sts3215-bus-servo',
        name: 'Feetech STS3215 Bus Servo',
        library: { module: 'sts_servo', replaces: ['scservo_sdk', 'STservo_sdk'] },
        drivers: [{ source: 'sts_servo.py', target: 'lib/sts_servo.py', label: 'Bus servo driver' }]
      }
    ]
  })
  it('points a computer-only import at its board library', () => {
    expect(libraryForImport(cat, 'scservo_sdk')).toBeNull()
    expect(libraryReplacing(cat, 'scservo_sdk')?.id).toBe('sts_servo')
    expect(libraryReplacing(cat, 'STservo_sdk.sts')?.id).toBe('sts_servo')
    expect(libraryReplacing(cat, 'serial')).toBeNull()
  })
  it('finds the stand-in when you search for the computer name', () => {
    expect(searchLibraries(cat, 'scservo_sdk')[0]?.id).toBe('sts_servo')
  })
})

describe('searchLibraries', () => {
  const cat = buildCatalogue({ index: INDEX.packages })
  it('puts a name match first and finds words in descriptions', () => {
    expect(searchLibraries(cat, 'mqtt')[0].id).toMatch(/^umqtt/)
    expect(searchLibraries(cat, 'oled').map((l) => l.id)).toContain('ssd1306')
    expect(searchLibraries(cat, 'zzzz')).toEqual([])
  })
})

describe('boardCaps and compatibility', () => {
  it('reads features from the machine name', () => {
    expect(boardCaps('Raspberry Pi Pico 2 W with RP2350')).toEqual({
      short: 'Pico 2 W',
      wifi: true,
      bluetooth: true
    })
    expect(boardCaps('Raspberry Pi Pico with RP2040')).toMatchObject({ short: 'Pico', wifi: false })
    expect(boardCaps('ESP32S2 module with ESP32S2')).toMatchObject({ wifi: true, bluetooth: false })
    expect(boardCaps('Some board')).toMatchObject({ wifi: null })
    expect(boardCaps('')).toBeNull()
  })

  it('words the chip for the board', () => {
    const cat = buildCatalogue({ index: INDEX.packages })
    const mqtt = cat.find((l) => l.id === 'umqtt.simple')!
    expect(compatibility(mqtt, boardCaps('Raspberry Pi Pico 2 W with RP2350')).text).toBe(
      'Your Pico 2 W has Wi-Fi'
    )
    const plain = compatibility(mqtt, boardCaps('Raspberry Pi Pico with RP2040'))
    expect(plain.fits).toBe(false)
    expect(plain.text).toBe('Needs Wi-Fi: your Pico has none')
    expect(compatibility(mqtt, null).text).toBe('Needs Wi-Fi')
    const b64 = cat.find((l) => l.id === 'base64')!
    expect(compatibility(b64, null).text).toBe('Works on any board')
  })
})
