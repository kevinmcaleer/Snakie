/**
 * ABOUT THIS FIRMWARE (epic #1591, #1595, #1598, #1599)
 * =============================================================================
 *
 * One read of the connected board that answers "what is this thing running?":
 * the build, the version and whether it is a release, what optional features
 * were compiled in, memory and storage. The module list comes from the existing
 * discovery probe (`module-discovery.ts`); this file adds what that probe does
 * not ask, plus the pure logic that turns both into the report the user sees,
 * the differences from a standard build, and the text "Copy report" puts on the
 * clipboard.
 *
 * Same shape as `board-capabilities.ts`: a pure snippet builder and a pure
 * parser, so everything is tested against canned REPL output with no hardware.
 *
 * Rules the probe keeps:
 *
 * - **It only reads.** Emitters are tested by COMPILING a one-line function in a
 *   throwaway namespace; nothing is ever called, and nothing is written.
 * - **It never imports every module.** On an ESP32 that runs out of memory.
 *   Only the handful of optional modules a feature row needs are imported, and
 *   only by name.
 * - **It leaves the board's `__main__` as it found it** (scratch discipline).
 */
import { delScratch } from './device-scratch'
import { MPY_ARCHITECTURES } from './mpy-info'
import { MEMBER_PREFIX, type DiscoveredModules } from './module-discovery'

/** The line prefix the probe prints its JSON after. */
export const REPORT_PREFIX = '<<SNAKIE_FW_REPORT>>'

/** Optional modules whose presence is a feature row. Import-tested by name. */
export const OPTIONAL_MODULES = ['_thread', 'bluetooth', 'network', 'rp2', 'esp32', 'neopixel'] as const

/** Everything the probe read. Every field is optional: a trimmed port may lack any of them. */
export interface FirmwareReport {
  /** `os.uname().sysname`: the port (`rp2`, `esp32`). */
  sysname?: string
  /** `os.uname().machine`: the board (`Raspberry Pi Pico 2 W with RP2350`). */
  machine?: string
  /** `os.uname().release`: `1.29.0`. */
  release?: string
  /** `os.uname().version`: `v1.29.0 on 2026-10-14`, often with a vendor tag. */
  version?: string
  /** `sys.implementation.name`. */
  implementation?: string
  /** `sys.implementation.version` joined: `1.29.0`. */
  implVersion?: string
  /** `sys.implementation._machine`. */
  implMachine?: string
  /** `sys.implementation._build`: `RPI_PICO2_W`. */
  build?: string
  /** `sys.implementation._mpy`, raw. */
  mpy?: number
  /** `sys.platform`. */
  platform?: string
  /** `sys.maxsize`. */
  maxsize?: number
  /** `repr(1/3)`, to tell single from double precision floats. */
  floatRepr?: string
  /** `2**100` worked: arbitrary-size integers are compiled in. */
  bigInt?: boolean
  memFree?: number
  memAlloc?: number
  /** Filesystem size and free space in bytes, from `os.statvfs('/')`. */
  fsTotal?: number
  fsFree?: number
  /** `machine.freq()`, in Hz. */
  cpuHz?: number
  /** `machine.unique_id()` as hex pairs. On an ESP32 this is its MAC address. */
  uniqueId?: string
  /** `esp.flash_size()`: the whole flash chip, where the port can say. */
  flashSize?: number
  native?: boolean
  viper?: boolean
  /** Which inline assembler compiled, if any. */
  asm?: 'thumb' | 'xtensa' | 'rv32' | null
  /** `@rp2.asm_pio` compiled. */
  pio?: boolean
  /** Optional modules that imported. */
  modules?: string[]
}

/**
 * The probe: prints {@link REPORT_PREFIX} then one JSON line. Never raises on
 * the board; every read is in its own try.
 */
