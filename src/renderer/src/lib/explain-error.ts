import type { ParsedTraceback } from './blocks/traceback'

/**
 * EXPLAIN THIS ERROR, IN PLAIN WORDS (#1409, #1367, epic #1407)
 * =============================================================================
 *
 * When a Run stops with a traceback, the console shows a card under it: what
 * happened in one sentence, the likely fix, and a way to the line. The common
 * errors a learner meets are explained here with static rules, no network and
 * no AI (Thonny's assistant is the model). "Ask AI about this" is a second
 * step on the card, only where AI is allowed.
 *
 * The board's own traceback stays in the console, word for word: that text is
 * what a learner is graduating to. The card sits beside it.
 *
 * Pure: the parsed traceback and the program's text in, the card out.
 */

export interface ErrorFix {
  /** The button's words, e.g. "Change it to count". */
  label: string
  /** 1-based line to change. */
  line: number
  /** Replace the first `from` on that line with `to`; with `insert`, add `to`
   *  as a new line ABOVE `line` instead. */
  from?: string
  to: string
  insert?: boolean
}

export interface ErrorCard {
  /** `NameError`, `OSError` … as the board said it. */
  error: string
  /** The board's own message. */
  message: string
  /** One short sentence. */
  title: string
  /** What it means and what to try. Words in `backticks` are code. */
  body: string
  /** The line in the program, when the traceback names one. */
  line: number | null
  /** A one-click fix, when the rule is sure enough to offer one. */
  fix?: ErrorFix
  /** A next step that belongs to another part of Snakie. */
  action?: 'libraries'
  /** The missing library's name, for `libraries`. */
  module?: string
  /** A help article that says more. */
  helpId?: string
  helpLabel?: string
  /** Whether a rule recognised this error (false = the generic card). */
  known: boolean
}

/** Names MicroPython programs import, and where from. */
const IMPORTABLE: Record<string, string> = {
  sleep: 'from time import sleep',
  sleep_ms: 'from time import sleep_ms',
  sleep_us: 'from time import sleep_us',
  ticks_ms: 'from time import ticks_ms',
  ticks_diff: 'from time import ticks_diff',
  time: 'import time',
  utime: 'import utime',
  Pin: 'from machine import Pin',
  PWM: 'from machine import PWM',
  ADC: 'from machine import ADC',
  I2C: 'from machine import I2C',
  SPI: 'from machine import SPI',
  UART: 'from machine import UART',
  Timer: 'from machine import Timer',
  machine: 'import machine',
  random: 'import random',
  randint: 'from random import randint',
  math: 'import math',
  network: 'import network',
  neopixel: 'import neopixel',
  NeoPixel: 'from neopixel import NeoPixel',
  rp2: 'import rp2',
  asyncio: 'import asyncio',
  gc: 'import gc',
  os: 'import os',
  sys: 'import sys',
  json: 'import json',
  struct: 'import struct'
}

/** Python's own names, which a typo can also be close to. */
const BUILTINS = [
  'print',
  'range',
  'len',
  'int',
  'float',
  'str',
  'bool',
  'list',
  'dict',
  'tuple',
  'set',
  'input',
  'abs',
  'min',
  'max',
  'round',
  'sum',
  'sorted',
  'enumerate',
  'zip',
  'isinstance',
  'True',
  'False',
  'None',
  'open',
  'type',
  'ord',
  'chr',
  'hex',
  'bin',
  'divmod',
  'pow'
]

const KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield'
])

