import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PanelHeader } from './PanelHeader'
import { Terminal, type TerminalHandle } from './Terminal'
import { Problems } from './Problems'
import { ConnectionControl, OPEN_SIM_MEMORY_EVENT } from './ConnectionControl'
import { ContextMenu, type ContextMenuItem, type ContextMenuPosition } from './ContextMenu'
import { ErrorCard } from './ErrorCard'
import { showLastError, useLastError } from '../lib/error-card-store'
import { aiHidden, useAiAccess } from '../lib/ai-access'
import { hideAiTab, showAiTab, useAiTabShown } from '../lib/ai-tab'
import { ChatPanel } from './ChatPanel'
import { PioWorkbench } from './PioWorkbench'
import { AsmWorkbench } from './AsmWorkbench'
import { hidePioTab, showPioTab, usePioTab } from '../lib/pio-tab'
import { hideAsmTab, showAsmTab, useAsmTab } from '../lib/asm-tab'
import { TimingPanel } from './TimingPanel'
import { hideTimingTab, showTimingTab, useHasTimings, useTimingTabShown } from '../lib/function-timing'
import { AiBarSlot } from './AiBarSlot'
import { ConsoleTabBadge } from './ConsoleTabBadge'
import { askAiAboutError, askAiKeys } from '../lib/ask-ai'
import { useViewportSize } from '../hooks/useViewportSize'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useDiagnostics } from '../store/diagnostics'
import { useConsole } from '../store/console'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { withKeys } from '../lib/command-title'
import { isMac } from '../lib/platform'
import './RunControls.css'
import './ShellPanel.css'

/** The full-body, mutually-exclusive shell views (Console ⟷ Problems). */
type ShellView = 'console' | 'problems'

interface ShellPanelProps {
  /** Collapse this panel from its own header (Soft Shell per-panel control, #592). */
  onCollapse?: () => void
  /**
   * The full board viewer (#1404). On a wide screen the console doubles as the
   * board's bottom sheet: a Board tab beside Console / Problems shows it at the
   * console's height, which the console's resize bar already sets.
   */
  board?: ReactNode
  /** Whether the Board tab is showing (owned by the shell so the floating card can open it). */
  boardShown?: boolean
  onShowBoard?: (shown: boolean) => void
  /** Live instrument chips for the bar (wide screens). */
  chips?: ReactNode
  /** The open instruments, shown beside the console's text (wide screens). */
  instruments?: ReactNode
  /** A tab was picked: on a folded sheet the shell opens it to show that tab. */
  onTabPick?: () => void
}

/**
 * BOTTOM — shell / console (REPL) region.
 *
 * Hosts an interactive xterm.js terminal bound to the MicroPython device's
 * friendly REPL, plus a compact connect/disconnect control in the header and a
 * big "Clear" (trashcan) button that wipes the terminal. This region is OPEN by
 * default by design (the REPL is core to the tool).
 *
 * The Shell header carries a Console / Problems segmented toggle (mutually
 * exclusive, full-body views). The live Plotter used to live here as a split
 * pane; it now lives in the instrument dock (right of chat) so the shell is
 * Console / Problems only.
 *
 * Both bodies (Terminal, Problems) stay mounted; the inactive one is hidden via
 * CSS so console scrollback survives toggling.
 */
/** Asks the console to pop out into its own window (from the phone sheet's bar). */
export const CONSOLE_POPOUT_EVENT = 'snakie:console-popout'