export function firmwareReportSnippet(): string {
  const ok = (key: string, src: string): string => `_snk_o['${key}'] = _snk_ok(${JSON.stringify(src)})`
  return [
    'import sys, gc',
    'try:',
    '    import json as _snk_j',
    'except ImportError:',
    '    import ujson as _snk_j',
    '_snk_o = {}',
    'def _snk_ok(s):',
    '    try:',
    // Compiled into a throwaway namespace so the test functions never land in
    // the user's __main__ (see board-capabilities.ts).
    "        exec(s, {'micropython': __import__('micropython')})",
    '        return True',
    '    except Exception:',
    '        return False',
    'try:',
    '    import os as _snk_os',
    '    _snk_u = _snk_os.uname()',
    "    for _snk_f in ('sysname', 'machine', 'release', 'version'):",
    '        _snk_o[_snk_f] = str(getattr(_snk_u, _snk_f))',
    'except Exception:',
    '    pass',
    'try:',
    '    _snk_i = sys.implementation',
    "    _snk_o['implementation'] = _snk_i.name",
    "    _snk_o['implVersion'] = '.'.join([str(_snk_f) for _snk_f in _snk_i.version[:3]])",
    "    for _snk_f in ('_machine', '_build', '_mpy'):",
    '        if hasattr(_snk_i, _snk_f):',
    "            _snk_o[_snk_f] = getattr(_snk_i, _snk_f)",
    'except Exception:',
    '    pass',
    'try:',
    "    _snk_o['platform'] = sys.platform",
    "    _snk_o['maxsize'] = sys.maxsize",
    'except Exception:',
    '    pass',
    'try:',
    "    _snk_o['floatRepr'] = repr(1 / 3)",
    'except Exception:',
    '    pass',
    'try:',
    "    _snk_o['bigInt'] = (2 ** 100) > (2 ** 99)",
    'except Exception:',
    "    _snk_o['bigInt'] = False",
    'try:',
    '    gc.collect()',
    "    _snk_o['memFree'] = gc.mem_free()",
    "    _snk_o['memAlloc'] = gc.mem_alloc()",
    'except Exception:',
    '    pass',
    'try:',
    "    _snk_s = _snk_os.statvfs('/')",
    "    _snk_o['fsTotal'] = _snk_s[0] * _snk_s[2]",
    "    _snk_o['fsFree'] = _snk_s[0] * _snk_s[3]",
    'except Exception:',
    '    pass',
    'try:',
    '    import machine as _snk_m',
    '    _snk_s = _snk_m.freq()',
    // A tuple of clocks on STM32; the CPU's is first.
    "    _snk_o['cpuHz'] = _snk_s[0] if isinstance(_snk_s, tuple) else _snk_s",
    'except Exception:',
    '    pass',
    'try:',
    "    _snk_o['uniqueId'] = ':'.join(['%02x' % _snk_f for _snk_f in _snk_m.unique_id()])",
    'except Exception:',
    '    pass',
    'try:',
    '    import esp as _snk_m',
    "    _snk_o['flashSize'] = _snk_m.flash_size()",
    'except Exception:',
    '    pass',
    ok('native', '@micropython.native\ndef _n(): pass'),
    ok('viper', '@micropython.viper\ndef _v(): pass'),
    ok('thumb', '@micropython.asm_thumb\ndef _t(): nop()'),
    ok('xtensa', '@micropython.asm_xtensa\ndef _x(): nop()'),
    ok('rv32', '@micropython.asm_rv32\ndef _r(): nop()'),
    ok('pio', 'import rp2\n@rp2.asm_pio()\ndef _p(): nop()'),
    "_snk_o['modules'] = []",
    `for _snk_f in ${JSON.stringify(OPTIONAL_MODULES).replace(/"/g, "'")}:`,
    '    if _snk_f in sys.modules:',
    "        _snk_o['modules'].append(_snk_f)",
    '        continue',
    '    try:',
    '        __import__(_snk_f)',
    "        _snk_o['modules'].append(_snk_f)",
    '        sys.modules.pop(_snk_f, None)',
    '    except Exception:',
    '        pass',
    `print('${REPORT_PREFIX}' + _snk_j.dumps(_snk_o))`,
    // One `del` each: a `del a, b` stops at the first name that was never bound.
    ...['_snk_o', '_snk_ok', '_snk_j', '_snk_os', '_snk_u', '_snk_f', '_snk_i', '_snk_s', '_snk_m'].map((n) => delScratch(n)),
    'gc.collect()'
  ].join('\n')
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/**
 * The public names inside one module, for the Modules tab (#1597). Unlike
 * `moduleMembersSnippet` it never drops a module that was already loaded: the
 * virtual board puts `machine` straight into `sys.modules`, and purging it
 * would take `machine` away from the user's program. A module this imported
 * for the look is dropped again afterwards. Prints `MEMBER_PREFIX` lines, so
 * `parseModuleMembers` reads the answer. `''` for an unusable name.
 */
export function firmwareMembersSnippet(name: string): string {
  const safe = name
    .split('.')
    .map((part) => part.replace(/[^A-Za-z0-9_]/g, ''))
    .filter(Boolean)
    .join('.')
  if (!safe) return ''
  return [
    'import sys, gc',
    `_snk_h = '${safe}' in sys.modules`,
    'try:',
    `    _snk_m = sys.modules['${safe}'] if _snk_h else __import__('${safe}')`,
    `    for _snk_p in ([] if _snk_h else '${safe}'.split('.')[1:]):`,
    '        _snk_m = getattr(_snk_m, _snk_p)',
    '    for _snk_a in dir(_snk_m):',
    "        if not _snk_a.startswith('__'):",
    `            print('${MEMBER_PREFIX}' + _snk_a)`,
    'except Exception:',
    '    pass',
    'if not _snk_h:',
    `    sys.modules.pop('${safe}', None)`,
    ...['_snk_h', '_snk_m', '_snk_p', '_snk_a'].map((n) => delScratch(n)),
    'gc.collect()'
  ].join('\n')
}

/** Parse the probe's stdout. `null` when the JSON line never arrived. Pure. */
export function parseFirmwareReport(stdout: string): FirmwareReport | null {
  const line = `${stdout ?? ''}`.split(/\r?\n/).find((l) => l.includes(REPORT_PREFIX))
  if (!line) return null
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(line.slice(line.indexOf(REPORT_PREFIX) + REPORT_PREFIX.length).trim())
  } catch {
    return null
  }
  const bool = (k: string): boolean => raw[k] === true
  const asm: FirmwareReport['asm'] = bool('thumb') ? 'thumb' : bool('xtensa') ? 'xtensa' : bool('rv32') ? 'rv32' : null
  return {
    sysname: str(raw.sysname),
    machine: str(raw.machine),
    release: str(raw.release),
    version: str(raw.version),
    implementation: str(raw.implementation),
    implVersion: str(raw.implVersion),
    implMachine: str(raw._machine),
    build: str(raw._build),
    mpy: num(raw._mpy),
    platform: str(raw.platform),
    maxsize: num(raw.maxsize),
    floatRepr: str(raw.floatRepr),
    bigInt: raw.bigInt === true,
    memFree: num(raw.memFree),
    memAlloc: num(raw.memAlloc),
    fsTotal: num(raw.fsTotal),
    fsFree: num(raw.fsFree),
    cpuHz: num(raw.cpuHz) || undefined,
    uniqueId: str(raw.uniqueId),
    flashSize: num(raw.flashSize) || undefined,
    native: bool('native'),
    viper: bool('viper'),
    asm,
    pio: bool('pio'),
    modules: Array.isArray(raw.modules) ? raw.modules.filter((m): m is string => typeof m === 'string') : []
  }
}