/** Edit distance (with swapped neighbours, `cuont`/`count`, as one slip),
 *  capped: anything over `max` returns `max + 1`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return Math.min(d[a.length][b.length], max + 1)
}

/** Every name the program defines or imports, with the 1-based line it first appears. */
export function definedNames(code: string): Map<string, number> {
  const out = new Map<string, number>()
  const add = (n: string, line: number): void => {
    if (!out.has(n) && !KEYWORDS.has(n)) out.set(n, line)
  }
  code.split('\n').forEach((text, i) => {
    const line = i + 1
    const t = text.replace(/#.*$/, '')
    let m: RegExpExecArray | null
    // a = …, a, b = …, a += … (not ==)
    const assign = /^\s*([A-Za-z_][\w, \t]*?)\s*(?:[-+*/%&|^]|\/\/|\*\*)?=(?!=)/.exec(t)
    if (assign)
      for (const n of assign[1].split(',')) if (/^\s*[A-Za-z_]\w*\s*$/.test(n)) add(n.trim(), line)
    if ((m = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)/.exec(t))) {
      add(m[1], line)
      for (const p of m[2].split(',')) {
        const name = /^\s*\*{0,2}([A-Za-z_]\w*)/.exec(p)?.[1]
        if (name) add(name, line)
      }
    }
    if ((m = /^\s*class\s+([A-Za-z_]\w*)/.exec(t))) add(m[1], line)
    if ((m = /^\s*for\s+([\w, \t]+?)\s+in\b/.exec(t)))
      for (const n of m[1].split(',')) if (n.trim()) add(n.trim(), line)
    if ((m = /^\s*import\s+(.+)$/.exec(t)))
      for (const part of m[1].split(',')) {
        const as = /([\w.]+)(?:\s+as\s+(\w+))?/.exec(part.trim())
        if (as) add(as[2] ?? as[1].split('.')[0], line)
      }
    if ((m = /^\s*from\s+[\w.]+\s+import\s+\(?([^)]+)\)?/.exec(t)))
      for (const part of m[1].split(',')) {
        const as = /(\w+)(?:\s+as\s+(\w+))?/.exec(part.trim())
        if (as) add(as[2] ?? as[1], line)
      }
    if ((m = /\bexcept\b.*\bas\s+(\w+)/.exec(t))) add(m[1], line)
    if ((m = /\bwith\b.*\bas\s+(\w+)/.exec(t))) add(m[1], line)
  })
  return out
}

/** The closest known name to `name`, if one is close enough to be a typo. */
export function closestName(name: string, candidates: Iterable<string>): string | null {
  let best: string | null = null
  let bestD = Infinity
  const limit = name.length <= 3 ? 1 : 2
  for (const c of candidates) {
    if (c === name) continue
    if (c.toLowerCase() === name.toLowerCase()) return c
    const d = editDistance(name, c, limit)
    if (d <= limit && d < bestD) {
      best = c
      bestD = d
    }
  }
  return best
}

const lineOf = (code: string, n: number | null): string =>
  n && n > 0 ? (code.split('\n')[n - 1] ?? '') : ''

/** `'name'` or `name`, as different ports quote it. */
const quoted = (s: string): string => s.replace(/^'(.*)'$/, '$1')

const ERRNO: Record<string, { title: string; body: string }> = {
  ENODEV: {
    title: 'Nothing answered on those pins',
    body: 'The board looked for a part, a sensor or a screen, and nothing replied. Check the wiring: power, ground, and the data pins (SDA and SCL for I²C). Then check the pin numbers and the address in your code match the wiring.'
  },
  EIO: {
    title: 'The board lost touch with a part',
    body: 'A part stopped answering part way through. A loose wire is the usual cause: press the jumper wires in, and check the part has power.'
  },
  ETIMEDOUT: {
    title: 'A part took too long to answer',
    body: 'The board waited and no reply came. Check the wiring and that the part has power. For I²C, make sure SDA and SCL are not swapped.'
  },
  ENOENT: {
    title: 'That file isn’t on the board',
    body: 'The program tried to open a file the board doesn’t have. Check the name, or copy the file to the board first.'
  }
}

/**
 * Explain a traceback. `code` is the program that ran, so a fix can name the
 * line and a typo can be matched to a name the program does have.
 */
