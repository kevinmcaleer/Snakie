/**
 * Workspace store — the editor's document model and the shared integration
 * seam between the file browsers, the editor, and save/run actions.
 *
 * CONTRACT (later agents depend on this EXACT shape):
 *
 *   interface OpenFile {
 *     id: string                    // stable: `${source}:${path}`
 *     source: 'local' | 'device'
 *     path: string
 *     name: string                  // base name for tab labels
 *     content: string
 *     dirty: boolean                // unsaved edits pending
 *     isBlocks?: boolean            // a blocks program (#1008): the `.py` carries
 *                                   // a `snakie-blocks` footer we can read
 *     blocksConflict?: boolean      // its Python was hand-edited under an
 *                                   // unchanged footer — ask, never overwrite
 *   }
 *
 *   openFiles: OpenFile[]
 *   activeId: string | null
 *   currentFolder: string | null            // working folder for the local tree
 *
 *   openFile(source, path): Promise<void>   // reads via window.api.fs (local)
 *                                           // or window.api.device (device);
 *                                           // dedupes by source+path; sets active
 *   setActive(id): void
 *   closeFile(id): void
 *   updateContent(id, content): void        // marks dirty=true
 *   updateBlocks(id, code, workspace): void // the ONLY writer of a blocks buffer:
 *                                           // code + footer serialised together
 *   graduateToPython(id): void              // drop the footer, keep the Python
 *   saveFile(id): Promise<void>             // writes back (fs/device); clears dirty.
 *                                           // untitled local buffer -> Save As dialog
 *   newFile(): void                          // untitled local buffer
 *   openFolder(): Promise<void>              // native folder picker -> currentFolder
 *   openFolderPath(path): void               // re-root the local tree to `path`
 *                                           // (e.g. a breadcrumb ancestor)
 *   closeFolder(): void                      // close the project (no folder open)
 *   saveBufferTo(id, path): Promise<void>    // Save As to a known path
 *
 * Implemented as a React context + reducer (no external state dep). Consume via
 * the `useWorkspace()` hook below; wrap the app in <WorkspaceProvider>.
 *
 * Note: this file is `.ts` but contains JSX-free React via `createElement`, so
 * it can live under `store/` without a `.tsx` extension.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode
} from 'react'
import {
  saveSession,
  readSession,
  restoreMode,
  markRestoreStart,
  markRestoreDone,
  pathsToCarry,
  sessionIsEmpty,
  type SessionStorage
} from './session-restore'
import { armProject, heldProject, LAST_FOLDER_KEY } from '../lib/crash-start'
import {
  buildSnapshot,
  clearSnapshot,
  findSnapshot,
  maxUntitledNumber,
  restorePlan,
  writeSnapshot,
  type ReloadSnapshot
} from './reload-snapshot'
import { setWorkSaver } from '../lib/unsaved-work'
import { isReplacingProjectFiles } from '../lib/project-refresh'
import { isMpyFile } from '../../../shared/mpy-info'
import {
  hasBlocksFooter,
  parseBlocksFooter,
  stripBlocksFooter,
  writeBlocksFooter,
  type BlocksWorkspace
} from '../../../shared/blocks-doc'

export type FileSource = 'local' | 'device'

/**
 * Window event dispatched after a file is successfully saved (#178). The sync
 * store listens for this to auto-upload tagged local files on save — a decoupled
 * seam so the workspace store doesn't depend on the sync store.
 */
export const FILE_SAVED_EVENT = 'snakie:file-saved'

/** Detail payload of {@link FILE_SAVED_EVENT}. */
export interface FileSavedDetail {
  source: FileSource
  path: string
  content: string
}

/**
 * Announce a successful save so listeners react — file sync (#178) auto-uploads
 * tagged files, and the local file tree refreshes its listing (#491). Exported so
 * code that writes files outside `saveFile` (e.g. "New robot") can trigger the
 * same refresh.
 */
export function announceSaved(source: FileSource, path: string, content: string): void {
  window.dispatchEvent(
    new CustomEvent<FileSavedDetail>(FILE_SAVED_EVENT, { detail: { source, path, content } })
  )
}

/** localStorage key for the recent-folder list behind `File ▸ Open Recent` (#915). */
const RECENT_FOLDERS_KEY = 'snakie.recentFolders'

/** How many the list keeps. Matches the menu's slot count — a longer list would
 *  only ever be truncated on the way to the menu. */
export const RECENT_FOLDERS_MAX = 8

/** The recent folders, newest first. Never throws: storage may be off, and the
 *  value may be anything a previous version or another tab left there. */
export function readRecentFolders(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_FOLDERS_KEY) ?? '[]')
    return Array.isArray(raw)
      ? raw
          .filter((f): f is string => typeof f === 'string' && f.length > 0)
          .slice(0, RECENT_FOLDERS_MAX)
      : []
  } catch {
    return []
  }
}

