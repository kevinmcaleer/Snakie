import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GithubMark } from './GithubProject'
import { copyChanged, requestOpenFromGithub } from '../lib/github-project'
import { ORIGIN_DIR } from '../../../shared/github-repo'
import { isSystemFile } from '../../../shared/github-publish'
import type { FsEntry } from '../../../main/fs/types'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useWorkspace, FILE_SAVED_EVENT, type FileSavedDetail } from '../store/workspace'
import { forgetTagsPrompt, useSync } from '../store/sync'
import { useFileSelection } from '../store/file-selection'
import { formatFileSize, rowSize } from '../../../shared/file-size'
import { showStatus } from '../lib/status-bar'
import { writeAtomically } from '../../../shared/atomic-write'
import { deviceAtomicOps } from '../lib/folder-transfer'
import { ContextMenu, type ContextMenuItem, type ContextMenuPosition } from './ContextMenu'
import { usePrompt } from './PromptModal'
import { iconProps, NewFileIcon, NewFolderIcon, RefreshIcon } from './file-tree-icons'
import { commandTitle } from '../lib/command-title'
import './LocalFileTree.css'

/**
 * Local (host) filesystem browser for issue #5.
 *
 * Offers an expandable tree of the chosen folder and opens files into the
 * workspace store on click. The header keeps the actions compact (issue #87):
 * New File / New Folder are icon-only buttons, while Rename and Delete live
 * solely in the right-click context menu (issue #19) alongside "Upload to
 * board" — reading the local file via `fs.readFile` and writing it to the
 * connected device via `device.writeFile` (disabled when no board is
 * connected).
 *
 * The "Open Folder" button is replaced by a path breadcrumb of the current
 * working folder: each segment is a button that re-roots the tree to that
 * ancestor via `openFolderPath`. When no folder is open yet, a single small
 * "open folder" icon launches the native picker.
 *
 * Opening a different folder asks first when files are tagged for syncing
 * (#881): tags belong to the folder they were made in, and the ones the new
 * folder can't show are forgotten. The breadcrumb doesn't ask — it only ever
 * re-roots to an ANCESTOR, which widens the tree, so nothing that was visible
 * stops being visible and no tag is lost.
 */

/** The rest of the toolbar's icons are shared with the Device panel — see
 *  {@link file://./file-tree-icons.tsx}. This one is local-only. */
// folder (open a different folder)
const OpenFolderIcon = (): JSX.Element => (
  <svg {...iconProps}>
    <path d="M1 3h5l2 2h7v8H1z" fill="currentColor" />
  </svg>
)

/** Snakie's own notes and the computer's leftovers (`.DS_Store`) stay out of the tree. */
const isShown = (e: FsEntry): boolean =>
  e.name !== ORIGIN_DIR && (e.isDir || !isSystemFile(e.name))

interface TreeNodeProps {
  entry: FsEntry
  depth: number
  selectedPath: string | null
  onSelect: (path: string, isDir: boolean) => void
  onOpenFile: (path: string) => void
  onChanged: () => void
  onContextMenu: (e: React.MouseEvent, entry: FsEntry) => void
  /** Whether a (file) path is tagged to keep in sync with the device (#178). */
  isSynced: (path: string) => boolean
  /** Tag / untag a (file) path for device sync (#178). */
  toggleSync: (path: string) => void
  /** Bumped by the Refresh button — expanded folders re-read their children. */
  refreshNonce: number
}

