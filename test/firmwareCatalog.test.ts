import { describe, expect, it } from 'vitest'
import { buildCatalog, flashTargetForFamily } from '../src/main/firmware/catalog'
import { fileNameFromUrl } from '../src/main/firmware/download'

/**
 * Unit tests for the firmware-catalog reshaping (issues #64, #125).
 * `buildCatalog` turns Thonny's flat UF2 (`.uf2`) + esptool (`.bin`) variant
 * arrays into the Family → Model → Variant → Version cascade the flash dialog
 * renders, and is the load-bearing pure logic worth pinning.
 * `flashTargetForFamily` maps a catalog family to its flash `{ board, offset }`
 * (the per-chip esptool offset must be exact). `fileNameFromUrl` derives the
 * temp download filename.
 */

const SAMPLE = [
  {
    vendor: 'Raspberry Pi',
    model: 'Pico',
    family: 'rp2',
    title: 'Pico',
    info_url: 'https://micropython.org/download/RPI_PICO/',
    popular: true,
    downloads: [
      { version: 'v1.28.0', url: 'https://micropython.org/resources/firmware/RPI_PICO-v1.28.0.uf2' },
      { version: 'v1.27.0', url: 'https://micropython.org/resources/firmware/RPI_PICO-v1.27.0.uf2' }
    ]
  },
  {
    vendor: 'Raspberry Pi',
    model: 'Pico 2',
    family: 'rp2',
    title: 'Pico 2',
    downloads: [
      { version: 'v1.28.0', url: 'https://micropython.org/resources/firmware/RPI_PICO2-v1.28.0.uf2' }
    ]
  },
  {
    vendor: 'Espressif',
    model: 'ESP32',
    family: 'esp32',
    title: 'ESP32 (SPIRAM)',
    downloads: [
      { version: 'v1.28.0', url: 'https://micropython.org/resources/firmware/ESP32_SPIRAM-v1.28.0.uf2' }
    ]
  }
]

