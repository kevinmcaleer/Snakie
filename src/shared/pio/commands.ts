/**
 * THE PIO COMMANDS HELPER (epic #1480, Kev's pick A, 2026-12-09)
 * =============================================================================
 *
 * Every PIO command in one list, grouped by what it does, for the Commands view
 * in the PIO tab: the 14 names MicroPython's `@rp2.asm_pio` gives you plus the
 * two add-ons (`.side()` and the `[n]` delay). The words come from `docs.ts`,
 * the same reference as the editor's hovers, so the two never disagree.
 *
 * Also the one decision the view has to make: where "Insert" puts a command.
 * Pure, so it is unit-tested directly.
 */
import { PIO_INSTRUCTIONS, PIO_MODIFIERS, asmPioRegionAt, type PioDoc } from './docs'

export type PioCommandKey = keyof typeof PIO_INSTRUCTIONS | '.side()' | '[n] delay'

export interface PioCommand {
  key: PioCommandKey
  doc: PioDoc
  /** An add-on goes on the end of an instruction line rather than on its own. */
  addOn: boolean
  /** A bundled example that uses it, to step through. */
  example?: string
}

const EXAMPLE: Partial<Record<PioCommandKey, string>> = {
  pull: 'pio_uart_tx',
  out: 'pio_uart_tx',
  jmp: 'pio_uart_tx',
  label: 'pio_uart_tx',
  nop: 'pio_uart_tx',
  '.side()': 'pio_uart_tx',
  set: 'pio_blink',
  wrap_target: 'pio_blink',
  wrap: 'pio_blink',
  '[n] delay': 'pio_blink'
}

const cmd = (key: PioCommandKey): PioCommand => ({
  key,
  doc:
    key === '.side()'
      ? PIO_MODIFIERS.side
      : key === '[n] delay'
        ? PIO_MODIFIERS.delay
        : PIO_INSTRUCTIONS[key],
  addOn: key === '.side()' || key === '[n] delay',
  example: EXAMPLE[key]
})

export const PIO_COMMAND_GROUPS: readonly { title: string; commands: PioCommand[] }[] = [
  {
    title: 'Move data',
    commands: (['pull', 'push', 'out', 'in_', 'mov', 'set'] as const).map(cmd)
  },
  {
    title: 'Go somewhere',
    commands: (['jmp', 'label', 'wrap_target', 'wrap', 'nop'] as const).map(cmd)
  },
  { title: 'Wait and signal', commands: (['wait', 'irq'] as const).map(cmd) },
  { title: 'On any instruction', commands: (['.side()', '[n] delay'] as const).map(cmd) },
  { title: 'Raw', commands: (['word'] as const).map(cmd) }
]

export const PIO_COMMANDS: readonly PioCommand[] = PIO_COMMAND_GROUPS.flatMap((g) => g.commands)

export function findPioCommand(key: string): PioCommand | undefined {
  return PIO_COMMANDS.find((c) => c.key === key)
}

/** Commands whose name or sentence matches `query` (case ignored). */
export function filterPioCommands(query: string): PioCommand[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...PIO_COMMANDS]
  return PIO_COMMANDS.filter(
    (c) => c.key.toLowerCase().includes(q) || c.doc.summary.toLowerCase().includes(q)
  )
}

const lines = (s: string): string[] => s.split(/\r?\n/)

/** Where one asm_pio function sits, by name. */
function regionOf(source: string, program: string | null): ReturnType<typeof asmPioRegionAt> {
  const ls = lines(source)
  for (let i = 0; i < ls.length; i++) {
    const m = /^\s*def\s+([A-Za-z_]\w*)/.exec(ls[i])
    if (!m || (program && m[1] !== program)) continue
    const r = asmPioRegionAt(source, i + 1)
    if (r && r.defLine === i + 1) return r
  }
  return null
}