/** The port, preferring `os.uname().sysname`, else `sys.platform`. */
export function reportPort(r: FirmwareReport): string {
  return (r.sysname || r.platform || '').toLowerCase()
}

/** MicroPython or CircuitPython, for wording. */
export function runtimeName(r: FirmwareReport): string {
  return r.implementation === 'circuitpython' ? 'CircuitPython' : 'MicroPython'
}

/** `1.29.0`: from `release`, else `sys.implementation.version`. */
export function reportVersion(r: FirmwareReport): string {
  const v = r.release || r.implVersion || ''
  return v.replace(/^v/, '')
}

/**
 * `sys.implementation._mpy` decoded: the `.mpy` format version, sub-version and
 * the native architecture this firmware's `.mpy` files may carry. The value is
 * `MPY_VERSION | MPY_SUB_VERSION << 8 | MPY_FEATURE_ARCH << 10`.
 */
export function decodeMpy(mpy: number | undefined): { version: string; arch: string } | null {
  if (typeof mpy !== 'number' || mpy <= 0) return null
  const major = mpy & 0xff
  const sub = (mpy >> 8) & 0x3
  const archNo = (mpy >> 10) & 0xf
  const arch = archNo === 0 ? 'bytecode only' : (MPY_ARCHITECTURES[archNo] ?? `arch ${archNo}`)
  return { version: `v${major}.${sub}`, arch }
}