/** Recursively renders a directory entry and (when expanded) its children. */
function TreeNode({
  entry,
  depth,
  selectedPath,
  onSelect,
  onOpenFile,
  onChanged,
  onContextMenu,
  isSynced,
  toggleSync,
  refreshNonce
}: TreeNodeProps): JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<FsEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadChildren = useCallback(async (): Promise<void> => {
    try {
      setChildren(await window.api.fs.readDir(entry.path))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [entry.path])

  // Refresh signal from above: re-read an EXPANDED folder's children so newly
  // added/removed files show up (the root re-reads separately). Skip the first
  // render — only react to actual bumps.
  const firstNonce = useRef(refreshNonce)
  useEffect(() => {
    if (refreshNonce === firstNonce.current) return
    if (expanded) void loadChildren()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce])

  const toggle = useCallback(async (): Promise<void> => {
    if (!expanded && children === null) await loadChildren()
    setExpanded((v) => !v)
  }, [expanded, children, loadChildren])

  const handleClick = useCallback((): void => {
    onSelect(entry.path, entry.isDir)
    if (entry.isDir) void toggle()
    else onOpenFile(entry.path)
  }, [entry.isDir, entry.path, onOpenFile, onSelect, toggle])

  const isSelected = selectedPath === entry.path

  return (
    <div className="tree-node">
      <div
        className={`tree-row${isSelected ? ' is-selected' : ''}`}
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
        onClick={handleClick}
        onContextMenu={(e) => onContextMenu(e, entry)}
        role="treeitem"
        aria-expanded={entry.isDir ? expanded : undefined}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handleClick()
          }
        }}
      >
        <span className="tree-row__glyph" aria-hidden>
          {entry.isDir ? (expanded ? '▼' : '▶') : '▤'}
        </span>
        <span className="tree-row__name">{entry.name}</span>
        {/* The size, right-aligned (#955). Absent for folders, and absent when
            the stat failed — never a fabricated `0 B`, which is the one reading
            this column exists to make trustworthy. */}
        {rowSize(entry) && <span className="tree-row__size">{rowSize(entry)}</span>}
        {/* Folders are taggable too (#848) — a whole folder is the unit people
            actually keep in sync, and tagging its files one by one both misses
            new files and is tedious. A tagged folder is pushed into whichever
            device folder is highlighted at sync time. */}
        <span className="tree-row__sync">
          <input
            type="checkbox"
            className="tree-row__sync-check"
            checked={isSynced(entry.path)}
            onChange={() => toggleSync(entry.path)}
            // Don't let toggling the checkbox also open the file / fire the row.
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            title={
              entry.isDir
                ? 'Keep this folder and its contents in sync with the device'
                : 'Keep this file in sync with the device'
            }
            aria-label={`Keep ${entry.name} in sync with the device`}
          />
          {/* At rest a tagged entry shows this green sync glyph in place of the
              box; hovering/focusing the row swaps the real checkbox back in. */}
          <span className="tree-row__sync-icon" aria-hidden>
            ⇄
          </span>
        </span>
      </div>
      {error && (
        <div className="tree-error" style={{ paddingLeft: `${depth * 14 + 22}px` }}>
          {error}
        </div>
      )}
      {entry.isDir &&
        expanded &&
        children?.filter(isShown).map((child) => (
          <TreeNode
            key={child.path}
            entry={child}
            depth={depth + 1}
            selectedPath={selectedPath}
            onSelect={onSelect}
            onOpenFile={onOpenFile}
            onChanged={onChanged}
            onContextMenu={onContextMenu}
            isSynced={isSynced}
            toggleSync={toggleSync}
            refreshNonce={refreshNonce}
          />
        ))}
    </div>
  )
}

/** Only Python compiles — the item does not appear on anything else (#949). */
function isPy(name: string): boolean {
  return name.toLowerCase().endsWith('.py')
}

/** State backing an open context menu: where it is and what it targets. */
interface MenuState {
  position: ContextMenuPosition
  /** The right-clicked entry, or null when the empty tree area was clicked. */
  entry: FsEntry | null
}

