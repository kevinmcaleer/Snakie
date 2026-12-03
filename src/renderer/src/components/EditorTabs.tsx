import { CLOSE_TAB_EVENT } from './editorBridge'
import { useEffect, type MouseEvent as ReactMouseEvent } from 'react'
import { BlocksIcon } from './ui-icons'
import { useWorkspace } from '../store/workspace'
import {
  closeWelcome,
  activateWelcome,
  deactivateWelcome,
  useWelcome
} from '../welcome/welcome-store'
import {
  activateHelpTab,
  closeHelpTab,
  deactivateHelpTab,
  useHelpTab
} from '../help/help-tab-store'
import {
  blurCatalog,
  closeCatalog,
  openCatalog,
  useInstrumentCatalog
} from '../lib/instrument-catalog'
import { useLearnTab } from '../lib/learn-tab'
import './EditorTabs.css'

/**
 * Tab strip for the editor region (issue #4).
 *
 * Lists every open file as a tab; the active tab is highlighted and clicking a
 * tab activates it. Each tab carries a dirty indicator and a close (×) button
 * that confirms before discarding unsaved edits. A trailing `+` button creates
 * a new untitled buffer (VS Code muscle memory).
 *
 * Keyboard:
 *   - Ctrl/Cmd+W           closes the active tab
 *   - Ctrl+Tab             cycles to the next tab
 *   - Ctrl+Shift+Tab       cycles to the previous tab
 */
