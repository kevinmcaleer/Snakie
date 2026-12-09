import { describe, expect, it } from 'vitest'
import {
  buildDate,
  buildKind,
  boardName,
  chipName,
  decodeMpy,
  featureRows,
  firmwareDifferences,
  firmwareReportSnippet,
  firmwareReportText,
  firmwareVerdict,
  floatPrecision,
  formatBytes,
  parseFirmwareReport,
  REPORT_PREFIX,
  standardBuildFor,
  versionOlder,
  type FirmwareReport
} from '../src/shared/firmware-report'
import { emptyDiscovery, type DiscoveredModules } from '../src/shared/module-discovery'

/**
 * About this firmware (epic #1591). The probe text was run on the real
 * MicroPython 1.29 WebAssembly build Snakie ships for the virtual board; the
 * virtual board line below is its actual output.
 */

const VIRTUAL_OUT = `${REPORT_PREFIX}{"memAlloc": 5680, "memFree": 135228816, "_machine": "JS with Emscripten", "native": false, "implVersion": "1.29.0", "floatRepr": "0.3333333333333333", "bigInt": true, "_mpy": 774, "_build": "pyscript", "xtensa": false, "pio": false, "viper": false, "fsTotal": 4096000000, "fsFree": 2048000000, "rv32": false, "platform": "webassembly", "maxsize": 2147483647, "implementation": "micropython", "thumb": false, "modules": []}`

const pico2w = (over: Partial<FirmwareReport> = {}): FirmwareReport => ({
  sysname: 'rp2',
  machine: 'Raspberry Pi Pico 2 W with RP2350',
  release: '1.29.0',
  version: 'v1.29.0 on 2026-10-14',
  implementation: 'micropython',
  build: 'RPI_PICO2_W',
  mpy: 774 | (7 << 10),
  floatRepr: '0.3333333',
  memFree: 466000,
  memAlloc: 26000,
  fsTotal: 3000000,
  fsFree: 2800000,
  native: true,
  viper: true,
  asm: 'thumb',
  pio: true,
  modules: ['_thread', 'bluetooth', 'network', 'rp2'],
  ...over
})

const found = (frozen: string[]): DiscoveredModules => ({ ...emptyDiscovery(), frozen, complete: true })
const PICO_W_FROZEN = [
  '_asyncio', '_boot', '_thread', 'aioble', 'array', 'asyncio', 'binascii', 'bluetooth', 'builtins',
  'collections', 'cryptolib', 'deflate', 'dht', 'errno', 'framebuf', 'gc', 'hashlib', 'heapq', 'io',
  'json', 'lwip', 'machine', 'math', 'micropython', 'mip', 'network', 'ntptime', 'os', 'platform',
  'random', 're', 'requests', 'rp2', 'select', 'socket', 'struct', 'sys', 'time', 'tls', 'uctypes', 'vfs'
]

describe('firmwareReportSnippet', () => {
  it('prints the prefix and cleans up every scratch name with its own del', () => {
    const s = firmwareReportSnippet()
    expect(s).toContain(REPORT_PREFIX)
    expect(s).not.toMatch(/del _snk_\w+, /)
    for (const n of ['_snk_o', '_snk_ok', '_snk_os', '_snk_s']) expect(s).toContain(`del ${n}`)
  })

  it('never calls the compiled test functions', () => {
    expect(firmwareReportSnippet()).not.toMatch(/_[nvtxrp]\(\)\s*$/m)
  })
})

describe('parseFirmwareReport', () => {
  it('reads the virtual board probe', () => {
    const r = parseFirmwareReport(`noise\n${VIRTUAL_OUT}\n>>> `)!
    expect(r.build).toBe('pyscript')
    expect(r.platform).toBe('webassembly')
    expect(r.native).toBe(false)
    expect(r.asm).toBeNull()
    expect(r.implVersion).toBe('1.29.0')
    expect(floatPrecision(r)).toBe('double')
  })

  it('is null when the line never came', () => {
    expect(parseFirmwareReport('Traceback...')).toBeNull()
    expect(parseFirmwareReport(`${REPORT_PREFIX}{broken`)).toBeNull()
  })
})

describe('decoding', () => {
  it('decodes sys.implementation._mpy', () => {
    expect(decodeMpy(774)).toEqual({ version: 'v6.3', arch: 'bytecode only' })
    expect(decodeMpy(774 | (7 << 10))).toEqual({ version: 'v6.3', arch: 'armv7emsp' })
    expect(decodeMpy(undefined)).toBeNull()
  })

  it('tells release, preview and custom builds apart', () => {
    expect(buildKind(pico2w())).toBe('release')
    expect(buildKind(pico2w({ version: 'v1.30.0-preview.12.g1a2b3c4 on 2026-11-02' }))).toBe('preview')
    expect(buildKind(pico2w({ version: 'v1.29.0-dirty on 2026-10-14' }))).toBe('custom')
    expect(buildKind(pico2w({ version: 'v1.23.0-3.gabcdef on 2024-05-31' }))).toBe('custom')
  })

  it('reads the date, board and chip', () => {
    const r = pico2w()
    expect(buildDate(r)).toBe('2026-10-14')
    expect(boardName(r)).toBe('Raspberry Pi Pico 2 W')
    expect(chipName(r)).toBe('RP2350')
  })

  it('compares versions', () => {
    expect(versionOlder('1.24.1', '1.29.0')).toBe(true)
    expect(versionOlder('1.29.0', '1.29.0')).toBe(false)
    expect(versionOlder('1.30.0', '1.29.1')).toBe(false)
  })

  it('formats bytes', () => {
    expect(formatBytes(466000)).toBe('455 KB')
    expect(formatBytes(2.7 * 1024 * 1024)).toBe('2.7 MB')
  })
})