export function ShellPanel({
  onCollapse,
  board,
  boardShown = false,
  onShowBoard,
  chips,
  instruments,
  onTabPick
}: ShellPanelProps): JSX.Element {
  const status = useDeviceStatus()
  const terminalRef = useRef<TerminalHandle>(null)
  const [tabView, setTabView] = useState<ShellView>('console')
  const boardActive = !!board && boardShown
  // Ask AI is a tab here too (#1407), unless AI is hidden (a class switch, or
  // the student role). Which tab shows is shared with the phone sheet's bar.
  const aiTabOn = !aiHidden(useAiAccess())
  const aiShown = useAiTabShown() && aiTabOn
  // While the Board or Ask AI tab shows, Console / Problems are the tabs you leave it for.
  // The PIO workbench (#1480) is a tab too, once asked for.
  const pio = usePioTab()
  // So is the assembler workbench (#1471).
  const asm = useAsmTab()
  // Timing (#1477) is a tab once something has been timed this session.
  const timingOn = useHasTimings()
  const timingShown = useTimingTabShown() && timingOn
  const view: ShellView | 'board' | 'ai' | 'pio' | 'asm' | 'timing' =
    pio.open && pio.shown
      ? 'pio'
      : asm.open && asm.shown
        ? 'asm'
        : aiShown
        ? 'ai'
        : timingShown
          ? 'timing'
          : boardActive
            ? 'board'
            : tabView
  const setView = useCallback(
    (v: ShellView): void => {
      setTabView(v)
      hideAiTab()
      hidePioTab()
      hideAsmTab()
      hideTimingTab()
      onShowBoard?.(false)
    },
    [onShowBoard]
  )
  const wide = useViewportSize() === 'wide'
  const { diagnostics } = useDiagnostics()
  const { getAll } = useConsole()
  const [lintingEnabled, setLintingEnabled] = useLocalStorage<boolean>(
    'snakie.lintingEnabled',
    true
  )
  // The console can pop out into its own OS window (the instrument-window pattern,
  // #205). While popped out, the docked terminal is kept MOUNTED but hidden so its
  // scrollback survives; the docked area shows a "Redock" placeholder instead.
  const [poppedOut, setPoppedOut] = useState(false)

  // Closing the console window (native ✕ or Redock) returns it to the dock.
  useEffect(() => window.api.console.onClosed(() => setPoppedOut(false)), [])

  const popOut = useCallback(() => {
    setPoppedOut(true)
    // Seed the detached window with the current scrollback so it redraws prior
    // output instead of starting blank.
    void window.api.console.open(getAll())
  }, [getAll])
  // The phone/tablet sheet shows its own pop-out button in its bar.
  useEffect(() => {
    const on = (): void => {
      if (!poppedOut) popOut()
    }
    window.addEventListener(CONSOLE_POPOUT_EVENT, on)
    return () => window.removeEventListener(CONSOLE_POPOUT_EVENT, on)
  }, [poppedOut, popOut])
  const redock = useCallback(() => {
    // Closing the window fires `console:closed`, which clears `poppedOut`.
    window.api.console.close()
  }, [])

  const handleClear = useCallback(() => {
    terminalRef.current?.clear()
  }, [])

  const problemsLabel = diagnostics.length > 0 ? `Problems (${diagnostics.length})` : 'Problems'

  // Phones: the ⋯ menu that holds Clear / Lint / device memory.
  const phone = useViewportSize() === 'phone'
  const [simSelected, setSimSelected] = useState(false)
  const [menuAt, setMenuAt] = useState<ContextMenuPosition | null>(null)
  // The console's right-click menu, when a Run has stopped with an error (#1409).
  const lastError = useLastError()
  const aiAccess = useAiAccess()
  const [consoleMenuAt, setConsoleMenuAt] = useState<ContextMenuPosition | null>(null)
  const consoleMenuItems: ContextMenuItem[] = [
    { key: 'explain', label: 'Explain this error', onSelect: () => void showLastError() },
    // Absent, not greyed out, where AI isn't allowed (#1409, #1410).
    ...(aiAccess === 'on'
      ? [{ key: 'ask-ai', label: 'Ask AI about this error', onSelect: askAiAboutError }]
      : []),
    {
      key: 'copy',
      label: 'Copy the error',
      onSelect: () => void navigator.clipboard?.writeText(lastError?.parsed.raw ?? '').catch(() => undefined)
    },
    { key: 'clear', label: 'Clear the console', onSelect: handleClear }
  ]
  const menuItems: ContextMenuItem[] = [
    ...(view === 'console'
      ? [{ key: 'clear', label: 'Clear the console', onSelect: handleClear }]
      : [
          {
            key: 'lint',
            label: lintingEnabled ? 'Turn linting off' : 'Turn linting on',
            onSelect: () => setLintingEnabled(!lintingEnabled)
          }
        ]),
    ...(simSelected
      ? [
          {
            key: 'memory',
            label: 'Simulated device memory…',
            onSelect: () => window.dispatchEvent(new CustomEvent(OPEN_SIM_MEMORY_EVENT))
          }
        ]
      : [])
  ]

  return (
    <section className="region region--shell" aria-label="Shell">
      <PanelHeader
        title=""
        actions={
          <div className="shell-actions">
            <div className="shell-toggle" role="tablist" aria-label="Shell view">
              <button
                type="button"
                role="tab"
                aria-selected={view === 'console'}
                className={`shell-toggle__btn${view === 'console' ? ' shell-toggle__btn--active' : ''}`}
                onClick={() => {
                  setView('console')
                  onTabPick?.()
                }}
              >
                Console
                {view !== 'console' && <ConsoleTabBadge />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'problems'}
                className={`shell-toggle__btn${view === 'problems' ? ' shell-toggle__btn--active' : ''}`}
                onClick={() => {
                  setView('problems')
                  onTabPick?.()
                }}
              >
                {problemsLabel}
              </button>
              {board && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'board'}
                  className={`shell-toggle__btn${view === 'board' ? ' shell-toggle__btn--active' : ''}`}
                  onClick={() => {
                    hideAiTab()
                    hidePioTab()
                    hideAsmTab()
                    hideTimingTab()
                    onShowBoard?.(true)
                    onTabPick?.()
                  }}
                  title="Show the board here, as big as the console"
                >
                  Board
                </button>
              )}
              {pio.open && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'pio'}
                  className={`shell-toggle__btn${view === 'pio' ? ' shell-toggle__btn--active' : ''}`}
                  onClick={() => {
                    hideTimingTab()
                    showPioTab()
                    onShowBoard?.(false)
                    onTabPick?.()
                  }}
                  title="Step through a PIO program one clock cycle at a time"
                >
                  PIO
                </button>
              )}
              {asm.open && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'asm'}
                  className={`shell-toggle__btn${view === 'asm' ? ' shell-toggle__btn--active' : ''}`}
                  onClick={() => {
                    showAsmTab()
                    onShowBoard?.(false)
                    onTabPick?.()
                  }}
                  title="Step through an assembler function one instruction at a time"
                >
                  Asm
                </button>
              )}
              {aiTabOn && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'ai'}
                  className={`shell-toggle__btn shell-toggle__btn--ai${view === 'ai' ? ' shell-toggle__btn--active' : ''}`}
                  onClick={() => {
                    hidePioTab()
                    hideAsmTab()
                    hideTimingTab()
                    showAiTab()
                    onShowBoard?.(false)
                    onTabPick?.()
                  }}
                  title={withKeys('Ask AI about your code', askAiKeys(isMac()))}
                >
                  <span className="shell-toggle__spark" aria-hidden="true">
                    ✦
                  </span>{' '}
                  Ask AI
                </button>
              )}
              {timingOn && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'timing'}
                  className={`shell-toggle__btn${view === 'timing' ? ' shell-toggle__btn--active' : ''}`}
                  onClick={() => {
                    hideAiTab()
                    hidePioTab()
                    hideAsmTab()
                    showTimingTab()
                    onShowBoard?.(false)
                    onTabPick?.()
                  }}
                  title="How long your timed functions take"
                >
                  ⏱ Timing
                </button>
              )}
            </div>
            {view === 'ai' && wide && <AiBarSlot />}
            {view === 'problems' && !phone && (
              <label className="shell-lint-toggle" title="Toggle Python linting">
                <input
                  type="checkbox"
                  checked={lintingEnabled}
                  onChange={(e) => setLintingEnabled(e.target.checked)}
                />
                <span>Lint</span>
              </label>
            )}
            {/* "Send to chat" is now "Ask AI about the console output" in the
                command palette (#1408): no AI control is on screen until asked. */}
            {view === 'console' && !phone && (
              <button
                type="button"
                className="btn btn--ghost btn--sm shell-actions__clear"
                onClick={handleClear}
                title="Clear the console"
                aria-label="Clear the console"
              >
                {/* Trash icon (icon-only) — saves the width the "Clear" text took
                    in the busy console header (#…). */}
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path
                    d="M3.5 4.5h9M6.5 4.5V3.2A1 1 0 0 1 7.5 2.2h1a1 1 0 0 1 1 1V4.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.3}
                    strokeLinecap="round"
                  />
                  <path
                    d="M4.5 4.5 5 13a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.5-8.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path d="M7 6.8v4.4M9 6.8v4.4" stroke="currentColor" strokeWidth={1.1} strokeLinecap="round" />
                </svg>
              </button>
            )}
            <div className={view === 'ai' ? 'shell-actions__hidden' : 'shell-actions__conn'}>
            <ConnectionControl
              status={status}
              cogInMenu={phone}
              onSimSelectedChange={setSimSelected}
            />
            </div>
            {/* Phones: the header's smaller actions fold into one ⋯ menu so the
                Console / Problems toggle keeps its full labels. */}
            {phone && view !== 'ai' && (
              <button
                type="button"
                className="btn btn--ghost btn--sm shell-actions__more"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setMenuAt(menuAt ? null : { x: r.left, y: r.bottom + 4 })
                }}
                title="More console actions"
                aria-label="More console actions"
                aria-haspopup="menu"
                aria-expanded={menuAt !== null}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <circle cx="3" cy="8" r="1.5" fill="currentColor" />
                  <circle cx="8" cy="8" r="1.5" fill="currentColor" />
                  <circle cx="13" cy="8" r="1.5" fill="currentColor" />
                </svg>
              </button>
            )}
            {view !== 'ai' && chips}
            {onCollapse && (
              <button
                type="button"
                className="panel-collapse-btn"
                onClick={onCollapse}
                title="Collapse the console"
                aria-label="Collapse the console"
              >
                {/* Expanded → DOWN chevron (the console collapses downward). */}
                <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path
                    d="M4 6l4 4 4-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
          </div>
        }
      />
      <div
        className={`region__body region__body--terminal shell-split${instruments && view !== 'board' && view !== 'ai' && view !== 'pio' && view !== 'asm' && view !== 'timing' ? ' shell-split--instruments' : ''}`}
      >
        <div className="shell-split__main">
        <div
          className={`shell-view${view === 'console' ? '' : ' shell-view--hidden'}`}
          role="tabpanel"
        >
          {/* Keep the terminal MOUNTED even when popped out, so its scrollback
              survives; just hide it and show a redock placeholder instead. */}
          <div
            className={`shell-console${poppedOut ? ' shell-console--popped' : ''}`}
            onContextMenu={(e) => {
              // Right-click a traceback: Explain this error (#1409). Only when
              // there is one; otherwise the terminal keeps its own behaviour.
              if (!lastError) return
              e.preventDefault()
              setConsoleMenuAt({ x: e.clientX, y: e.clientY })
            }}
          >
            {/* Seed from the always-on console store so the REPL scrollback survives
                a remount — e.g. leaving and returning to the Code workspace, which
                unmounts/remounts this panel (#…). The live onData stream continues
                seamlessly on top of the seed. */}
            <Terminal ref={terminalRef} seed={getAll()} />
            {!poppedOut && <ErrorCard />}
            {!poppedOut && (
              <button
                type="button"
                className="shell-popout"
                title="Pop out the console into its own window"
                aria-label="Pop out console"
                onClick={popOut}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    d="M6 3H3v10h10v-3M9.5 2.5H13.5V6.5M13 3 8 8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
          </div>
          {poppedOut && (
            <div className="shell-popped">
              <span className="shell-popped__text">Console popped out to its own window</span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={redock}>
                Redock
              </button>
            </div>
          )}
        </div>
        <div
          className={`shell-view shell-view--problems${view === 'problems' ? '' : ' shell-view--hidden'}`}
          role="tabpanel"
        >
          <Problems />
        </div>
        {boardActive && view === 'board' && (
          <div className="shell-view shell-view--board shell-board" role="tabpanel">
            {board}
          </div>
        )}
        {/* Mounted once AI is allowed and kept, so the conversation survives
            switching tabs. */}
        {aiTabOn && (
          <div
            className={`shell-view shell-view--ai${view === 'ai' ? '' : ' shell-view--hidden'}`}
            role="tabpanel"
            aria-label="Ask AI"
          >
            <ChatPanel />
          </div>
        )}
        {/* Kept mounted while the tab is in the sheet, so its history survives
            switching tabs. */}
        {pio.open && (
          <div
            className={`shell-view shell-view--pio${view === 'pio' ? '' : ' shell-view--hidden'}`}
            role="tabpanel"
            aria-label="PIO workbench"
          >
            <PioWorkbench compact={phone} />
          </div>
        )}
        {asm.open && (
          <div
            className={`shell-view shell-view--pio${view === 'asm' ? '' : ' shell-view--hidden'}`}
            role="tabpanel"
            aria-label="Assembler workbench"
          >
            <AsmWorkbench compact={phone} />
          </div>
        )}
        {timingOn && view === 'timing' && (
          <div className="shell-view shell-view--timing" role="tabpanel" aria-label="Timing">
            <TimingPanel />
          </div>
        )}
        </div>
        {instruments && view !== 'board' && view !== 'ai' && view !== 'pio' && view !== 'asm' && view !== 'timing' && (
          <div className="shell-split__instruments">{instruments}</div>
        )}
      </div>
      {menuAt && (
        <ContextMenu position={menuAt} items={menuItems} onClose={() => setMenuAt(null)} />
      )}
      {consoleMenuAt && (
        <ContextMenu
          position={consoleMenuAt}
          items={consoleMenuItems}
          onClose={() => setConsoleMenuAt(null)}
        />
      )}
    </section>
  )
}