/** How the build was made, read from `os.uname().version`. */
export type BuildKind = 'release' | 'preview' | 'custom'

/**
 * Release, preview (a nightly from the MicroPython project) or custom (built
 * from modified source, or by a vendor). Reads only the version string:
 * `v1.29.0 on 2026-10-14` is a release, `v1.30.0-preview.12.g1a2b3c on …` a
 * preview, and anything else after the version (a `-dirty` tree, a vendor tag,
 * extra commits) is custom.
 */
export function buildKind(r: FirmwareReport): BuildKind {
  const v = (r.version ?? '').trim()
  if (!v) return 'release'
  if (/preview/i.test(v)) return 'preview'
  const m = /^v?\d+\.\d+(?:\.\d+)?(\S*)/.exec(v)
  if (!m) return 'custom'
  const tail = m[1] ?? ''
  if (tail === '' || /^-r\d+$/.test(tail)) {
    // "v1.29.0 on 2026-10-14" — and nothing but a date / plain board text after.
    return /dirty/i.test(v) ? 'custom' : 'release'
  }
  return 'custom'
}

/** The build date in `os.uname().version` (`… on 2026-10-14`), as `YYYY-MM-DD`. */
export function buildDate(r: FirmwareReport): string | undefined {
  return /\bon (\d{4}-\d{2}-\d{2})/.exec(r.version ?? '')?.[1]
}

/** The chip, from `os.uname().machine` ("… with RP2350"). */
export function chipName(r: FirmwareReport): string | undefined {
  const m = /\bwith\s+(.+)$/i.exec(r.machine ?? '')
  return m ? m[1].trim() : undefined
}

/** The friendly board name: the part of `machine` before "with". */
export function boardName(r: FirmwareReport): string | undefined {
  const m = r.machine ?? r.implMachine
  if (!m) return undefined
  return m.replace(/\s+with\s+.+$/i, '').trim() || m
}

/** Floats: single precision prints ~8 digits of 1/3, double ~16. */
export function floatPrecision(r: FirmwareReport): 'single' | 'double' | 'none' | undefined {
  if (r.floatRepr === undefined) return undefined
  const digits = (/\.(\d+)/.exec(r.floatRepr)?.[1] ?? '').length
  if (digits === 0) return 'none'
  return digits > 9 ? 'double' : 'single'
}

/** A Pico W, Pico 2 W and other radios on rp2: the board name ends in W. */
function rp2Wireless(r: FirmwareReport): boolean {
  return /\bW\b|wireless|\bwifi\b/i.test(boardName(r) ?? '') || /_W$/i.test(r.build ?? '')
}

// --------------------------------------------------------------------------
// The standard build: what an official MicroPython build for this port has.
// --------------------------------------------------------------------------

/**
 * Modules every official MicroPython build of these ports includes. Kept
 * deliberately conservative: a false "missing" is worse than a missed one.
 * The spike in #1593 replaces this with generated per-board data.
 */
const CORE_MODULES = [
  'array', 'asyncio', 'binascii', 'collections', 'deflate', 'errno', 'framebuf', 'gc', 'hashlib',
  'heapq', 'io', 'json', 'machine', 'math', 'micropython', 'os', 'platform', 'random', 're',
  'select', 'struct', 'sys', 'time'
]

export interface StandardBuild {
  /** "rp2", "esp32". */
  port: string
  /** What the comparison is against, in words. */
  label: string
  /** Modules a standard build of this port and board class has. */
  modules: string[]
  /** Features a standard build has. */
  native: boolean
  viper: boolean
  asm: FirmwareReport['asm']
  pio: boolean
}

