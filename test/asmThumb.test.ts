import { describe, it, expect } from 'vitest'
import {
  asmHoverAt,
  asmTokens,
  checkAsmThumb,
  evalInt,
  findAsmThumbFunctions,
  thumbChipFor
} from '../src/shared/asm-thumb'

const fn = (body: string, params = 'r0, r1'): string =>
  `import micropython\n\n@micropython.asm_thumb\ndef f(${params}):\n${body
    .split('\n')
    .map((l) => `    ${l}`)
    .join('\n')}\n\nprint(f(1, 2))\n`

const messages = (src: string, chip?: 'armv6m' | 'armv7m' | 'unknown'): string[] =>
  checkAsmThumb(src, { chip }).map((d) => `${d.severity} L${d.line}: ${d.message}`)

describe('findAsmThumbFunctions', () => {
  it('finds the body by indentation and stops at the next top-level line', () => {
    const [f] = findAsmThumbFunctions(fn('mov(r2, 1)\n\nadd(r0, r0, r2)'))
    expect(f).toMatchObject({ name: 'f', defLine: 4, bodyStart: 5, bodyEnd: 7, params: ['r0', 'r1'] })
  })

  it('ignores ordinary and native functions', () => {
    expect(findAsmThumbFunctions('@micropython.native\ndef g(x):\n    return x\n')).toEqual([])
  })
})

