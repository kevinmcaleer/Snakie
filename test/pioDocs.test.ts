import { describe, expect, it } from 'vitest'
import {
  PIO_INSTRUCTIONS,
  asmPioRegionAt,
  callAt,
  pioCompletionsAt,
  pioHoverAt,
  pioSignatureAt
} from '../src/shared/pio/docs'

const SRC = `import rp2
from machine import Pin

@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW, sideset_init=rp2.PIO.OUT_LOW,
             out_shiftdir=rp2.PIO.SHIFT_RIGHT)
def blink():
    wrap_target()
    set(pins, 1) [3]
    label("loop")
    jmp(x_dec, "loop")
    nop() .side(1)
    wrap()

x = set()
`
const lineOf = (needle: string): number => SRC.split('\n').findIndex((l) => l.includes(needle)) + 1
const colOf = (needle: string, word: string): number => SRC.split('\n')[lineOf(needle) - 1].indexOf(word) + 2

describe('PIO help in the editor', () => {
  it('knows every MicroPython PIO name', () => {
    expect(Object.keys(PIO_INSTRUCTIONS).sort()).toEqual(
      ['in_', 'irq', 'jmp', 'label', 'mov', 'nop', 'out', 'pull', 'push', 'set', 'wait', 'word', 'wrap', 'wrap_target'].sort()
    )
  })

  it('finds the asm_pio function, decorator included, and nothing outside', () => {
    const r = asmPioRegionAt(SRC, lineOf('wrap_target'))!
    expect(r.decoratorLine).toBe(lineOf('@rp2.asm_pio'))
    expect(r.defLine).toBe(lineOf('def blink'))
    expect(asmPioRegionAt(SRC, lineOf('x = set()'))).toBeNull()
    expect(asmPioRegionAt(SRC, 1)).toBeNull()
  })

  it('explains wrap_target, set (with its encoding), operands, side and delays', () => {
    const wt = pioHoverAt(SRC, lineOf('wrap_target'), colOf('wrap_target', 'wrap_target'))!
    expect(wt.markdown).toContain('loops back')
    const set = pioHoverAt(SRC, lineOf('set(pins'), colOf('set(pins', 'set'))!
    expect(set.markdown).toContain('set(dest, data)')
    expect(set.markdown).toContain('instruction 0 of 3')
    expect(set.markdown).toMatch(/`0x[0-9a-f]{4}` \(`set\(pins, 1\)/)
    expect(pioHoverAt(SRC, lineOf('set(pins'), colOf('set(pins', 'pins'))!.markdown).toContain('set pins')
    expect(pioHoverAt(SRC, lineOf('set(pins'), colOf('set(pins', '[3]'))!.markdown).toContain('Delay')
    expect(pioHoverAt(SRC, lineOf('.side(1)'), colOf('.side(1)', 'side'))!.markdown).toContain('side-set')
    expect(pioHoverAt(SRC, lineOf('x_dec'), colOf('x_dec', 'x_dec'))!.markdown).toContain('goes down by 1')
    expect(pioHoverAt(SRC, lineOf('out_shiftdir'), colOf('out_shiftdir', 'out_shiftdir'))!.markdown).toContain('SHIFT_RIGHT')
  })

  it('leaves Python outside alone, and label names', () => {
    expect(pioHoverAt(SRC, lineOf('x = set()'), colOf('x = set()', 'set'))).toBeNull()
    expect(pioHoverAt(SRC, lineOf('label("loop")'), colOf('label("loop")', 'loop'))).toBeNull()
  })

  it('suggests instructions, operands for the argument, and labels in jmp', () => {
    const src = SRC.replace('    wrap()\n', '    wrap()\n    \n')
    const blank = lineOf('wrap()') + 1
    const ins = pioCompletionsAt(src, blank, 5)!.map((s) => s.label)
    expect(ins).toContain('wrap_target')
    expect(ins).toContain('pull')
    const a = 'def f():\n'
    const withLine = (l: string) => `@rp2.asm_pio()\n${a}    label("top")\n    ${l}\n`
    const ops = (l: string) => pioCompletionsAt(withLine(l), 4, 5 + l.length)!.map((s) => s.label)
    expect(ops('jmp(')).toContain('x_dec')
    expect(ops('set(')).toEqual(['pins', 'x', 'y', 'pindirs'])
    expect(ops('mov(x, ')).toContain('invert')
    expect(ops('jmp(x_dec, "')).toEqual(['top'])
    expect(ops('nop() .')).toEqual(['side', 'delay'])
    expect(pioCompletionsAt(SRC, lineOf('x = set()'), 5)).toBeNull()
  })

  it('gives parameter hints with the right overload and argument', () => {
    const line = lineOf('jmp(x_dec')
    const h = pioSignatureAt(SRC, line, colOf('jmp(x_dec', 'x_dec') + 7)!
    expect(h.signatures[h.activeSignature].label).toBe('jmp(cond, label)')
    expect(h.activeParameter).toBe(1)
    expect(callAt('    set(pins, ')).toEqual({ name: 'set', index: 1 })
    expect(callAt('    set(pins, 1) [3')).toBeNull()
  })
})
