/**
 * Send project as compiled .mpy (#1479, epic #1471): the decisions, pure.
 *
 * A project sent "compiled" puts `robot.mpy` on the board instead of
 * `robot.py`. It loads faster, uses less RAM (the board skips compiling), and
 * the source stays on this computer. Three rules make that safe:
 *
 * - **main.py and boot.py stay source.** The board runs those two by NAME at
 *   start-up and never looks for a `.mpy` of them.
 * - **The other copy is removed.** MicroPython imports `foo.py` in preference to
 *   `foo.mpy` (`stat_file_py_or_mpy`), so a stale `.py` left on the board would
 *   silently win over the new `.mpy`. Sending source again removes a stale
 *   `.mpy` for the same tidiness.
 * - **The format must match the firmware.** A `.mpy` whose version the
 *   firmware doesn't load is an ImportError at run time. When the board says it
 *   wants a different version, everything goes as source instead, and the
 *   dialog says why.
 */
import { MPY_ARCHITECTURES } from './mpy-info'
import { MPY_MARCHES, mpyPathFor } from './mpy-compile'
import type { TransferPlan } from './transfer-plan'

/** One file a plan copies (what `transfer-plan` produces). */
export interface SendFile {
  local: string
  device: string
  label: string
}

export type SendMode = 'source' | 'compile' | 'copy'

export interface SendItem extends SendFile {
  mode: SendMode
  /** Why a `.py` goes as source although compiling is on. */
  reason?: string
  /** A copy on the board that would shadow or duplicate this one, removed after. */
  stale?: string
}

/** The two files the board runs by name at start-up. */
export function keepsSource(devicePath: string): boolean {
  return /(^|\/)(main|boot)\.py$/i.test(devicePath)
}

const isPy = (p: string): boolean => /\.py$/i.test(p)

/** What happens to each file, before anything is compiled. */
export function planSend(files: readonly SendFile[], compiled: boolean): SendItem[] {
  return files.map((f) => {
    if (!isPy(f.device)) return { ...f, mode: 'copy' }
    if (!compiled) return { ...f, mode: 'source', stale: keepsSource(f.device) ? undefined : mpyPathFor(f.device) }
    if (keepsSource(f.device)) return { ...f, mode: 'source', reason: 'kept as source' }
    return { ...f, mode: 'compile', device: mpyPathFor(f.device), stale: f.device }
  })
}

/** A file that compiling failed for goes as source instead, with the reason. */
export function fallBackToSource(item: SendItem, reason: string): SendItem {
  const py = item.device.replace(/\.mpy$/i, '.py')
  return { ...item, mode: 'source', device: py, reason, stale: mpyPathFor(py) }
}

/** The board's `sys.implementation._mpy`, unpacked. */
export interface MpyFormat {
  version: number
  sub: number
  /** Native architecture name, or 'none' for bytecode-only firmware. */
  arch: string
}

export function unpackMpy(mpy: number): MpyFormat {
  const archNo = mpy >> 10
  return {
    version: mpy & 0xff,
    sub: (mpy >> 8) & 0x3,
    arch: MPY_ARCHITECTURES[archNo] ?? 'none'
  }
}

/** The header of a `.mpy` the compiler just made: 'M', version, (arch << 2) | sub. */
export function headerFormat(bytes: Uint8Array): { version: number; sub: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0x4d) return null
  return { version: bytes[1], sub: bytes[2] & 0x3 }
}

/** `-march` for the board, from its `.mpy` arch, else its machine name. */
export function marchForBoard(board: { mpy?: number; machine?: string; asm?: string | null }): string | null {
  if (board.mpy) {
    const arch = unpackMpy(board.mpy).arch
    if ((MPY_MARCHES as readonly string[]).includes(arch)) return arch
  }
  const m = (board.machine ?? '').toLowerCase()
  if (/rp2040/.test(m)) return 'armv6m'
  if (/rp2350/.test(m)) return board.asm === 'rv32' ? 'rv32imc' : 'armv7emsp'
  if (/esp32-?(c3|c6|h2|p4)/.test(m)) return 'rv32imc'
  if (/esp32/.test(m)) return 'xtensawin'
  if (/esp8266/.test(m)) return 'xtensa'
  return null
}

/**
 * Can the compiler's `.mpy` load on this board?
 *
 * Bytecode only needs the same major version. Native code (native, viper,
 * asm) also needs the same sub-version, which `needsSub` asks for.
 */
export function formatMatches(
  board: number | undefined,
  compiler: { version: number; sub: number } | null,
  needsSub = false
): { ok: boolean; note: string } {
  if (!compiler) return { ok: false, note: "The compiler didn't produce a .mpy, so files go as source." }
  if (!board) return { ok: true, note: `Compiled as .mpy v${compiler.version}. The board didn't say which version it loads.` }
  const b = unpackMpy(board)
  if (b.version !== compiler.version)
    return {
      ok: false,
      note: `Your board loads .mpy v${b.version} and Snakie makes v${compiler.version}, so files go as source. Updating the board's MicroPython fixes it.`
    }
  if (needsSub && b.sub !== compiler.sub)
    return {
      ok: false,
      note: `Your board loads .mpy v${b.version}.${b.sub} and Snakie makes v${compiler.version}.${compiler.sub}, so files with native code go as source.`
    }
  return { ok: true, note: `Matched to your board (.mpy v${b.version}.${b.sub}${b.arch !== 'none' ? `, ${b.arch}` : ''}).` }
}

/** Does this source use native code (which needs a matching -march and sub-version)? */
export function usesNativeCode(source: string): boolean {
  return /^\s*@micropython\.(native|viper|asm_\w+)\b/m.test(source)
}

/**
 * Send a project's CONTENTS into `deviceDir`, not the folder itself.
 *
 * A folder copy puts `proj/main.py` on the board, which never runs at boot.
 * Sending the project means `main.py` lands at the top, where the board looks.
 */
export function contentsPlan(plan: TransferPlan, deviceDir: string): TransferPlan {
  const base = deviceDir.replace(/\/+$/, '')
  const move = (p: string): string => (p === plan.root ? base || '/' : `${base}${p.slice(plan.root.length)}`)
  return {
    ...plan,
    root: base || '/',
    dirs: plan.dirs.filter((d) => d !== plan.root).map(move),
    files: plan.files.map((f) => ({ ...f, device: move(f.device) }))
  }
}

/** Per-project memory of the tick box, keyed by the project folder. */
export const COMPILED_SEND_KEY = 'snakie.send.compiled:'