/**
 * Move `folder` to the front of the recent list.
 *
 * Pure, so the MRU rule is testable: reopening a folder promotes it rather than
 * adding a duplicate, which is the difference between a useful list and eight
 * copies of the folder someone is working in.
 */
export function promoteRecentFolder(list: readonly string[], folder: string): string[] {
  if (!folder) return [...list]
  return [folder, ...list.filter((f) => f !== folder)].slice(0, RECENT_FOLDERS_MAX)
}

/** Persist (or clear) the last opened folder, and keep the recent list. */
function rememberFolder(folder: string | null): void {
  try {
    if (folder) {
      armProject(folder)
      window.localStorage.setItem(LAST_FOLDER_KEY, folder)
    } else window.localStorage.removeItem(LAST_FOLDER_KEY)
    if (folder) {
      window.localStorage.setItem(
        RECENT_FOLDERS_KEY,
        JSON.stringify(promoteRecentFolder(readRecentFolders(), folder))
      )
    }
  } catch {
    // ignore storage failures
  }
}

export interface OpenFile {
  /** Stable id derived from source+path (`${source}:${path}`). */
  id: string
  source: FileSource
  /** Absolute (local) or device path. Empty for unsaved untitled buffers. */
  path: string
  /** Base name shown in tab labels. */
  name: string
  content: string
  /** True when the buffer has unsaved edits. */
  dirty: boolean
  /**
   * The buffer does NOT hold this file's content (#964).
   *
   * A `.mpy` opens with no text on purpose: it is bytecode, reading it as UTF-8
   * would mangle it, and the Bytecode view fetches the real bytes itself (#875).
   * The empty string in `content` is therefore a placeholder, not the file — and
   * anything that writes `content` back would replace the file with nothing.
   *
   * Three writers did. Uploading gave a 0-byte file on the board, and ⌘S — which
   * #915 made work outside the editor — destroyed the `.mpy` on disk. So the
   * fact lives on the file itself rather than being re-derived from the
   * extension by each writer, because the writer that forgets to re-derive it is
   * the one that deletes somebody's work.
   */
  binary?: boolean
  /**
   * This is a BLOCKS PROGRAM (#1008, epic #1007): an ordinary `.py` that also
   * carries a `snakie-blocks` footer this build can read, so it opens on the
   * block canvas instead of in Monaco.
   *
   * Derived ONCE, at open time, from the footer — not from the extension, because
   * there isn't one to derive it from (a blocks file is a `.py` on purpose), and
   * not re-derived per render, because the tab strip and the editor router both
   * ask and neither should be inflating a payload to answer.
   */
  isBlocks?: boolean
  /**
   * The Python above the footer no longer matches the fingerprint the footer
   * recorded — somebody hand-edited the code (#1008).
   *
   * Carried on the file rather than resolved at open time because the choice is
   * the user's: keep the code and drop the blocks, or rebuild the code from the
   * blocks. Whichever they pick, nothing is overwritten until they pick it —
   * silently regenerating would delete the edit they came back for.
   */
  blocksConflict?: boolean
}

/**
 * Derive the blocks facts for a freshly-read buffer (#1008).
 *
 * `hasBlocksFooter` first so an ordinary `.py` — which is nearly every file —
 * costs one `indexOf` rather than a base64 decode and an inflate.
 *
 * Exported because it is the contract, not an implementation detail: every path
 * that puts text into a buffer (open, reload, generated buffer) must derive the
 * same two facts the same way, and a test has to be able to hold it to that.
 */
export function blocksFacts(content: string): Pick<OpenFile, 'isBlocks' | 'blocksConflict'> {
  if (!hasBlocksFooter(content)) return { isBlocks: false }
  const doc = parseBlocksFooter(content)
  // A footer we can't actually read is a plain `.py` — see `blocks-doc.ts`.
  if (!doc) return { isBlocks: false }
  return { isBlocks: true, blocksConflict: !doc.codeMatches }
}

/**
 * A request to reveal (scroll to + place the cursor on) a 1-based line in the
 * active editor. `seq` bumps on every request so the editor re-reveals the same
 * line on repeated clicks; consumers should react to `seq` changes, not just
 * `line`. Used by the Outline panel to navigate without cross-component refs.
 */
export interface RevealRequest {
  /** 1-based line number to reveal. */
  line: number
  /** Monotonic counter so identical lines still trigger a fresh reveal. */
  seq: number
}

