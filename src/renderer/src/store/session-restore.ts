/**
 * SESSION RESTORE (#266) — reopen the previously-open files on launch, with a
 * crash-guard so a file that breaks startup can't wedge the app.
 * =============================================================================
 *
 * We persist the list of open LOCAL file paths + which was active, and reopen
 * them next launch. Device files are deliberately NOT persisted — they need a
 * connected board and a re-read would fail without one.
 *
 * UNSAVED BUFFERS. A tab that was never saved (an edited `main.py` starter, a
 * New file) exists nowhere but here, and on the web it is how most people work.
 * Leaving those out is why Snakie used to come back to an empty editor, so their
 * text is kept too (`buffers`), within a size budget so a huge paste can't fill
 * `localStorage`. An untouched buffer is not kept: it holds nothing of theirs,
 * and the starter rules bring the starter back by themselves.
 *
 * FOLDERS WAITING FOR ACCESS (web). A browser asks again before a folder from
 * an earlier visit can be read, so at launch its files can't be reopened yet.
 * Those paths are CARRIED: kept in the saved session (not wiped by the first
 * save after launch) and reopened as soon as the folder is opened again.
 *
 * CRASH-GUARD: before restoring we set a "restoring" marker and only clear it
 * once the app has been up and stable for a moment. If a launch finds the marker
 * still set, the previous restore never finished (a file crashed the renderer),
 * so we SKIP restore this time and clear the marker — the app opens clean and
 * the student does nothing. Self-healing, which matters in a locked-down
 * classroom where nobody knows a recovery keystroke.
 *
 * STORAGE: everything lives in `localStorage`, which Electron keeps in the app's
 * per-user `userData` partition — writable without admin rights and part of the
 * roaming profile, so it works on a locked-down school image with no elevation.
 *
 * Pure + storage-injected (no direct `window`) so it unit-tests in node.
 */

/** Minimal storage shape (mirrors the layout store's StorageLike). */
export interface SessionStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** What we remember between launches. */
export interface PersistedSession {
  /** Absolute paths of the open LOCAL files, in tab order. */
  paths: string[]
  /** The active file's path, or null. */
  activePath: string | null
  /** Unsaved, never-saved buffers, in tab order (absent in older sessions). */
  buffers?: PersistedBuffer[]
  /** Index into `buffers` of the active tab, when the active tab is a buffer. */
  activeBuffer?: number | null
}

/** An unsaved buffer, as much of it as a relaunch needs. */
export interface PersistedBuffer {
  name: string
  content: string
}

/** Largest single buffer kept (characters). Bigger ones are left out. */
export const BUFFER_MAX_CHARS = 200_000
/** Most buffer text kept in all (characters), so storage never fills up. */
export const BUFFERS_TOTAL_MAX_CHARS = 1_000_000

export const SESSION_KEY = 'snakie.session.v1'
/** The crash-guard marker: present while a restore is in-flight/unconfirmed. */
export const RESTORE_GUARD_KEY = 'snakie.session.restoring'

/** A file with the fields we serialise from (a subset of OpenFile). */
interface SerialisableFile {
  source: 'local' | 'device'
  path: string
  id: string
  name?: string
  content?: string
  dirty?: boolean
  binary?: boolean
}

/** Is this tab an unsaved buffer worth keeping (pure)? */
function keepsBuffer(f: SerialisableFile): boolean {
  return (
    f.source === 'local' &&
    !f.path &&
    f.dirty === true &&
    !f.binary &&
    typeof f.name === 'string' &&
    typeof f.content === 'string' &&
    f.content.length <= BUFFER_MAX_CHARS
  )
}

/**
 * Build the persistable session from the open files + active id (pure).
 * `carried` are paths that could not be reopened yet (a folder waiting for
 * access): they stay in the session, after the open files, until they can.
 */
