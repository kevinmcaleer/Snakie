/**
 * Python linting worker for the web build (#1615).
 *
 * Runs ruff's WebAssembly build (`@astral-sh/ruff-wasm-web`, about 11 MB) off
 * the main thread, so typing never waits on a lint. The `.wasm` is a static
 * asset of the web bundle, fetched the first time a `.py` file is linted and
 * cached by the service worker after that (runtime rule in vite.web.config.ts,
 * not the precache: plenty of sessions never open a Python file).
 *
 * One request in, one reply out: `{ id, source }` -> `{ id, findings }` (ruff's
 * own shape; `shared/ruff-lint.ts` maps it) or `{ id, error }`.
 */
import init, { PositionEncoding, Workspace } from '@astral-sh/ruff-wasm-web'
import ruffWasmUrl from '@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm?url'
import { RUFF_SETTINGS } from '../../../shared/ruff-lint'

export interface RuffWorkerRequest {
  id: number
  source: string
}

export type RuffWorkerReply = { id: number; findings: unknown } | { id: number; error: string }

let workspace: Promise<Workspace> | null = null
const ready = (): Promise<Workspace> => {
  workspace ??= init({ module_or_path: ruffWasmUrl })
    // Monaco's columns count UTF-16 code units, so ask ruff for the same.
    .then(() => new Workspace(RUFF_SETTINGS, PositionEncoding.Utf16))
    .catch((err) => {
      // Don't keep a failure: offline on the first try, cached on the next.
      workspace = null
      throw err
    })
  return workspace
}

self.onmessage = async (e: MessageEvent<RuffWorkerRequest>): Promise<void> => {
  const { id, source } = e.data
  try {
    const ws = await ready()
    postMessage({ id, findings: ws.check(source) } satisfies RuffWorkerReply)
  } catch (err) {
    postMessage({
      id,
      error: err instanceof Error ? err.message : String(err)
    } satisfies RuffWorkerReply)
  }
}