/** How many times each command appears in the program's body. */
export function pioCommandUses(
  source: string,
  program: string | null
): Partial<Record<PioCommandKey, number>> {
  const r = regionOf(source, program)
  if (!r) return {}
  const body = lines(source)
    .slice(r.bodyStart - 1, r.bodyEnd)
    .map((l) => l.replace(/#.*$/, ''))
    .join('\n')
  const out: Partial<Record<PioCommandKey, number>> = {}
  const count = (re: RegExp): number => (body.match(re) ?? []).length
  for (const c of PIO_COMMANDS) {
    const n =
      c.key === '.side()'
        ? count(/\.\s*side\s*\(/g)
        : c.key === '[n] delay'
          ? count(/\[\s*[^\]]+\]/g) + count(/\.\s*delay\s*\(/g)
          : count(new RegExp(`(^|[^\\w.])${c.key}\\s*\\(`, 'gm'))
    if (n) out[c.key] = n
  }
  return out
}

/** What Insert will do, worked out before the press so the button can say it. */
export type PioInsertPlan =
  /** A new line `text` after line `after` (1-based); the new line is `after + 1`. */
  | { kind: 'line'; after: number; text: string; label: string }
  /** `text` added to line `line` at `column` (1-based): after the code, before any comment. */
  | { kind: 'append'; line: number; column: number; text: string; label: string }
  /** No PIO program yet: a new one at the end of the file (and `import rp2` if missing). */
  | { kind: 'new'; text: string; addImport: boolean; label: string }
  /** Nothing to change; say why and show the line. */
  | { kind: 'explain'; line: number; message: string; label: string }

const indentOf = (s: string): string => /^[ \t]*/.exec(s)![0]
const isInstructionLine = (s: string): boolean =>
  /^\s*[A-Za-z_]\w*\s*\(/.test(s) && !/^\s*(label|wrap_target|wrap)\s*\(/.test(s)

/** The example to insert, fitted to the program (a jmp goes to a label that exists). */
function exampleFor(
  c: PioCommand,
  source: string,
  r: { bodyStart: number; bodyEnd: number } | null
): string {
  const ex = c.doc.example ?? `${c.key}()`
  if (c.key === 'jmp' && r) {
    const body = lines(source)
      .slice(r.bodyStart - 1, r.bodyEnd)
      .join('\n')
    const label = /\blabel\(\s*["']([^"']+)["']/.exec(body)?.[1]
    if (label) return ex.replace(/"[^"]*"/, `"${label}"`)
  }
  return ex
}

/**
 * Where Insert puts `command`, given the caret line (1-based, or null when the
 * editor has no caret) and the program the tab is showing.
 */
export function planPioInsert(
  source: string,
  caretLine: number | null,
  program: string | null,
  command: PioCommand
): PioInsertPlan {
  const ls = lines(source)
  const target = regionOf(source, program)
  const atCaret = caretLine !== null ? asmPioRegionAt(source, caretLine) : null
  const r = atCaret && caretLine! >= atCaret.defLine ? atCaret : target

  if (!r) {
    const ex = exampleFor(command, source, null)
    const line = command.addOn ? `nop()${command.key === '.side()' ? ' .side(1)' : ' [1]'}` : ex
    const body =
      command.key === 'wrap_target' || command.key === 'wrap'
        ? ['wrap_target()', 'nop()', 'wrap()']
        : [line]
    const decorator =
      command.key === '.side()' ? '@rp2.asm_pio(sideset_init=rp2.PIO.OUT_LOW)' : '@rp2.asm_pio()'
    return {
      kind: 'new',
      text: [decorator, 'def my_pio():', ...body.map((b) => '    ' + b)].join('\n'),
      addImport: !/^\s*(import\s+rp2\b|from\s+rp2\s+import)/m.test(source),
      label: 'Start a PIO program with it'
    }
  }

  // The body's indent, from its first non-blank line (or 4 spaces past the def).
  const bodyLines = ls.slice(r.bodyStart - 1, r.bodyEnd)
  const firstCode = bodyLines.find((l) => l.trim() !== '')
  const indent =
    firstCode !== undefined ? indentOf(firstCode) : indentOf(ls[r.defLine - 1]) + '    '
  let lastCode = r.defLine
  for (let i = r.bodyEnd; i >= r.bodyStart; i--) {
    if ((ls[i - 1] ?? '').trim() !== '') {
      lastCode = i
      break
    }
  }
  const caretInBody = caretLine !== null && caretLine >= r.defLine && caretLine <= r.bodyEnd

  if (command.addOn) {
    // On the caret's instruction, else the last instruction in the body.
    let line = caretInBody && isInstructionLine(ls[caretLine! - 1] ?? '') ? caretLine! : null
    if (line === null) {
      for (let i = lastCode; i >= r.bodyStart; i--) {
        if (isInstructionLine(ls[i - 1] ?? '')) {
          line = i
          break
        }
      }
    }
    if (line === null) {
      return {
        kind: 'explain',
        line: r.defLine,
        message: `${command.key === '.side()' ? '.side()' : 'A delay'} goes on the end of an instruction, and this program has none yet. Insert one first, like set(pins, 1).`,
        label: 'Add to an instruction'
      }
    }
    const code = (ls[line - 1] ?? '').replace(/#.*$/, '').replace(/\s+$/, '')
    if (command.key === '[n] delay' && /\[\s*[^\]]*\]\s*$|\.\s*delay\s*\(/.test(code)) {
      return {
        kind: 'explain',
        line,
        message: `Line ${line} already has a delay. Change the number in the square brackets to wait longer or shorter.`,
        label: `Add to line ${line}`
      }
    }
    if (command.key === '.side()' && /\.\s*side\s*\(/.test(code)) {
      return {
        kind: 'explain',
        line,
        message: `Line ${line} already sets the side-set pins. Change the number in .side() to change them.`,
        label: `Add to line ${line}`
      }
    }
    const text = command.key === '.side()' ? ' .side(1)' : ' [1]'
    return { kind: 'append', line, column: code.length + 1, text, label: `Add to line ${line}` }
  }

  const after = caretInBody ? Math.max(caretLine!, r.defLine) : lastCode
  const ex = exampleFor(command, source, r)
  return { kind: 'line', after, text: indent + ex, label: `Insert at line ${after + 1}` }
}
