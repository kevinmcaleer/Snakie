import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { reportError, reporter } from '../lib/report-error'
import { showStatus } from '../lib/status-bar'
import { exportProjectPdf } from '../lib/pdf/export-project'
import type { ExportPhase } from '../lib/pdf/project-pdf'
import { ExportProgress, type ExportProgressState } from './ExportProgress'
import { SuiteAccount } from './SuiteBar'
import { onExportPdf } from './export-bus'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { KrAppSwitcher } from './KrAppSwitcher'
import { ProjectSwitcher } from './ProjectSwitcher'
import { openCommandPalette } from '../lib/command-palette'
import { commandKeys, commandTitle } from '../lib/command-title'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useWorkspace } from '../store/workspace'
import { SNAKIE_MARK_BODY, SNAKIE_MARK_VIEWBOX } from './snakie-mark'
import { useConsole } from '../store/console'
import { onDeviceAction } from './device-bus'
import { RUN_SOURCE_EVENT } from './lesson-editor'
import { dispatchProgramRunState } from './editorBridge'
import { isVirtualPort } from '../../../shared/virtual-device'
import { pickRunTarget, virtualChosen } from '../lib/board-choice'
import { requestBoard } from './board-dialog-bus'
import { runTitle, stopTitle } from './run-controls'
import { inviteRun, recordRun } from '../lib/first-minute'
import { announceRunStart } from '../lib/console-reveal'
import { useFirstMinute } from '../hooks/useFirstMinute'
import './RunControls.css'
import './Toolbar.css'

/**
 * Inline pixel SVG wrapper for the file-action toolbar icons, matching the
 * crisp-edges style used by the activity bar.
 */
const ToolIcon = (children: ReactNode): JSX.Element => (
  <svg
    viewBox="0 0 16 16"
    width="16"
    height="16"
    shapeRendering="crispEdges"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
)

// page with a `+` (new file)
const NEW_FILE_ICON = ToolIcon(
  <g fill="currentColor">
    <path d="M3 1h6l4 4v10H3z M9 1v4h4" />
    <rect x="7" y="8" width="2" height="6" />
    <rect x="5" y="10" width="6" height="2" />
  </g>
)
// floppy disk (save)
const SAVE_ICON = ToolIcon(
  <g fill="currentColor">
    <path d="M1 1h11l3 3v11H1z" />
    <rect x="4" y="2" width="6" height="4" fill="var(--bg-elevated)" />
    <rect x="8" y="2.5" width="1.5" height="3" fill="currentColor" />
    <rect x="3.5" y="9" width="9" height="5" fill="var(--bg-elevated)" />
  </g>
)

// printer (export the project as a PDF, #1114)
const PRINT_ICON = ToolIcon(
  <g fill="currentColor">
    <rect x="4" y="1" width="8" height="4" />
    <path d="M1.5 5h13v6h-3v-2H4.5v2h-3z" />
    <rect x="11.5" y="6.5" width="1.6" height="1.6" fill="var(--bg-elevated)" />
    <rect x="4.5" y="10" width="7" height="5" fill="var(--bg-elevated)" stroke="currentColor" />
  </g>
)

/**
 * Glossy green snake brand mark from the Skeuomorph concept: a green
 * vertical-gradient body with a round head, eye and a small red forked tongue.
 */
const SNAKE_LOGO = (
  <svg
    width="28"
    height="28"
    viewBox={SNAKIE_MARK_VIEWBOX}
    className="toolbar__logo"
    aria-hidden="true"
    focusable="false"
    // The artwork itself lives in `snakie-mark.ts`, shared with the PDF
    // export's cover (#1109) — a module constant, not user input.
    dangerouslySetInnerHTML={{ __html: SNAKIE_MARK_BODY }}
  />
)

/**
 * TOP TOOLBAR.
 *
 * Big, easy-to-click action buttons (Run / Stop) plus the file actions
 * (New / Save, grouped as one segmented control). Run executes the
 * active editor file on the device via MicroPython paste mode (output streams to
 * the existing Shell terminal); Stop sends an interrupt (Ctrl-C).
 *
 * Connection state and the Flash-firmware action now live in the bottom
 * {@link StatusBar} (issue #71); this toolbar still reads {@link useDeviceStatus}
 * only to enable/disable the Run/Stop buttons.
 *
 * Hosts the file actions (New / Save), Run / Stop, and the centred workspace
 * switcher (Code · Electronics · Build). Open Folder used to sit between New and
 * Save; it was the same action as the Local Files panel's own folder icon, so it
 * now lives only there — next to the tree it re-roots (#882) — with File ▸ Open
 * Folder… (Cmd/Ctrl-O) as the way in when that panel is collapsed or absent. The
 * Board View lives in the Electronics workspace now, so the old pop-out board
 * knob is gone (#…); the old global panel-collapse knobs went in Soft Shell
 * (#592) — each panel owns its own collapse control. Settings + the theme picker
 * live on the activity bar.
 */
