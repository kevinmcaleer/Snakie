/**
 * HELP FOR THE PIO ASSEMBLER IN THE EDITOR (epic #1480).
 * =============================================================================
 *
 * `wrap_target()`, `set()`, `pull()` and friends only exist inside a function
 * decorated with `@rp2.asm_pio`: the decorator injects them for that one
 * function, so the MicroPython stubs (and so hover, completion and signature
 * help) know nothing about them. This module is the missing reference: one
 * entry per instruction and operand, in the same plain words as the
 * workbench, plus where-am-I helpers the Monaco providers use.
 *
 * Pure: no Monaco, so it is unit-tested directly.
 */
import { readPioFile, type PioFile } from './assemble'
import { disassemble } from './explain'

export interface PioDoc {
  /** How you write it, e.g. `set(dest, data)`. Several for overloads. */
  signatures: { label: string; params: { name: string; doc: string }[] }[]
  /** One plain sentence: what it does. */
  summary: string
  /** A little more: rules, cycles, gotchas. Markdown. */
  details?: string
  /** A line you could write. */
  example?: string
  /** For completion: snippet text (Monaco snippet syntax). */
  snippet?: string
}

const p = (name: string, doc: string) => ({ name, doc })

/** The instructions and directives, by the name you type. */
export const PIO_INSTRUCTIONS: Readonly<Record<string, PioDoc>> = {
  wrap_target: {
    signatures: [{ label: 'wrap_target()', params: [] }],
    summary: 'Marks where the program loops back to after `wrap()`.',
    details:
      'Not an instruction: it takes no clock cycles and no space in the 32-instruction memory. Without it the loop starts at the first instruction.',
    example: 'wrap_target()',
    snippet: 'wrap_target()'
  },
  wrap: {
    signatures: [{ label: 'wrap()', params: [] }],
    summary: 'Marks the end of the loop: after the instruction above it, the program goes back to `wrap_target()`.',
    details:
      'The jump back is free: no clock cycle and no instruction. Without it the program wraps after its last instruction, so it always loops.',
    example: 'wrap()',
    snippet: 'wrap()'
  },
  label: {
    signatures: [{ label: 'label(name)', params: [p('name', 'A name for this spot, in quotes, for `jmp` to go to.')] }],
    summary: 'Names this spot in the program so `jmp` can go to it.',
    details: 'Not an instruction: it takes no clock cycles and no space.',
    example: 'label("bitloop")',
    snippet: 'label("${1:loop}")'
  },
  jmp: {
    signatures: [
      { label: 'jmp(label)', params: [p('label', 'Where to go: a `label("…")` name in quotes.')] },
      {
        label: 'jmp(cond, label)',
        params: [
          p(
            'cond',
            'When to jump: `not_x` (X is 0), `x_dec` (X is not 0, then X goes down by 1), `not_y`, `y_dec`, `x_not_y` (X ≠ Y), `pin` (the jmp pin is high), `not_osre` (the OSR still has bits).'
          ),
          p('label', 'Where to go: a `label("…")` name in quotes.')
        ]
      }
    ],
    summary: 'Goes to a label, always or only when a condition is true.',
    details:
      'Takes 1 clock cycle. `x_dec` and `y_dec` check the value first, then count down whether or not they jump: the usual way to loop a set number of times. The jmp pin is set with `StateMachine(..., jmp_pin=Pin(n))`.',
    example: 'jmp(x_dec, "bitloop")',
    snippet: 'jmp(${1|x_dec,not_x,y_dec,not_y,x_not_y,pin,not_osre|}, "${2:loop}")'
  },
  wait: {
    signatures: [
      {
        label: 'wait(polarity, src, index)',
        params: [
          p('polarity', '1 waits for high (or the flag set), 0 waits for low.'),
          p(
            'src',
            '`gpio` (a GPIO number), `pin` (counted from the in pins, `in_base`) or `irq` (an IRQ flag; waiting for 1 also clears it).'
          ),
          p('index', 'Which GPIO, pin or IRQ flag. For an IRQ, `rel(n)` means a flag numbered for this state machine.')
        ]
      }
    ],
    summary: 'Stops here until a pin or an IRQ flag has the value you asked for.',
    details:
      'The state machine stalls, doing nothing, until the condition is true. Use `pin` rather than `gpio` so the same program works on other pins.',
    example: 'wait(0, pin, 0)',
    snippet: 'wait(${1|0,1|}, ${2|pin,gpio,irq|}, ${3:0})'
  },
  in_: {
    signatures: [
      {
        label: 'in_(src, bit_count)',
        params: [
          p('src', 'Where the bits come from: `pins`, `x`, `y`, `null` (zeros), `isr` or `osr`.'),
          p('bit_count', 'How many bits to shift in, 1 to 32.')
        ]
      }
    ],
    summary: 'Shifts bits into the input shift register (ISR), ready to send to your program.',
    details:
      'Written `in_` because `in` is a Python keyword. `pins` reads from the in pins (`in_base`). With `autopush=True`, a full ISR goes to the RX FIFO by itself; otherwise use `push()`. The shift direction is `in_shiftdir` on the decorator.',
    example: 'in_(pins, 1)',
    snippet: 'in_(${1|pins,x,y,null,isr,osr|}, ${2:1})'
  },
  out: {
    signatures: [
      {
        label: 'out(dest, bit_count)',
        params: [
          p(
            'dest',
            'Where the bits go: `pins`, `x`, `y`, `null` (thrown away), `pindirs`, `pc` (a jump), `isr` or `exec` (run them as an instruction).'
          ),
          p('bit_count', 'How many bits to shift out, 1 to 32.')
        ]
      }
    ],
    summary: 'Shifts bits out of the output shift register (OSR), the data your program sent with `sm.put()`.',
    details:
      '`pins` drives the out pins (`out_base`). With `autopull=True`, an empty OSR refills from the TX FIFO by itself; otherwise use `pull()`. The shift direction is `out_shiftdir` on the decorator.',
    example: 'out(pins, 1)',
    snippet: 'out(${1|pins,x,y,null,pindirs,pc,isr,exec|}, ${2:1})'
  },
  push: {
    signatures: [
      { label: 'push()', params: [] },
      { label: 'push(block)', params: [p('block', '`block` (the default) waits while the RX FIFO is full; `noblock` carries on and the value is lost.')] },
      {
        label: 'push(iffull, block)',
        params: [
          p('iffull', 'Only push when the ISR has reached `push_thresh` bits.'),
          p('block', '`block` (the default) or `noblock`.')
        ]
      }
    ],
    summary: 'Sends the ISR to your program through the RX FIFO, where `sm.get()` reads it, and clears the ISR.',
    details: 'Waits while the RX FIFO is full, unless you write `noblock`.',
    example: 'push()',
    snippet: 'push(${1|block,noblock,iffull|})'
  },
  pull: {
    signatures: [
      { label: 'pull()', params: [] },
      {
        label: 'pull(block)',
        params: [p('block', '`block` (the default) waits for data; `noblock` copies X into the OSR when the FIFO is empty.')]
      },
      {
        label: 'pull(ifempty, block)',
        params: [
          p('ifempty', 'Only pull when the OSR has used `pull_thresh` bits.'),
          p('block', '`block` (the default) or `noblock`.')
        ]
      }
    ],
    summary: 'Takes the next value your program sent with `sm.put()` from the TX FIFO into the OSR.',
    details:
      'Waits for data unless you write `noblock`, which copies X instead when there is none: a handy way to repeat the last value.',
    example: 'pull()',
    snippet: 'pull(${1|block,noblock,ifempty|})'
  },
  mov: {
    signatures: [
      {
        label: 'mov(dest, src)',
        params: [
          p('dest', 'Where to copy to: `pins`, `x`, `y`, `exec`, `pc`, `isr` or `osr`.'),
          p(
            'src',
            'What to copy: `pins`, `x`, `y`, `null` (0), `status`, `isr` or `osr`. Wrap it in `invert(…)` to flip every bit, or `reverse(…)` to reverse the bit order.'
          )
        ]
      }
    ],
    summary: 'Copies a value from one place to another, optionally flipped or reversed.',
    details: 'Takes 1 clock cycle. `mov(isr, …)` and `mov(osr, …)` also reset that register’s shift count.',
    example: 'mov(x, invert(y))',
    snippet: 'mov(${1|x,y,pins,isr,osr,pc,exec|}, ${2|x,y,pins,null,status,isr,osr|})'
  },
  irq: {
    signatures: [
      { label: 'irq(index)', params: [p('index', 'Which IRQ flag, 0 to 7. `rel(n)` numbers it for this state machine.')] },
      {
        label: 'irq(mode, index)',
        params: [
          p('mode', '`block` sets the flag and waits until something clears it; `clear` clears it.'),
          p('index', 'Which IRQ flag, 0 to 7. `rel(n)` numbers it for this state machine.')
        ]
      }
    ],
    summary: 'Sets or clears an IRQ flag: to tell your program something happened, or to sync with another state machine.',
    details:
      'Flags 0 to 3 can call a Python handler set with `sm.irq(handler)`. Another state machine can `wait(1, irq, n)` for it.',
    example: 'irq(rel(0))',
    snippet: 'irq(${1:0})'
  },
  set: {
    signatures: [
      {
        label: 'set(dest, data)',
        params: [
          p('dest', 'What to set: `pins`, `x`, `y` or `pindirs`.'),
          p('data', 'A number from 0 to 31. For pins, each bit is one set pin (up to 5).')
        ]
      }
    ],
    summary: 'Puts a small number (0 to 31) straight into pins, X, Y or the pin directions.',
    details: '`pins` drives the set pins (`set_base`), which `set_init` on the decorator declares. Takes 1 clock cycle.',
    example: 'set(pins, 1)',
    snippet: 'set(${1|pins,x,y,pindirs|}, ${2:1})'
  },
  nop: {
    signatures: [{ label: 'nop()', params: [] }],
    summary: 'Does nothing for one clock cycle.',
    details: 'Really `mov(y, y)`. Handy with `.side()` or a delay `[n]` to hold pins for a while.',
    example: 'nop() [31]',
    snippet: 'nop()'
  },
  word: {
    signatures: [
      {
        label: 'word(instr, label=None)',
        params: [
          p('instr', 'A raw 16-bit instruction.'),
          p('label', 'Optional: a label whose address is added to it.')
        ]
      }
    ],
    summary: 'Puts a raw 16-bit instruction into the program, for anything the other names can’t say.',
    example: 'word(0xa042)',
    snippet: 'word(${1:0x0000})'
  }
}

