/**
 * Send project to board, optionally as compiled .mpy (#1479): the part that
 * touches the disk, the compiler and the board. Decisions live in
 * `shared/compiled-send.ts`.
 */
import {
  COMPILED_SEND_KEY,
  contentsPlan,
  fallBackToSource,
  formatMatches,
  headerFormat,
  marchForBoard,
  planSend,
  usesNativeCode,
  type SendItem
} from '../../../shared/compiled-send'
import type { BoardCapabilities } from '../../../shared/refactor/types'
import { writeAtomically } from '../../../shared/atomic-write'
import type { TransferPlan } from '../../../shared/transfer-plan'
import { deviceAtomicOps, planUploadOf, type TransferReporter } from './folder-transfer'

/** Ask the shell to open the Send project dialog (palette, folder upload). */
export const SEND_PROJECT_EVENT = 'snakie:send-project'

export function openSendProject(folder?: string): void {
  window.dispatchEvent(new CustomEvent(SEND_PROJECT_EVENT, { detail: { folder } }))
}

/** The tick box, remembered per project folder. */
export function loadCompiledChoice(folder: string): boolean {
  try {
    return window.localStorage.getItem(COMPILED_SEND_KEY + folder) === '1'
  } catch {
    return false
  }
}

export function saveCompiledChoice(folder: string, on: boolean): void {
  try {
    window.localStorage.setItem(COMPILED_SEND_KEY + folder, on ? '1' : '0')
  } catch {
    // Storage off: the choice lasts for this dialog only.
  }
}

export interface PreparedSend {
  plan: TransferPlan
  items: SendItem[]
  /** Compiled bytes by local path. */
  bytes: Map<string, Uint8Array>
  /** One line under the list: matched, or why files go as source. */
  note: string | null
  /** True when the note is a reason things went as source. */
  noteIsWarning: boolean
}

type MpyApi = {
  compileText?: (
    name: string,
    source: string,
    march?: string | null
  ) => Promise<{ ok: true; mpy: Uint8Array } | { ok: false; error: string }>
}

const baseName = (p: string): string => p.split(/[/\\]/).pop() ?? p

/** Plan the send and, when compiling, compile every file that can be. */
export async function prepareSend(
  localRoot: string,
  deviceDir: string,
  compiled: boolean,
  caps: BoardCapabilities | undefined,
  /** The whole project: its contents go into `deviceDir`, so main.py runs at boot. */
  asContents = false
): Promise<PreparedSend> {
  const folderPlan = await planUploadOf(localRoot, deviceDir)
  const plan = asContents ? contentsPlan(folderPlan, deviceDir) : folderPlan
  let items = planSend(plan.files, compiled)
  const bytes = new Map<string, Uint8Array>()
  if (!compiled || !items.some((i) => i.mode === 'compile'))
    return { plan, items, bytes, note: null, noteIsWarning: false }

  const mpy = (window.api as unknown as { mpy?: MpyApi }).mpy
  if (!mpy?.compileText) {
    items = items.map((i) => (i.mode === 'compile' ? fallBackToSource(i, 'sent as source') : i))
    return { plan, items, bytes, note: "This version of Snakie can't compile here, so files go as source.", noteIsWarning: true }
  }

  let note: string | null = null
  let warning = false
  const out: SendItem[] = []
  for (const item of items) {
    if (item.mode !== 'compile') {
      out.push(item)
      continue
    }
    let source: string
    try {
      source = await window.api.fs.readFile(item.local)
    } catch (err) {
      out.push(fallBackToSource(item, `couldn't read it: ${(err as Error).message}`))
      continue
    }
    const native = usesNativeCode(source)
    const march = native ? marchForBoard(caps ?? {}) : null
    if (native && !march) {
      out.push(fallBackToSource(item, 'has native code; connect the board so Snakie knows its chip'))
      continue
    }
    const res = await mpy.compileText(baseName(item.local), source, march)
    if (!res.ok) {
      out.push(fallBackToSource(item, res.error))
      continue
    }
    const match = formatMatches(caps?.mpy, headerFormat(res.mpy), native)
    if (!match.ok) {
      out.push(fallBackToSource(item, native ? 'native code needs a matching MicroPython' : 'sent as source'))
      if (!warning || !native) {
        note = match.note
        warning = true
      }
      continue
    }
    if (!warning) note = match.note
    bytes.set(item.local, res.mpy)
    out.push(item)
  }
  return { plan, items: out, bytes, note, noteIsWarning: warning }
}

/** Write a prepared send to the board, then remove the stale copies. */
export async function runSend(
  prep: PreparedSend,
  report: TransferReporter,
  isCancelled: () => boolean = () => false
): Promise<{ ok: boolean; error?: string; sent: number }> {
  for (const dir of prep.plan.dirs) {
    if (isCancelled()) return { ok: false, error: 'Cancelled.', sent: 0 }
    try {
      await window.api.device.mkdir(dir)
    } catch {
      // Already there.
    }
  }
  let sent = 0
  const total = prep.items.length
  for (let i = 0; i < total; i++) {
    if (isCancelled()) return { ok: false, error: 'Cancelled.', sent }
    const item = prep.items[i]
    const label = item.mode === 'compile' ? `${item.label} → ${baseName(item.device)}` : item.label
    report({ index: i, total, label, state: 'copying' })
    try {
      const data = prep.bytes.get(item.local) ?? (await window.api.fs.readFileBytes(item.local))
      await writeAtomically(deviceAtomicOps, item.device, data.length, (tmp) =>
        window.api.device.writeFileBytes(tmp, data)
      )
      if (item.stale) {
        // The copy that would shadow (or sit beside) this one. Missing is normal.
        try {
          await window.api.device.stat(item.stale)
          await window.api.device.remove(item.stale)
        } catch {
          // Not there.
        }
      }
      sent++
      report({ index: i, total, label, state: 'done' })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      report({ index: i, total, label, state: 'error', error: message })
      return { ok: false, error: `${item.label}: ${message}`, sent }
    }
  }
  return { ok: true, sent }
}