export interface WorkspaceStore {
  openFiles: OpenFile[]
  activeId: string | null
  /** Latest editor reveal request, or null if none has been made yet. */
  revealRequest: RevealRequest | null
  /** The current working folder for the local file browser, or null. */
  currentFolder: string | null
  openFile: (source: FileSource, path: string) => Promise<void>
  setActive: (id: string) => void
  closeFile: (id: string) => void
  updateContent: (id: string, content: string) => void
  /**
   * The block canvas changed: re-serialise the generated code AND the workspace
   * into the buffer as ONE write (#1008).
   *
   * This is the only way a blocks buffer is ever written, and that is the whole
   * guarantee: a caller cannot save a `.py` whose footer says something else,
   * because it never gets to hand over just one of the two. Marks the buffer
   * dirty and clears any hand-edit conflict — editing the blocks IS choosing
   * the blocks.
   */
  updateBlocks: (id: string, code: string, workspace: BlocksWorkspace) => void
  /**
   * Drop the footer and keep the Python — the file becomes an ordinary `.py`
   * and the tab moves to Monaco (#1008).
   *
   * Two callers, one operation: resolving a hand-edit conflict in favour of the
   * code, and **Graduate to Python** (#1016), which is the same act done on
   * purpose. Leaves the buffer dirty so nothing is lost until the user saves.
   */
  graduateToPython: (id: string) => void
  /**
   * Adopt EXTERNALLY-changed file content into a CLEAN open buffer without
   * marking it dirty (#716: the placement bridge rewrites the project `.urdf`
   * on disk; a stale buffer's next save would erase the appended links). A
   * dirty buffer is the user's — the reducer refuses to touch it.
   */
  reloadContent: (id: string, content: string) => void
  saveFile: (id: string) => Promise<void>
  /** Write `id` to a NEW path, chosen from a dialog, and follow the buffer
   *  there (#915). Distinct from {@link saveFile}, which only raises a dialog
   *  for a buffer that has never had a path. */
  saveFileAs: (id: string) => Promise<void>
  /** Raise the file picker and open what it returns (#915). */
  openFileDialog: () => Promise<void>
  newFile: () => void
  /**
   * Open a NEW untitled tab pre-filled with `content` (named `name`) and make it
   * active. Used to drop a generated program — e.g. the Wi-Fi scan demo — into
   * the editor ready to run. The buffer is unsaved (Save prompts for a path).
   */
  openBuffer: (name: string, content: string) => void
  /**
   * Open the native folder picker and, on a non-null result, set it as the
   * current working folder (the local file browser lists it).
   */
  openFolder: () => Promise<void>
  /**
   * Re-root the local file browser to an existing folder `path` (no native
   * dialog). Used by the breadcrumb to open an ancestor of the current folder.
   */
  openFolderPath: (path: string) => void
  /**
   * Close the project: no folder open, the local tree empties and Electronics /
   * Build fall back to the scratch (not-saved) robot. Tabs of files INSIDE the
   * folder close too; the caller has already asked about unsaved ones.
   */
  closeFolder: () => void
  /**
   * Write an open buffer to `path` and keep editing it THERE — Save As with the
   * destination already decided (Save as project puts untitled buffers in the
   * new project's `code/`).
   */
  saveBufferTo: (id: string, path: string) => Promise<void>
  /** Ask the editor to scroll to and place the cursor on a 1-based `line`. */
  revealLine: (line: number) => void
}

interface State {
  openFiles: OpenFile[]
  activeId: string | null
  revealRequest: RevealRequest | null
  currentFolder: string | null
}

type Action =
  | { type: 'open'; file: OpenFile }
  | { type: 'setActive'; id: string }
  | { type: 'close'; id: string }
  | { type: 'updateContent'; id: string; content: string }
  | { type: 'updateBlocks'; id: string; code: string; workspace: BlocksWorkspace }
  | { type: 'graduateToPython'; id: string }
  | { type: 'reloadContent'; id: string; content: string }
  | { type: 'markSaved'; id: string; content: string }
  | { type: 'savedAs'; id: string; path: string; name: string; content: string }
  | { type: 'add'; file: OpenFile }
  | { type: 'revealLine'; line: number }
  | { type: 'setFolder'; folder: string | null }

/** Derive a stable document id from its source and path. */
function makeId(source: FileSource, path: string): string {
  return `${source}:${path}`
}