describe('buildCatalog', () => {
  it('groups entries into Family → Model → Variant → Version', () => {
    const cat = buildCatalog(SAMPLE)
    // Families sorted alphabetically: esp32 before rp2.
    expect(cat.families.map((f) => f.family)).toEqual(['esp32', 'rp2'])

    const rp2 = cat.families.find((f) => f.family === 'rp2')!
    expect(rp2.models.map((m) => m.label)).toEqual(['Raspberry Pi Pico', 'Raspberry Pi Pico 2'])

    const pico = rp2.models.find((m) => m.model === 'Pico')!
    expect(pico.variants).toHaveLength(1)
    expect(pico.variants[0].title).toBe('Pico')
    expect(pico.variants[0].popular).toBe(true)
    // Versions preserved in source order (newest first as published).
    expect(pico.variants[0].versions.map((v) => v.version)).toEqual(['v1.28.0', 'v1.27.0'])
    expect(pico.variants[0].versions[0].url).toContain('RPI_PICO-v1.28.0.uf2')
  })

  it('skips entries with no family/model or no flashable (.uf2/.bin) downloads', () => {
    const cat = buildCatalog([
      // A non-firmware extension (not .uf2 / .bin) is skipped.
      { family: 'rp2', model: 'X', downloads: [{ version: 'v1', url: 'https://x/firmware.zip' }] },
      // Missing model.
      { family: 'rp2', downloads: [{ version: 'v1', url: 'https://x/y.uf2' }] },
      // Missing family.
      { family: '', model: 'Z', downloads: [{ version: 'v1', url: 'https://x/z.bin' }] }
    ])
    expect(cat.families).toHaveLength(0)
  })

  it('merges multiple entries sharing a model into separate variants by title', () => {
    const cat = buildCatalog([
      {
        vendor: 'V',
        model: 'M',
        family: 'rp2',
        title: 'Std',
        downloads: [{ version: 'v1', url: 'https://x/std.uf2' }]
      },
      {
        vendor: 'V',
        model: 'M',
        family: 'rp2',
        title: 'RISC-V',
        downloads: [{ version: 'v1', url: 'https://x/riscv.uf2' }]
      }
    ])
    const m = cat.families[0].models[0]
    expect(m.variants.map((v) => v.title)).toEqual(['RISC-V', 'Std'])
  })

  it('keeps .hex downloads (BBC micro:bit / DAPLink)', () => {
    const cat = buildCatalog([
      {
        vendor: 'BBC',
        model: 'micro:bit v2',
        family: 'nrf52',
        downloads: [
          { version: '2.1.2', url: 'https://x/micropython-microbit-v2.1.2.hex' },
          { version: 'bad', url: 'https://x/readme.txt' }
        ]
      }
    ])
    expect(cat.families).toHaveLength(1)
    expect(cat.families[0].family).toBe('nrf52')
    const versions = cat.families[0].models[0].variants[0].versions
    expect(versions).toEqual([{ version: '2.1.2', url: 'https://x/micropython-microbit-v2.1.2.hex' }])
  })

  it('returns an empty catalog for non-array input', () => {
    expect(buildCatalog(null).families).toEqual([])
    expect(buildCatalog({}).families).toEqual([])
    expect(buildCatalog('nope').families).toEqual([])
  })

  // --- issue #125: ESP `.bin` catalog + merging two sources + dedupe ---

  it('keeps `.bin` (esptool) downloads and builds the esp families', () => {
    const cat = buildCatalog([
      {
        vendor: 'Espressif',
        model: 'ESP32',
        family: 'esp32',
        title: 'ESP32 / WROOM',
        downloads: [{ version: 'v1.28.0', url: 'https://micropython.org/.../ESP32_GENERIC-v1.28.0.bin' }]
      },
      {
        vendor: 'Espressif',
        model: 'ESP32-S3',
        family: 'esp32s3',
        title: 'ESP32-S3',
        downloads: [{ version: 'v1.28.0', url: 'https://micropython.org/.../ESP32_S3-v1.28.0.bin' }]
      }
    ])
    expect(cat.families.map((f) => f.family)).toEqual(['esp32', 'esp32s3'])
    const esp32 = cat.families.find((f) => f.family === 'esp32')!
    expect(esp32.models[0].variants[0].versions[0].url).toMatch(/\.bin$/)
  })

  it('merges the UF2 (.uf2) and esptool (.bin) source arrays into one cascade', () => {
    // Mirrors `fetchFirmwareCatalog` concatenating the two raw arrays.
    const uf2 = [
      {
        vendor: 'Raspberry Pi',
        model: 'Pico',
        family: 'rp2',
        downloads: [{ version: 'v1.28.0', url: 'https://x/RPI_PICO-v1.28.0.uf2' }]
      }
    ]
    const esptool = [
      {
        vendor: 'Espressif',
        model: 'ESP32',
        family: 'esp32',
        downloads: [{ version: 'v1.28.0', url: 'https://x/ESP32-v1.28.0.bin' }]
      }
    ]
    const cat = buildCatalog([...uf2, ...esptool])
    expect(cat.families.map((f) => f.family)).toEqual(['esp32', 'rp2'])
  })

  it('de-dupes versions by url within a variant when sources overlap', () => {
    const dup = {
      vendor: 'Espressif',
      model: 'ESP32',
      family: 'esp32',
      title: 'ESP32',
      downloads: [
        { version: 'v1.28.0', url: 'https://x/ESP32-v1.28.0.bin' },
        { version: 'v1.27.0', url: 'https://x/ESP32-v1.27.0.bin' }
      ]
    }
    // The exact same entry appears in both merged arrays.
    const cat = buildCatalog([dup, { ...dup }])
    const variant = cat.families[0].models[0].variants[0]
    expect(variant.versions.map((v) => v.url)).toEqual([
      'https://x/ESP32-v1.28.0.bin',
      'https://x/ESP32-v1.27.0.bin'
    ])
  })
})

/**
 * CircuitPython catalogs (#756) — the SAME schema from the same Thonny `data/`
 * directory, with two differences that reach `buildCatalog`: some entries carry
 * no `title` (and none of the DAPLink ones carry `popular`), and 148 boards are
 * published in BOTH the UF2 and the esptool catalog, so a naive merge produced
 * one variant listing every version twice.
 */