export function explainError(parsed: ParsedTraceback, code: string): ErrorCard {
  const { error, message } = parsed
  const line = parsed.line
  const text = lineOf(code, line)
  const base = { error, message, line, known: true }
  const where = line ? `Line ${line}` : 'Your program'

  if (error === 'NameError') {
    const name = quoted(
      /name '?([A-Za-z0-9_]+)'? (?:isn't|is not) defined/.exec(message)?.[1] ?? ''
    )
    if (name) {
      const names = definedNames(code)
      const typo = closestName(name, [...names.keys(), ...BUILTINS])
      if (typo && text.includes(name)) {
        const made = names.get(typo)
        return {
          ...base,
          title: `Python doesn’t know the name \`${name}\``,
          body: `${where} uses \`${name}\`, but nothing has that name. It looks like a typo for \`${typo}\`${made ? `, which you made on line ${made}` : ''}.`,
          fix: { label: `Change it to ${typo}`, line: line!, from: name, to: typo },
          helpId: 'ref-exceptions',
          helpLabel: 'Errors and exceptions'
        }
      }
      const imp = IMPORTABLE[name]
      if (imp) {
        return {
          ...base,
          title: `\`${name}\` needs importing first`,
          body: `\`${name}\` comes from a module, so Python only knows it after an import. Add \`${imp}\` at the top of the file.`,
          fix: { label: `Add ${imp}`, line: 1, to: imp, insert: true },
          helpId: 'ref-imports',
          helpLabel: 'Imports and modules'
        }
      }
      return {
        ...base,
        title: `Python doesn’t know the name \`${name}\``,
        body: `${where} uses \`${name}\` before anything has that name. Give it a value first (\`${name} = …\`), or check the spelling, including capital letters.`,
        helpId: 'ref-exceptions',
        helpLabel: 'Errors and exceptions'
      }
    }
  }

  if (error === 'IndentationError' || /unindent|indent/i.test(message)) {
    const expected = /expected an indented block/i.test(message)
    return {
      ...base,
      error,
      title: 'The spaces at the start of a line don’t line up',
      body: expected
        ? `${where} should be pushed in under the line above it, because that line ends with a colon. Press Tab at the start of the line.`
        : `${where} starts with a different number of spaces from the lines around it. Lines in the same block need the same indent: use Tab and Shift+Tab to line them up.`,
      helpId: 'ref-exceptions',
      helpLabel: 'Errors and exceptions'
    }
  }

  if (error === 'SyntaxError') {
    const needsColon =
      /^\s*(if|elif|else|for|while|def|class|try|except|finally|with)\b/.test(text) &&
      !/:\s*(#.*)?$/.test(text)
    if (needsColon && line) {
      const trimmed = text.replace(/\s*(#.*)?$/, '')
      return {
        ...base,
        title: `${where} is missing a colon`,
        body: `Lines that start a block (\`if\`, \`for\`, \`while\`, \`def\` …) end with a colon \`:\`.`,
        fix: { label: 'Add the colon', line, from: trimmed, to: `${trimmed}:` },
        helpId: 'ref-exceptions',
        helpLabel: 'Errors and exceptions'
      }
    }
    const opens = (text.match(/[([{]/g) ?? []).length
    const closes = (text.match(/[)\]}]/g) ?? []).length
    const quotes = ((text.match(/"/g) ?? []).length % 2) + ((text.match(/'/g) ?? []).length % 2)
    return {
      ...base,
      title: `Python couldn’t read ${line ? `line ${line}` : 'your program'}`,
      body:
        opens !== closes
          ? 'A bracket is opened and not closed (or closed and not opened). Count the ( and ) on the line.'
          : quotes
            ? 'A piece of text is missing its closing quote mark.'
            : 'Something on the line isn’t Python. Look for a missing bracket, quote mark, colon or comma, here or on the line above.',
      helpId: 'ref-exceptions',
      helpLabel: 'Errors and exceptions'
    }
  }

  if (error === 'ImportError' || error === 'ModuleNotFoundError') {
    const module = quoted(/no module named '?([A-Za-z0-9_.]+)'?/i.exec(message)?.[1] ?? '').split(
      '.'
    )[0]
    return {
      ...base,
      title: module
        ? `This board doesn’t have the \`${module}\` library`
        : 'A library this program needs isn’t on the board',
      body: module
        ? `The program imports \`${module}\`, and the board hasn’t got it. Install it from Get libraries, then Run again. If it’s your own file, copy it to the board.`
        : 'Install the library from Get libraries, then Run again.',
      action: 'libraries',
      ...(module ? { module } : {}),
      helpId: 'ref-imports',
      helpLabel: 'Imports and modules'
    }
  }

  if (error === 'AttributeError') {
    const m = /'?([A-Za-z_]\w*)'? object has no attribute '?([A-Za-z_]\w*)'?/.exec(message)
    if (m) {
      const [, what, attr] = m
      return {
        ...base,
        title:
          what === 'module' ? `That library has no \`${attr}\`` : `A ${what} can’t do \`${attr}\``,
        body:
          what === 'module'
            ? `Check the spelling of \`${attr}\`, including capitals. If it’s right, the library on the board may be an older version: update it from Get libraries.`
            : `${where} asks a ${what} for \`${attr}\`, and it hasn’t got one. Check the spelling, including capitals, and that the variable holds what you think it does.`,
        helpId: 'ref-exceptions',
        helpLabel: 'Errors and exceptions'
      }
    }
  }

  if (error === 'TypeError') {
    const args = /takes (\d+) positional arguments? but (\d+)/.exec(message)
    if (args) {
      return {
        ...base,
        title: 'A function got the wrong number of values',
        body: `${where} gives it ${args[2]} and it takes ${args[1]}. Methods count \`self\` as one, so check the brackets on the call.`,
        helpId: 'ref-exceptions',
        helpLabel: 'Errors and exceptions'
      }
    }
    if (/unsupported types for|can't convert|must be str|implicitly/.test(message)) {
      return {
        ...base,
        title: 'Text and numbers were mixed',
        body: `${where} joins text and a number. Turn the number into text first with \`str(…)\`, or use \`print("Count", count)\` with a comma.`,
        helpId: 'ref-exceptions',
        helpLabel: 'Errors and exceptions'
      }
    }
    if (/not callable/.test(message)) {
      return {
        ...base,
        title: 'Something that isn’t a function was called',
        body: `${where} has brackets after a name that holds a value, not a function. A variable may have the same name as a function.`,
        helpId: 'ref-exceptions',
        helpLabel: 'Errors and exceptions'
      }
    }
  }

  if (error === 'OSError') {
    const errno =
      /\b(E[A-Z]+)\b/.exec(message)?.[1] ??
      (/\[Errno 19\]/.test(message)
        ? 'ENODEV'
        : /\[Errno 5\]/.test(message)
          ? 'EIO'
          : /\[Errno 110\]/.test(message)
            ? 'ETIMEDOUT'
            : /\[Errno 2\]/.test(message)
              ? 'ENOENT'
              : '')
    const known = ERRNO[errno]
    if (known)
      return { ...base, ...known, helpId: 'ref-exceptions', helpLabel: 'Errors and exceptions' }
  }

  if (error === 'ValueError' && /pin/i.test(message)) {
    return {
      ...base,
      title: 'That pin can’t do that on this board',
      body: `${where} uses a pin this board can’t use that way. Check the pin number against the board’s pinout.`,
      helpId: 'ref-exceptions',
      helpLabel: 'Errors and exceptions'
    }
  }

  const simple: Record<string, [string, string]> = {
    ZeroDivisionError: [
      'Something was divided by zero',
      `${where} divides by a value that is 0. Check the value before dividing, with an \`if\`.`
    ],
    IndexError: [
      'That position isn’t in the list',
      `${where} asks for an item past the end of a list. Lists count from 0, so a list of 3 ends at position 2.`
    ],
    KeyError: [
      'That key isn’t in the dictionary',
      `${where} looks up \`${message}\`, and the dictionary has no such key. Check the spelling, or use \`.get()\`.`
    ],
    MemoryError: [
      'The board ran out of memory',
      'Make lists and strings smaller, or free memory with `import gc` and `gc.collect()`.'
    ],
    OverflowError: [
      'That number is too big for the board',
      `${where} makes a number larger than the board can hold.`
    ],
    RecursionError: [
      'A function kept calling itself',
      'A function called itself so many times the board ran out of room. Check it has a way to stop.'
    ],
    ValueError: [
      'A value was the wrong kind',
      `${where} was given a value it can’t use: ${message}.`
    ]
  }
  if (simple[error]) {
    return {
      ...base,
      title: simple[error][0],
      body: simple[error][1],
      helpId: 'ref-exceptions',
      helpLabel: 'Errors and exceptions'
    }
  }
  if (error === 'RuntimeError' && /recursion/.test(message)) {
    return {
      ...base,
      title: simple.RecursionError[0],
      body: simple.RecursionError[1],
      helpId: 'ref-exceptions',
      helpLabel: 'Errors and exceptions'
    }
  }

  return {
    ...base,
    known: false,
    title: `The program stopped with ${/^[AEIOU]/.test(error) ? 'an' : 'a'} ${error}`,
    body: `${where}: ${message || 'the board gave no more detail'}. The help page on errors explains what each kind means.`,
    helpId: 'ref-exceptions',
    helpLabel: 'Errors and exceptions'
  }
}

/** The lines Ask AI is sent around the error: up to `before` above it. */
export function errorSnippet(
  code: string,
  line: number | null,
  before = 5
): { from: number; to: number; text: string } | null {
  if (!line) return null
  const lines = code.split('\n')
  if (line > lines.length) return null
  const from = Math.max(1, line - before)
  return { from, to: line, text: lines.slice(from - 1, line).join('\n') }
}
