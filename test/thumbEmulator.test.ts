import { describe, expect, it } from 'vitest'
import { findAsmThumbFunctions } from '../src/shared/asm-thumb'
import { readThumbProgram } from '../src/shared/thumb/program'
import { initialState, runToEnd, step, type ThumbArg } from '../src/shared/thumb/emulator'
import { explainStep, ghostFor } from '../src/shared/thumb/explain'
import { findCall, guessArg } from '../src/shared/thumb/call'

const CHECKSUM = `import micropython

frame = bytearray(b"Snakie!" * 27)


@micropython.asm_thumb
def checksum_asm(r0, r1):
    # Add up r1 bytes starting at r0. Result in r0.
    mov(r2, 0)
    label(loop)
    ldrb(r3, [r0, 0])
    add(r2, r2, r3)
    add(r0, 1)
    sub(r1, 1)
    bne(loop)
    mov(r0, r2)


print(checksum_asm(frame, len(frame)))
`

function prog(src: string, chip: 'armv6m' | 'armv7m' = 'armv7m') {
  return readThumbProgram(src, findAsmThumbFunctions(src)[0], chip)
}
function call(src: string) {
  const p = prog(src)
  const skip = (l: number): boolean => l >= p.defLine - 1 && l <= p.bodyEnd
  const c = findCall(src, p.name, skip)!
  return c.args.map((a) => guessArg(src, c.line, a, skip).value as ThumbArg)
}

describe('thumb emulator', () => {
  it('runs the checksum example like a Pico 2', () => {
    const p = prog(CHECKSUM)
    expect(p.error).toBeUndefined()
    expect(p.instrs).toHaveLength(7)
    const args = call(CHECKSUM)
    expect(args[1]).toBe(189)
    const r = runToEnd(p, 'm33', args)
    const want = Array.from(new TextEncoder().encode('Snakie!'.repeat(27))).reduce((a, b) => a + b, 0)
    expect(r.value).toBe(want)
    // 7 cycles a loop on the M33: ldrb 2, add 1, add 1, sub 1, bne 2.
    expect(r.state.cycle).toBe(1 + 189 * 7 - 1 + 1)
  })

  it('counts M0+ cycles too', () => {
    const p = prog(CHECKSUM, 'armv6m')
    const r = runToEnd(p, 'm0plus', call(CHECKSUM))
    expect(r.state.fault).toBeUndefined()
    expect(r.state.cycle).toBeGreaterThan(0)
  })

  it('explains each step with the real values', () => {
    const p = prog(CHECKSUM)
    let s = initialState(call(CHECKSUM))
    const said: string[] = []
    for (let i = 0; i < 4; i++) {
      const before = s
      const r = step(p, 'm33', s)
      s = r.state
      said.push(explainStep(p, r.event!, before, s))
    }
    expect(said[0]).toBe('Puts 0 in r2. Takes 1 cycle.')
    expect(said[1]).toMatch(/Reads byte 0 of frame \('S', 83\)/)
    expect(said[2]).toBe('Adds r3 (83) to r2 (0): r2 is now 83. Takes 1 cycle.')
    expect(ghostFor(p, s)).toMatch(/r1 = 189/)
  })

  it('stops on an unaligned word read on the Pico, offering ldrb', () => {
    const src = CHECKSUM.replace('ldrb(r3, [r0, 0])', 'ldr(r3, [r0, 0])')
    const p = prog(src, 'armv6m')
    const r = runToEnd(p, 'm0plus', call(src))
    expect(r.state.fault?.line).toBe(11)
    expect(r.state.fault?.fix?.op).toBe('ldrb')
  })

  it('stops when a loop reads past the end of a buffer', () => {
    const src = CHECKSUM.replace('len(frame)', 'len(frame) + 1')
    const r = runToEnd(prog(src), 'm33', call(src))
    expect(r.state.fault?.message).toMatch(/past the end of frame/)
  })

  it('stops a loop that never ends', () => {
    const src = `@micropython.asm_thumb
def spin(r0):
    label(top)
    b(top)

spin(1)
`
    const r = runToEnd(prog(src), 'm33', [1], 10000)
    expect(r.state.fault?.message).toMatch(/never ends/)
  })

  it('writes to bytearrays, bl/bx and push/pop', () => {
    const src = `buf = bytearray(4)

@micropython.asm_thumb
def fill(r0, r1):
    push({r4, lr})
    bl(store)
    pop({r4, pc})
    label(store)
    strb(r1, [r0, 2])
    mov(r0, 7)
    bx(lr)

fill(buf, 65)
`
    const p = prog(src)
    expect(p.error).toBeUndefined()
    const r = runToEnd(p, 'm33', call(src))
    expect(r.state.fault).toBeUndefined()
    expect(r.value).toBe(7)
    expect(Array.from(r.state.regions[0].bytes)).toEqual([0, 0, 65, 0])
  })

  it('refuses Thumb-2 on the Pico', () => {
    const src = `@micropython.asm_thumb
def f(r0):
    movw(r0, 1000)
`
    expect(prog(src, 'armv6m').error?.line).toBe(3)
    const p = prog(src, 'armv7m')
    expect(runToEnd(p, 'm33', [0]).value).toBe(1000)
  })

  it('works out array and int arguments', () => {
    const src = `from array import array
N = 3
a = array('i', [1, -2, 3])

@micropython.asm_thumb
def f(r0, r1):
    ldr(r2, [r0, 4])
    mov(r0, r2)

f(a, N * 2)
`
    const args = call(src)
    expect(args[1]).toBe(6)
    expect(runToEnd(prog(src), 'm33', args).value).toBe(-2)
  })
})