/** Base name of a path, handling both `/` and `\` separators. */
export function baseName(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : path
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'open': {
      // Dedupe by id, and then by PATH (#515).
      //
      // The id is normally `${source}:${path}`, so the two agree — except after
      // a Save As, which deliberately keeps the buffer's `untitled:` id to hold
      // the tab and its editor mounted, while giving it a real path. Opening
      // that same file from the Files tree then matched no id and made a SECOND
      // tab for one file, whose saves silently overwrote each other's.
      //
      // #915 put Save As on the menu with a shortcut, which turns that from a
      // corner into a normal Tuesday.
      const existing =
        state.openFiles.find((f) => f.id === action.file.id) ??
        (action.file.path
          ? state.openFiles.find(
              (f) => f.path === action.file.path && f.source === action.file.source
            )
          : undefined)
      if (existing) return { ...state, activeId: existing.id }
      return {
        ...state,
        openFiles: [...state.openFiles, action.file],
        activeId: action.file.id
      }
    }
    case 'add':
      return {
        ...state,
        openFiles: [...state.openFiles, action.file],
        activeId: action.file.id
      }
    case 'setActive':
      return { ...state, activeId: action.id }
    case 'close': {
      const idx = state.openFiles.findIndex((f) => f.id === action.id)
      if (idx === -1) return state
      const openFiles = state.openFiles.filter((f) => f.id !== action.id)
      let activeId = state.activeId
      if (activeId === action.id) {
        // Activate the neighbour (prefer the previous tab, else the next).
        const next = openFiles[idx] ?? openFiles[idx - 1]
        activeId = next ? next.id : null
      }
      return { ...state, openFiles, activeId }
    }
    case 'updateContent':
      return {
        ...state,
        openFiles: state.openFiles.map((f) =>
          f.id === action.id ? { ...f, content: action.content, dirty: true } : f
        )
      }
    case 'updateBlocks':
      // Code and footer are serialised together or not at all — they cannot
      // drift apart because no caller is ever handed the chance to write one
      // without the other.
      return {
        ...state,
        openFiles: state.openFiles.map((f) =>
          f.id === action.id
            ? {
                ...f,
                content: writeBlocksFooter(action.code, action.workspace),
                dirty: true,
                isBlocks: true,
                blocksConflict: false
              }
            : f
        )
      }
    case 'graduateToPython':
      return {
        ...state,
        openFiles: state.openFiles.map((f) =>
          f.id === action.id && f.isBlocks
            ? {
                ...f,
                content: stripBlocksFooter(f.content),
                dirty: true,
                isBlocks: false,
                blocksConflict: false
              }
            : f
        )
      }
    case 'reloadContent':
      // An external writer changed the file on disk and the buffer is CLEAN —
      // adopt the new text, still clean. A dirty buffer is the user's and is
      // never overwritten here (that conflict stays visible to them instead of
      // being silently resolved either way).
      return {
        ...state,
        openFiles: state.openFiles.map((f) =>
          f.id === action.id && !f.dirty
            ? // Re-derive the blocks facts: the text is new, so whether it is a
              // blocks file — and whether its footer still matches — is too.
              { ...f, content: action.content, dirty: false, ...blocksFacts(action.content) }
            : f
        )
      }
    case 'markSaved':
      // Clear dirty ONLY if the buffer still matches what was written — edits
      // typed while the write was in flight must stay dirty (#514), else the
      // tab claims "Saved" while the buffer differs from disk.
      return {
        ...state,
        openFiles: state.openFiles.map((f) =>
          f.id === action.id && f.content === action.content ? { ...f, dirty: false } : f
        )
      }
    case 'savedAs':
      // An untitled buffer was saved to a real path: it becomes a saved file.
      // Keep the buffer's stable id so its open tab/editor stays mounted.
      return {
        ...state,
        openFiles: state.openFiles.map((f) =>
          f.id === action.id
            ? // Same in-flight-edit race as markSaved (#514): keep dirty when the
              // buffer moved on while the Save As dialog/write was pending.
              { ...f, path: action.path, name: action.name, dirty: f.content !== action.content }
            : f
        )
      }
    case 'setFolder':
      return { ...state, currentFolder: action.folder }
    case 'revealLine':
      return {
        ...state,
        revealRequest: { line: action.line, seq: (state.revealRequest?.seq ?? 0) + 1 }
      }
    default:
      return state
  }
}

const WorkspaceContext = createContext<WorkspaceStore | null>(null)

let untitledCounter = 0

/**
 * Where an update reload's snapshot can live (see `reload-snapshot.ts`): the
 * per-tab `sessionStorage` first, then `localStorage` (the desktop app, whose
 * restart clears `sessionStorage`). Either may be missing or throw on access.
 */
function snapshotStorages(): (SessionStorage | null)[] {
  if (typeof window === 'undefined') return []
  const get = (k: 'sessionStorage' | 'localStorage'): SessionStorage | null => {
    try {
      return window[k] ?? null
    } catch {
      return null
    }
  }
  return [get('sessionStorage'), get('localStorage')]
}

/** The storage a snapshot is WRITTEN to: per-tab on the web, durable on the desktop. */
function snapshotTarget(): SessionStorage | null {
  const [session, local] = snapshotStorages()
  return import.meta.env.VITE_SNAKIE_WEB ? (session ?? null) : (local ?? null)
}

/**
 * Provides the workspace store to the React tree. Wrap the app once near the
 * root (e.g. in App.tsx).
 */