/** Methods chained onto an instruction. */
export const PIO_MODIFIERS: Readonly<Record<string, PioDoc>> = {
  side: {
    signatures: [{ label: '.side(value)', params: [p('value', 'The level for each side-set pin, as bits: 0 or 1 for one pin.')] }],
    summary: 'Sets the side-set pins while this instruction runs, at no extra cost.',
    details:
      'Declare them with `sideset_init` on the decorator and `sideset_base` on the `StateMachine`. Each side-set pin takes a bit from the delay, so the longest delay gets shorter.',
    example: 'nop() .side(1)'
  },
  delay: {
    signatures: [{ label: '.delay(cycles)', params: [p('cycles', 'Extra clock cycles to wait after the instruction.')] }],
    summary: 'Waits extra clock cycles after the instruction. The same as writing `[n]` after it.',
    details: 'Up to 31 cycles, fewer when side-set pins are used.',
    example: 'set(pins, 1) .delay(31)'
  }
}

/** Operands and conditions, by name. */
export const PIO_OPERANDS: Readonly<Record<string, string>> = {
  pins: 'The pins this instruction is for: out pins for `out`, set pins for `set`, in pins for `in_` and `wait(…, pin, …)`, as given on the `StateMachine`.',
  pindirs: 'The direction of the pins: 1 makes a pin an output, 0 an input.',
  x: 'Scratch register X: a 32-bit value the program can use as it likes, often a loop counter.',
  y: 'Scratch register Y: a second 32-bit scratch value.',
  null: 'Zeros as a source; as a destination, the bits are thrown away.',
  isr: 'The input shift register: bits collected with `in_` before `push()` sends them to your program.',
  osr: 'The output shift register: data from `pull()`, shifted out with `out`.',
  pc: 'The program counter. Writing to it is a jump.',
  exec: 'Runs the value as an instruction on the next cycle.',
  status: 'All ones or all zeros depending on the FIFO level (set with `mov_status` on the StateMachine).',
  gpio: 'Wait on a GPIO by its number on the board.',
  pin: 'For `wait`: a pin counted from the in pins. For `jmp`: the jmp pin (`jmp_pin=` on the StateMachine).',
  irq: 'An IRQ flag, 0 to 7.',
  block: 'Wait when the FIFO is full (push) or empty (pull). The default.',
  noblock: 'Don’t wait: a `push` is dropped when the RX FIFO is full; a `pull` copies X when the TX FIFO is empty.',
  iffull: 'Only push when the ISR has reached `push_thresh` bits.',
  ifempty: 'Only pull when the OSR has shifted out `pull_thresh` bits.',
  clear: 'Clear the IRQ flag rather than set it.',
  not_x: 'Jump when X is 0.',
  x_dec: 'Jump when X is not 0. X goes down by 1 either way.',
  not_y: 'Jump when Y is 0.',
  y_dec: 'Jump when Y is not 0. Y goes down by 1 either way.',
  x_not_y: 'Jump when X and Y are different.',
  not_osre: 'Jump when the OSR still has bits left to shift out.',
  invert: '`invert(src)`: flip every bit of the value (`mov` only).',
  reverse: '`reverse(src)`: reverse the bit order of the value (`mov` only).',
  rel: '`rel(n)`: an IRQ flag numbered for this state machine, so copies on other state machines use their own flag.'
}

