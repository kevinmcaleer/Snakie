import { describe, expect, it } from 'vitest'
import {
  PIO_COMMANDS,
  PIO_COMMAND_GROUPS,
  filterPioCommands,
  findPioCommand,
  pioCommandUses,
  planPioInsert
} from '../src/shared/pio/commands'

const SRC = `import rp2
from machine import Pin

@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    wrap_target()
    set(pins, 1) [31]   # on
    set(pins, 0) [31]
    wrap()

sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(25))
`
const c = (k: string) => findPioCommand(k)!

describe('PIO commands helper', () => {
  it('lists all 16 commands once, in groups', () => {
    expect(PIO_COMMANDS).toHaveLength(16)
    expect(new Set(PIO_COMMANDS.map((x) => x.key)).size).toBe(16)
    expect(PIO_COMMAND_GROUPS.map((g) => g.title)).toEqual([
      'Move data',
      'Go somewhere',
      'Wait and signal',
      'On any instruction',
      'Raw'
    ])
    for (const x of PIO_COMMANDS) expect(x.doc.summary.length).toBeGreaterThan(10)
  })

  it('searches names and sentences', () => {
    expect(filterPioCommands('pu').map((x) => x.key)).toEqual(
      expect.arrayContaining(['pull', 'push'])
    )
    expect(filterPioCommands('IRQ flag').map((x) => x.key)).toContain('irq')
    expect(filterPioCommands('zzz')).toEqual([])
  })

  it('counts what the program already uses', () => {
    expect(pioCommandUses(SRC, 'blink')).toEqual({
      set: 2,
      wrap_target: 1,
      wrap: 1,
      '[n] delay': 2
    })
    expect(pioCommandUses(SRC, 'nope')).toEqual({})
  })

  it('inserts after the caret inside the program, with its indent', () => {
    expect(planPioInsert(SRC, 7, 'blink', c('pull'))).toEqual({
      kind: 'line',
      after: 7,
      text: '    pull()',
      label: 'Insert at line 8'
    })
  })

  it('goes at the end of the shown program when the caret is elsewhere', () => {
    const p = planPioInsert(SRC, 11, 'blink', c('nop'))
    expect(p).toMatchObject({ kind: 'line', after: 9, label: 'Insert at line 10' })
  })

  it('points jmp at a label that exists', () => {
    const src = SRC.replace('    wrap_target()\n', '    wrap_target()\n    label("top")\n')
    expect(planPioInsert(src, 8, 'blink', c('jmp'))).toMatchObject({
      text: '    jmp(x_dec, "top")'
    })
  })

  it('adds .side() before a comment, and explains a delay that is already there', () => {
    expect(planPioInsert(SRC, 7, 'blink', c('.side()'))).toEqual({
      kind: 'append',
      line: 7,
      column: 22,
      text: ' .side(1)',
      label: 'Add to line 7'
    })
    expect(planPioInsert(SRC, 7, 'blink', c('[n] delay'))).toMatchObject({
      kind: 'explain',
      line: 7
    })
  })

  it('starts a program, with import rp2, when the file has none', () => {
    const p = planPioInsert('print("hi")\n', 1, null, c('set'))
    expect(p).toMatchObject({ kind: 'new', addImport: true, label: 'Start a PIO program with it' })
    expect(p.kind === 'new' && p.text).toBe('@rp2.asm_pio()\ndef my_pio():\n    set(pins, 1)')
  })
})