describe('checkAsmThumb', () => {
  it('accepts a correct function', () => {
    const src = fn(
      [
        'mov(r2, 0)',
        'label(loop)',
        'ldrb(r3, [r0, 0])',
        'add(r2, r2, r3)',
        'add(r0, 1)',
        'sub(r1, 1)',
        'cmp(r1, 0)',
        'bne(loop)',
        'mov(r0, r2)  # result'
      ].join('\n')
    )
    expect(messages(src, 'armv6m')).toEqual([])
  })

  it('catches the mistakes the board would refuse, in plain words', () => {
    const src = fn(['mov(r8, 1)', 'mov(r0, 300)', 'ldr(r1, [r0, 6])', 'ldrb(r1, [r9, 0])', 'b(nowhere)'].join('\n'))
    const got = messages(src, 'armv6m')
    expect(got).toHaveLength(5)
    expect(got[0]).toMatch(/L5: mov\(\) can only use the low registers r0 to r7/)
    expect(got[1]).toMatch(/L6: mov\(\) only takes 0 to 255/)
    expect(got[2]).toMatch(/L7: 6 doesn't fit: ldr\(\) takes an offset of 0 to 124 in steps of 4/)
    expect(got[3]).toMatch(/L8: ldrb\(\) can only use the low registers/)
    expect(got[4]).toMatch(/L9: There's no label\(nowhere\)/)
  })

  it('turns add with two registers into the three-register form', () => {
    const [d] = checkAsmThumb(fn('add(r0, r1)'))
    expect(d.message).toMatch(/Name the result too: add\(r0, r0, r1\)/)
    expect(d.fix).toMatchObject({ text: 'add(r0, r0, r1)', line: 5, startCol: 5, endCol: 16 })
  })

  it('checks immediates the way MicroPython masks them', () => {
    expect(messages(fn('add(r0, r1, 8)'))[0]).toMatch(/0 to 7 with three arguments/)
    expect(messages(fn('lsl(r0, r1, 32)'))[0]).toMatch(/0 to 31/)
    expect(messages(fn('ldrh(r0, [r1, 3])'))[0]).toMatch(/0 to 62, even/)
    expect(messages(fn('mov(r0, -1)'))[0]).toMatch(/0 to 255/)
    expect(messages(fn('mov(r0, 1 << 4)'))).toEqual([])
    expect(messages(fn('mov(r0, LIMIT)'))).toEqual([]) // a const() name: can't know
  })

  it('knows Thumb-2 needs a Pico 2 and says so per chip', () => {
    const src = fn('movw(r0, 1000)\nsdiv(r0, r0, r1)')
    expect(messages(src, 'armv7m')).toEqual([])
    expect(messages(src, 'armv6m')[0]).toMatch(/^error L5: movw\(\) is a Thumb-2 instruction: a Pico 2/)
    expect(messages(src, 'unknown')[0]).toMatch(/^info L5: movw\(\) is a Thumb-2 instruction, so it only works on/)
    expect(messages(fn('push({r4, r8})'), 'armv6m')[0]).toMatch(/push\(\) is a Thumb-2 instruction/)
    expect(messages(fn('push({r4, lr})\npop({r4, pc})'), 'armv6m')).toEqual([])
    expect(messages(fn('vadd(s0, s1, s2)'), 'armv6m')[0]).toMatch(/Float instructions need a chip/)
  })

  it('offers movwt for a big mov on a Pico 2', () => {
    const [d] = checkAsmThumb(fn('mov(r0, 70000)'), { chip: 'armv7m' })
    expect(d.fix).toMatchObject({ text: 'movwt' })
  })

  it('suggests the instruction you probably meant', () => {
    const [d] = checkAsmThumb(fn('movv(r0, 1)'))
    expect(d.message).toMatch(/Did you mean mov\(\)\?/)
    expect(fn('and(r0, r1)')).toBeTruthy()
  })

  it('flags Python, docstrings and wrong argument names', () => {
    const src = fn('"""Adds."""\nx = 1\nreturn r0', 'a, b')
    const got = messages(src)
    expect(got[0]).toMatch(/L4: The arguments of an asm_thumb function must be named r0, r1/)
    expect(got[1]).toMatch(/L5: .*docstring/)
    expect(got[2]).toMatch(/L6: Only assembler instructions go in here/)
    expect(got[3]).toMatch(/L7: Only assembler instructions/)
    const fix = checkAsmThumb(src)[0].fix!
    expect(fix.text).toBe('r0, r1')
    expect(messages(fn('nop()', 'r0, r1, r2, r3, r4'))[0]).toMatch(/at most four arguments/)
  })

  it('flags a label used twice', () => {
    expect(messages(fn('label(a)\nlabel(a)\nb(a)'))[0]).toMatch(/already used on line 5/)
  })
})

describe('asmTokens and asmHoverAt', () => {
  const src = fn('label(top)\nldr(r2, [r0, 4])\nbne(top)')

  it('colours instruction names, registers and labels', () => {
    const kinds = asmTokens(src).map((t) => `${t.kind}@${t.line}:${t.startCol}`)
    expect(kinds).toEqual(['op@5:5', 'label@5:11', 'op@6:5', 'reg@6:9', 'reg@6:14', 'op@7:5', 'label@7:9'])
  })

  it('explains instructions and registers, and nothing outside asm', () => {
    expect(asmHoverAt(src, 6, 6)?.markdown).toMatch(/\*\*ldr\*\* \(Thumb assembler\)[\s\S]*0-124, steps of 4/)
    expect(asmHoverAt(src, 6, 15)?.markdown).toMatch(/\*\*r0\*\*: argument 1 of f\(\) arrives here/)
    expect(asmHoverAt(src, 6, 10)?.markdown).toMatch(/\*\*r2\*\*: a free scratch register/)
    expect(asmHoverAt(src, 1, 3)).toBeNull()
  })
})

describe('helpers', () => {
  it('evaluates the constant expressions MicroPython folds', () => {
    expect(evalInt('0x1F')).toBe(31)
    expect(evalInt('1 << 4 | 1')).toBe(17)
    expect(evalInt('-(2 + 3)')).toBe(-5)
    expect(evalInt('X + 1')).toBeNull()
  })

  it('picks the chip from the probe, then the board id', () => {
    expect(thumbChipFor('Raspberry Pi Pico with RP2040')).toBe('armv6m')
    expect(thumbChipFor('Raspberry Pi Pico 2 W with RP2350')).toBe('armv7m')
    expect(thumbChipFor(undefined, 'pico2_w')).toBe('armv7m')
    expect(thumbChipFor(undefined, 'pico_w')).toBe('armv6m')
    expect(thumbChipFor(undefined, 'esp32-devkit')).toBe('unknown')
  })
})