/** Keyword arguments to the `@rp2.asm_pio(...)` decorator. */
export const PIO_DECORATOR_ARGS: Readonly<Record<string, string>> = {
  out_init: 'How the out pins start: `rp2.PIO.OUT_LOW` or `OUT_HIGH`, a tuple for several pins. Also says how many out pins there are.',
  set_init: 'How the set pins start: `rp2.PIO.OUT_LOW` or `OUT_HIGH`, a tuple for several (up to 5).',
  sideset_init: 'How the side-set pins start, a tuple for several. Says how many `.side()` bits each instruction has.',
  side_pindir: 'True makes `.side()` set pin directions instead of levels.',
  in_shiftdir: 'Which way `in_` shifts into the ISR: `rp2.PIO.SHIFT_LEFT` (the default) or `SHIFT_RIGHT`.',
  out_shiftdir: 'Which way `out` shifts out of the OSR: `rp2.PIO.SHIFT_LEFT` (the default) or `SHIFT_RIGHT` (lowest bit first, as UARTs want).',
  autopush: 'True: the ISR goes to the RX FIFO by itself once it holds `push_thresh` bits.',
  autopull: 'True: the OSR refills from the TX FIFO by itself once `pull_thresh` bits have gone.',
  push_thresh: 'How many bits make the ISR full, for `autopush` and `push(iffull)`. Default 32.',
  pull_thresh: 'How many bits empty the OSR, for `autopull` and `pull(ifempty)`. Default 32.',
  fifo_join: '`rp2.PIO.JOIN_TX` or `JOIN_RX` joins both FIFOs into one 8-deep FIFO in that direction. Default `JOIN_NONE`.',
  origin:
    'The exact place in PIO memory to load the program, 0 to 31. Only needed for jump tables that work out where to jump. Default -1 lets MicroPython choose. Needs MicroPython 1.30 or newer.'
}