export function WorkspaceProvider({ children }: { children: ReactNode }): JSX.Element {
  const [state, dispatch] = useReducer(reducer, {
    openFiles: [],
    activeId: null,
    revealRequest: null,
    currentFolder: null
  })

  const openFile = useCallback(async (source: FileSource, path: string): Promise<void> => {
    const id = makeId(source, path)
    // A `.mpy` is compiled bytecode, and both `readFile` channels decode UTF-8
    // (#875) — so reading one here would produce a bufferful of replacement
    // characters, and saving that back would destroy the file. The Bytecode
    // view fetches the real bytes itself, so the tab opens with no text.
    const content = isMpyFile(path)
      ? ''
      : source === 'local'
        ? await window.api.fs.readFile(path)
        : await window.api.device.readFile(path)
    dispatch({
      type: 'open',
      file: {
        id,
        source,
        path,
        name: baseName(path),
        content,
        dirty: false,
        binary: isMpyFile(path),
        ...blocksFacts(content)
      }
    })
  }, [])

  const setActive = useCallback((id: string): void => {
    dispatch({ type: 'setActive', id })
  }, [])

  const closeFile = useCallback((id: string): void => {
    dispatch({ type: 'close', id })
  }, [])

  const updateContent = useCallback((id: string, content: string): void => {
    dispatch({ type: 'updateContent', id, content })
  }, [])

  const updateBlocks = useCallback((id: string, code: string, workspace: BlocksWorkspace): void => {
    dispatch({ type: 'updateBlocks', id, code, workspace })
  }, [])

  const graduateToPython = useCallback((id: string): void => {
    dispatch({ type: 'graduateToPython', id })
  }, [])

  const reloadContent = useCallback((id: string, content: string): void => {
    dispatch({ type: 'reloadContent', id, content })
  }, [])

  // `saveFile` needs the current file list; read it from a ref-like closure via
  // the latest state captured in a callback that depends on openFiles.
  const saveFile = useCallback(
    async (id: string): Promise<void> => {
      const file = state.openFiles.find((f) => f.id === id)
      if (!file) return
      // Nothing to save, and saving would DESTROY it (#964): the buffer is a
      // placeholder, so writing it back replaces the file with nothing. There is
      // no dirty check above this — `saveFile` writes whether or not anything
      // changed — so this is the only thing standing between ⌘S on a Bytecode
      // tab and an empty file.
      if (file.binary) return
      // The tab was saved just before its file was replaced (Get latest, a pull),
      // so writing it now would only put the old version back.
      if (file.source === 'local' && file.path && isReplacingProjectFiles()) return
      if (file.source === 'local' && !file.path) {
        // Untitled local buffer: "Save As" — pick a destination, write it, and
        // promote the buffer to a real saved file (path/name updated, dirty
        // cleared). Cancelling the dialog leaves the buffer untouched.
        const chosen = await window.api.fs.saveFileDialog(file.name)
        if (!chosen) return
        await window.api.fs.writeFile(chosen, file.content)
        dispatch({
          type: 'savedAs',
          id,
          path: chosen,
          name: baseName(chosen),
          content: file.content
        })
        announceSaved('local', chosen, file.content)
        return
      }
      if (!file.path) return
      if (file.source === 'local') {
        await window.api.fs.writeFile(file.path, file.content)
      } else {
        await window.api.device.writeFile(file.path, file.content)
      }
      dispatch({ type: 'markSaved', id, content: file.content })
      announceSaved(file.source, file.path, file.content)
    },
    [state.openFiles]
  )

  /**
   * Save As on a file that already has one (#915).
   *
   * `saveFile` raises a dialog only for a buffer with no path at all, which was
   * the only Save As the app had. The menu item means the other thing: take this
   * file, write it somewhere else, and carry on editing THERE — so the buffer
   * follows the new path rather than the old file quietly staying open.
   *
   * DEVICE files save to the LOCAL disk. A "save a copy" that could only put the
   * copy back on the board would be the less useful half of the two, and the
   * dialog is the local one either way.
   */
  const saveFileAs = useCallback(
    async (id: string): Promise<void> => {
      const file = state.openFiles.find((f) => f.id === id)
      if (!file) return
      const chosen = await window.api.fs.saveFileDialog(file.name)
      if (!chosen) return
      await window.api.fs.writeFile(chosen, file.content)
      dispatch({
        type: 'savedAs',
        id,
        path: chosen,
        name: baseName(chosen),
        content: file.content
      })
      announceSaved('local', chosen, file.content)
    },
    [state.openFiles]
  )

  const openFileDialog = useCallback(async (): Promise<void> => {
    const chosen = await window.api.fs.openFileDialog()
    if (chosen) await openFile('local', chosen)
  }, [openFile])

  const openFolder = useCallback(async (): Promise<void> => {
    const folder = await window.api.fs.openFolderDialog()
    if (folder) {
      dispatch({ type: 'setFolder', folder })
      rememberFolder(folder) // restore it on next launch (#177)
    }
  }, [])

  const openFolderPath = useCallback((path: string): void => {
    if (path) {
      dispatch({ type: 'setFolder', folder: path })
      rememberFolder(path)
    }
  }, [])

  const closeFolder = useCallback((): void => {
    const folder = state.currentFolder
    if (folder) {
      const root = folder.replace(/[/\\]+$/, '')
      for (const f of state.openFiles) {
        if (f.source === 'local' && f.path && (f.path === root || f.path.startsWith(root + '/') || f.path.startsWith(root + '\\'))) {
          dispatch({ type: 'close', id: f.id })
        }
      }
    }
    dispatch({ type: 'setFolder', folder: null })
    rememberFolder(null)
  }, [state.currentFolder, state.openFiles])

  const saveBufferTo = useCallback(
    async (id: string, path: string): Promise<void> => {
      const file = state.openFiles.find((f) => f.id === id)
      if (!file) return
      await window.api.fs.writeFile(path, file.content)
      dispatch({ type: 'savedAs', id, path, name: baseName(path), content: file.content })
      announceSaved('local', path, file.content)
    },
    [state.openFiles]
  )

  // Restore the last opened folder on launch (#177) — but only if it still exists,
  // so a moved/deleted folder doesn't leave the file tree pointing at nothing.
  useEffect(() => {
    let cancelled = false
    let saved: string | null = null
    try {
      saved = window.localStorage.getItem(LAST_FOLDER_KEY)
    } catch {
      saved = null
    }
    // Held back: opening it brought the page down last time.
    if (!saved || heldProject()) return
    const dir = saved
    void window.api.fs
      .stat(dir)
      .then((s) => {
        if (cancelled) return
        if (s.isDir) dispatch({ type: 'setFolder', folder: dir })
        else rememberFolder(null)
      })
      .catch(() => {
        if (!cancelled) rememberFolder(null) // gone — forget it
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Read the persisted session + crash-guard decision at FIRST RENDER, before
  // any effect runs (#266). This must happen before the persist effect below,
  // which would otherwise wipe the saved session (open files start empty) on
  // mount, before the restore effect could read it. No writes here — pure read.
  const [boot] = useState(() => {
    // Guard `window` — this initializer runs during render, and some unit tests
    // render components in a DOM-less node env where `window` is undefined.
    const storage = typeof window !== 'undefined' ? window.localStorage : null
    if (!storage)
      return { mode: 'safe' as const, session: null, snapshot: null, heldPaths: [] as string[] }
    // The project itself is held back, so leave its tabs shut without losing
    // them (they come back with the project). Unsaved work still opens.
    const heldBack = heldProject() !== null
    const mode = heldBack ? ('safe' as const) : restoreMode(storage)
    const session = mode === 'safe' ? readSession(storage) : null
    return {
      mode,
      session: heldBack && session ? { ...session, paths: [], activePath: null } : session,
      heldPaths: heldBack ? (session?.paths ?? []) : [],
      // Left by an update reload/restart: every tab, unsaved edits included.
      snapshot:
        mode === 'safe' ? findSnapshot(snapshotStorages(), Date.now()) : (null as ReloadSnapshot | null)
    }
  })
  // Gate the persist effect until the initial restore has settled, so it never
  // overwrites the saved session before (or while) we reopen it.
  const hydrated = useRef(false)

  // Files from last session that couldn't be reopened YET: the web asks for a
  // folder's access again on each visit, so until it is reopened its files are
  // carried in the saved session instead of being dropped from it.
  const carried = useRef<string[]>(boot.heldPaths)

  // Persist the open LOCAL files (and unsaved buffers) whenever they change
  // (#266), so the next launch can reopen them. Device files aren't persisted
  // (they need a live board). Typing changes the files on every key, so the
  // write waits for a pause, and is flushed when the page goes away.
  const latestFiles = useRef(state)
  latestFiles.current = state
  const persistLatest = useRef<() => void>(() => undefined)
  persistLatest.current = () => {
    if (!hydrated.current) return
    const { openFiles, activeId } = latestFiles.current
    saveSession(window.localStorage, openFiles, activeId, carried.current)
  }
  useEffect(() => {
    if (!hydrated.current) return
    const t = setTimeout(() => persistLatest.current(), 300)
    return () => clearTimeout(t)
  }, [state.openFiles, state.activeId])
  useEffect(() => {
    const flush = (): void => persistLatest.current()
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
    }
  }, [])

  // A folder coming back (web: access granted again) brings its carried files
  // back with it.
  useEffect(() => {
    const folder = state.currentFolder
    if (!folder || carried.current.length === 0) return
    const root = folder.replace(/[/\\]+$/, '')
    const mine = carried.current.filter(
      (p) => p === root || p.startsWith(root + '/') || p.startsWith(root + '\\')
    )
    if (mine.length === 0) return
    carried.current = carried.current.filter((p) => !mine.includes(p))
    void (async () => {
      for (const path of mine) {
        try {
          await openFile('local', path)
        } catch {
          // Gone from the folder since — nothing to bring back.
        }
      }
      persistLatest.current()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on folder change only
  }, [state.currentFolder])

  // Before an update reload/restart, snapshot every open tab — unsaved edits,
  // untitled buffers and board files included — so the next boot can put them
  // all back. Read through a ref so the saver always sees the current tabs.
  const latest = useRef(state)
  latest.current = state
  useEffect(
    () =>
      setWorkSaver(() => {
        const target = snapshotTarget()
        if (!target) return false
        const { openFiles, activeId } = latest.current
        return writeSnapshot(target, buildSnapshot(openFiles, activeId, Date.now()))
      }),
    []
  )

  // Reopen the previously-open files on launch — guarded against a crash loop
  // (#266). If a file broke startup last time, the guard is still set: we skip
  // restore AND drop the offending session so we don't retry it (self-healing;
  // no keystroke needed, which matters in a locked-down classroom). Runs once.
  const didRestore = useRef(false)
  useEffect(() => {
    if (didRestore.current) return
    didRestore.current = true
    const storage = window.localStorage
    // The crash is put down to the project, which is held back: not to its files.
    if (heldProject()) markRestoreDone(storage)

    if (boot.mode === 'recover') {
      // The previous restore never confirmed stable → a file likely crashed the
      // app. Clear the guard AND the crashing session (so the next launch is
      // clean, not a crash loop), and tell the user why.
      markRestoreDone(storage)
      saveSession(storage, [], null)
      clearSnapshot(snapshotStorages())
      hydrated.current = true
      try {
        window.dispatchEvent(
          new CustomEvent('snakie:status', {
            detail: {
              text: 'Opened without restoring files',
              tooltip:
                'A file may have caused a problem last time, so Snakie started clean. Reopen your files from the Files panel.',
              priority: 6
            }
          })
        )
      } catch {
        // status bar not listening yet — non-fatal
      }
      return
    }

    // Coming back from an update reload: rebuild EVERY tab from the snapshot,
    // which is a superset of the session (it also has unsaved edits, untitled
    // buffers and board files). Same crash-guard as a normal restore; the
    // snapshot is only cleared once the restore has proven stable, so a crash
    // part-way through doesn't lose it before the guard can act.
    const snapshot = boot.snapshot
    if (snapshot && snapshot.files.length > 0) {
      markRestoreStart(storage)
      void (async () => {
        // A reopened file gets its path-derived id, which differs from the
        // snapshot's after a Save As (that keeps the `untitled` id) — so track
        // the id the active tab actually comes back under.
        let activeId: string | null = null
        for (const f of snapshot.files) {
          let id = f.id
          if (restorePlan(f) === 'reopen') {
            try {
              await openFile('local', f.path)
              id = makeId('local', f.path)
            } catch {
              // Gone from disk since — nothing to bring back.
              continue
            }
          } else {
            dispatch({ type: 'open', file: { ...f } })
          }
          if (f.id === snapshot.activeId) activeId = id
        }
        untitledCounter = Math.max(untitledCounter, maxUntitledNumber(snapshot.files))
        if (activeId) dispatch({ type: 'setActive', id: activeId })
        hydrated.current = true
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            markRestoreDone(storage)
            clearSnapshot(snapshotStorages())
          })
        )
        if (snapshot.files.some((f) => f.dirty)) {
          try {
            window.dispatchEvent(
              new CustomEvent('snakie:status', {
                detail: {
                  text: 'Updated — your unsaved changes are back',
                  tooltip:
                    'Snakie reloaded into the new version and reopened your files, including the changes you had not saved yet. Save them when you are ready.',
                  priority: 6
                }
              })
            )
          } catch {
            // status bar not listening yet — non-fatal
          }
        }
      })()
      return
    }
    if (snapshot) clearSnapshot(snapshotStorages())

    const session = boot.session
    if (!session || sessionIsEmpty(session)) {
      hydrated.current = true
      return
    }

    markRestoreStart(storage)
    void (async () => {
      const failed: string[] = []
      for (const path of session.paths) {
        try {
          await openFile('local', path)
        } catch {
          // Missing / unreadable — skip this file, keep going.
          failed.push(path)
        }
      }
      // Unsaved buffers come back as they were left: unsaved.
      let activeBufferId: string | null = null
      // A new file must not reuse a restored buffer's `untitled-N` name.
      for (const b of session.buffers ?? []) {
        const m = /^untitled-(\d+)\./.exec(b.name)
        if (m) untitledCounter = Math.max(untitledCounter, Number(m[1]))
      }
      ;(session.buffers ?? []).forEach((b, i) => {
        untitledCounter += 1
        const id = `local:untitled-${untitledCounter}`
        dispatch({
          type: 'add',
          file: {
            id,
            source: 'local',
            path: '',
            name: b.name,
            content: b.content,
            dirty: true,
            ...blocksFacts(b.content)
          }
        })
        if (i === session.activeBuffer) activeBufferId = id
      })
      // Re-activate the tab that was focused last session.
      if (activeBufferId) {
        dispatch({ type: 'setActive', id: activeBufferId })
      } else if (session.activePath && !failed.includes(session.activePath)) {
        try {
          await openFile('local', session.activePath)
        } catch {
          // ignore
        }
      }
      // Files in a web folder that is waiting for access again are kept for
      // when it is reopened, not dropped by the next save.
      if (failed.length > 0) {
        const fsx = window.api.fs as unknown as { reopenFolderName?: () => Promise<string | null> }
        let pending: string | null = null
        try {
          pending = (await fsx.reopenFolderName?.()) ?? null
        } catch {
          pending = null
        }
        carried.current = [...carried.current, ...pathsToCarry(failed, pending)]
      }
      // Restore applied → allow future edits to persist, then disarm the guard
      // on the NEXT painted frame. If a restored file had crashed the renderer,
      // the crash would happen during this render — before these fire — so the
      // guard survives and the next launch recovers. Otherwise it clears almost
      // immediately, so a quick relaunch / dev HMR reload can't strand it (the
      // old 4 s window did, which wiped the session).
      hydrated.current = true
      requestAnimationFrame(() => requestAnimationFrame(() => markRestoreDone(storage)))
    })()
    // NB: deliberately no cleanup that cancels the restore or the guard-clear —
    // a StrictMode unmount/remount (or any remount) must not strand the marker.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, [])

  const revealLine = useCallback((line: number): void => {
    dispatch({ type: 'revealLine', line })
  }, [])

  const newFile = useCallback((): void => {
    untitledCounter += 1
    const id = `local:untitled-${untitledCounter}`
    dispatch({
      type: 'add',
      file: {
        id,
        source: 'local',
        path: '',
        name: `untitled-${untitledCounter}.py`,
        content: '',
        dirty: false
      }
    })
  }, [])

  const openBuffer = useCallback((name: string, content: string): void => {
    untitledCounter += 1
    const id = `local:untitled-${untitledCounter}`
    dispatch({
      type: 'add',
      file: { id, source: 'local', path: '', name, content, dirty: false, ...blocksFacts(content) }
    })
  }, [])

  const store = useMemo<WorkspaceStore>(
    () => ({
      openFiles: state.openFiles,
      activeId: state.activeId,
      revealRequest: state.revealRequest,
      currentFolder: state.currentFolder,
      openFile,
      setActive,
      closeFile,
      updateContent,
      updateBlocks,
      graduateToPython,
      reloadContent,
      saveFile,
      saveFileAs,
      openFileDialog,
      newFile,
      openBuffer,
      openFolder,
      openFolderPath,
      closeFolder,
      saveBufferTo,
      revealLine
    }),
    [
      state.openFiles,
      state.activeId,
      state.revealRequest,
      state.currentFolder,
      openFile,
      setActive,
      closeFile,
      updateContent,
      updateBlocks,
      graduateToPython,
      reloadContent,
      saveFile,
      saveFileAs,
      openFileDialog,
      newFile,
      openBuffer,
      openFolder,
      openFolderPath,
      closeFolder,
      saveBufferTo,
      revealLine
    ]
  )

  return createElement(WorkspaceContext.Provider, { value: store }, children)
}

/** Access the workspace store. Must be used within <WorkspaceProvider>. */
export function useWorkspace(): WorkspaceStore {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error('useWorkspace must be used within a WorkspaceProvider')
  return ctx
}

/**
 * Access the workspace store, or `null` when there is no provider — for components
 * that also render in a bare renderer (e.g. an instrument's detached OS window,
 * which has no WorkspaceProvider). Never throws.
 */
export function useWorkspaceOptional(): WorkspaceStore | null {
  return useContext(WorkspaceContext)
}

/** Stable empty list so a detached instrument doesn't re-render on every read. */
const EMPTY_OPEN_FILES: OpenFile[] = []
const NOOP_WRITE = (): void => undefined

/**
 * Workspace access for an instrument that ALSO renders in a DETACHED OS window
 * (which has no `WorkspaceProvider`). Returns the live workspace bits when docked,
 * or safe no-ops / empties when detached — so the instrument renders instead of
 * crashing on the throwing {@link useWorkspace} (a blank pop-out window). The
 * workspace-backed extras (insert a demo file, edit the active file) simply become
 * inert in the detached window; `detached` lets a caller hide/disable them.
 */
export function useInstrumentWorkspace(): {
  openBuffer: (name: string, content: string) => void
  updateContent: (id: string, content: string) => void
  openFiles: OpenFile[]
  activeId: string | null
  detached: boolean
} {
  const ws = useWorkspaceOptional()
  return {
    openBuffer: ws?.openBuffer ?? NOOP_WRITE,
    updateContent: ws?.updateContent ?? NOOP_WRITE,
    openFiles: ws?.openFiles ?? EMPTY_OPEN_FILES,
    activeId: ws?.activeId ?? null,
    detached: !ws
  }
}
