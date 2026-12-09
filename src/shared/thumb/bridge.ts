import { findAsmThumbFunctions } from '../asm-thumb'
import { runToEnd, type ThumbArg } from './emulator'
import { readThumbFile, type ThumbProgram } from './program'

/**
 * `@micropython.asm_thumb` ON THE VIRTUAL BOARD (Kev's pick 2A, 2026-12-09).
 * =============================================================================
 *
 * The virtual board's MicroPython is a WebAssembly build: it has no inline
 * assembler, so an asm_thumb function used to stop the whole program. Now,
 * before a program goes to the virtual board, each asm_thumb function is
 * swapped for a one-line Python stub that hands its arguments to Snakie's Arm
 * emulator (the same one the assembler workbench steps through) through the
 * WebAssembly port's `js` module, then copies changed buffers back.
 *
 * Line numbers are kept: the decorator becomes a blank line, the stub sits on
 * the `def` line and the body lines go blank, so a traceback still points at
 * the right line of your file.
 *
 * It runs as a Pico 2 (Cortex-M33) would: that chip accepts every instruction
 * the Pico's accepts, and more. The editor's assembler help still flags
 * Thumb-2 instructions a Pico (RP2040) board would refuse.
 */

/** The global the stub's Python module calls (set in the interpreter's worker). */
export const THUMB_GLOBAL = '__snakieThumb'
/**
 * The Python half, run once when the interpreter starts: it puts
 * `_snk_thumb_call` in builtins (so every module's stubs find it, and nothing
 * lands in your globals). It encodes the arguments, calls the emulator and
 * copies changed buffers back.
 */
export const THUMB_PY = `def _snk_thumb_setup():
    import js, json, binascii, builtins
    told = set()

    def enc(x):
        if isinstance(x, int):
            return {'i': int(x)}
        if isinstance(x, str):
            x = x.encode()
        w = isinstance(x, (bytearray, memoryview)) or type(x).__name__ == 'array'
        b = bytes(x)
        n = len(x)
        return {'b': binascii.hexlify(b).decode(), 's': (len(b) // n) if n else 1, 'w': w}

    def back(x, h, s):
        data = binascii.unhexlify(h)
        if isinstance(x, (bytearray, memoryview)):
            x[:] = data
            return
        import struct
        n = len(data) // s
        c = {1: 'b', 2: 'h', 4: 'i'}[s]
        for i, v in enumerate(struct.unpack('<%d%s' % (n, c), data)):
            try:
                x[i] = v
            except OverflowError:
                x[i] = v & ((1 << (8 * s)) - 1)

    def call(name, src, args):
        r = json.loads(js.${THUMB_GLOBAL}(src, name, json.dumps([enc(a) for a in args])))
        if not r['ok']:
            raise RuntimeError(r['error'])
        for i, h in enumerate(r['bufs']):
            if h is not None:
                back(args[i], h, r['sizes'][i])
        if name not in told:
            told.add(name)
            print("(Snakie ran %s() in its Arm emulator, as a Pico 2 would: %d cycles)" % (name, r['cycles']))
        return r['v']

    builtins._snk_thumb_call = call

_snk_thumb_setup()
del _snk_thumb_setup
`

/** A Python string literal (JSON's is one; escape the two line separators Python would end a line at). */
const pyString = (s: string): string => JSON.stringify(s).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`)

/** Swap every asm_thumb function for a stub. Code without any comes back unchanged. */
export function bridgeAsmThumb(code: string): string {
  const fns = findAsmThumbFunctions(code)
  if (!fns.length) return code
  const lines = code.split(/\r?\n/)
  for (const fn of fns) {
    // The decorator (and anything between it and the def) is the line(s) above the def.
    let d = fn.defLine - 2
    while (d >= 0 && /^\s*@/.test(lines[d])) {
      if (/^\s*@micropython\.asm_thumb\b/.test(lines[d])) lines[d] = ''
      d--
    }
    const defText = lines[fn.defLine - 1]
    const indent = /^\s*/.exec(defText)![0]
    // Blank lines first, so the emulator's line numbers are the file's.
    const src = '\n'.repeat(Math.max(0, fn.defLine - 2)) + ['@micropython.asm_thumb', defText.trim(), ...lines.slice(fn.bodyStart - 1, fn.bodyEnd).map((l) => l.replace(new RegExp(`^${indent}`), ''))].join('\n')
    lines[fn.defLine - 1] = `${indent}def ${fn.name}(*a): return _snk_thumb_call(${pyString(fn.name)}, ${pyString(src)}, a)`
    for (let ln = fn.bodyStart; ln <= fn.bodyEnd; ln++) lines[ln - 1] = ''
  }
  return lines.join('\n')
}

interface EncodedArg {
  i?: number
  b?: string
  s?: number
  w?: boolean
}

const cache = new Map<string, ThumbProgram | undefined>()

function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16)
  return out
}
function bytesToHex(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

/**
 * The JavaScript half, called from the stub's Python module: run the function
 * and answer in JSON. Line numbers in errors are the function's own, counted
 * from its def.
 */
export function thumbCallFromPython(src: string, name: string, argsJson: string): string {
  try {
    if (!cache.has(src)) {
      if (cache.size > 64) cache.clear()
      cache.set(src, readThumbFile(src, 'armv7m').find((p) => p.name === name))
    }
    const prog = cache.get(src)
    if (!prog) return JSON.stringify({ ok: false, error: `${name}(): Snakie couldn't read this asm_thumb function.` })
    // The stub's source starts with blank lines, so these are the file's line numbers.
    const lineWords = (line: number): string => ` on line ${line}`
    if (prog.error) return JSON.stringify({ ok: false, error: `${name}()${lineWords(prog.error.line)}: ${prog.error.message}` })
    const enc = JSON.parse(argsJson) as EncodedArg[]
    if (enc.length !== prog.params) {
      return JSON.stringify({ ok: false, error: `${name}() takes ${prog.params} argument${prog.params === 1 ? '' : 's'} but ${enc.length} were given` })
    }
    const args: ThumbArg[] = enc.map((e, i) => (e.b !== undefined ? { name: `argument ${i + 1}`, bytes: hexToBytes(e.b), itemsize: e.s ?? 1, writable: e.w ?? false } : (e.i ?? 0)))
    const r = runToEnd(prog, 'm33', args)
    if (r.state.fault) {
      return JSON.stringify({ ok: false, error: `${name}()${lineWords(r.state.fault.line)}: ${r.state.fault.message}` })
    }
    let bi = 0
    const bufs: (string | null)[] = []
    const sizes: number[] = []
    enc.forEach((e) => {
      if (e.b === undefined) {
        bufs.push(null)
        sizes.push(0)
        return
      }
      const now = bytesToHex(r.state.regions[bi++].bytes)
      bufs.push(e.w && now !== e.b ? now : null)
      sizes.push(e.s ?? 1)
    })
    return JSON.stringify({ ok: true, v: r.value, bufs, sizes, cycles: r.state.cycle })
  } catch (err) {
    return JSON.stringify({ ok: false, error: `${name}(): ${String((err as Error)?.message ?? err)}` })
  }
}

/** Put the JavaScript half where the Python module finds it. */
export function installThumbGlobal(scope: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): void {
  scope[THUMB_GLOBAL] = thumbCallFromPython
}