/** The standard build to compare with, or `null` for a port Snakie has no reference for. */
export function standardBuildFor(r: FirmwareReport): StandardBuild | null {
  if (r.implementation && r.implementation !== 'micropython') return null
  const port = reportPort(r)
  const v = reportVersion(r)
  if (port === 'rp2') {
    const wireless = rp2Wireless(r)
    const riscv = /risc-?v|hazard/i.test(r.machine ?? '')
    return {
      port,
      label: `the standard MicroPython ${v} build for ${wireless ? 'wireless ' : ''}rp2 boards`,
      modules: [...CORE_MODULES, 'rp2', ...(wireless ? ['network', 'bluetooth', 'socket'] : [])],
      native: true,
      viper: true,
      asm: riscv ? null : 'thumb',
      pio: true
    }
  }
  if (port === 'esp32') {
    return {
      port,
      label: `the standard MicroPython ${v} build for ESP32 boards`,
      modules: [...CORE_MODULES, 'esp', 'esp32', 'network', 'bluetooth', 'socket'],
      native: true,
      viper: true,
      asm: null,
      pio: false
    }
  }
  return null
}

/**
 * Names `help('modules')` lists on official builds that are not things a
 * learner imports, or are standard parts of micropython-lib frozen into the
 * official images. Never reported as extras.
 */
const KNOWN_STANDARD = new Set([
  'builtins', 'lwip', 'ssl', 'tls', 'cyw43', 'uasyncio', 'urequests', 'aioble', 'upip', 'mip',
  'requests', 'ntptime', 'webrepl', 'webrepl_setup', 'websocket', 'inisetup', 'flashbdev', 'apa106',
  'dht', 'ds18x20', 'onewire', 'neopixel', 'espnow', 'aioespnow', 'btree', 'cmath', 'cryptolib',
  'uctypes', 'vfs', 'socket', 'select', 'network', 'bluetooth', 'esp', 'esp32', 'rp2', 'machine',
  'uos', 'utime', 'usys', 'ujson', 'ure', 'uio', 'ustruct', 'ubinascii', 'ucollections', 'uerrno',
  'uhashlib', 'uheapq', 'uplatform', 'urandom', 'uselect', 'usocket', 'uzlib', 'zlib', 'gzip',
  'umachine', 'ubluetooth', 'ucryptolib', 'uarray', 'framebuf', 'micropython', 'array', 'binascii',
  'collections', 'deflate', 'errno', 'gc', 'hashlib', 'heapq', 'io', 'json', 'math', 'os',
  'platform', 'random', 're', 'struct', 'sys', 'time', 'asyncio', 'thread', 'ota', 'sdcard'
])

/** One difference from the standard build. */
export interface FirmwareDifference {
  kind: 'extra' | 'missing' | 'off' | 'older' | 'preview' | 'custom'
  /** Headline, plain words. */
  title: string
  /** One or two sentences on what it means. */
  detail: string
  /** Module names involved, for "See modules". */
  modules?: string[]
}

/** Is `a` an older version than `b`? Both `x.y.z`. */
export function versionOlder(a: string, b: string): boolean {
  const p = (s: string): number[] => s.replace(/^v/, '').split(/[.-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0)
  const [x, y] = [p(a), p(b)]
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  }
  return false
}

const ASM_NAME: Record<'thumb' | 'xtensa' | 'rv32', string> = {
  thumb: 'Arm Thumb assembler (@micropython.asm_thumb)',
  xtensa: 'Xtensa assembler (@micropython.asm_xtensa)',
  rv32: 'RISC-V assembler (@micropython.asm_rv32)'
}

/**
 * The firmware's top-level modules that are not files: built in or frozen,
 * plus anything already imported that is not a file (the virtual board's
 * `machine` is put straight into `sys.modules`, so `help('modules')` never
 * lists it). Sorted.
 */
export function firmwareModules(found: DiscoveredModules): string[] {
  const files = new Set(found.filesystem)
  const all = new Set([...found.frozen, ...(found.imported ?? []).filter((m) => !files.has(m) && !m.includes('.'))])
  return [...all].filter((m) => !m.startsWith('_') && m !== '__main__').sort()
}

/**
 * Every way this board differs from {@link standardBuildFor}. `latest` is the
 * newest stable release Snakie knows of for this board (from the update
 * check), when known. Pure.
 */
