import { evalInt } from '../asm-thumb'
import { floatToBits, type ThumbArg } from './emulator'

/**
 * What the assembler workbench passes in (Kev's pick 4A): the arguments of a
 * call to the function found in the same file, worked out from the simple
 * assignments above it, and editable.
 *
 *     frame = bytearray(b"Snakie!" * 27)
 *     print(checksum_asm(frame, len(frame)))   → r0 = frame (189 bytes), r1 = 189
 *
 * Only what can be known without running Python is worked out: numbers and
 * sums of them, `len(x)`, `ord("a")`, and buffers built from literals
 * (`bytearray(…)`, `bytes(…)`, `b"…"`, `array("i", […])`). Anything else
 * comes back with a problem, so the panel asks for a value instead.
 */

export interface ArgGuess {
  /** The Python text, as written or as typed. */
  expr: string
  value: ThumbArg | null
  problem?: string
}

export interface FoundCall {
  /** 1-based line of the call. */
  line: number
  /** The call as written: `checksum_asm(frame, len(frame))`. */
  text: string
  args: string[]
}

type Val = { kind: 'int'; v: number } | { kind: 'buf'; bytes: Uint8Array; itemsize: number; writable: boolean }

const ITEM_SIZES: Record<string, number> = { b: 1, B: 1, h: 2, H: 2, i: 4, I: 4, l: 4, L: 4, f: 4 }

function splitTop(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let q: string | null = null
  let from = 0
  for (let k = 0; k < text.length; k++) {
    const c = text[k]
    if (q) {
      if (c === '\\') k++
      else if (c === q) q = null
      continue
    }
    if (c === '"' || c === "'") q = c
    else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, k).trim())
      from = k + 1
    }
  }
  const last = text.slice(from).trim()
  if (last) out.push(last)
  return out
}

/** The text between a `(` at `open` and its matching `)`, or null. */
function inside(text: string, open: number): string | null {
  let depth = 0
  let q: string | null = null
  for (let k = open; k < text.length; k++) {
    const c = text[k]
    if (q) {
      if (c === '\\') k++
      else if (c === q) q = null
      continue
    }
    if (c === '"' || c === "'") q = c
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return text.slice(open + 1, k)
  }
  return null
}

/** A Python string or bytes literal's bytes, or null. */
export function literalBytes(text: string): Uint8Array | null {
  const m = /^([bB]?)(["'])((?:\\.|(?!\2).)*)\2$/.exec(text.trim())
  if (!m) return null
  const body = m[3]
  const out: number[] = []
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c !== '\\') {
      const code = c.charCodeAt(0)
      if (code < 0x80) out.push(code)
      else out.push(...new TextEncoder().encode(c))
      continue
    }
    const n = body[++i]
    const simple: Record<string, number> = { n: 10, r: 13, t: 9, '0': 0, '\\': 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11 }
    if (n === 'x') {
      out.push(parseInt(body.slice(i + 1, i + 3), 16))
      i += 2
    } else if (n in simple) out.push(simple[n])
    else out.push(92, n.charCodeAt(0))
  }
  return Uint8Array.from(out)
}

class Env {
  constructor(private readonly vars: Map<string, string>, private readonly depth = 0) {}