export function EditorTabs(): JSX.Element | null {
  const { openFiles, activeId, setActive, closeFile, newFile } = useWorkspace()
  // The Welcome tab (#1391) sits first in the strip. It is not a file, so it has
  // its own small store; while it is in front the workspace keeps its active
  // file, which is what the toolbar's Run runs.
  const welcome = useWelcome()
  // A Help article opened as a tab (#1511), the same kind of page as Welcome.
  const helpTab = useHelpTab()

  const catalog = useInstrumentCatalog()
  // Learn and the course builder as a tab (Kev, 2026-12-03). While it is in
  // front nothing else is, and picking any other tab goes back to it.
  const learn = useLearnTab()
  const behind = !!learn.page
  const learnTab = learn.page ? (
    <div
      role="tab"
      aria-selected
      className="editor-tab editor-tab--learn editor-tab--active"
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault()
          learn.close()
        }
      }}
      title={learn.page === 'builder' ? 'Course builder' : 'Learn'}
    >
      <span className="editor-tab__label">
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M1.5 6L8 3l6.5 3L8 9z" />
          <path d="M4 7.3v3.2c0 .9 1.8 2 4 2s4-1.1 4-2V7.3" />
        </svg>
        {learn.page === 'builder' ? 'Course builder' : 'Learn'}
      </span>
      <button
        type="button"
        className="editor-tab__close"
        title="Close (Esc)"
        aria-label={learn.page === 'builder' ? 'Close the course builder' : 'Close Learn'}
        onClick={(e) => {
          e.stopPropagation()
          learn.close()
        }}
      >
        ×
      </button>
    </div>
  ) : null
  // Any other tab (or +) brings the code back; closing one with its × doesn't.
  const backFromLearn = (e: ReactMouseEvent): void => {
    if (!learn.page) return
    const el = e.target as HTMLElement
    if (el.closest('.editor-tab--learn, .editor-tab__close')) return
    if (el.closest('.editor-tab, .editor-tabs__new')) learn.close()
  }

  // The instrument catalogue (#1387) is a tab beside the files, not one of them:
  // nothing to save, and Run still runs the file you were on.
  const catalogTab = catalog.open ? (
    <div
      role="tab"
      aria-selected={catalog.focused && !behind}
      className={`editor-tab editor-tab--catalog${catalog.focused && !behind ? ' editor-tab--active' : ''}`}
      onClick={openCatalog}
      title="All instruments"
    >
      <span className="editor-tab__label">Instruments</span>
      <button
        type="button"
        className="editor-tab__close"
        title="Close"
        aria-label="Close Instruments"
        onClick={(e) => {
          e.stopPropagation()
          closeCatalog()
        }}
      >
        ×
      </button>
    </div>
  ) : null
  const pick = (id: string): void => {
    blurCatalog()
    deactivateWelcome()
    deactivateHelpTab()
    setActive(id)
  }

  // Close a tab, confirming first if it has unsaved edits.
  function requestClose(id: string): void {
    const file = openFiles.find((f) => f.id === id)
    if (file?.dirty) {
      const ok = window.confirm(`"${file.name}" has unsaved changes. Close it anyway?`)
      if (!ok) return
    }
    closeFile(id)
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const mod = e.ctrlKey || e.metaKey
      if (!mod) return

      // Ctrl/Cmd+W -> close the active tab.
      if ((e.key === 'w' || e.key === 'W') && !e.shiftKey) {
        if (learn.page) {
          e.preventDefault()
          learn.close()
          return
        }
        if (welcome.active) {
          e.preventDefault()
          closeWelcome()
          return
        }
        if (helpTab.active) {
          e.preventDefault()
          closeHelpTab()
          return
        }
        if (catalog.focused) {
          e.preventDefault()
          closeCatalog()
          return
        }
        if (!activeId) return
        e.preventDefault()
        requestClose(activeId)
        return
      }

      // Ctrl+Tab / Ctrl+Shift+Tab -> cycle tabs.
      if (e.key === 'Tab') {
        if (openFiles.length === 0) return
        e.preventDefault()
        const idx = openFiles.findIndex((f) => f.id === activeId)
        const base = idx === -1 ? 0 : idx
        const len = openFiles.length
        const nextIdx = e.shiftKey ? (base - 1 + len) % len : (base + 1) % len
        pick(openFiles[nextIdx].id)
      }
    }

    // File ▸ Close Tab (#915) reaches the SAME close as the × and ⌘W, so it
    // prompts on a dirty buffer like they do. On the desktop this is the only
    // path that runs: ⌘W is a menu accelerator now, and Electron takes the key
    // before `keydown` ever reaches here.
    function onCloseTab(): void {
      if (learn.page) learn.close()
      else if (welcome.active) closeWelcome()
      else if (helpTab.active) closeHelpTab()
      else if (catalog.focused) closeCatalog()
      else if (activeId) requestClose(activeId)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener(CLOSE_TAB_EVENT, onCloseTab)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(CLOSE_TAB_EVENT, onCloseTab)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFiles, activeId, setActive, closeFile, welcome.active, helpTab.active, catalog.focused, learn])

  if (openFiles.length === 0 && !welcome.open && !helpTab.open) {
    // Thin empty-state bar keeps the layout stable and still offers a `+`.
    return (
      <div className="editor-tabs editor-tabs--empty" role="tablist" aria-label="Open files" onClickCapture={backFromLearn}>
        {learnTab}
        {catalogTab}
        <button
          type="button"
          className="editor-tabs__new"
          title="New file"
          aria-label="New file"
          onClick={newFile}
        >
          +
        </button>
      </div>
    )
  }

  return (
    <div className="editor-tabs" role="tablist" aria-label="Open files" onClickCapture={backFromLearn}>
      {learnTab}
      {welcome.open && (
        <div
          role="tab"
          aria-selected={welcome.active && !behind}
          className={`editor-tab editor-tab--welcome${welcome.active && !behind ? ' editor-tab--active' : ''}`}
          onClick={activateWelcome}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault()
              closeWelcome()
            }
          }}
          title="Welcome"
        >
          <span className="editor-tab__label">
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2.5 7.5L8 3l5.5 4.5V13a1 1 0 01-1 1h-9a1 1 0 01-1-1z" />
              <path d="M6.5 14V10h3v4" />
            </svg>
            Welcome
          </span>
          <button
            type="button"
            className="editor-tab__close"
            title="Close"
            aria-label="Close Welcome"
            onClick={(e) => {
              e.stopPropagation()
              closeWelcome()
            }}
          >
            ×
          </button>
        </div>
      )}
      {helpTab.open && (
        <div
          role="tab"
          aria-selected={helpTab.active && !behind}
          className={`editor-tab editor-tab--help${helpTab.active && !behind ? ' editor-tab--active' : ''}`}
          onClick={activateHelpTab}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault()
              closeHelpTab()
            }
          }}
          title={`Help: ${helpTab.title}`}
        >
          <span className="editor-tab__label">
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="8" cy="8" r="6" />
              <path d="M6.3 6.2a1.8 1.8 0 113 1.4c-.7.4-1.3.8-1.3 1.6M8 11.3v.2" />
            </svg>
            {helpTab.title}
          </span>
          <button
            type="button"
            className="editor-tab__close"
            title="Close"
            aria-label={`Close ${helpTab.title}`}
            onClick={(e) => {
              e.stopPropagation()
              closeHelpTab()
            }}
          >
            ×
          </button>
        </div>
      )}
      {openFiles.map((file) => {
        const active =
          file.id === activeId && !catalog.focused && !welcome.active && !helpTab.active && !behind
        return (
          <div
            key={file.id}
            role="tab"
            aria-selected={active}
            className={`editor-tab${active ? ' editor-tab--active' : ''}`}
            onClick={() => pick(file.id)}
            onMouseDown={(e) => {
              // Middle-click closes, matching common editor behaviour.
              if (e.button === 1) {
                e.preventDefault()
                requestClose(file.id)
              }
            }}
            title={
              file.source === 'device'
                ? `${file.path || file.name} (on device)`
                : file.path || file.name
            }
          >
            {file.dirty && <span className="editor-tab__dirty" aria-hidden="true" />}
            {/* A blocks program looks like any other `.py` in the tree and in
                the strip, because it IS one (#1008) — the glyph is the only
                thing that says this tab opens on the canvas rather than in
                Monaco. `title` carries it for screen readers; the tab's own
                label stays the filename. */}
            {file.isBlocks && (
              <span className="editor-tab__glyph" title="Blocks program">
                <BlocksIcon size={13} />
              </span>
            )}
            {/* Device files are bracketed — [name] — to distinguish them from
                local files at a glance in the tab strip (#178 follow-up). */}
            <span className="editor-tab__label">
              {file.source === 'device' ? `[${file.name}]` : file.name}
            </span>
            <button
              type="button"
              className="editor-tab__close"
              title="Close"
              aria-label={`Close ${file.name}`}
              onClick={(e) => {
                e.stopPropagation()
                requestClose(file.id)
              }}
            >
              ×
            </button>
          </div>
        )
      })}
      {catalogTab}
      <button
        type="button"
        className="editor-tabs__new"
        title="New file"
        aria-label="New file"
        onClick={newFile}
      >
        +
      </button>
    </div>
  )
}