export function firmwareDifferences(
  r: FirmwareReport,
  found: DiscoveredModules | null,
  latest?: string
): FirmwareDifference[] {
  const out: FirmwareDifference[] = []
  const std = standardBuildFor(r)
  const version = reportVersion(r)
  const kind = buildKind(r)
  const rt = runtimeName(r)

  if (std && found?.complete) {
    const fw = firmwareModules(found)
    const extras = fw.filter((m) => !KNOWN_STANDARD.has(m))
    if (extras.length > 0) {
      out.push({
        kind: 'extra',
        title: `${extras.length} extra module${extras.length === 1 ? '' : 's'} built into this firmware`,
        detail:
          'Added by whoever made this build, often the board maker. They are always there, and code that uses them will not run on other boards.',
        modules: extras
      })
    }
    const have = new Set([...fw, ...(found.imported ?? []), ...(r.modules ?? [])])
    const missing = std.modules.filter((m) => !have.has(m) && !have.has(`u${m}`))
    if (missing.length > 0) {
      out.push({
        kind: 'missing',
        title: `${missing.length} standard module${missing.length === 1 ? '' : 's'} not in this build`,
        detail: 'A standard build for this board has these. Code that imports them will stop with an ImportError here.',
        modules: missing
      })
    }
  }
  if (std) {
    const off: string[] = []
    if (std.native && !r.native) off.push('native code (@micropython.native)')
    if (std.viper && !r.viper) off.push('viper code (@micropython.viper)')
    if (std.asm && r.asm !== std.asm) off.push(ASM_NAME[std.asm])
    if (std.pio && !r.pio) off.push('PIO (@rp2.asm_pio)')
    for (const f of off) {
      out.push({
        kind: 'off',
        title: `${f[0].toUpperCase()}${f.slice(1)} is not in this build`,
        detail: 'A standard build has it. Code that uses it stops with an error on this board.'
      })
    }
  }
  if (latest && version && versionOlder(version, latest)) {
    out.push({
      kind: 'older',
      title: `${rt} ${version}; ${latest} is out`,
      detail: 'Code from newer tutorials may use things this version lacks. Flashing the new release replaces the firmware but keeps your files.'
    })
  }
  if (kind === 'preview') {
    out.push({
      kind: 'preview',
      title: 'A preview build',
      detail: 'A test build from between releases. Most things work, but some may change before the next release.'
    })
  } else if (kind === 'custom' && std) {
    out.push({
      kind: 'custom',
      title: 'Built from changed source, or by a board maker',
      detail: `The version line says "${(r.version ?? '').trim()}", not a plain release.`
    })
  }
  return out
}

/** The one-line verdict at the top of Overview. */
export function firmwareVerdict(
  r: FirmwareReport,
  diffs: FirmwareDifference[],
  opts: { virtual?: boolean } = {}
): { tone: 'ok' | 'info' | 'warn'; text: string } {
  const rt = runtimeName(r)
  const v = reportVersion(r)
  if (opts.virtual) return { tone: 'info', text: `${rt} ${v} running in your browser` }
  const std = standardBuildFor(r)
  if (diffs.some((d) => d.kind === 'older')) return { tone: 'warn', text: `${rt} ${v}, an older release` }
  if (diffs.some((d) => d.kind === 'preview')) return { tone: 'info', text: `A preview build of ${rt} ${v}` }
  if (!std) return { tone: 'info', text: `${rt} ${v}` }
  if (diffs.length === 0) return { tone: 'ok', text: `Standard ${rt} ${v} for this board` }
  const n = diffs.length
  return { tone: 'info', text: `${rt} ${v} with ${n} difference${n === 1 ? '' : 's'} from standard` }
}