describe('buildCatalog — CircuitPython sources', () => {
  const cpUf2 = {
    vendor: 'Adafruit',
    model: 'Feather RP2040',
    family: 'rp2',
    // No `title`, no `popular` — the CircuitPython DAPLink catalog has neither.
    info_url: 'https://circuitpython.org/board/adafruit_feather_rp2040/',
    downloads: [
      {
        version: '10.2.1',
        url: 'https://downloads.circuitpython.org/bin/adafruit_feather_rp2040/en_US/adafruit-circuitpython-adafruit_feather_rp2040-en_US-10.2.1.uf2'
      }
    ]
  }

  it('falls back to the model when an entry carries no title', () => {
    const cat = buildCatalog([cpUf2])
    const variant = cat.families[0].models[0].variants[0]
    expect(variant.title).toBe('Feather RP2040')
    expect(variant.popular).toBe(false)
    expect(variant.infoUrl).toBe('https://circuitpython.org/board/adafruit_feather_rp2040/')
  })

  it('keeps the SAMD / SAME / i.MX RT families CircuitPython adds', () => {
    const cat = buildCatalog(
      ['samd21', 'samd51', 'same51', 'same54', 'mimxrt10xx'].map((family) => ({
        vendor: 'V',
        model: `M-${family}`,
        family,
        downloads: [{ version: '10.2.1', url: `https://x/${family}.uf2` }]
      }))
    )
    expect(cat.families.map((f) => f.family)).toEqual([
      'mimxrt10xx',
      'samd21',
      'samd51',
      'same51',
      'same54'
    ])
  })

  it("keeps CircuitPython's micro:bit `.combined.hex` build", () => {
    const cat = buildCatalog([
      {
        vendor: 'BBC',
        model: 'micro:bit v2',
        family: 'nrf52',
        downloads: [
          {
            version: '10.2.1',
            url: 'https://downloads.circuitpython.org/bin/microbit_v2/en_US/adafruit-circuitpython-microbit_v2-en_US-10.2.1.combined.hex'
          }
        ]
      }
    ])
    expect(cat.families[0].models[0].variants[0].versions).toHaveLength(1)
  })

  it('splits a board published BOTH ways into one variant per flash mechanism', () => {
    // The real overlap: the same ESP32-S3 board, same version, in both catalogs.
    const base = {
      vendor: 'Seeed Studio',
      model: 'Seeed Studio XIAO ESP32S3',
      family: 'esp32s3',
      info_url: 'https://circuitpython.org/board/seeed_xiao_esp32s3/'
    }
    const stem =
      'https://downloads.circuitpython.org/bin/seeed_xiao_esp32s3/en_US/adafruit-circuitpython-seeed_xiao_esp32s3-en_US-10.2.1'
    const cat = buildCatalog([
      { ...base, downloads: [{ version: '10.2.1', url: `${stem}.uf2` }] },
      { ...base, downloads: [{ version: '10.2.1', url: `${stem}.bin` }] }
    ])
    const variants = cat.families[0].models[0].variants
    // Two variants (sorted by title, as every variant list is), not one variant
    // listing 10.2.1 twice.
    expect(variants.map((v) => v.title)).toEqual([
      'Seeed Studio XIAO ESP32S3 (esptool .bin)',
      'Seeed Studio XIAO ESP32S3 (UF2)'
    ])
    const byTitle = (needle: string) => variants.find((v) => v.title.includes(needle))!
    // Each variant lists its version exactly once, with the right file.
    expect(byTitle('UF2').versions.map((v) => v.url)).toEqual([`${stem}.uf2`])
    expect(byTitle('esptool').versions.map((v) => v.url)).toEqual([`${stem}.bin`])
    // …and the board id survives the split on both.
    expect(variants.every((v) => v.infoUrl === base.info_url)).toBe(true)
  })

  it('leaves a single-mechanism variant completely alone (MicroPython is untouched)', () => {
    const cat = buildCatalog(SAMPLE)
    const titles = cat.families.flatMap((f) => f.models.flatMap((m) => m.variants.map((v) => v.title)))
    expect(titles).toEqual(['ESP32 (SPIRAM)', 'Pico', 'Pico 2'])
  })
})