  eval(text: string): Val | string {
    const t = text.trim()
    if (this.depth > 8) return `${t} refers to itself`
    const name = /^[A-Za-z_]\w*$/.exec(t)
    if (name) {
      if (t === 'True') return { kind: 'int', v: 1 }
      if (t === 'False') return { kind: 'int', v: 0 }
      const def = this.vars.get(t)
      if (def === undefined) return `${t} isn't set in this file before the call`
      return new Env(this.vars, this.depth + 1).eval(def)
    }
    // Strings and bytes: read-only buffers.
    const lit = literalBytes(t)
    if (lit) return { kind: 'buf', bytes: lit, itemsize: 1, writable: false }
    // bytes * n
    const rep = /^(.+?)\s*\*\s*(.+)$/.exec(t)
    if (rep) {
      const left = literalBytes(rep[1])
      const n = this.int(rep[2])
      if (left && typeof n === 'number') {
        const out = new Uint8Array(left.length * Math.max(0, n))
        for (let i = 0; i < n; i++) out.set(left, i * left.length)
        return { kind: 'buf', bytes: out, itemsize: 1, writable: false }
      }
    }
    const call = /^((?:array\.)?array|bytearray|bytes|len|ord|range|int)\s*\(/.exec(t)
    if (call && t.endsWith(')')) {
      const body = inside(t, t.indexOf('('))
      if (body !== null && t.indexOf('(') + body.length + 2 === t.length) return this.call(call[1], splitTop(body))
    }
    const v = this.int(t)
    if (typeof v === 'number') return { kind: 'int', v }
    return v
  }

  /** An integer expression, with names and len()/ord() folded in. */
  int(text: string): number | string {
    let t = text.trim()
    let problem: string | null = null
    t = t.replace(/\b(len|ord)\s*\(([^()]*)\)/g, (all) => {
      const r = this.eval(all)
      if (typeof r === 'string') {
        problem = r
        return '0'
      }
      return r.kind === 'int' ? String(r.v) : '0'
    })
    t = t.replace(/\b[A-Za-z_]\w*\b/g, (n) => {
      if (/^0[xob]/i.test(n)) return n
      const r = this.eval(n)
      if (typeof r === 'string') {
        problem ??= r
        return '0'
      }
      if (r.kind !== 'int') {
        problem ??= `${n} is a buffer, not a number`
        return '0'
      }
      return String(r.v)
    })
    if (problem) return problem
    const v = evalInt(t)
    return v === null ? `the workbench can't work out ${text.trim()}` : v
  }

  private list(text: string): number[] | string {
    const t = text.trim()
    if (t.startsWith('[') && t.endsWith(']')) {
      const out: number[] = []
      for (const p of splitTop(t.slice(1, -1))) {
        const f = /^-?\d+\.\d*(e-?\d+)?$/.test(p) ? Number(p) : null
        const v = f !== null ? f : this.int(p)
        if (typeof v === 'string') return v
        out.push(v)
      }
      return out
    }
    const v = this.eval(t)
    if (typeof v === 'string') return v
    if (v.kind === 'buf') return Array.from(v.bytes)
    return `${t} isn't a list`
  }

  private call(fn: string, args: string[]): Val | string {
    if (fn === 'len') {
      const v = this.eval(args[0] ?? '')
      if (typeof v === 'string') return v
      if (v.kind !== 'buf') return `len() of a number`
      return { kind: 'int', v: v.bytes.length / v.itemsize }
    }
    if (fn === 'ord') {
      const b = literalBytes(args[0] ?? '')
      return b && b.length ? { kind: 'int', v: b[0] } : `the workbench can't work out ord(${args[0]})`
    }
    if (fn === 'int') {
      const v = this.int(args[0] ?? '0')
      return typeof v === 'number' ? { kind: 'int', v } : v
    }
    if (fn === 'range') {
      const nums = args.map((a) => this.int(a))
      const bad = nums.find((n) => typeof n === 'string')
      if (bad !== undefined) return bad as string
      const [a, b] = nums.length === 1 ? [0, nums[0] as number] : [nums[0] as number, nums[1] as number]
      const out = new Uint8Array(Math.max(0, b - a))
      for (let i = 0; i < out.length; i++) out[i] = (a + i) & 0xff
      return { kind: 'buf', bytes: out, itemsize: 1, writable: false }
    }
    if (fn === 'bytearray' || fn === 'bytes') {
      const writable = fn === 'bytearray'
      if (!args.length) return { kind: 'buf', bytes: new Uint8Array(0), itemsize: 1, writable }
      const n = /^[\d_x]+$|^0x/i.test(args[0]) ? this.int(args[0]) : null
      if (typeof n === 'number') return { kind: 'buf', bytes: new Uint8Array(Math.max(0, n)), itemsize: 1, writable }
      const src = args[0].trim().startsWith('[') ? this.list(args[0]) : this.eval(args[0])
      if (typeof src === 'string') return src
      if (Array.isArray(src)) return { kind: 'buf', bytes: Uint8Array.from(src.map((x) => x & 0xff)), itemsize: 1, writable }
      if (src.kind === 'int') return { kind: 'buf', bytes: new Uint8Array(Math.max(0, src.v)), itemsize: 1, writable }
      return { kind: 'buf', bytes: Uint8Array.from(src.bytes), itemsize: 1, writable }
    }
    // array("i", [...])
    const code = literalBytes(args[0] ?? '')
    const type = code && code.length === 1 ? String.fromCharCode(code[0]) : ''
    const size = ITEM_SIZES[type]
    if (!size) return `the workbench can't work out array type ${args[0]}`
    const items = args[1] ? this.list(args[1]) : []
    if (typeof items === 'string') return items
    const out = new Uint8Array(items.length * size)
    items.forEach((x, i) => {
      const bits = type === 'f' ? floatToBits(x) : x >>> 0
      for (let k = 0; k < size; k++) out[i * size + k] = (bits >>> (8 * k)) & 0xff
    })
    return { kind: 'buf', bytes: out, itemsize: size, writable: true }
  }
}

/** Assignments in the file before `line` (the last one of each name wins). */
function varsBefore(lines: string[], line: number, skip: (ln: number) => boolean): Map<string, string> {
  const vars = new Map<string, string>()
  for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
    if (skip(i + 1)) continue
    const m = /^\s*([A-Za-z_]\w*)\s*=(?!=)\s*(.+?)\s*(#.*)?$/.exec(lines[i])
    if (m) vars.set(m[1], m[2])
  }
  return vars
}

/** The first call to `name` in the file, outside its own definition. */
export function findCall(source: string, name: string, skip: (line: number) => boolean): FoundCall | null {
  const lines = source.split(/\r?\n/)
  const re = new RegExp(`(?<![\\w.])${name}\\s*\\(`, 'g')
  for (let i = 0; i < lines.length; i++) {
    if (skip(i + 1) || /^\s*(#|def\s)/.test(lines[i])) continue
    for (const m of lines[i].matchAll(re)) {
      const open = m.index! + m[0].length - 1
      const body = inside(lines[i], open)
      if (body === null) continue
      return { line: i + 1, text: `${name}(${body})`, args: splitTop(body) }
    }
  }
  return null
}

/** Work out one argument's value, from the file's assignments before `line`. */
export function guessArg(source: string, line: number, expr: string, skip: (line: number) => boolean): ArgGuess {
  const env = new Env(varsBefore(source.split(/\r?\n/), line, skip))
  const v = env.eval(expr)
  if (typeof v === 'string') return { expr, value: null, problem: v }
  if (v.kind === 'int') return { expr, value: v.v }
  const name = /^[A-Za-z_]\w*$/.test(expr.trim()) ? expr.trim() : 'buffer'
  return { expr, value: { name, bytes: v.bytes, itemsize: v.itemsize, writable: v.writable } }
}