export function serialiseSession(
  files: readonly SerialisableFile[],
  activeId: string | null,
  carried: readonly string[] = []
): PersistedSession {
  const local = files.filter((f) => f.source === 'local' && f.path)
  const active = local.find((f) => f.id === activeId)
  const paths = local.map((f) => f.path)
  for (const p of carried) if (p && !paths.includes(p)) paths.push(p)
  const buffers: PersistedBuffer[] = []
  let activeBuffer: number | null = null
  let budget = BUFFERS_TOTAL_MAX_CHARS
  for (const f of files) {
    if (!keepsBuffer(f)) continue
    const content = f.content as string
    if (content.length > budget) continue
    budget -= content.length
    if (f.id === activeId) activeBuffer = buffers.length
    buffers.push({ name: f.name as string, content })
  }
  return {
    paths,
    activePath: active?.path ?? null,
    ...(buffers.length > 0 ? { buffers, activeBuffer } : {})
  }
}

/** Does the session have anything to reopen? (pure) */
export function sessionIsEmpty(session: PersistedSession | null): boolean {
  return !session || (session.paths.length === 0 && (session.buffers?.length ?? 0) === 0)
}

/** Persist the session (best-effort — storage may be full/disabled). */
export function saveSession(
  storage: SessionStorage,
  files: readonly SerialisableFile[],
  activeId: string | null,
  carried: readonly string[] = []
): void {
  try {
    const session = serialiseSession(files, activeId, carried)
    if (sessionIsEmpty(session)) storage.removeItem(SESSION_KEY)
    else storage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    // ignore
  }
}

/**
 * Which failed paths to carry (pure): those inside the folder that is waiting
 * for access again (`pendingFolder`, the web's re-grant offer — null on the
 * desktop, where a file that won't open has really gone).
 */
export function pathsToCarry(failed: readonly string[], pendingFolder: string | null): string[] {
  if (!pendingFolder) return []
  const root = pendingFolder.replace(/[/\\]+$/, '')
  return failed.filter((p) => p === root || p.startsWith(root + '/') || p.startsWith(root + '\\'))
}

/** Read the persisted session, or null when absent/corrupt. */
export function readSession(storage: SessionStorage): PersistedSession | null {
  try {
    const raw = storage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedSession>
    if (!parsed || !Array.isArray(parsed.paths)) return null
    const paths = parsed.paths.filter((p): p is string => typeof p === 'string' && p.length > 0)
    const activePath = typeof parsed.activePath === 'string' ? parsed.activePath : null
    const buffers = Array.isArray(parsed.buffers)
      ? parsed.buffers.filter(
          (b): b is PersistedBuffer =>
            !!b && typeof b.name === 'string' && b.name.length > 0 && typeof b.content === 'string'
        )
      : []
    if (buffers.length === 0) return { paths, activePath }
    const ab = parsed.activeBuffer
    const activeBuffer = typeof ab === 'number' && ab >= 0 && ab < buffers.length ? ab : null
    return { paths, activePath, buffers, activeBuffer }
  } catch {
    return null
  }
}

/**
 * The crash-guard decision for this launch (pure read):
 *  - `'recover'` — a marker from last time is still set ⇒ the previous restore
 *    crashed; SKIP restore this launch.
 *  - `'safe'` — no marker ⇒ it's safe to restore.
 */
export function restoreMode(storage: SessionStorage): 'safe' | 'recover' {
  try {
    return storage.getItem(RESTORE_GUARD_KEY) ? 'recover' : 'safe'
  } catch {
    return 'recover' // if we can't even read, don't risk a crash loop
  }
}

/** Arm the crash-guard immediately before restoring. */
export function markRestoreStart(storage: SessionStorage): void {
  try {
    storage.setItem(RESTORE_GUARD_KEY, '1')
  } catch {
    // ignore
  }
}

/** Clear the crash-guard once the app has proven stable. */
export function markRestoreDone(storage: SessionStorage): void {
  try {
    storage.removeItem(RESTORE_GUARD_KEY)
  } catch {
    // ignore
  }
}

/** How long the app must stay up (ms) before we trust the restore + clear the guard. */
export const RESTORE_STABLE_MS = 4000