// ── Where am I? ──────────────────────────────────────────────────────────────

export interface AsmPioRegion {
  decoratorLine: number
  defLine: number
  /** First and last line that belong to the body (blank lines at the end included up to the next code). */
  bodyStart: number
  bodyEnd: number
}

const indentOf = (s: string): number => /^[ \t]*/.exec(s)![0].length

/** The `@rp2.asm_pio` function around `line` (1-based), if any. */
export function asmPioRegionAt(source: string, line: number): AsmPioRegion | null {
  if (!source.includes('asm_pio')) return null
  const lines = source.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*@(?:rp2\.)?asm_pio\b/.test(lines[i])) continue
    // The def follows the decorator, which may span several lines.
    let d = i + 1
    while (d < lines.length && !/^\s*def\s/.test(lines[d])) d++
    if (d >= lines.length) return null
    const base = indentOf(lines[d])
    let end = d
    for (let k = d + 1; k < lines.length; k++) {
      const t = lines[k]
      if (t.trim() === '') {
        end = k
        continue
      }
      if (indentOf(t) <= base) break
      end = k
    }
    // Trailing blank lines are the body only while the caret is indented in
    // them; the caller passes the line, so let blank lines count.
    const region = { decoratorLine: i + 1, defLine: d + 1, bodyStart: d + 2, bodyEnd: end + 1 }
    if (line >= region.decoratorLine && line <= region.bodyEnd) return region
    i = d
  }
  return null
}