describe('asm_thumb on the virtual board', () => {
  it('runs a bridged program in the real WebAssembly MicroPython', async () => {
    const { loadMicroPython } = await import('@micropython/micropython-webassembly-pyscript/micropython.mjs')
    const { bridgeAsmThumb, installThumbGlobal, THUMB_PY } = await import('../src/shared/thumb/bridge')
    let out = ''
    const mp = await loadMicroPython({ stdout: (l: Uint8Array | string) => (out += typeof l === 'string' ? l + '\n' : new TextDecoder().decode(l)), linebuffer: true })
    installThumbGlobal()
    mp.runPython(THUMB_PY)
    const src = CHECKSUM.replace('import micropython', 'import micropython\nbuf = bytearray(3)') +
      `
@micropython.asm_thumb
def put(r0, r1):
    strb(r1, [r0, 1])

put(buf, 66)
print(buf)
`
    const bridged = bridgeAsmThumb(src)
    expect(bridged.split('\n')).toHaveLength(src.split('\n').length)
    mp.runPython(bridged)
    expect(out).toContain('17172')
    expect(out).toContain("bytearray(b'\\x00B\\x00')")
    expect(out).toMatch(/Arm emulator/)
    let err = ''
    try {
      mp.runPython(bridgeAsmThumb(CHECKSUM.replace('len(frame)', 'len(frame) + 1')))
    } catch (e) {
      err = String(e)
    }
    expect(err).toMatch(/checksum_asm\(\) on line 11: Reads a byte just past the end/)
  })
})

describe('the assembler examples', () => {
  const files = import.meta.glob('../src/renderer/src/examples/asm_*.py', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const want: Record<string, unknown> = { asm_add: 42, asm_count_bits: 5, asm_checksum: 17172 }
  it('ships four, and each runs to the end on both chips with the call in its file', () => {
    expect(Object.keys(files)).toHaveLength(4)
    for (const [path, src] of Object.entries(files)) {
      const id = path.replace(/^.*\//, '').replace(/\.py$/, '')
      for (const [chip, core] of [['armv6m', 'm0plus'], ['armv7m', 'm33']] as const) {
        const p = prog(src, chip)
        expect(p.error, `${id} ${chip}`).toBeUndefined()
        const r = runToEnd(p, core, call(src))
        expect(r.state.fault, `${id} ${chip}`).toBeUndefined()
        if (id in want) expect(r.value, id).toBe(want[id])
        if (id === 'asm_reverse') expect(new TextDecoder().decode(r.state.regions[0].bytes)).toBe('eikanS')
      }
    }
  })
})