describe('flashTargetForFamily', () => {
  it('maps esp32 to esp32 board at 0x1000', () => {
    expect(flashTargetForFamily('esp32')).toEqual({ board: 'esp32', offset: '0x1000' })
  })

  it('keeps the ESP32-S2 at 0x1000, like the original ESP32', () => {
    // Espressif moved the bootloader to 0x0 from the S3 onwards — the S2 did NOT
    // move. This test previously asserted 0x0 for it, encoding the bug.
    expect(flashTargetForFamily('esp32s2')).toEqual({ board: 'esp32', offset: '0x1000' })
  })

  it('maps the S3 and the older RISC-V parts to 0x0', () => {
    for (const fam of ['esp32s3', 'esp32c2', 'esp32c3', 'esp32c6', 'esp32h2']) {
      expect(flashTargetForFamily(fam)).toEqual({ board: 'esp32', offset: '0x0' })
    }
  })

  it('puts the ESP32-P4 and ESP32-C5 at 0x2000', () => {
    // esptool's BOOTLOADER_FLASH_OFFSET for both, and micropython.org's own
    // ESP32_GENERIC_P4 instructions. This test asserted 0x0 for them before,
    // which flashed "successfully" and left the board unable to boot.
    expect(flashTargetForFamily('esp32p4')).toEqual({ board: 'esp32', offset: '0x2000' })
    expect(flashTargetForFamily('esp32c5')).toEqual({ board: 'esp32', offset: '0x2000' })
  })

  it('maps esp8266 to esp8266 board at 0x0', () => {
    expect(flashTargetForFamily('esp8266')).toEqual({ board: 'esp8266', offset: '0x0' })
  })

  it('maps rp2 to rp2040 board with NO offset (UF2 copy)', () => {
    const target = flashTargetForFamily('rp2')
    expect(target.board).toBe('rp2040')
    expect(target.offset).toBeUndefined()
  })

  it('maps micro:bit families (nrf51/nrf52) to the microbit board, NO offset', () => {
    expect(flashTargetForFamily('nrf51')).toEqual({ board: 'microbit' })
    expect(flashTargetForFamily('nrf52')).toEqual({ board: 'microbit' })
    expect(flashTargetForFamily('microbit')).toEqual({ board: 'microbit' })
    expect(flashTargetForFamily('nrf51').offset).toBeUndefined()
  })

  it('treats an unknown family as a UF2 copy (rp2040, no offset)', () => {
    expect(flashTargetForFamily('mimxrt')).toEqual({ board: 'rp2040' })
  })

  it('is case/whitespace tolerant', () => {
    expect(flashTargetForFamily('  ESP32  ')).toEqual({ board: 'esp32', offset: '0x1000' })
  })
})

describe('fileNameFromUrl', () => {
  it('extracts the .uf2 basename from a URL', () => {
    expect(fileNameFromUrl('https://micropython.org/resources/firmware/RPI_PICO-v1.28.0.uf2')).toBe(
      'RPI_PICO-v1.28.0.uf2'
    )
  })

  it('extracts the .bin basename from a URL (issue #125)', () => {
    expect(
      fileNameFromUrl('https://micropython.org/resources/firmware/ESP32_GENERIC-v1.28.0.bin')
    ).toBe('ESP32_GENERIC-v1.28.0.bin')
  })

  it('drops a query string', () => {
    expect(fileNameFromUrl('https://x/y/FW-v1.uf2?token=abc')).toBe('FW-v1.uf2')
    expect(fileNameFromUrl('https://x/y/FW-v1.bin?token=abc')).toBe('FW-v1.bin')
  })

  it('extracts the .hex basename from a micro:bit URL', () => {
    expect(
      fileNameFromUrl(
        'https://github.com/microbit-foundation/micropython-microbit-v2/releases/download/v2.1.2/micropython-microbit-v2.1.2.hex'
      )
    ).toBe('micropython-microbit-v2.1.2.hex')
  })

  it('falls back to a generated .bin name when the URL has no firmware basename', () => {
    expect(fileNameFromUrl('https://x/y/')).toMatch(/^micropython-\d+\.bin$/)
    expect(fileNameFromUrl('not a url')).toMatch(/^micropython-\d+\.bin$/)
  })
})