// ── Hover ────────────────────────────────────────────────────────────────────

let cachedSource = ''
let cachedFile: PioFile | null = null
function pioFileFor(source: string): PioFile | null {
  if (source !== cachedSource) {
    cachedSource = source
    try {
      cachedFile = readPioFile(source)
    } catch {
      cachedFile = null
    }
  }
  return cachedFile
}

/** Markdown for an instruction or directive. */
export function instructionMarkdown(name: string, doc: PioDoc): string {
  const sigs = doc.signatures.map((s) => s.label).join('\n')
  let md = '```python\n' + sigs + '\n```\n' + doc.summary
  if (doc.details) md += '\n\n' + doc.details
  if (doc.example && !doc.signatures.some((s) => s.label === doc.example)) md += '\n\nFor example: `' + doc.example + '`'
  md += '\n\n_PIO assembler: only inside an `@rp2.asm_pio` function._'
  void name
  return md
}

const hex4 = (w: number): string => '0x' + w.toString(16).padStart(4, '0')

/** What this line assembles to, when the program assembles. */
function encodingNote(source: string, line: number): string | null {
  const file = pioFileFor(source)
  const prog = file?.programs.find((pr) => line > pr.defLine && line <= pr.endLine)
  if (!prog || prog.error) return null
  const at = prog.instructions.findIndex((ins) => ins.line === line)
  if (at < 0) return null
  const word = prog.instructions[at].word
  return `This line is instruction ${at} of ${prog.instructions.length} in \`${prog.name}\`: \`${hex4(word)}\` (\`${disassemble(word)}\`).`
}

/**
 * Hover text for the word at `line`/`col` (1-based), when it is inside an
 * `@rp2.asm_pio` function or its decorator. Null elsewhere.
 */
export function pioHoverAt(
  source: string,
  line: number,
  col: number
): { markdown: string; startCol: number; endCol: number } | null {
  const region = asmPioRegionAt(source, line)
  if (!region) return null
  const text = source.split(/\r?\n/)[line - 1] ?? ''
  const c = col - 1
  // A delay written as `[n]`.
  const delayRe = /\[\s*[^\]]*\]/g
  for (let m = delayRe.exec(text); m; m = delayRe.exec(text)) {
    const hash = text.indexOf('#')
    if (hash >= 0 && m.index > hash) break
    if (c >= m.index && c < m.index + m[0].length && line >= region.bodyStart) {
      return {
        markdown: '**Delay** `' + m[0] + '`: ' + PIO_MODIFIERS.delay.summary.replace('The same as writing `[n]` after it.', 'The same as `.delay(n)`.') + '\n\n' + PIO_MODIFIERS.delay.details,
        startCol: m.index + 1,
        endCol: m.index + m[0].length + 1
      }
    }
  }
  const wordRe = /[A-Za-z_][A-Za-z0-9_]*/g
  let hit: RegExpExecArray | null = null
  for (let m = wordRe.exec(text); m; m = wordRe.exec(text)) {
    if (c >= m.index && c <= m.index + m[0].length) {
      hit = m
      break
    }
  }
  if (!hit) return null
  const hash = text.indexOf('#')
  if (hash >= 0 && hit.index > hash) return null
  // Inside a string (a label name).
  const before = text.slice(0, hit.index)
  if ((before.split('"').length - 1) % 2 === 1 || (before.split("'").length - 1) % 2 === 1) return null
  const word = hit[0]
  const range = { startCol: hit.index + 1, endCol: hit.index + word.length + 1 }
  const after = text.slice(hit.index + word.length)
  const isCall = /^\s*\(/.test(after)
  const dotted = /\.\s*$/.test(before)

  if (line < region.defLine) {
    const arg = PIO_DECORATOR_ARGS[word]
    if (arg && /^\s*=/.test(after)) return { markdown: `**${word}**: ${arg}`, ...range }
    return null
  }
  if (line === region.defLine) return null

  if (dotted) {
    const mod = PIO_MODIFIERS[word]
    if (mod) return { markdown: instructionMarkdown(word, mod), ...range }
    return null
  }
  const ins = PIO_INSTRUCTIONS[word]
  if (ins && isCall) {
    let md = instructionMarkdown(word, ins)
    const enc = encodingNote(source, line)
    if (enc) md += '\n\n' + enc
    return { markdown: md, ...range }
  }
  const op = PIO_OPERANDS[word]
  if (op) return { markdown: `**${word}**: ${op}`, ...range }
  return null
}

