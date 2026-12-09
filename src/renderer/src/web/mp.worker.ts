/**
 * MicroPython sim WEB WORKER — epic #267, Phase W1.
 * =============================================================================
 *
 * Runs the MicroPython WASM interpreter OFF the main thread, so a student's
 * `while True:` loop churns in the worker and the UI (editor, Stop button) stays
 * responsive. The main thread ({@link ./worker-runtime}) drives it over
 * postMessage: `init` boots the interpreter, `feed` streams REPL/Run input,
 * `run` executes a captured snippet. Interpreter output is buffered and flushed
 * on a short cadence as `out` messages.
 *
 * A tight loop with no `await` can't be interrupted from here (no
 * SharedArrayBuffer on GitHub Pages — needs cross-origin isolation), so the main
 * thread stops such a loop by terminating + reinitialising this worker (a fresh
 * REPL — the sim's RAM filesystem resets, exactly like a reconnect).
 */
import { loadMicroPython } from '@micropython/micropython-webassembly-pyscript/micropython.mjs'
import type { MicroPythonInstance } from '@micropython/micropython-webassembly-pyscript/micropython.mjs'
import mpWasmUrl from '@micropython/micropython-webassembly-pyscript/micropython.wasm?url'
import { delScratch } from '../../../shared/device-scratch'
import { SimOutputPump } from '../../../shared/sim-output-pump'
import { SIM_MACHINE_PY } from '../../../shared/sim-machine'
import { SIM_CIRCUITPY_PY } from '../../../shared/sim-circuitpython'
import { THUMB_PY, installThumbGlobal } from '../../../shared/thumb/bridge'
import { INSTRUMENTS_PY, SNAKIE_PY, TURTLE_PY } from './web-lib-sources'

type InMsg =
  | { type: 'init'; heapBytes?: number }
  | { type: 'feed'; id: number; data: string }
  | { type: 'run'; id: number; code: string }
  | { type: 'runStream'; id: number; code: string }

const enc = new TextEncoder()

/**
 * Write a text file into the sim's in-memory VFS via a hex-encoded snippet
 * (MicroPython has no bulk file API from JS). The hex + paths are all ASCII, so
 * `JSON.stringify` yields valid Python string literals.
 */
const writeVfsFile = (mpi: MicroPythonInstance, path: string, source: string): void => {
  const hex = Array.from(enc.encode(source))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  const dir = path.slice(0, path.lastIndexOf('/')) || '/'
  mpi.runPython(
    [
      `import os`,
      `try:`,
      `    os.mkdir(${JSON.stringify(dir)})`,
      `except OSError:`,
      `    pass`,
      `_snk_d = bytes.fromhex(${JSON.stringify(hex)})`,
      `_snk_f = open(${JSON.stringify(path)}, 'wb')`,
      `_snk_f.write(_snk_d)`,
      `_snk_f.close()`,
      delScratch('_snk_d', '_snk_f')
    ].join('\n')
  )
}

/**
 * Seed `/lib/instruments.py` + `/lib/snakie.py` + `/lib/turtle.py` so
 * `import instruments` / `from snakie import Servo` / `from turtle import
 * forward` all work with no install step. The RAM VFS resets on a worker
 * reboot (Stop), so this re-runs on every init — exactly like a reconnect.
 */
const installLibrary = (mpi: MicroPythonInstance): void => {
  writeVfsFile(mpi, '/lib/instruments.py', INSTRUMENTS_PY)
  writeVfsFile(mpi, '/lib/snakie.py', SNAKIE_PY)
  writeVfsFile(mpi, '/lib/turtle.py', TURTLE_PY)
}
let mp: MicroPythonInstance | null = null
// Posts a line the moment it is complete (see the pump): a `while True:` with
// `time.sleep` never yields to the flush timer below, so a timer alone left a
// running program's `print`s stuck in the worker until Stop (#1179).
const pump = new SimOutputPump((bytes) => postMessage({ type: 'out', bytes }))
const { collect, flush } = pump