export function LocalFileTree(): JSX.Element {
  const { openFile, currentFolder, openFolder, openFolderPath, newFile } = useWorkspace()
  const prompt = usePrompt()
  const deviceStatus = useDeviceStatus()
  const connected = deviceStatus.state === 'connected'
  const { isSynced, toggleSync, syncedPaths } = useSync()
  // Publish what is highlighted so the transfer bridge between the two panes
  // can see it (#848). The tree stays in charge of what selection MEANS.
  const { setLocal: publishSelection } = useFileSelection()
  // The working folder now lives in the workspace store so the toolbar and tree
  // share one entry point; `root` is just a local alias for readability.
  const root = currentFolder
  const [entries, setEntries] = useState<FsEntry[]>([])
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [selectedIsDir, setSelectedIsDir] = useState(false)

  useEffect(() => {
    publishSelection(selectedPath ? { path: selectedPath, isDir: selectedIsDir } : null)
  }, [selectedPath, selectedIsDir, publishSelection])
  const [error, setError] = useState<string | null>(null)
  /** Whether this build can compile at all. True in the desktop app (the
   *  compiler runs in main) and in the browser since #970 (the same WebAssembly,
   *  in a worker on the page). Where it is genuinely absent — a build without the
   *  artifact, or a browser with no filesystem backend to write the `.mpy` into —
   *  the item says why instead of failing when pressed. */
  const [mpyReady, setMpyReady] = useState(false)
  useEffect(() => {
    let live = true
    void window.api.mpy
      ?.available?.()
      .then((r) => {
        if (live) setMpyReady(!!r?.available)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const [menu, setMenu] = useState<MenuState | null>(null)

  // Bumping this tells every EXPANDED subfolder to re-read its children too, so
  // Refresh reflects changes anywhere in the open tree (not just the root).
  const [refreshNonce, setRefreshNonce] = useState(0)
  const refresh = useCallback(async (): Promise<void> => {
    if (!root) return
    setRefreshNonce((n) => n + 1)
    try {
      setEntries(await window.api.fs.readDir(root))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [root])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Re-read the listing when a local file is saved or created elsewhere (a manual
  // save, or "New robot" writing a .urdf + robot.yml) so new files appear without
  // a manual Refresh (#491). `refresh` preserves selection + expansion state.
  useEffect(() => {
    const onSaved = (e: Event): void => {
      const detail = (e as CustomEvent<FileSavedDetail>).detail
      if (detail?.source === 'local') void refresh()
    }
    window.addEventListener(FILE_SAVED_EVENT, onSaved)
    return () => window.removeEventListener(FILE_SAVED_EVENT, onSaved)
  }, [refresh])

  // When the working folder changes (e.g. opened from the toolbar), reset the
  // selection to the new root so create actions target it.
  useEffect(() => {
    setSelectedPath(root)
    setSelectedIsDir(true)
  }, [root])

  const handleOpenFolder = useCallback(async (): Promise<void> => {
    // Say what opening a folder costs before the picker takes the screen (#881):
    // sync tags belong to the folder they were made in, and the ones the new
    // folder can't show are dropped. `window.confirm` because `window.prompt`
    // doesn't work in Electron's renderer — and a yes/no needs nothing more.
    const warning = forgetTagsPrompt(syncedPaths.length)
    if (warning && !window.confirm(warning)) return
    try {
      await openFolder()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [openFolder, syncedPaths])

  // Web only (#476): a folder persisted from a previous visit that needs a click
  // to re-grant permission. `reopenFolderName` is absent on desktop, so this
  // stays null there and the "Reopen" button never renders.
  const [reopenName, setReopenName] = useState<string | null>(null)
  useEffect(() => {
    if (root) {
      setReopenName(null)
      return
    }
    const fsx = window.api.fs as unknown as { reopenFolderName?: () => Promise<string | null> }
    if (!fsx.reopenFolderName) return
    let live = true
    void fsx
      .reopenFolderName()
      .then((n) => live && setReopenName(n))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [root])

  const handleReopenFolder = useCallback(async (): Promise<void> => {
    const fsx = window.api.fs as unknown as { reopenFolder?: () => Promise<string | null> }
    if (!fsx.reopenFolder) return
    try {
      const path = await fsx.reopenFolder()
      if (path) openFolderPath(path)
      else setReopenName(null) // denied/dismissed — drop the offer
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [openFolderPath])

  const handleSelect = useCallback((path: string, isDir: boolean): void => {
    setSelectedPath(path)
    setSelectedIsDir(isDir)
  }, [])

  const handleOpenFile = useCallback(
    (path: string): void => {
      void openFile('local', path).catch((err) =>
        setError(err instanceof Error ? err.message : String(err))
      )
    },
    [openFile]
  )

  /**
   * Resolve the directory that a new file/folder should be created in: the
   * given (or selected) directory, the parent of a file, or the root.
   */
  const dirFor = useCallback(
    (target: FsEntry | null): string | null => {
      if (!root) return null
      const path = target ? target.path : selectedPath
      const isDir = target ? target.isDir : selectedIsDir
      if (!path || path === root) return root
      if (isDir) return path
      const parent = path.replace(/[/\\][^/\\]+$/, '')
      return parent || root
    },
    [root, selectedIsDir, selectedPath]
  )

  const join = (dir: string, name: string): string =>
    dir.includes('\\') ? `${dir}\\${name}` : `${dir}/${name}`

  const run = useCallback(
    async (op: () => Promise<void>): Promise<void> => {
      try {
        await op()
        setError(null)
        copyChanged()
        await refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [refresh]
  )

  const newFileIn = useCallback(
    (target: FsEntry | null): void => {
      const dir = dirFor(target)
      if (!dir) return
      void (async (): Promise<void> => {
        const name = await prompt('New file name', 'untitled.py')
        if (!name) return
        await run(() => window.api.fs.writeFile(join(dir, name), ''))
      })()
    },
    [dirFor, prompt, run]
  )

  const newFolderIn = useCallback(
    (target: FsEntry | null): void => {
      const dir = dirFor(target)
      if (!dir) return
      void (async (): Promise<void> => {
        const name = await prompt('New folder name', 'new-folder')
        if (!name) return
        await run(() => window.api.fs.mkdir(join(dir, name)))
      })()
    },
    [dirFor, prompt, run]
  )

  const renamePath = useCallback(
    (path: string): void => {
      if (!path || path === root) return
      const current = path.split(/[/\\]/).pop() ?? ''
      void (async (): Promise<void> => {
        const name = await prompt('Rename to', current)
        if (!name || name === current) return
        const parent = path.replace(/[/\\][^/\\]+$/, '')
        await run(() => window.api.fs.rename(path, join(parent || root!, name)))
      })()
    },
    [prompt, root, run]
  )

  const deletePath = useCallback(
    (path: string): void => {
      if (!path || path === root) return
      if (!window.confirm(`Delete "${path.split(/[/\\]/).pop()}"?`)) return
      void run(() => window.api.fs.remove(path))
    },
    [root, run]
  )

  /**
   * Upload a local file to the connected board: read it via `fs.readFile` and
   * write it to `/<name>` on the device via `device.writeFile`.
   */
  const uploadToBoard = useCallback(
    (entry: FsEntry): void => {
      if (!connected || entry.isDir) return
      const name = entry.path.split(/[/\\]/).pop() ?? entry.name
      void (async (): Promise<void> => {
        try {
          // BYTES, not text (#959). Reading through the string channel decodes
          // UTF-8, and every byte sequence that is not valid UTF-8 becomes
          // U+FFFD — a 213-byte `.mpy` arrives on the board as 243 bytes of
          // rubble with a header intact enough to look almost right. The device
          // layer is byte-exact either way, so this costs nothing for text.
          //
          // Atomically, for the same reason the folder copy is (#864/#848): a
          // transfer that stops mid-file otherwise leaves a truncated file under
          // its real name, which is a `SyntaxError` somewhere nobody will look.
          const bytes = await window.api.fs.readFileBytes(entry.path)
          const dest = `/${name}`
          await writeAtomically(deviceAtomicOps, dest, bytes.length, (tmp) =>
            window.api.device.writeFileBytes(tmp, bytes)
          )
          setError(null)
          showStatus(`Uploaded ${name} — ${formatFileSize(bytes.length) ?? `${bytes.length} B`}`, {
            priority: 4,
            clearAfterMs: 6000
          })
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        }
      })()
    },
    [connected]
  )

  /**
   * Compile a `.py` to `.mpy`, beside it (#949).
   *
   * The compiler is WebAssembly in the main process, so this only asks. On
   * success the tree refreshes — the new file is a sibling and would otherwise
   * not appear until something else prompted a re-read.
   *
   * A NOTE ON WHAT THIS DOES NOT DO. MicroPython imports `foo.py` in preference
   * to `foo.mpy` (`stat_file_py_or_mpy` in `py/builtinimport.c`), so a board
   * carrying both goes on running the source and the bytecode is dead weight.
   * Compiling is therefore only half the job; sending the `.mpy` INSTEAD of the
   * `.py` is the other half, and it is not this menu item's to do — so the
   * message says what happened and nothing more.
   */
  const compileToMpy = useCallback(
    (entry: FsEntry): void => {
      if (entry.isDir) return
      void (async (): Promise<void> => {
        setError(null)
        const res = await window.api.mpy.compile(entry.path).catch((err: unknown) => ({
          ok: false as const,
          error: err instanceof Error ? err.message : String(err)
        }))
        if (res.ok) {
          // The STATUS BAR, not this panel (#952): a compile is a momentary
          // action whose only lasting trace is the new file in the tree, and the
          // bar is where syncing already reports itself, so the two read as the
          // same kind of event. It also goes away on its own — the in-panel
          // version sat there until something else replaced it.
          showStatus(`Compiled ${res.path.split(/[/\\]/).pop()} — ${res.bytes} bytes`, {
            priority: 4,
            clearAfterMs: 6000
          })
          void refresh()
        } else {
          // mpy-cross's own complaint, which names the line. Anything vaguer
          // would send the reader back to guess at their own file.
          setError(res.error)
        }
      })()
    },
    [refresh]
  )

  const closeMenu = useCallback((): void => setMenu(null), [])

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, entry: FsEntry | null): void => {
      e.preventDefault()
      e.stopPropagation()
      if (entry) handleSelect(entry.path, entry.isDir)
      setMenu({ position: { x: e.clientX, y: e.clientY }, entry })
    },
    [handleSelect]
  )

  const menuItems = useCallback(
    (target: FsEntry | null): ContextMenuItem[] => {
      const items: ContextMenuItem[] = [
        { key: 'new-file', label: 'New File', onSelect: () => newFileIn(target) },
        { key: 'new-folder', label: 'New Folder', onSelect: () => newFolderIn(target) }
      ]
      if (target) {
        if (!target.isDir) {
          items.push({ key: 'open', label: 'Open', onSelect: () => handleOpenFile(target.path) })
          if (isPy(target.name)) {
            items.push({
              key: 'compile-mpy',
              label: mpyReady ? 'Compile to .mpy' : 'Compile to .mpy (unavailable)',
              disabled: !mpyReady,
              onSelect: () => compileToMpy(target)
            })
          }
          items.push({
            key: 'upload',
            label: connected ? 'Upload to board' : 'Upload to board (not connected)',
            disabled: !connected,
            onSelect: () => uploadToBoard(target)
          })
          items.push({
            key: 'sync',
            label: isSynced(target.path) ? 'Stop syncing with device' : 'Keep in sync with device',
            onSelect: () => toggleSync(target.path)
          })
        }
        items.push({ key: 'rename', label: 'Rename', onSelect: () => renamePath(target.path) })
        items.push({
          key: 'delete',
          label: 'Delete',
          danger: true,
          onSelect: () => deletePath(target.path)
        })
      }
      return items
    },
    [
      compileToMpy,
      connected,
      deletePath,
      handleOpenFile,
      mpyReady,
      isSynced,
      newFileIn,
      newFolderIn,
      renamePath,
      toggleSync,
      uploadToBoard
    ]
  )

  // Breadcrumb of the working folder: split on either separator and rebuild the
  // absolute path for each ancestor so a click can re-root the tree there.
  const crumbs = useMemo<{ label: string; path: string }[]>(() => {
    if (!root) return []
    const winDrive = /^[A-Za-z]:[/\\]/.test(root)
    const sep = root.includes('\\') ? '\\' : '/'
    const parts = root.split(/[/\\]/).filter((p) => p.length > 0)
    const result: { label: string; path: string }[] = []
    let acc = ''
    parts.forEach((part, i) => {
      if (i === 0) {
        // POSIX root keeps a leading slash; a Windows drive keeps its own form.
        acc = winDrive ? part : `${sep}${part}`
      } else {
        acc = `${acc}${sep}${part}`
      }
      result.push({ label: part, path: acc })
    })
    return result
  }, [root])

  return (
    <div className="localtree">
      <div className="localtree__header">
        <span className="localtree__title">
          <span aria-hidden>{'▣'}</span> Local files
        </span>
        <div
          className="localtree__header-actions btn-seg"
          role="toolbar"
          aria-label="File actions"
        >
          <button
            className="btn btn--ghost btn--icon"
            // Nothing to refresh or add to without a folder: open one instead.
            onClick={() => void (root ? refresh() : handleOpenFolder())}
            title={root ? 'Refresh' : 'Refresh (open a folder first)'}
            aria-label="Refresh"
          >
            <RefreshIcon />
          </button>
          <button
            className="btn btn--ghost btn--icon"
            // With no folder open this used to be a dead button; fall back to an
            // untitled buffer (same as the toolbar's New file) so "create a file
            // and run it" always works — on the web there may be no folder at all.
            onClick={() => (root ? newFileIn(null) : newFile())}
            title={root ? 'New file' : 'New untitled file'}
            aria-label="New file"
          >
            <NewFileIcon />
          </button>
          <button
            className="btn btn--ghost btn--icon"
            onClick={() => (root ? newFolderIn(null) : void handleOpenFolder())}
            title={root ? 'New folder' : 'New folder (open a folder first)'}
            aria-label="New folder"
          >
            <NewFolderIcon />
          </button>
          <button
            className="btn btn--ghost btn--icon"
            onClick={handleOpenFolder}
            title={commandTitle('Open folder', 'file.openFolder')}
            aria-label="Open folder"
          >
            <OpenFolderIcon />
          </button>
        </div>
        {/* Collapse the whole Files panel from its own header (#…, #592 pattern),
            top-right. The shell owns the RRP panel, so we signal it by event. */}
        <button
          type="button"
          className="localtree__collapse"
          onClick={() => window.dispatchEvent(new CustomEvent('snakie:toggle-files'))}
          title="Collapse the Files panel"
          aria-label="Collapse the Files panel"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path
              d="M10 4L6 8l4 4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>

      {root ? (
        <>
          {/* Working folder as a SINGLE line (#616): `.. / <folder>` — a `..` that
              re-roots to the parent + the current folder name, truncated with an
              ellipsis to fit instead of wrapping the full ancestor path over lines.
              The full path is on the row's hover title. */}
          <nav
            className="localtree__breadcrumb"
            aria-label="Working folder path"
            title={root ?? undefined}
          >
            {crumbs.length > 1 && (
              <>
                <button
                  className="localtree__crumb localtree__crumb--up"
                  onClick={() => openFolderPath(crumbs[crumbs.length - 2].path)}
                  title={`Up to ${crumbs[crumbs.length - 2].label}`}
                  aria-label={`Up to ${crumbs[crumbs.length - 2].label}`}
                >
                  ..
                </button>
                <span className="localtree__crumb-sep" aria-hidden>
                  /
                </span>
              </>
            )}
            <span className="localtree__crumb localtree__crumb--current" aria-current="true">
              {crumbs[crumbs.length - 1]?.label ?? root}
            </span>
          </nav>

          {error && <div className="localtree__error">{error}</div>}

          <div
            className="localtree__tree"
            role="tree"
            aria-label="Local file tree"
            onContextMenu={(e) => handleContextMenu(e, null)}
          >
            {entries
              .filter(isShown)
              .map((entry) => (
                <TreeNode
                  key={entry.path}
                  entry={entry}
                  depth={0}
                  selectedPath={selectedPath}
                  onSelect={handleSelect}
                  onOpenFile={handleOpenFile}
                  onChanged={refresh}
                  onContextMenu={handleContextMenu}
                  isSynced={isSynced}
                  toggleSync={toggleSync}
                  refreshNonce={refreshNonce}
                />
              ))}
          </div>
        </>
      ) : (
        <div className="localtree__empty">
          {error && <div className="localtree__error">{error}</div>}
          {reopenName && (
            <button
              className="btn btn--primary"
              onClick={() => void handleReopenFolder()}
              title={`Reopen ${reopenName} from your last visit`}
            >
              <span aria-hidden>{'↻'}</span> Reopen {reopenName}
            </button>
          )}
          <button
            className={reopenName ? 'btn btn--ghost' : 'btn btn--primary'}
            onClick={handleOpenFolder}
          >
            <span aria-hidden>{'▸'}</span> Open Folder
          </button>
          <button className="btn btn--ghost" onClick={() => requestOpenFromGithub()}>
            <GithubMark /> Open from GitHub
          </button>
        </div>
      )}

      {menu && (
        <ContextMenu position={menu.position} items={menuItems(menu.entry)} onClose={closeMenu} />
      )}
    </div>
  )
}