/** Bytes as "455 KB" / "2.7 MB". */
export function formatBytes(n: number | undefined): string {
  if (n === undefined) return '—'
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} bytes`
}

/** A feature row: on or off, a name, and a line on what it lets you do. */
export interface FeatureRow {
  on: boolean
  name: string
  note: string
}

/** What this firmware can do, in plain words. Pure. */
export function featureRows(r: FirmwareReport, opts: { virtual?: boolean } = {}): FeatureRow[] {
  const mods = new Set(r.modules ?? [])
  const fp = floatPrecision(r)
  const real = opts.virtual ? 'Needs a real chip' : 'Not in this build'
  const rows: FeatureRow[] = [
    {
      on: !!(r.native && r.viper),
      name: r.native && !r.viper ? 'Native code' : 'Native and viper code',
      note: r.native ? 'Make functions run faster' : real
    },
    {
      on: !!r.asm,
      name: r.asm ? ASM_NAME[r.asm].replace(/ \(.*\)$/, '') : 'Inline assembler',
      note: r.asm ? "Write the chip's own instructions" : real
    },
    {
      on: !!r.pio,
      name: 'PIO',
      note: r.pio
        ? `${/rp2350/i.test(r.machine ?? '') ? 12 : 8} state machines for exact timing`
        : opts.virtual
          ? 'On RP2040 and RP2350 boards'
          : 'Only on RP2040 and RP2350 chips'
    },
    { on: mods.has('_thread'), name: 'Threads', note: mods.has('_thread') ? 'Run code on a second thread or core' : real },
    {
      on: mods.has('network') || mods.has('bluetooth'),
      name:
        mods.has('network') && mods.has('bluetooth')
          ? 'Wi-Fi and Bluetooth'
          : mods.has('bluetooth')
            ? 'Bluetooth'
            : mods.has('network')
              ? 'Networking'
              : 'Wi-Fi and Bluetooth',
      note:
        mods.has('network') || mods.has('bluetooth')
          ? [mods.has('network') && 'network', mods.has('bluetooth') && 'bluetooth'].filter(Boolean).join(', ')
          : opts.virtual
            ? 'Not simulated'
            : 'No radio in this build'
    }
  ]
  if (fp) {
    rows.push({
      on: fp !== 'none',
      name: 'Floating point',
      note: fp === 'double' ? 'Double precision (about 15 digits)' : fp === 'single' ? 'Single precision (about 7 digits)' : 'Whole numbers only'
    })
  }
  return rows
}

/**
 * The Markdown "Copy report" puts on the clipboard (#1599). Pure.
 *
 * The board's unique ID is left out on purpose: reports are pasted into public
 * forums, and on an ESP32 it is the board's MAC address.
 */
export function firmwareReportText(
  r: FirmwareReport,
  found: DiscoveredModules | null,
  diffs: FirmwareDifference[],
  opts: { virtual?: boolean } = {}
): string {
  const lines: string[] = []
  const name = opts.virtual ? 'Virtual board' : (boardName(r) ?? 'Board')
  lines.push(`**${name}** · ${firmwareVerdict(r, diffs, opts).text}`)
  lines.push('')
  const mpy = decodeMpy(r.mpy)
  const kv: [string, string | undefined][] = [
    ['Port', reportPort(r) || undefined],
    ['Build', r.build],
    ['Version', r.version?.trim() || reportVersion(r)],
    ['Chip', chipName(r)],
    ['Running at', r.cpuHz && !opts.virtual ? `${Math.round(r.cpuHz / 1e6)} MHz` : undefined],
    ['Flash', r.flashSize && !opts.virtual ? formatBytes(r.flashSize) : undefined],
    ['.mpy', mpy ? `${mpy.version}, ${mpy.arch}` : undefined],
    ['Free memory', r.memFree !== undefined ? formatBytes(r.memFree) : undefined],
    ['Free storage', r.fsFree !== undefined && !opts.virtual ? `${formatBytes(r.fsFree)} of ${formatBytes(r.fsTotal)}` : undefined]
  ]
  for (const [k, v] of kv) if (v) lines.push(`- ${k}: ${v}`)
  const feats = featureRows(r, opts)
  lines.push(`- Features: ${feats.filter((f) => f.on).map((f) => f.name).join(', ') || 'none of the optional ones'}`)
  if (diffs.length > 0) {
    lines.push('')
    lines.push('Differences from standard:')
    for (const d of diffs) lines.push(`- ${d.title}${d.modules?.length ? `: ${d.modules.join(', ')}` : ''}`)
  }
  if (found?.complete) {
    lines.push('')
    lines.push(`Modules in the firmware (${firmwareModules(found).length}): ${firmwareModules(found).join(', ')}`)
    if (found.filesystem.length > 0) lines.push(`Files on the board: ${found.filesystem.join(', ')}`)
  }
  lines.push('')
  lines.push('_From Snakie: About this firmware_')
  return lines.join('\n')
}