// ── Completion ───────────────────────────────────────────────────────────────

export interface PioSuggestion {
  label: string
  kind: 'instruction' | 'operand' | 'label' | 'modifier'
  insertText: string
  /** insertText uses snippet syntax. */
  snippet: boolean
  detail: string
  documentation: string
}

/** Which operands make sense as argument `index` of `name(...)`. */
function operandsFor(name: string, index: number): string[] {
  switch (name) {
    case 'jmp':
      return index === 0 ? ['not_x', 'x_dec', 'not_y', 'y_dec', 'x_not_y', 'pin', 'not_osre'] : []
    case 'wait':
      return index === 1 ? ['gpio', 'pin', 'irq'] : index === 2 ? ['rel'] : []
    case 'in_':
      return index === 0 ? ['pins', 'x', 'y', 'null', 'isr', 'osr'] : []
    case 'out':
      return index === 0 ? ['pins', 'x', 'y', 'null', 'pindirs', 'pc', 'isr', 'exec'] : []
    case 'push':
      return ['block', 'noblock', 'iffull']
    case 'pull':
      return ['block', 'noblock', 'ifempty']
    case 'mov':
      return index === 0
        ? ['x', 'y', 'pins', 'isr', 'osr', 'pc', 'exec']
        : ['x', 'y', 'pins', 'null', 'status', 'isr', 'osr', 'invert', 'reverse']
    case 'irq':
      return index === 0 ? ['block', 'clear', 'rel'] : ['rel']
    case 'set':
      return index === 0 ? ['pins', 'x', 'y', 'pindirs'] : []
    default:
      return []
  }
}

/** The call the caret is inside on this line, and which argument. */
export function callAt(textBefore: string): { name: string; index: number } | null {
  let depth = 0
  let commas = 0
  for (let i = textBefore.length - 1; i >= 0; i--) {
    const ch = textBefore[i]
    if (ch === ')' || ch === ']') depth++
    else if (ch === '(' || ch === '[') {
      if (depth === 0) {
        if (ch === '[') return null
        const m = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(textBefore.slice(0, i))
        return m ? { name: m[1], index: commas } : null
      }
      depth--
    } else if (ch === ',' && depth === 0) commas++
  }
  return null
}

