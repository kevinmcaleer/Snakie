import { describe, it, expect } from 'vitest'
import {
  fallBackToSource,
  formatMatches,
  headerFormat,
  marchForBoard,
  planSend,
  unpackMpy,
  usesNativeCode
} from '../src/shared/compiled-send'
import { marchArgs } from '../src/shared/mpy-compile'

const files = [
  { local: '/p/main.py', device: '/main.py', label: 'main.py' },
  { local: '/p/boot.py', device: '/boot.py', label: 'boot.py' },
  { local: '/p/robot.py', device: '/robot.py', label: 'robot.py' },
  { local: '/p/lib/sensors.py', device: '/lib/sensors.py', label: 'lib/sensors.py' },
  { local: '/p/logo.png', device: '/logo.png', label: 'logo.png' }
]

describe('planSend', () => {
  it('compiles everything but main.py and boot.py, and removes the stale .py', () => {
    const plan = planSend(files, true)
    expect(plan.map((i) => `${i.label}:${i.mode}:${i.device}:${i.stale ?? '-'}`)).toEqual([
      'main.py:source:/main.py:-',
      'boot.py:source:/boot.py:-',
      'robot.py:compile:/robot.mpy:/robot.py',
      'lib/sensors.py:compile:/lib/sensors.mpy:/lib/sensors.py',
      'logo.png:copy:/logo.png:-'
    ])
  })

  it('sending source again removes a stale .mpy that would sit there unused', () => {
    const plan = planSend(files, false)
    expect(plan[2]).toMatchObject({ mode: 'source', device: '/robot.py', stale: '/robot.mpy' })
    expect(plan[0].stale).toBeUndefined()
  })

  it('falls back to source with the reason', () => {
    const item = fallBackToSource(planSend(files, true)[2], 'SyntaxError: invalid syntax')
    expect(item).toMatchObject({ mode: 'source', device: '/robot.py', stale: '/robot.mpy', reason: 'SyntaxError: invalid syntax' })
  })
})

describe('.mpy formats', () => {
  // A Pico 2 W on 1.29: v6.3, armv7emsp (7) -> 6 | ((3 | 7 << 2) << 8)
  const pico2 = 6 | ((3 | (7 << 2)) << 8)

  it('unpacks sys.implementation._mpy', () => {
    expect(unpackMpy(pico2)).toEqual({ version: 6, sub: 3, arch: 'armv7emsp' })
    expect(unpackMpy(6 | (3 << 8))).toEqual({ version: 6, sub: 3, arch: 'none' })
  })

  it('reads the compiled header', () => {
    expect(headerFormat(new Uint8Array([0x4d, 6, 3, 31]))).toEqual({ version: 6, sub: 3 })
    expect(headerFormat(new Uint8Array([0x00, 6, 3, 31]))).toBeNull()
  })

  it('matches on the major version, and on the sub-version for native code', () => {
    expect(formatMatches(pico2, { version: 6, sub: 3 }).ok).toBe(true)
    expect(formatMatches(pico2, { version: 6, sub: 2 }).ok).toBe(true)
    expect(formatMatches(pico2, { version: 6, sub: 2 }, true).ok).toBe(false)
    const old = formatMatches(5 | (2 << 8), { version: 6, sub: 3 })
    expect(old.ok).toBe(false)
    expect(old.note).toMatch(/loads \.mpy v5 and Snakie makes v6/)
    expect(formatMatches(undefined, { version: 6, sub: 3 }).ok).toBe(true)
  })

  it('picks -march from the board, never an arbitrary flag', () => {
    expect(marchForBoard({ mpy: pico2 })).toBe('armv7emsp')
    expect(marchForBoard({ machine: 'Raspberry Pi Pico W with RP2040' })).toBe('armv6m')
    expect(marchForBoard({ machine: 'Generic ESP32 module with ESP32' })).toBe('xtensawin')
    expect(marchForBoard({ machine: 'ESP32C3 module with ESP32C3' })).toBe('rv32imc')
    expect(marchForBoard({})).toBeNull()
    expect(marchArgs('armv6m')).toEqual(['-march=armv6m'])
    expect(marchArgs('armv6m -o /etc/x')).toEqual([])
  })

  it('spots native code', () => {
    expect(usesNativeCode('@micropython.viper\ndef f(): pass')).toBe(true)
    expect(usesNativeCode('import micropython\ndef f(): pass')).toBe(false)
  })
})

describe('contentsPlan', () => {
  it("puts a project's files at the top of the board, not in a folder", async () => {
    const { contentsPlan } = await import('../src/shared/compiled-send')
    const plan = {
      root: '/proj',
      dirs: ['/proj', '/proj/lib'],
      files: [
        { local: '/p/proj/main.py', device: '/proj/main.py', label: 'main.py', size: 1 },
        { local: '/p/proj/lib/a.py', device: '/proj/lib/a.py', label: 'lib/a.py', size: 1 }
      ]
    }
    const out = contentsPlan(plan as never, '/')
    expect(out.dirs).toEqual(['/lib'])
    expect(out.files.map((f) => f.device)).toEqual(['/main.py', '/lib/a.py'])
  })
})