describe('differences from standard', () => {
  it('a standard Pico 2 W has none', () => {
    const r = pico2w()
    const d = firmwareDifferences(r, found(PICO_W_FROZEN), '1.29.0')
    expect(d).toEqual([])
    expect(firmwareVerdict(r, d)).toEqual({ tone: 'ok', text: 'Standard MicroPython 1.29.0 for this board' })
  })

  it("an Arduino build shows its own modules as extras, and the older version", () => {
    const r: FirmwareReport = {
      sysname: 'esp32',
      machine: 'Arduino Nano ESP32 with ESP32S3',
      release: '1.23.0',
      version: 'v1.23.0 on 2024-05-31',
      implementation: 'micropython',
      build: 'ARDUINO_NANO_ESP32',
      native: true,
      viper: true,
      asm: null,
      pio: false,
      modules: ['_thread', 'bluetooth', 'network', 'esp32']
    }
    const fw = [...PICO_W_FROZEN.filter((m) => m !== 'rp2'), 'esp', 'esp32', 'arduino_alvik', 'ucPack', 'modulino']
    const d = firmwareDifferences(r, found(fw), '1.29.0')
    expect(d.map((x) => x.kind)).toEqual(['extra', 'older'])
    expect(d[0].modules).toEqual(['arduino_alvik', 'modulino', 'ucPack'])
    expect(firmwareVerdict(r, d).tone).toBe('warn')
  })

  it('flags a standard module or feature that is missing', () => {
    const r = pico2w({ viper: false, modules: ['_thread', 'rp2'] })
    const d = firmwareDifferences(r, found(PICO_W_FROZEN.filter((m) => m !== 'framebuf')))
    expect(d.find((x) => x.kind === 'missing')?.modules).toEqual(['framebuf'])
    expect(d.some((x) => x.kind === 'off' && /viper/i.test(x.title))).toBe(true)
  })

  it('a plain Pico is not missing network', () => {
    const r = pico2w({ machine: 'Raspberry Pi Pico with RP2040', build: 'RPI_PICO', modules: ['_thread', 'rp2'] })
    const fw = PICO_W_FROZEN.filter((m) => !['network', 'bluetooth', 'socket'].includes(m))
    expect(firmwareDifferences(r, found(fw)).filter((x) => x.kind === 'missing')).toEqual([])
  })

  it('has no reference for the virtual board, so lists no module differences', () => {
    const r = parseFirmwareReport(VIRTUAL_OUT)!
    expect(standardBuildFor(r)).toBeNull()
    expect(firmwareDifferences(r, found(['abc', 'js']))).toEqual([])
    expect(firmwareVerdict(r, [], { virtual: true }).text).toBe('MicroPython 1.29.0 running in your browser')
  })

  it('ignores an incomplete module list', () => {
    const r = pico2w()
    expect(firmwareDifferences(r, { ...found([]), complete: false })).toEqual([])
  })
})

describe('feature rows and the copied report', () => {
  it('words features plainly', () => {
    const rows = featureRows(pico2w())
    expect(rows.map((x) => x.name)).toEqual([
      'Native and viper code',
      'Arm Thumb assembler',
      'PIO',
      'Threads',
      'Wi-Fi and Bluetooth',
      'Floating point'
    ])
    expect(rows.every((x) => x.on)).toBe(true)
    expect(rows[2].note).toMatch(/12 state machines/)
  })

  it('the virtual board says what needs a real chip', () => {
    const rows = featureRows(parseFirmwareReport(VIRTUAL_OUT)!, { virtual: true })
    expect(rows[0]).toEqual({ on: false, name: 'Native and viper code', note: 'Needs a real chip' })
  })

  it('builds Markdown for Copy report', () => {
    const r = pico2w()
    const text = firmwareReportText(r, found(PICO_W_FROZEN), [])
    expect(text).toMatch(/^\*\*Raspberry Pi Pico 2 W\*\* · Standard MicroPython 1\.29\.0/)
    expect(text).toContain('- Build: RPI_PICO2_W')
    expect(text).toContain('- .mpy: v6.3, armv7emsp')
    expect(text).toContain('Modules in the firmware')
  })
})

describe('firmwareModules', () => {
  it('adds modules put straight into sys.modules, but not files', async () => {
    const { firmwareModules } = await import('../src/shared/firmware-report')
    const f: DiscoveredModules = { ...emptyDiscovery(), frozen: ['time', '_boot'], imported: ['machine', 'robot', 'a.b'], filesystem: ['robot'], complete: true }
    expect(firmwareModules(f)).toEqual(['machine', 'time'])
  })
})