/** The labels defined in the region. */
function labelsIn(source: string, region: AsmPioRegion): string[] {
  const lines = source.split(/\r?\n/).slice(region.bodyStart - 1, region.bodyEnd)
  const out: string[] = []
  for (const l of lines) {
    const m = /\blabel\(\s*["']([^"']+)["']/.exec(l)
    if (m) out.push(m[1])
  }
  return out
}

/**
 * Suggestions for the caret at `line`/`col` (1-based) inside an asm_pio
 * body; null outside one, so the ordinary Python completion carries on.
 */
export function pioCompletionsAt(source: string, line: number, col: number): PioSuggestion[] | null {
  const region = asmPioRegionAt(source, line)
  if (!region || line < region.bodyStart) return null
  const text = source.split(/\r?\n/)[line - 1] ?? ''
  const before = text.slice(0, col - 1)
  if (before.includes('#')) return null
  // A label name inside jmp("…").
  if (/\bjmp\([^)]*["'][^"']*$/.test(before)) {
    return labelsIn(source, region).map((l) => ({
      label: l,
      kind: 'label',
      insertText: l,
      snippet: false,
      detail: 'label',
      documentation: `Jump to \`label("${l}")\`.`
    }))
  }
  if ((before.split('"').length - 1) % 2 === 1 || (before.split("'").length - 1) % 2 === 1) return null
  // `.side(` / `.delay(` after an instruction.
  if (/\)\s*\.\s*[A-Za-z_]*$/.test(before)) {
    return Object.entries(PIO_MODIFIERS).map(([name, doc]) => ({
      label: name,
      kind: 'modifier',
      insertText: name === 'side' ? 'side(${1:0})' : 'delay(${1:1})',
      snippet: true,
      detail: doc.signatures[0].label,
      documentation: doc.summary
    }))
  }
  const call = callAt(before)
  if (call) {
    return operandsFor(call.name, call.index).map((name) => ({
      label: name,
      kind: 'operand',
      insertText: name === 'invert' || name === 'reverse' || name === 'rel' ? `${name}(\${1})` : name,
      snippet: name === 'invert' || name === 'reverse' || name === 'rel',
      detail: `${call.name} operand`,
      documentation: PIO_OPERANDS[name] ?? ''
    }))
  }
  // The start of a statement: the instructions.
  if (/^\s*[A-Za-z_]*$/.test(before)) {
    return Object.entries(PIO_INSTRUCTIONS).map(([name, doc]) => ({
      label: name,
      kind: 'instruction',
      insertText: doc.snippet ?? `${name}()`,
      snippet: true,
      detail: doc.signatures.map((s) => s.label).join('  ·  '),
      documentation: doc.summary + (doc.details ? '\n\n' + doc.details : '')
    }))
  }
  return null
}

// ── Signature help ───────────────────────────────────────────────────────────

export interface PioSignatureHelp {
  signatures: { label: string; documentation: string; params: { label: [number, number]; documentation: string }[] }[]
  activeSignature: number
  activeParameter: number
}

/** Parameter hints for the instruction call around the caret. */
export function pioSignatureAt(source: string, line: number, col: number): PioSignatureHelp | null {
  const region = asmPioRegionAt(source, line)
  if (!region || line < region.bodyStart) return null
  const text = source.split(/\r?\n/)[line - 1] ?? ''
  const before = text.slice(0, col - 1)
  if (before.includes('#')) return null
  const call = callAt(before)
  if (!call) return null
  const doc = PIO_INSTRUCTIONS[call.name] ?? (/\.\s*\w+\s*\($/.test(before.slice(0, before.lastIndexOf('(') + 1)) ? PIO_MODIFIERS[call.name] : undefined)
  if (!doc) return null
  const signatures = doc.signatures.map((s) => {
    let from = s.label.indexOf('(') + 1
    return {
      label: s.label,
      documentation: doc.summary,
      params: s.params.map((pp) => {
        const at = s.label.indexOf(pp.name, from)
        const start = at < 0 ? from : at
        from = start + pp.name.length
        return { label: [start, start + pp.name.length] as [number, number], documentation: pp.doc }
      })
    }
  })
  // The overload with enough parameters for where the caret is.
  let active = signatures.findIndex((s) => s.params.length > call.index)
  if (active < 0) active = signatures.length - 1
  // jmp("label") is the one-argument form; jmp(cond, …) the two.
  if (call.name === 'jmp' && call.index === 0 && /\bjmp\(\s*["']/.test(before)) active = 0
  else if (call.name === 'jmp' && call.index === 0) active = 1
  return { signatures, activeSignature: active, activeParameter: call.index }
}