export function Toolbar({
  boardNotices
}: {
  /**
   * Board notices that must not push the app down (the library chip): shown in
   * the toolbar's right-hand side, before the account button.
   */
  boardNotices?: ReactNode
} = {}): JSX.Element {
  const status = useDeviceStatus()
  const { openFiles, activeId, currentFolder, newFile, saveFile } = useWorkspace()
  const { markRun } = useConsole()
  const connected = status.state === 'connected'
  // The quiet first minute (#1361) and the first win (#1394): Run glows until
  // a new user presses it, and once a board is connected for someone who has
  // never run anything, because it is the next step.
  const firstMinute = useFirstMinute()
  const runInvited = inviteRun({ ...firstMinute, connected })
  const activeFile = openFiles.find((f) => f.id === activeId)
  // Run is clickable whenever a file is open — if nothing is connected we boot
  // the simulator first (see handleRun), so Run never silently no-ops.
  const [connecting, setConnecting] = useState(false)
  const canRun = activeFile != null && !connecting
  const [exporting, setExporting] = useState(false)
  /** What the floating bar is showing, or null when there is nothing to show. */
  const [exportProgress, setExportProgress] = useState<{
    phase: ExportPhase
    fraction: number
    state: ExportProgressState
  } | null>(null)
  const clearExportProgress = useCallback(() => setExportProgress(null), [])
  /** The export in flight, read inside the handler so a second click during a
   *  long rasterise cannot start a second one. */
  const exportingRef = useRef(false)
  /** The active file as it stands WHEN THE EXPORT RUNS — the menu can fire this
   *  from anywhere, and a stale closure would print yesterday's file. */
  const activeFileRef = useRef(activeFile)
  activeFileRef.current = activeFile

  /**
   * Execute the active file on the device via `device.runProgram` — the raw-REPL
   * streaming run (#612). Unlike the old paste-mode path (`\x05…\x04`), the REPL
   * does NOT echo the program source or the `paste mode / ===` framing; only the
   * program's own output streams back to the Shell terminal via its existing
   * `onData` subscription.
   */
  // Track whether a program is running so the Stop button can double as Reset.
  // Set on Run; cleared when the user Stops (interrupts) or the device drops.
  // A running program a user keeps in a loop stays "running" until Stop; a
  // freshly-connected/idle board is "not running".
  const [running, setRunning] = useState(false)
  useEffect(() => {
    if (!connected) setRunning(false)
  }, [connected])
  // Tell the block canvas (#1015). Driven off the STATE rather than added to
  // each handler, so every path that starts or ends a run is covered by
  // construction — including the board dropping out from under one, which is
  // the path a per-handler dispatch would forget.
  useEffect(() => dispatchProgramRunState(running), [running])

  // Remember the last device the user was actually connected to: a REAL board's
  // port, or null when it was the virtual board. A dropped board is then
  // reported on the next Run rather than swapped for the virtual one (#1397).
  const lastRealPortRef = useRef<string | null>(null)
  useEffect(() => {
    if (status.state !== 'connected' || !status.path) return
    lastRealPortRef.current = isVirtualPort(status.path) ? null : status.path
  }, [status.state, status.path])

  // Runs `source` on the board. Run passes the active file; a lesson's "Run
  // this" (#1416) passes its code block, so it gets the same auto-connect.
  const runSource = useCallback(async (source: string): Promise<void> => {
    // Not connected? A real board the user already connected wins — `connected`
    // is true then and we skip straight to running. Otherwise auto-connect, but
    // PREFER a real board over the simulator: a Pico that briefly dropped (e.g. a
    // servo current spike brown-out) should reconnect to the Pico, not silently
    // switch to the offline simulator — that's the unexpected/annoying bit.
    if (!connected) {
      // Never a silent switch to the virtual board (#1396): a real board wins,
      // a board that went away is reported, and the virtual board is used only
      // when the user chose it this session (or a link asked for it). Anything
      // else opens the board dialog, and the run goes ahead once it connects.
      try {
        setConnecting(true)
        const ports = await window.api.device.listPorts()
        const target = pickRunTarget({
          ports,
          lastRealPort: lastRealPortRef.current,
          virtualChosen: virtualChosen(),
          web: !!import.meta.env.VITE_SNAKIE_WEB
        })
        if (target.kind === 'connect') {
          await window.api.device.connect(target.path)
        } else {
          setConnecting(false)
          if (!(await requestBoard(target.reason, lastRealPortRef.current))) return
        }
      } catch (err) {
        reporter('connect', { notify: "Couldn't connect a device to run your program." })(err)
        return
      } finally {
        setConnecting(false)
      }
    }
    // Record the console position so "send console to chat" / the composer's
    // attach-console control grab only this run's output (issue #78).
    markRun()
    setRunning(true)
    // Count it for the quiet first minute (#1361): the first run releases what
    // was held back, and a few runs later the coffee nudge may say thanks.
    recordRun()
    // Every Run opens the console sheet (after recordRun, which gives this Run
    // its turn to open it).
    announceRunStart(source)
    // Raw-REPL streaming run — no source echo, no `===` paste framing (#612).
    window.api.device
      .runProgram(source)
      .catch(reporter('run', { notify: "Couldn't send your program to the board." }))
  }, [connected, markRun])
  const handleRun = useCallback(async (): Promise<void> => {
    if (!activeFile) return
    await runSource(activeFile.content)
  }, [activeFile, runSource])
  useEffect(() => {
    const onRunSource = (e: Event): void => {
      const src = (e as CustomEvent<{ source: string }>).detail?.source
      if (src) void runSource(src)
    }
    window.addEventListener(RUN_SOURCE_EVENT, onRunSource)
    return () => window.removeEventListener(RUN_SOURCE_EVENT, onRunSource)
  }, [runSource])

  // Stop is dual-purpose: interrupt a running program (Ctrl-C); or, when nothing
  // is running, soft-reset the board (Ctrl-D) — a quick way to clear device state.
  const handleStop = useCallback(() => {
    if (running) {
      window.api.device.interrupt().catch(reporter('stop', { notify: "Couldn't stop the board." }))
      setRunning(false)
    } else {
      window.api.device
        .softReset()
        .catch(reporter('reset', { notify: "Couldn't reset the board." }))
    }
  }, [running])

  // Device ▸ Run / Stop (#918) reach the SAME handlers as the toolbar buttons.
  // Run in particular carries the auto-connect, the real-board preference and
  // the soft reboot that #871 turns on — a menu item that reimplemented any of
  // that would be a different Run wearing the same word.
  useEffect(() => onDeviceAction('run', () => void handleRun()), [handleRun])
  useEffect(() => onDeviceAction('stop', handleStop), [handleStop])

  const handleSave = useCallback(() => {
    if (activeId)
      void saveFile(activeId).catch(reporter('save file', { notify: "Couldn't save the file." }))
  }, [activeId, saveFile])

  // EXPORT THE PROJECT AS A PDF (#1114, epic #1105).
  //
  // Rasterising the blocks and the breadboard takes real time, so the button
  // has a busy state and refuses to start a second export on top of the first.
  // A failure lands in the status bar rather than being a silent no-op — the
  // thing #225 was written to stop.
  const handleExportPdf = useCallback(() => {
    if (exportingRef.current) return
    exportingRef.current = true
    setExporting(true)
    setExportProgress({ phase: 'blocks', fraction: 0, state: 'working' })
    showStatus('Exporting the project as a PDF…', { priority: 3 })
    void exportProjectPdf({
      folder: currentFolder,
      entryFile: activeFileRef.current?.name,
      stored: activeFileRef.current?.content,
      onProgress: ({ phase, fraction }) => setExportProgress({ phase, fraction, state: 'working' })
    })
      .then((result) => {
        // A cancelled save is not an outcome worth a badge: the user closed the
        // file dialog, they know what happened. Take the bar away at once.
        setExportProgress((prev) =>
          result.outcome === 'cancelled' || !prev ? null : { ...prev, state: 'done' }
        )
      })
      .catch((err) => {
        reportError('export pdf', err, { notify: "Couldn't export the PDF." })
        setExportProgress((prev) => (prev ? { ...prev, state: 'failed' } : prev))
      })
      .finally(() => {
        exportingRef.current = false
        setExporting(false)
      })
  }, [currentFolder])

  useEffect(() => onExportPdf(handleExportPdf), [handleExportPdf])

  return (
    <header className="toolbar" role="toolbar" aria-label="Main toolbar">
      {/* Left cluster: brand + file/run/board controls. Wrapped in a flex side
          that's balanced by an empty side on the right, so the workspace
          switcher sits CENTRED at the top of the toolbar (not shoved right). */}
      <div className="toolbar__side">
        {/* Phones: the activity bar folds away; this opens it with the side
            panel as one drawer (CSS shows it only at phone width). */}
        <button
          type="button"
          className="btn btn--ghost btn--icon toolbar__menu"
          onClick={() => window.dispatchEvent(new CustomEvent('snakie:toggle-menu'))}
          title="Menu"
          aria-label="Open the menu"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
        <div className="toolbar__brand">
          {SNAKE_LOGO}
          <span className="toolbar__wordmark">Snakie</span>
          <KrAppSwitcher />
        </div>

        {/* Which project this is, whether it's saved, and New / Open / Recent /
            Close — on every workspace. */}
        <ProjectSwitcher />

        <div className="toolbar__group">
          <div className="toolbar__seg" role="group" aria-label="File actions">
            <button
              type="button"
              className="btn btn--ghost btn--icon toolbar__seg-btn"
              onClick={newFile}
              title={commandTitle('New file', 'file.new')}
              aria-label="New file"
            >
              {NEW_FILE_ICON}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--icon toolbar__seg-btn"
              onClick={handleSave}
              disabled={!activeFile}
              title={
                activeFile ? commandTitle(`Save ${activeFile.name}`, 'file.save') : 'Open a file to save'
              }
              aria-label="Save active file"
            >
              {SAVE_ICON}
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--icon toolbar__seg-btn"
              onClick={handleExportPdf}
              disabled={exporting}
              title={
                exporting
                  ? 'Exporting the PDF…'
                  : commandTitle('Export the project as a PDF', 'file.exportPdf')
              }
              aria-label="Export the project as a PDF"
              aria-busy={exporting || undefined}
            >
              {PRINT_ICON}
            </button>
          </div>
        </div>

        <span className="toolbar__divider" aria-hidden="true" />

        <div className="toolbar__group">
          <button
            type="button"
            className={`btn btn--primary${runInvited ? ' toolbar__run--invite' : ''}`}
            onClick={() => void handleRun()}
            disabled={!canRun}
            title={runTitle({
              activeFileName: activeFile?.name,
              connected,
              connecting,
              dialect: status.runtime?.dialect,
              keys: commandKeys('device.run')
            })}
            aria-label="Run active file on device"
          >
            <span className="btn__glyph" aria-hidden="true">
              ▶
            </span>
            <span className="toolbar__btn-label">Run</span>
          </button>
          <button
            type="button"
            className="btn btn--danger"
            onClick={handleStop}
            disabled={!connected}
            title={stopTitle({
              connected,
              running,
              dialect: status.runtime?.dialect,
              keys: commandKeys('device.stop')
            })}
            aria-label={running ? 'Stop / interrupt running program' : 'Reset the board'}
          >
            <span className="btn__glyph" aria-hidden="true">
              {running ? '■' : '⟳'}
            </span>
            <span className="toolbar__btn-label">{running ? 'Stop' : 'Reset'}</span>
          </button>
        </div>
      </div>

      {/* Workspace layouts (epic #259): Code · Electronics · Build + reset.
          Per-panel collapse controls live IN each panel's own header now (#592),
          so the old global Files/Shell/Chat/Instruments toggle knobs are gone.
          Centred between two equal-weight sides. */}
      <WorkspaceSwitcher />
      {/* Balances the left side so the switcher stays centred, and holds the
          kevsrobots account button at the far right. */}
      <div className="toolbar__side toolbar__side--end">
        {boardNotices}
        {/* The command palette's door for touch and for anyone who doesn't
            know the key (#1460). A search field look-alike, so it reads as
            "find anything here" rather than as one more tool. */}
        <button
          type="button"
          className="toolbar__find"
          onClick={() => openCommandPalette()}
          title={commandTitle('Search commands and help', 'view.commandPalette')}
          aria-label="Search commands and help"
          aria-haspopup="dialog"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path
              d="M10.4 10.4 14 14"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
          <span className="toolbar__find-label">
            Search<span className="toolbar__find-more"> commands and help</span>
          </span>
        </button>
        {/* Signed out: a person icon to sign in from. Set up for students, it
            shows only once someone is signed in. See docs/design/sign-in.md. */}
        <SuiteAccount />
      </div>

      {/* Fixed-position, so it floats over the shell rather than sitting in the
          toolbar's flex row — see ExportProgress.css. */}
      {exportProgress && (
        <ExportProgress
          phase={exportProgress.phase}
          fraction={exportProgress.fraction}
          state={exportProgress.state}
          onDismiss={clearExportProgress}
        />
      )}
    </header>
  )
}