// Pre-ready messages are queued, not dropped — dropping hung the caller's
// promise and leaked the busy count (Stop became a VFS wipe) (#501).
const queuedEarly: InMsg[] = []
self.onmessage = async (e: MessageEvent<InMsg>): Promise<void> => {
  if (e.data?.type !== 'init' && !mp) {
    queuedEarly.push(e.data)
    return
  }
  const msg = e.data
  if (msg.type === 'init') {
    mp = await loadMicroPython({
      url: mpWasmUrl,
      linebuffer: false,
      stdout: collect,
      stderr: collect,
      // The GC heap the interpreter starts with (#901). Omitted → the port's own
      // 1 MB default. It is fixed here, at `mp_js_init` — which is why changing
      // it costs a restart rather than applying to a live session.
      ...(msg.heapBytes ? { heapsize: msg.heapBytes } : {})
    })
    setInterval(flush, 24)
    // The WASM port has no `machine` module — install a simulated one so
    // `from machine import Pin` (every lesson's first line) works.
    try {
      mp.runPython(SIM_MACHINE_PY)
    } catch {
      /* best-effort — a missing machine stub just means the ImportError returns */
    }
    // CircuitPython's hardware modules (board, digitalio, pwmio, …) on top of
    // that machine, so CircuitPython code runs on the sim too.
    try {
      mp.runPython(SIM_CIRCUITPY_PY)
    } catch {
      /* best-effort — without it CircuitPython imports fail as before */
    }
    // asm_thumb functions run in Snakie's Arm emulator (#1471): the stubs the
    // program runner swaps in call it through the port's `js` module.
    try {
      installThumbGlobal()
      mp.runPython(THUMB_PY)
    } catch {
      /* best-effort — without it an asm_thumb program stops as before */
    }
    // Seed the bundled `instruments` + `snakie` libraries into the VFS so the
    // demos' `from snakie import Servo` / `import instruments` just work (#267).
    try {
      installLibrary(mp)
    } catch {
      /* best-effort — the install banner can still write them on demand */
    }
    mp.replInit()
    flush()
    postMessage({ type: 'ready' })
    // Drain anything that raced the load — order preserved.
    while (queuedEarly.length > 0)
      void self.onmessage?.(new MessageEvent('message', { data: queuedEarly.shift() }))
    return
  }
  if (!mp) return
  if (msg.type === 'feed') {
    try {
      for (const byte of enc.encode(msg.data)) {
        await mp.replProcessCharWithAsyncify(byte)
      }
      flush()
      postMessage({ type: 'done', id: msg.id })
    } catch (err) {
      flush()
      postMessage({ type: 'done', id: msg.id, error: String(err) })
    }
    return
  }
  if (msg.type === 'run') {
    pump.beginCapture()
    try {
      mp.runPython(msg.code)
      postMessage({ type: 'result', id: msg.id, value: pump.captured() })
    } catch (err) {
      postMessage({ type: 'result', id: msg.id, error: String(err) })
    } finally {
      pump.endCapture()
    }
  }
  // Run a whole user PROGRAM with its output STREAMING to the terminal (#612):
  // execute directly (no REPL echo, no paste-mode `===` framing). A Python
  // exception's traceback streams via the stderr → collect path, so it's not
  // surfaced as a transport error.
  if (msg.type === 'runStream') {
    flush()
    try {
      mp.runPython(msg.code)
    } catch (err) {
      // `runPython` throws a Python exception WITHOUT printing the traceback to
      // stderr — surface it to the terminal so the user still sees the error.
      const text = String((err as Error)?.message ?? err)
      collect(enc.encode(text.endsWith('\n') ? text : text + '\n'))
    } finally {
      // A fresh friendly-REPL prompt so the user sees the REPL is ready for
      // another command after the program finishes (#612).
      collect(enc.encode('\r\n>>> '))
      flush()
      postMessage({ type: 'done', id: msg.id })
    }
  }
}
