/**
 * Python linting in the browser (#1615): the web half of `window.api.plugins`.
 * =============================================================================
 *
 * On desktop the bundled `python_linter` plugin runs ruff with the Python on
 * the computer. A browser has no Python and no plugin host, so `plugins` stayed
 * the fallback stub and `.py` files got no lint at all on app.snakie.org.
 *
 * This answers the three calls the editors make for linting with ruff's
 * WebAssembly build in a worker (`ruff.worker.ts`):
 *
 *  - `status()`   says the linter is there (the editors gate on `pythonFound`);
 *  - `lint(ctx)`  lints the file, mapped by `shared/ruff-lint.ts` to the same
 *                 diagnostics the desktop plugin returns;
 *  - `runCommand('python_linter.status')` names the tool as `ruff`, so the
 *                 Problems panel never asks a web user to install ruff.
 *
 * Everything else on `plugins` (the plugin list, plugin commands, pose sync)
 * keeps the fallback stub.
 */
import { isLintablePython, ruffToDiagnostics } from '../../../shared/ruff-lint'
import type { Diagnostic } from '../../../main/plugins/types'
import type { RuffWorkerReply, RuffWorkerRequest } from './ruff.worker'

interface LintContext {
  file?: { name?: string; content?: string }
}

/** The worker, spawned on the first lint and then kept (it holds the WASM). */
class RuffWorker {
  private worker: Worker | null = null
  private nextId = 1
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >()

  private spawn(): Worker {
    const worker = new Worker(new URL('./ruff.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<RuffWorkerReply>): void => {
      const msg = e.data
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if ('error' in msg) p.reject(new Error(msg.error))
      else p.resolve(msg.findings)
    }
    // A worker that never loads would otherwise leave every lint hanging; fail
    // them and let the next lint start a fresh one.
    worker.onerror = (e: ErrorEvent): void => {
      const err = new Error(e.message || 'the Python linter failed to load')
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
      if (this.worker === worker) this.worker = null
      worker.terminate()
    }
    return worker
  }

  check(source: string): Promise<unknown> {
    this.worker ??= this.spawn()
    const id = this.nextId++
    const req: RuffWorkerRequest = { id, source }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker?.postMessage(req)
    })
  }
}

export function createWebLintApi(): Record<string, unknown> {
  const ruff = new RuffWorker()
  return {
    status: async () => ({ pythonFound: true, python: 'ruff (WebAssembly)' }),
    lint: async (ctx: LintContext): Promise<{ diagnostics: Diagnostic[] }> => {
      const name = ctx?.file?.name ?? ''
      if (!isLintablePython(name)) return { diagnostics: [] }
      const findings = await ruff.check(ctx.file?.content ?? '')
      return { diagnostics: ruffToDiagnostics(findings) }
    },
    runCommand: async (command: string) =>
      command === 'python_linter.status'
        ? { actions: [{ type: 'message', level: 'info', text: 'ruff' }] }
        : { actions: [] }
  }
}
