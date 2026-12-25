import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ImperativePanelGroupHandle,
  ImperativePanelHandle,
  Panel,
  PanelGroup,
  PanelResizeHandle
} from 'react-resizable-panels'
import { useLocalStorage } from '../hooks/useLocalStorage'
import {
  RUN_RECORDED_EVENT,
  SESSION,
  hasRunThisSession,
  holdForFirstRun
} from '../lib/first-minute'
import {
  CONSOLE_TEXT_EVENT,
  shouldRevealConsole,
  type ConsoleTextDetail
} from '../lib/console-reveal'
import { lessonBackTipSeen, markLessonBackTipSeen } from '../lib/lesson-back-tip'
import { liveWarningVisible } from './instrument-host'
import { useFirstMinute } from '../hooks/useFirstMinute'
import { isPlotPrint } from './Plotter.parse'
import {
  appliedHorizontal,
  coerceWorkspaceId,
  useWorkspaceLayout,
  WORKSPACE_PICK_EVENT,
  type WorkspaceId
} from '../store/layout'

// The embedded Board View pane (the Board workspace's tri-split, #259) is
// code-split: the whole board subsystem (BoardGraph + wiring + Part Editor)
// loads only when a workspace with the pane open is activated.
const BoardPane = lazy(() => import('./BoardPane'))
// The mini 3-D Robot panel (Robot mode, #320) — lazy so three.js only loads
// when you enter Robot mode.
const RobotDockPanel = lazy(() => import('./RobotDockPanel'))
// The Sprite editor overlay (launched from the Display instrument's SPRITES
// key) — lazy so the canvas editor + codecs load only when opened.
const SpriteEditor = lazy(() => import('./SpriteEditor').then((m) => ({ default: m.SpriteEditor })))
import { MiniViewer } from './MiniViewer'
import { FloatingBoard } from './FloatingBoard'
import { WideSheet } from './WideSheet'
import { InstrumentChips } from './InstrumentChips'
import { OPEN_INSTRUMENT_EVENT } from './logger-store'
import { useTheme } from '../hooks/useTheme'
import { Toolbar } from './Toolbar'
import { ActivityBar, ActivityView, DESKTOP_ONLY_VIEWS } from './ActivityBar'
import { BugReportPanel } from './BugReportPanel'
import { PanelHeader } from './PanelHeader'
import { FilePanel } from './FilePanel'
import { SourcePanel } from './SourcePanel'
import { GithubCopyWatcher } from '../lib/github-copy-status'
import { useProjectRevision } from '../lib/project-refresh'
import { ProjectUpdateHost } from './ProjectUpdateHost'
import { LibrariesPanel } from './libraries/LibrariesPanel'
import { LibrariesProvider } from './libraries/LibrariesProvider'
import { PluginsPanel } from './PluginsPanel'
import { InspectPanel } from './InspectPanel'
import { HelpPanel } from './HelpPanel'
import { EditorArea } from './EditorArea'
import {
  InstrumentDockRegion,
  InstrumentFloatLayer,
  normaliseVisibility,
  useInstruments,
  type InstrumentVisibility,
  type OpenInstrument
} from './InstrumentHost'
import {
  INSTRUMENTS,
  defaultVisibility,
  deriveInUse,
  instrumentById,
  isShipped,
  moduleCoveredByInstrument,
  shippedInstruments
} from './instruments-registry'
import { type UsedPins } from './parse-pins'
import { runFindCommand } from './findController'
import { ShellPanel } from './ShellPanel'
import { runMenuCommand } from '../lib/menuCommands'
import { dispatchDeviceAction } from './device-bus'
import { switchToVirtualBoard } from '../lib/virtual-board-action'
import { dispatchExportPdf } from './export-bus'
import { dispatchOpenTool, onOpenTool } from './tools-bus'
import { FLASH_BOARD_EVENT } from './board-finder-bus'
import { BoardFinder } from './BoardFinder'
import { readRecentFolders } from '../store/workspace'
import { menuStateFrom, type MenuContext } from '../../../shared/menu-commands'
import { ShortcutSheet } from './ShortcutSheet'
import { CommandPalette } from './CommandPalette'
import {
  editorPaletteCommands,
  isPaletteShortcut,
  menuPaletteCommands,
  OPEN_PALETTE_EVENT,
  paletteKeys,
  sourcedCommands,
  type PaletteCommand
} from '../lib/command-palette'
import { shellPaletteCommands } from '../lib/palette-sources'
import { aiAllowed, aiHidden, getAiAccess, setAiSetting, useAiAccess } from '../lib/ai-access'
import {
  aiPaletteCommands,
  askAi,
  askAiAboutError,
  ASK_AI_EVENT,
  isAskAiShortcut
} from '../lib/ask-ai'
import { errorPaletteCommands, watchErrors } from '../lib/error-card-store'
import { followRuns, hideAiTab, showAiTab, useAiTabShown } from '../lib/ai-tab'
import { OPEN_PIO_EVENT, hidePioTab, openPioCommands, openPioWorkbench, showPioTab, usePioTab } from '../lib/pio-tab'
import { PIO_COMMANDS } from '../../../shared/pio/commands'
import { OPEN_ASM_EVENT, hideAsmTab, openAsmWorkbench, showAsmTab, useAsmTab } from '../lib/asm-tab'
import { installPioEditor } from './pio-editor'
import { installAsmEditor } from './asm-workbench-editor'
import { registerPaletteSource } from '../lib/command-palette'
import { dispatchAction } from '../lib/action-link'
import {
  followRunsForTiming,
  hideTimingTab,
  showTimingTab,
  useHasTimings,
  useTimingTabShown
} from '../lib/function-timing'
import { HELP_SECTIONS } from './help-content'
import { openWhatsNew } from '../whatsnew/useWhatsNew'
import { showWelcome } from '../welcome/welcome-store'
import { unfoldRoleChoice } from '../lib/role'
import { IS_WEB } from '../lib/env'
import { FindPanel } from './FindPanel'
import { StatusBar } from './StatusBar'
import { SettingsDialog, type SettingsTab } from './SettingsDialog'
import { OPEN_SETTINGS_EVENT } from './settingsBus'
import { OPEN_SPRITE_EDITOR_EVENT, type OpenSpriteEditorDetail } from './sprite-editor-bus'
import {
  dispatchCloseTab,
  dispatchOpenFind,
  dispatchOpenHelp,
  HELP_EVENT,
  dispatchMenuCommand,
  dispatchOpenView,
  dispatchRevealInstruments,
  MENU_COMMAND_EVENT,
  OPEN_VIEW_EVENT,
  type OpenViewDetail,
  NEED_LIBRARY_EVENT,
  PROGRAM_RUN_EVENT,
  REVEAL_INSTRUMENT_EVENT,
  type HelpEventDetail,
  type NeedLibraryDetail,
  type ProgramRunDetail,
  type RevealInstrumentDetail,
  SHORTCUTS_EVENT,
  getActiveEditor,
  subscribeActiveEditor
} from './editorBridge'
import { BoardLibChip, type BoardLibOffer } from './BoardLibChip'
import { PARTS_CHANGED_EVENT } from './PartsPanel'
import { isElectron, isMac as platformIsMac } from '../lib/platform'
import { TutorialPanel } from './TutorialPanel'
import { LearnPage } from './LearnPage'
import { CourseBuilderPage } from './CourseBuilderPage'
import {
  requiredPartModules,
  missingImports as computeMissingImports,
  missingOnBoard as computeMissingOnBoard,
  parsePyImports,
  type RequiredModule
} from './part-imports'
import { installPartDriver } from './driver-install'
import { addImportEdit } from '../../../shared/add-import'
import { applyImportEdit, replaceImportLine } from '../lib/apply-import'
import { enqueueDeviceTask } from '../lib/device-queue'
import { installStepReporter } from '../lib/install-steps'
import { installStepLabel } from '../../../shared/install-file-progress'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useSync } from '../store/sync'
import { useSkeletonSync } from '../hooks/useSkeletonSync'
import {
  INSTRUMENTS_LIB_PATH,
  INSTRUMENTS_ROOT_PATH,
  INSTRUMENTS_LIB_DIR,
  SNAKIE_LIB_PATH,
  SNAKIE_ROOT_PATH,
  TURTLE_LIB_PATH,
  TURTLE_ROOT_PATH,
  classifyPresentCopy,
  parseLibVersion,
  shouldShowBanner,
  type InstallState
} from '../lib/instrumentsLib'
import { announceSaved, useWorkspace } from '../store/workspace'
import { reporter } from '../lib/report-error'
import { readRobotModel } from '../../../shared/krf'
import { isUrdfPath } from './urdf-target'
import { useEditorSettings } from '../store/settings'
import { useViewportSize } from '../hooks/useViewportSize'
import { CompactSheet, type SheetTab } from './CompactSheet'
import { setFloatBoard } from '../lib/float-board'
import { useLivePins } from '../store/sim-pins-live'
import { isSheetFolded, nextSheetSnap, sheetBarPx, sheetSnaps } from './sheet-snap'
import { openCatalog, useInstrumentCatalog } from '../lib/instrument-catalog'
import { LessonSeeder } from './LessonSeeder'
import { readSidePanelPx, SoloPanelResizer, writeSidePanelPx } from './side-panel-width'
import { LessonSheetNav, LessonStepLabel, LessonView } from './LessonView'
import { useTutorials } from '../store/tutorials'
import { useCourseBuilder } from '../store/course-builder'
import { CoursePreviewBanner } from './CoursePreviewBanner'
import { OPEN_LEARN_EVENT } from '../lib/course-actions'
import { parseCourseLink } from '../lib/course-link'
import { BoardDialogHost } from './BoardDialog'
import './AppShell.css'

/**
 * Wrap a panel that lacks its own region chrome in a scrollable region.
 *
 * The label bar (`PanelHeader`) is opt-out: the activity bar already names the
 * active view, so redundant title bars are dropped for most views (issue #79)
 * by passing `showHeader={false}`. Views that still want a label (e.g. Help)
 * leave the default on.
 */
function LeftRegion({
  title,
  showHeader = true,
  children
}: {
  title: string
  showHeader?: boolean
  children: JSX.Element
}): JSX.Element {
  return (
    <section className="region" aria-label={title}>
      {showHeader && <PanelHeader title={title} />}
      <div className="region__body">{children}</div>
    </section>
  )
}

/** Activity views whose left panel can open in a SOLO workspace (Electronics/Build),
 *  carried in beside the Board/3-D surface — the "bottom" panels: Learn, Help and
 *  Report Bug. Files/Packages/etc. have no panel in a solo workspace. */
const SOLO_PANEL_VIEWS: ReadonlySet<ActivityView> = new Set(['learn', 'help', 'report-bug'])

/** Lines of printed numbers it takes to unfold a folded Plotter (#1361) — a
 *  few, so a single stray number at the REPL doesn't open an instrument. */
const PLOT_LINES_TO_REVEAL = 3

/**
 * Map each activity-bar view id to the component shown in the left sidebar.
 * FilePanel and InspectPanel bring their own region; the others are wrapped
 * here so every view gets a consistent scrollable container (previously
 * provided by the right-pane tab host). The redundant title bars are omitted
 * per issue #79 — the activity bar already labels the active view — except for
 * Help, which keeps its label.
 */
function LeftView({
  view,
  helpTarget
}: {
  view: ActivityView
  helpTarget?: { id: string; nonce: number }
}): JSX.Element {
  // Guard against a persisted `activityView` (from a previous Electron
  // session) pointing at a desktop-only view in a browser tab — the
  // ActivityBar already hides these, but a stale localStorage value could
  // still select one directly (Web W3, issue #284).
  if (DESKTOP_ONLY_VIEWS.has(view) && !isElectron()) {
    return (
      <LeftRegion title="Plugins">
        <p className="region__empty">
          Plugins need programs on your computer, so they&apos;re only available in the Snakie
          desktop app.
        </p>
      </LeftRegion>
    )
  }
  switch (view) {
    case 'source-control':
      return (
        <LeftRegion title="Source Control" showHeader={false}>
          <SourcePanel />
        </LeftRegion>
      )
    case 'packages':
      return (
        <LeftRegion title="Libraries" showHeader={false}>
          <LibrariesPanel />
        </LeftRegion>
      )
    case 'plugins':
      return (
        <LeftRegion title="Plugins" showHeader={false}>
          <PluginsPanel />
        </LeftRegion>
      )
    case 'inspect':
      return <InspectPanel />
    case 'report-bug':
      // A NON-modal left panel (#206) so the editor + console stay usable while
      // the user copies error output into the report.
      return (
        <LeftRegion title="Report Bug">
          <BugReportPanel />
        </LeftRegion>
      )
    case 'learn':
      // The Learn panel (tutorials, #479) brings its own gallery/course header,
      // so drop the region title bar.
      return (
        <LeftRegion title="Learn" showHeader={false}>
          <TutorialPanel />
        </LeftRegion>
      )
    case 'help':
      // The Help Library brings its own brass header plate, so drop the region
      // title bar.
      return (
        <LeftRegion title="Help" showHeader={false}>
          <HelpPanel target={helpTarget} />
        </LeftRegion>
      )
    case 'files':
    default:
      return <FilePanel />
  }
}

/**
 * AppShell — the structural base layout that every later feature plugs into.
 *
 * Regions:
 *   - Top toolbar (Run/Stop placeholders, connection status, theme toggle)
 *   - Left sidebar: FilePanel (collapsible)
 *   - Center: EditorArea + bottom ShellPanel (shell open by default)
 *   - Ask AI: a tab in the console sheet (ChatPanel, #1407)
 *
 * Panel sizes are persisted by react-resizable-panels' `autoSaveId`
 * (localStorage). Collapsed flags are persisted separately so the toolbar
 * toggles and resize handles stay in sync across restarts.
 */
export function AppShell(): JSX.Element {
  const { theme, setTheme } = useTheme()
  // Breadboard background choice (#…) — streamed to the Board View window alongside
  // the theme so its wiring canvas repaints live when the setting changes.
  const { breadboardBg, density, setDensity } = useEditorSettings()
  // The menu subscription is set up once, so it reaches the CURRENT setter.
  const setDensityRef = useRef(setDensity)
  setDensityRef.current = setDensity

  // The active file feeds the floating Board View window. Reading it here lets
  // us stream every edit / theme change to that window over IPC so it updates
  // live. `boardOpened` tracks whether the window has been opened this session
  // (so we only stream while it's open); it resets when the user closes it.
  const {
    openFiles,
    activeId,
    currentFolder,
    reloadContent,
    openFolder,
    openFolderPath,
    openFileDialog,
    newFile,
    saveFile,
    saveFileAs
  } = useWorkspace()
  const activeFile = openFiles.find((f) => f.id === activeId) ?? null
  // Electronics starts afresh when Get latest or Git replaces the project's files.
  const projectRevision = useProjectRevision()
  const [boardOpened, setBoardOpened] = useState(false)

  // skeleton.json autogen (#537): regenerate from the URDF on every save, and
  // check the board's copy for staleness at connect time.
  useSkeletonSync(currentFolder)

  const boardSource = activeFile?.content ?? ''
  const boardFileName = activeFile?.name
  const boardIsPython = !!activeFile && /\.py$/i.test(activeFile.name)
  // The open project folder, streamed to the board window so its Wiring mode can
  // read/write robot.yml next to the user's code.
  const boardFolder = currentFolder ?? undefined

  // Board pop-out plumbing (modes review) — declared BEFORE the open handlers so
  // they can consult/flip these synchronously. The `.current` values are kept
  // fresh in the workspace-layout block further down (after `layout` exists).
  const poppedFromBoardRef = useRef(false)
  const switchWorkspaceRef = useRef<(id: WorkspaceId) => void>(() => undefined)
  const activeWsRef = useRef<WorkspaceId>('code')

  // Toggle the floating Board View window from the toolbar button: open (and
  // push the current file immediately so it isn't blank) if closed, or close it
  // if it's already open. `onClosed` resets `boardOpened` either way.
  // (The toolbar's pop-out board knob was removed (#…) now that the Board View is
  // the Electronics workspace; the board window can still open via other paths —
  // e.g. the web build — so the streaming/close subscriptions below stay.)

  // While the window is open, stream the active file / content / theme to it on
  // every change so it stays live.
  useEffect(() => {
    if (!boardOpened) return
    window.api.board.update({
      source: boardSource,
      fileName: boardFileName,
      isPython: boardIsPython,
      theme,
      breadboardBg,
      folder: boardFolder
    })
  }, [boardOpened, boardSource, boardFileName, boardIsPython, theme, breadboardBg, boardFolder])

  // Publish the open project folder for every OTHER window (#775). It used to be
  // reachable only inside the board payload, which only streams while the board
  // WINDOW is open — so anything needing to write the project's robot.yml had to
  // open that window to find out where it was. The folder belongs to the session,
  // so it is published whenever it changes and read on demand.
  useEffect(() => {
    window.api.workspace.setFolder(boardFolder)
  }, [boardFolder])

  // Reset the "opened" flag when the user closes the board window.
  useEffect(() => {
    const off = window.api.board.onClosed(() => setBoardOpened(false))
    return off
  }, [])

  // Mark the board opened whenever the window opens via ANY path — the app menu's
  // Window ▸ Board View item, or the web build's popup. (The mini board's open
  // button used to come through here too; it asks for the Electronics workspace
  // now, #775.) Flipping `boardOpened` true triggers the streaming effect above
  // to relay the active file, so the full viewer isn't left blank.
  // Pop-out (modes review): if the window opens while Board MODE is active, the
  // board moved homes — hand it to the window and return the main split to Code
  // IN THE SAME HANDLER (the two state updates batch into one commit, so the
  // "close the window when Board mode is picked while it's open" effect below
  // never sees a half-switched state and can't mistake a pop-out for a re-dock).
  useEffect(() => {
    const off = window.api.board.onOpened(() => {
      setBoardOpened(true)
      if (activeWsRef.current === 'board') {
        poppedFromBoardRef.current = true
        switchWorkspaceRef.current('code')
      }
    })
    return off
  }, [])

  // --- Workspace layout (epic #259, Phases 0+1) ------------------------------
  // ALL layout geometry (collapse flags, dock visibility, activity view, panel
  // sizes) lives in the layout store, grouped into named workspaces. This
  // component owns the IMPERATIVE side only: panel handles + applying a
  // workspace's geometry when it becomes active (nothing remounts — the editor,
  // xterm scrollback and instruments survive every switch).
  const layout = useWorkspaceLayout()
  const { shellCollapsed, activityView, filesCollapsed } = layout.workspace
  // Build (#…): the centre column hosts the full-screen URDF/3-D editor instead of
  // the code editor + console — no code, no board view.
  const robotMain = layout.active === 'robot'
  // The instrument dock (mini-viewer peek + instruments + reopen rail) belongs to
  // the workspaces that have a FILE OPEN AND RUNNING — Code, and now Blocks
  // (#1009): the instruments read the active file's source, and blocks generate
  // source, so a turtle drawn by blocks needs the same dock a turtle drawn in
  // Monaco does. Electronics fills the area with the Board View and Build with
  // the URDF editor — both are self-contained, so neither shows the dock or the
  // mini Board/3-D viewer.
  const dockWorkspace = layout.active === 'code' || layout.active === 'blocks'
  // Electronics + Build are "solo" workspaces: a single main surface (the Board
  // View / the URDF 3-D editor) fills the area with NO code editor, console or
  // instrument dock — a dedicated non-RRP layout, so a persisted flag can never
  // resurface the code panels. Code and Blocks use the resizable panel group;
  // Blocks is Code's shape with a different emphasis, not a solo surface —
  // that's the point of the fourth segment (#1009).
  const soloWorkspace = robotMain || layout.active === 'board'
  const soloRef = useRef(soloWorkspace)
  soloRef.current = soloWorkspace
  // A solo workspace hides the sidebar by default. ONLY a lesson (the Learn
  // tutorials or the Help library) shows there — opened from the activity bar, by
  // a help deep-link, or carried in by a tutorial that asked for this workspace
  // (#…) — so a stale `filesCollapsed:false` for the plain Files view can't
  // resurface a file tree in Electronics/Build.
  const isLessonView = SOLO_PANEL_VIEWS.has(activityView)
  const soloLessonOpen = soloWorkspace && isLessonView && !layout.workspace.filesCollapsed
  // Files, Parts, Search and the other non-lesson views can be opened beside a
  // solo workspace too, but only by asking: the choice lives here, not in the
  // layout store, so the Files panel you left open in Code does not follow you
  // into Electronics or Build. Leaving the workspace forgets it.
  const [soloSide, setSoloSide] = useState<ActivityView | null>(null)
  useEffect(() => setSoloSide(null), [layout.active])
  const soloPanelOpen = soloLessonOpen || (soloWorkspace && soloSide === activityView)
  // Transient editor focus (Robot pop-out): hide the board, instruments + console
  // around the URDF without touching the workspace (#320 follow-up).
  const focus = layout.focus

  const filesRef = useRef<ImperativePanelHandle>(null)
  const centreRef = useRef<ImperativePanelHandle>(null)
  const shellRef = useRef<ImperativePanelHandle>(null)
  const hGroupRef = useRef<ImperativePanelGroupHandle>(null)
  const vGroupRef = useRef<ImperativePanelGroupHandle>(null)

  // Mount-time size snapshot for the panels' defaultSize (imperative setLayout
  // drives every later change, so this is only the first paint).
  const initialSizes = useRef<{ h: number[]; v: number[] } | null>(null)
  if (initialSizes.current === null) {
    initialSizes.current = { h: layout.getSizes('horizontal'), v: layout.getSizes('vertical') }
  }

  // Collapse/expand a panel; the Panel's own onCollapse/onExpand callbacks sync
  // the store flag, so this stays the single imperative entry point. Read the
  // ACTUAL panel state (not the store flag), so a transient desync — e.g. after
  // a workspace switch or a drag-collapse — can never leave the toggle stuck
  // calling collapse() on an already-collapsed panel (the "won't reopen" bug).
  const toggle = useCallback((ref: React.RefObject<ImperativePanelHandle>): void => {
    const panel = ref.current
    if (!panel) return
    if (panel.isCollapsed()) panel.expand()
    else panel.collapse()
  }, [])

  // Ensure a panel is open (no-op when already expanded).
  const openPanel = useCallback((ref: React.RefObject<ImperativePanelHandle>): void => {
    const panel = ref.current
    if (panel && panel.isCollapsed()) panel.expand()
  }, [])

  // --- Small screens (layout C: editor first + pull-up sheet) ----------------
  // Below COMPACT_MAX_WIDTH the editor fills the width: Files slides over it as a
  // drawer, and the console, board and instruments share one pull-up sheet (the
  // console panel, with tabs) instead of the fixed-width dock on the right.
  const viewport = useViewportSize()
  const compact = viewport !== 'wide'
  const compactRef = useRef(compact)
  compactRef.current = compact
  const [sheetTab, setSheetTab] = useState<SheetTab>('console')
  const sheetTabRef = useRef(sheetTab)
  sheetTabRef.current = sheetTab
  // The one-time tip at Back to lesson, after Run first moves the sheet from
  // the lesson to the console (lib/lesson-back-tip.ts).
  const [lessonBackTip, setLessonBackTip] = useState(false)
  const doneLessonBackTip = useCallback((): void => {
    setLessonBackTip(false)
    markLessonBackTipSeen()
  }, [])
  // The quiet first minute (#1361): on a brand-new user's phone the floating
  // board would sit over the starter code, so it waits for their first Run —
  // and then appears just as the LED starts blinking.
  const firstMinute = useFirstMinute()
  const pipHeld = holdForFirstRun(firstMinute.firstSession, firstMinute.ranThisSession)
  // While a running program drives the simulated board's pins, the floating
  // board peeks in (#1362), larger and even if it was hidden, so a phone shows
  // the LED blink without opening the sheet. It goes back when the run ends.
  // Closing it while it peeks keeps it closed for the rest of that run.
  const livePins = useLivePins()
  const [peekClosedRun, setPeekClosedRun] = useState(-1)
  const pipPeek = livePins.running && livePins.pins.size > 0 && peekClosedRun !== livePins.run
  // Wide screens: the full board viewer is the console's Board tab (#1404), a
  // bottom sheet you resize with the console's bar. Opening it from the floating
  // card raises the console to at least half the column so the board is big.
  const [boardSheet, setBoardSheet] = useState(false)
  const openBoardSheet = useCallback((): void => {
    setBoardSheet(true)
    openPanel(shellRef)
    // Let the panel expand before reading its size.
    window.requestAnimationFrame(() => {
      const group = vGroupRef.current
      if (!group) return
      const [, bottom = 0] = group.getLayout()
      if (bottom < 50) group.setLayout([45, 55])
    })
  }, [openPanel])
  // Opening an instrument reveals the dock on a wide screen; on a small one the
  // dock lives in the sheet, so show the sheet's Instruments tab instead.
  const revealSheetInstruments = useCallback((): void => {
    // Instruments live in the console sheet on every screen now (direction A):
    // beside the console on a wide one, as the sheet's own pane on a small one.
    if (compactRef.current) setSheetTab('instruments')
    openPanel(shellRef)
  }, [openPanel])
  // Show a sheet tab, opening the sheet if it was collapsed.
  const showSheetTab = useCallback(
    (tab: SheetTab): void => {
      if (tab !== 'ai') hideAiTab()
      if (tab !== 'timing') hideTimingTab()
      setSheetTab(tab)
      openPanel(shellRef)
    },
    [openPanel]
  )
  // The sheet rests at three stops — minimised to its bar, the middle, and the
  // top (the editor keeps a strip so you can still see where you are). Dragging
  // the bar moves it freely and settles on the nearest stop; tapping the grip
  // steps through them. See sheet-snap.ts.
  const columnHeight = (): number =>
    document.querySelector('.shell__vgroup')?.getBoundingClientRect().height ?? 0
  const setSheetSize = useCallback((size: number, settle: boolean): void => {
    const group = vGroupRef.current
    if (!group) return
    // Ease into a stop; follow the finger exactly while it is still down.
    const el = document.querySelector<HTMLElement>('.shell__vgroup')
    if (el) {
      if (settle) {
        el.dataset.settling = ''
        window.setTimeout(() => delete el.dataset.settling, 260)
      } else delete el.dataset.settling
    }
    group.setLayout([100 - size, size])
  }, [])
  const snapSheet = useCallback((): void => {
    const group = vGroupRef.current
    if (!group) return
    const [, sheet = 0] = group.getLayout()
    setSheetSize(nextSheetSnap(sheet, sheetSnaps(columnHeight(), sheetBarPx())), true)
  }, [setSheetSize])
  // Choosing a tab on a minimised sheet opens it — the tab names are all you
  // can see there, so tapping one must show that tab.
  const raiseSheetIfMin = useCallback((): void => {
    const group = vGroupRef.current
    if (!group) return
    const col = columnHeight()
    const snaps = sheetSnaps(col, sheetBarPx())
    const [, sheet = 0] = group.getLayout()
    if (shellRef.current?.isCollapsed()) {
      openPanel(shellRef)
      requestAnimationFrame(() => setSheetSize(snaps[1], true))
    } else if (isSheetFolded(sheet, snaps, col)) setSheetSize(snaps[1], true)
  }, [setSheetSize, openPanel])
  // The console starts folded (#1361, Kev 2026-12-02): every session opens with
  // the sheet down at its bar, so the code has the screen. Pressing Run slides
  // it open (animated, so it reads as something you can pull down again) to
  // the height you last left it at, or the middle stop. Every Run opens it
  // again, whether or not the program prints, even if it was
  // folded away before (Kev, 2026-12-02); a fold during a run is left alone.
  // Instrument data and REPL prompts don't count (lib/console-reveal.ts).
  const openTo = useRef<number | null>(null)
  const revealedRef = useRef(false)
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const group = vGroupRef.current
      const shell = shellRef.current
      if (!group || !shell || shell.isCollapsed()) return
      const snaps = sheetSnaps(columnHeight(), sheetBarPx())
      const [, sheet = 0] = group.getLayout()
      openTo.current = isSheetFolded(sheet, snaps, columnHeight()) ? null : sheet
      setSheetSize(snaps[0], false)
    })
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, [])
  useEffect(() => {
    const onText = (e: Event): void => {
      const group = vGroupRef.current
      const shell = shellRef.current
      if (!group || !shell) return
      const col = columnHeight()
      const snaps = sheetSnaps(col, sheetBarPx())
      const [, sheet = 0] = group.getLayout()
      const folded = shell.isCollapsed() || isSheetFolded(sheet, snaps, col)
      // Small screens: a lesson open in the sheet hides the console, so Run
      // shows the output even though the sheet is already up (Kev, 2026-12-05).
      const onLessonTab = compactRef.current && sheetTabRef.current === 'lesson'
      if (
        !shouldRevealConsole({
          ranThisSession: hasRunThisSession(),
          revealedThisRun: revealedRef.current,
          sheetFolded: folded,
          onLessonTab
        })
      )
        return
      revealedRef.current = true
      // Show the console itself, not the board or instruments tab.
      setBoardSheet(false)
      // Small screens show one tab at a time: a program that only feeds
      // instruments opens on them, one that prints opens on the console.
      const forInstruments = !!(e as CustomEvent<ConsoleTextDetail>).detail?.instruments
      if (compactRef.current) setSheetTab(forInstruments ? 'instruments' : 'console')
      // Leaving the lesson for the output: the bar's Back to lesson is the way
      // back, and the first time a tip points at it.
      if (onLessonTab && !lessonBackTipSeen()) setLessonBackTip(true)
      // Already up on the lesson: keep the height they chose.
      if (!folded) return
      openPanel(shellRef)
      const target = Math.min(
        Math.max(openTo.current ?? snaps[1], snaps[1]),
        snaps[snaps.length - 1]
      )
      // Next frame, so an expand from fully collapsed has registered first.
      requestAnimationFrame(() => setSheetSize(target, true))
    }
    // Each new Run gets its own turn to open it.
    const onRun = (): void => {
      revealedRef.current = false
    }
    window.addEventListener(CONSOLE_TEXT_EVENT, onText)
    window.addEventListener(RUN_RECORDED_EVENT, onRun)
    return () => {
      window.removeEventListener(CONSOLE_TEXT_EVENT, onText)
      window.removeEventListener(RUN_RECORDED_EVENT, onRun)
    }
  }, [openPanel, setSheetSize])

  // Phones: opening the instrument catalogue (#1387) from the sheet folds the
  // sheet down to its bar, so the catalogue gets the screen. Open on a card
  // brings the sheet back up with that instrument showing.
  const catalogTab = useInstrumentCatalog()
  useEffect(() => {
    if (!catalogTab.focused || !compactRef.current) return
    const snaps = sheetSnaps(columnHeight())
    setSheetSize(snaps[0], true)
  }, [catalogTab.focused, setSheetSize])

  // --- Lessons (#1416, epic #1412) ------------------------------------------
  // A lesson reads at about a third of the window on a wide screen (the width
  // Kev approved), and the learner's own drag is remembered. Leaving Learn puts
  // the side panel back to the width it had before.
  const tutorials = useTutorials()
  // Writing a lesson in the course builder (#1423): the lesson
  // gets the editor area's full height, so the console folds away and the
  // floating board steps aside until a code tab is picked again. Not saved to
  // the layout: it is a reading position, not a preference.
  const builder = useCourseBuilder()
  const lessonWriting = builder.tabFocused && !!builder.lesson
  // Learn is a full-screen page over the workspace whenever it is open and no
  // lesson is (#1560): the course list and a course's splash get room, and
  // starting a lesson folds Learn back into the side panel beside the code.
  const learnShown = activityView === 'learn' && (soloWorkspace ? soloLessonOpen : !filesCollapsed)
  const learnFull = learnShown && tutorials.lessonIndex < 0 && !(builder.open && !builder.previewing)
  // The course builder is a full-screen page too (#1561), unless folded into
  // the side panel to write beside the code.
  const builderFull = learnShown && !!builder.open && !builder.previewing && !builder.folded
  // Full screen, the lesson is written on the page: no lesson tab underneath.
  const closeLessonTab = builder.closeTab
  useEffect(() => {
    if (builderFull && builder.tabOpen) closeLessonTab()
  }, [builderFull, builder.tabOpen, closeLessonTab])
  const closeLearn = useCallback((): void => {
    if (soloRef.current) layout.setCollapsed('files', true)
    else filesRef.current?.collapse()
    setMenuOpen(false)
  }, [layout])
  const lessonWritingRef = useRef(lessonWriting)
  lessonWritingRef.current = lessonWriting
  const shellBeforeWriting = useRef<boolean | null>(null)
  useEffect(() => {
    const shell = shellRef.current
    if (!shell) return
    if (lessonWriting) {
      shellBeforeWriting.current = layout.workspace.shellCollapsed
      shell.collapse()
    } else if (shellBeforeWriting.current !== null) {
      if (!shellBeforeWriting.current && !layout.focus) shell.expand()
      shellBeforeWriting.current = null
    }
    // Only when writing starts or stops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonWriting])
  const lessonOpen = !!tutorials.course && tutorials.lessonIndex >= 0
  const lessonKey = lessonOpen ? `${tutorials.course?.id}#${tutorials.lessonIndex}` : ''
  // ONE SIDE-PANEL WIDTH (Kev, 2026-12-01). Files, Libraries, Search, Report
  // bug, Help and Learn all open at the same width: the one the lessons panel
  // was given (a third of the window, but no more than 40% of the panel group,
  // so the editor keeps room beside the instrument dock). Dragging the divider
  // in any of them sets it for all of them, and it is remembered in pixels so
  // the Electronics / Build side panel matches too.
  const sideDragging = useRef(false)
  // The Code panel group's width when last seen, so Electronics / Build (where
  // that group is hidden) work the default out from the same number.
  const lastGroupPx = useRef(0)
  const [sidePx, setSidePx] = useState<number | null>(() => readSidePanelPx())
  const sideWidthPx = useCallback((groupPx: number): number => {
    const mine = sidePx ?? readSidePanelPx()
    return Math.round(mine ?? Math.min(window.innerWidth / 3, groupPx * 0.4))
  }, [sidePx])
  useEffect(() => {
    if (compact || soloWorkspace) return
    const id = window.setTimeout(() => {
      const panel = filesRef.current
      if (!panel || panel.isCollapsed()) return
      const groupPx = document.querySelector('.shell__panels')?.getBoundingClientRect().width ?? 0
      if (groupPx <= 0) return
      lastGroupPx.current = groupPx
      const want = Math.max(16, Math.min(60, (sideWidthPx(groupPx) / groupPx) * 100))
      if (Math.abs(panel.getSize() - want) > 0.5) panel.resize(want)
    }, 0)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityView, compact, soloWorkspace, filesCollapsed, layout.active])
  // On a small screen a lesson reads in the sheet's Lesson tab: opening one
  // closes the Learn drawer and lifts the sheet to its middle stop.
  useEffect(() => {
    if (!compact || !lessonKey) return
    setSheetTab('lesson')
    filesRef.current?.collapse()
    setMenuOpenRef.current?.(false)
    window.setTimeout(() => {
      const group = vGroupRef.current
      if (!group) return
      const [, sheet = 0] = group.getLayout()
      const snaps = sheetSnaps(columnHeight(), sheetBarPx())
      if (sheet < snaps[1] - 1) {
        openPanel(shellRef)
        setSheetSize(snaps[1], true)
      }
    }, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact, lessonKey])
  useEffect(() => {
    if (!lessonOpen && sheetTab === 'lesson') setSheetTab('console')
  }, [lessonOpen, sheetTab])
  const setMenuOpenRef = useRef<((open: boolean) => void) | null>(null)

  // Phones: the activity bar is folded into a drawer the toolbar's ☰ opens,
  // together with the side panel.
  const phone = viewport === 'phone'
  const phoneRef = useRef(phone)
  phoneRef.current = phone
  const [menuOpen, setMenuOpen] = useState(false)
  // The full-screen Learn page (#1560) is the whole view on a phone: put the
  // menu rail away so it doesn't sit over the page's left edge.
  useEffect(() => {
    if (learnFull || builderFull) setMenuOpen(false)
  }, [learnFull, builderFull])
  // The way back from full-screen Learn (Kev, 2026-12-03). Esc returns to the
  // workspace (not while typing: the builder is all text boxes, and Esc in the
  // search box clears it). Picking a workspace in the toolbar means "show me
  // that", so it closes Learn too, in the workspace being left and, as each
  // workspace remembers its own side panel, in the one being opened.
  const pageOpenRef = useRef(false)
  pageOpenRef.current = learnFull || builderFull
  const closeAfterSwitch = useRef(false)
  useEffect(() => {
    if (!learnFull) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const el = e.target as HTMLElement | null
      if (el?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
      closeLearn()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [learnFull, closeLearn])
  useEffect(() => {
    const onPick = (): void => {
      if (!pageOpenRef.current) return
      closeLearn()
      closeAfterSwitch.current = true
    }
    window.addEventListener(WORKSPACE_PICK_EVENT, onPick)
    return () => window.removeEventListener(WORKSPACE_PICK_EVENT, onPick)
  }, [closeLearn])
  useEffect(() => {
    if (!closeAfterSwitch.current) return
    closeAfterSwitch.current = false
    const id = requestAnimationFrame(() => {
      if (pageOpenRef.current) closeLearn()
    })
    return () => cancelAnimationFrame(id)
  }, [layout.active, closeLearn])
  setMenuOpenRef.current = setMenuOpen
  useEffect(() => {
    if (!phone) setMenuOpen(false)
  }, [phone])
  // Entering a small layout closes the Files drawer, so the editor is what you
  // see first rather than a drawer covering it.
  useEffect(() => {
    if (compact) filesRef.current?.collapse()
  }, [compact])

  // A panel toggle (or activity click) while in focus mode simply LEAVES focus,
  // restoring the full Robot layout, rather than fighting the focus overrides.
  const exitFocus = useCallback((): boolean => {
    if (layout.focus) {
      layout.setFocus(false)
      return true
    }
    return false
  }, [layout])

  // Apply a workspace's geometry to the panel groups: setLayout drives the sizes;
  // the explicit collapse()/expand() calls are belt-and-braces so a collapsible
  // panel lands collapsed even if the group clamps a 0 size. Reads the LIVE store
  // each call so re-applies (below) always use current state.
  const applyWorkspaceGeometry = useCallback((): void => {
    const ws = layout.workspace
    const rMain = layout.active === 'robot'
    // The horizontal group's setLayout array must match the RENDERED panels: the
    // board slot elides when the pane is closed (or in Build) — a stray extra
    // size makes RRP throw.
    // The board pane no longer lives in the panel group (Electronics renders it in
    // the solo overlay), so the group is always [files, centre, chat] — board off.
    void rMain
    const boardOn = false
    hGroupRef.current?.setLayout(appliedHorizontal(ws.horizontal, boardOn, false))
    vGroupRef.current?.setLayout([...ws.vertical])
    // Then sync each collapsible panel's collapsed state (belt-and-braces over the
    // sizes, so a panel lands collapsed even if the group clamped a 0 size). Order
    // matters: sizes first, collapse/expand second — reversing it leaves Electronics'
    // centre column at a 50/50 split instead of collapsed.
    const sync = (ref: React.RefObject<ImperativePanelHandle>, collapsed: boolean): void => {
      const panel = ref.current
      if (!panel) return
      if (collapsed) panel.collapse()
      else panel.expand()
    }
    sync(filesRef, ws.filesCollapsed)
    // Electronics collapses the centre column (code + console) so the Board View
    // fills the main area; the editor stays mounted behind the 0-width panel.
    sync(centreRef, ws.centreCollapsed)
    sync(shellRef, focus || lessonWritingRef.current || ws.shellCollapsed)
  }, [layout.workspace, layout.active, focus])
  const applyGeomRef = useRef(applyWorkspaceGeometry)
  applyGeomRef.current = applyWorkspaceGeometry

  // The quiet first open (#1391): the panels mount at their default sizes (and
  // report themselves open), so fold Files and the console once the groups
  // exist. Collapsing keeps their sizes, so they reopen at a normal size.
  useEffect(() => {
    if (!SESSION.firstSession) return
    const raf = requestAnimationFrame(() => {
      filesRef.current?.collapse()
    })
    return () => cancelAnimationFrame(raf)
  }, [])

  // Apply the active workspace's geometry whenever it changes (switch / reset).
  // Deferred one frame: switching INTO Electronics mounts the board Panel in this
  // same commit, and a setLayout before the group registers it is ignored (the
  // "board pane opens tiny" bug). A second pass the next frame re-asserts after the
  // content settles. (Build uses its own NON-RRP layout, so it isn't affected.)
  useEffect(() => {
    if (layout.applyNonce === 0) return // initial mount already used defaultSize
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      applyGeomRef.current()
      raf2 = requestAnimationFrame(() => applyGeomRef.current())
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applyNonce IS the signal
  }, [layout.applyNonce])

  // --- Instruments hosted in the MAIN window (#101 / #102 / #103) ------------
  // The Oscilloscope + Multimeter + Plotter now live in a dedicated DOCK REGION
  // (the rightmost panel, to the RIGHT of the chat panel) while *undocked*
  // scope/meter windows float over the WHOLE window from an app-root layer. The
  // board-view window's node launchers fire a cross-window `instruments.open(...)`
  // request (relayed by the main process); we receive it here, add the
  // instrument, and reveal the dock.
  //
  // All the instrument state is lifted here (single source of truth) because the
  // toolbar (count), the dock region, AND the app-root float layer all read it:
  //   - `openInstruments` — the open scope/meter list.
  //   - `visibility` — the SCOPE/METER/PLOT dock-header visibility flags (all on
  //     by default); orthogonal to each instrument's docked state.
  //   - the dock panel collapse (the toolbar Instruments button toggles it).
  const [openInstruments, setOpenInstruments] = useState<OpenInstrument[]>([])

  // Which instruments the ACTIVE FILE declares in-use (peripheral types from
  // `parse-pins` + cheap driver/import hints, #119). Drives the prominent
  // markers in the dock header AND the default-visible singletons below, so a
  // file using an OLED lights the I²C-display instrument without the user
  // hunting for it. Recomputed only when the source/python-ness changes.
  const inUse = useMemo(() => deriveInUse(boardSource, boardIsPython), [boardSource, boardIsPython])

  // SCOPE/METER start hidden (nothing is open until you summon one — so the dock
  // button isn't lit with no instrument behind it); both open paths (the dock
  // button and the board-view node launcher) turn the kind ON when they open one.
  // Singletons default per the in-use rule (in-use ⇒ visible, plus the always-on
  // Plotter so the dock is never empty); the rest stay discoverable via the
  // palette. Persisted across restarts, MIGRATED from the old {scope,meter,
  // plotter} shape via `normaliseVisibility` so a stored value never wipes the
  // new ids.
  const [visibilityRaw, setVisibilityRaw] = useLocalStorage<Partial<InstrumentVisibility>>(
    'snakie.instruments.visibility',
    {}
  )
  // The in-use-derived defaults are only consulted for ids the user hasn't
  // explicitly toggled (no persisted boolean). Memoised on the first in-use set
  // so a later edit doesn't yank a singleton the user has open out from under
  // them; the in-use markers in the header always reflect the LIVE `inUse`.
  const initialDefaultsRef = useRef<Record<string, boolean> | null>(null)
  if (initialDefaultsRef.current === null) {
    // A user new since #1361 gets the Plotter folded until their program
    // prints something to plot (below); everyone else keeps it on by default.
    // An instrument the file uses gets a live chip in the console bar; it opens
    // when its chip is pressed, so nothing starts open by default (direction A).
    initialDefaultsRef.current = defaultVisibility(new Set(), { plotter: false })
  }
  const visibility = useMemo(
    () => normaliseVisibility(visibilityRaw, initialDefaultsRef.current as Record<string, boolean>),
    [visibilityRaw]
  )
  // The instrument catalogue tab (#1387) suggests for the file on the board and
  // says which instruments are already showing.
  const catalogProps = useMemo(
    () => ({ source: boardSource, isPython: boardIsPython, shown: visibility }),
    [boardSource, boardIsPython, visibility]
  )
  const setVisibility = setVisibilityRaw as (v: InstrumentVisibility) => void

  // Set one kind's dock visibility directly (used by the close→hide flow and the
  // open→reveal flow below). `useLocalStorage`'s setter takes a value (not a
  // functional updater — it JSON-serialises whatever it gets), so we spread the
  // current `visibility` from the closure.
  const setKindVisible = useCallback(
    (kind: string, value: boolean): void => {
      if (visibility[kind] === value) return
      setVisibility({ ...visibility, [kind]: value })
    },
    [visibility, setVisibility]
  )
  // The quiet first minute (#1361): a folded Plotter unfolds by itself once the
  // program prints a few lines of numbers — unless the user has already shown
  // or hidden it themselves (a stored choice always wins).
  const plotterChosen = typeof visibilityRaw.plotter === 'boolean'
  const plotterShown = visibility.plotter === true
  const revealPlotter = useCallback(() => setKindVisible('plotter', true), [setKindVisible])
  const revealPlotterRef = useRef(revealPlotter)
  revealPlotterRef.current = revealPlotter
  useEffect(() => {
    if (plotterChosen || plotterShown) return
    const decoder = new TextDecoder()
    let buf = ''
    let seen = 0
    return window.api.device.onData((chunk) => {
      buf += decoder.decode(chunk, { stream: true })
      const parts = buf.replace(/\r\n?/g, '\n').split('\n')
      buf = parts.pop() ?? ''
      for (const line of parts) {
        if (isPlotPrint(line) && ++seen >= PLOT_LINES_TO_REVEAL) {
          revealPlotterRef.current()
          return
        }
      }
    })
  }, [plotterChosen, plotterShown])

  // Closing (✕) a scope/meter HIDES its kind (and re-docks the instrument, in
  // useInstruments) — routed into the host so close can set both pieces of state.
  const hideKind = useCallback(
    (kind: 'scope' | 'meter'): void => setKindVisible(kind, false),
    [setKindVisible]
  )

  // The GLOBAL instrument live-poll switch. DEFAULT OFF: opening a scope/meter no
  // longer auto-polls the board (which entered the raw REPL and interrupted a
  // running program every ~800ms). One switch for all instruments because the
  // poll is a single batched probe shared across every open scope/meter (a
  // per-instrument toggle would mislead). Persisted so it survives a restart, but
  // starts off for a fresh user.
  const [instrumentsLive, setInstrumentsLive] = useLocalStorage('snakie.instruments.live', false)
  const toggleInstrumentsLive = useCallback(
    (): void => setInstrumentsLive(!instrumentsLive),
    [instrumentsLive, setInstrumentsLive]
  )
  const stopInstrumentsLive = useCallback(
    (): void => setInstrumentsLive(false),
    [setInstrumentsLive]
  )

  const instruments = useInstruments({
    source: boardSource,
    isPython: boardIsPython,
    instruments: openInstruments,
    onChange: setOpenInstruments,
    live: instrumentsLive,
    onToggleLive: toggleInstrumentsLive,
    onHideKind: hideKind
  })

  // The PWM/ADC pins declared in the active file — so the dock's SCOPE/METER
  // buttons can summon an instrument directly (without going through the
  // Toggle one instrument's dock-header visibility (keyed by registry id, #119).
  //  - SCOPE/METER (per-pin): if NOTHING of this kind is open yet, the click
  //    SUMMONS one (the first matching PWM/ADC pin in the active file) and shows
  //    it docked — the in-window twin of the board-view node launchers. Turning a
  //    kind back ON also RE-DOCKS every instrument of that kind (via the host) so
  //    a previously-undocked/closed one reappears DOCKED.
  //  - Every singleton (Plotter + the #110–#121 placeholders): a show/hide flip,
  //    and — like the kinds above — RE-DOCK it when turning it back ON, so a
  //    singleton that was undocked into its own OS window (#205) returns to the
  //    dock instead of reappearing windowed (or vanishing).
  // Defined after the host so it can call `redockKind` / `redockByKey`.
  const { redockKind, redockByKey } = instruments
  const toggleVisible = useCallback(
    (id: string): void => {
      if (id === 'scope' || id === 'meter') {
        const kind = id
        // Toggle the scope/meter like a singleton. It can be opened with NO
        // PWM/ADC pin at all — the dock renders it from the file's PWM/ADC conns
        // when present, else a placeholder that shows the requirement help (see
        // InstrumentDockRegion). No `openInstruments` injection needed.
        const next = !visibility[id]
        setVisibility({ ...visibility, [id]: next })
        if (next) redockKind(kind)
        return
      }
      // A singleton (Plotter or a placeholder): show/hide flip; re-dock on show.
      const next = !visibility[id]
      setVisibility({ ...visibility, [id]: next })
      if (next) redockByKey(`singleton:${id}`)
    },
    [visibility, setVisibility, redockKind, redockByKey]
  )

  // The instrument dock is its OWN fixed-width region to the right of the panel
  // group — NOT a `Panel` in the group — so its show/hide is fully independent of
  // the chat panel (two collapsible panels in one PanelGroup redistribute each
  // other's freed space, which made toggling one reveal the other). Its flag is
  // part of the workspace layout (the Board/Data Lab workspaces open it).
  const setDockOpen = layout.setDockOpen
  const instrumentsVisible = !focus
  // The live chips in the console bar (direction A). Pressing one opens its
  // instrument in the sheet, or closes it; on a small screen whose sheet is on
  // another tab, it brings the instruments back into view first.
  const openInstrumentCount = useMemo(
    () => INSTRUMENTS.filter((d) => isShipped(d) && visibility[d.id] === true).length,
    [visibility]
  )
  const pickChip = (id: string): void => {
    const open = visibility[id] === true
    if (open && compact && sheetTab !== 'instruments') {
      revealSheetInstruments()
      raiseSheetIfMin()
      return
    }
    toggleVisible(id)
    if (!open) {
      revealSheetInstruments()
      raiseSheetIfMin()
    } else if (compact && openInstrumentCount <= 1) {
      setSheetTab('console')
    }
  }
  // Record this (and Stop) ask for the Data logger to be on screen. Open it if
  // it is closed, and bring the sheet's instruments into view either way.
  const openInstrumentRef = useRef<(id: string) => void>(() => {})
  openInstrumentRef.current = (id: string): void => {
    if (visibility[id] !== true) toggleVisible(id)
    revealSheetInstruments()
    raiseSheetIfMin()
  }
  useEffect(() => {
    const handler = (e: Event): void => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id
      if (id) openInstrumentRef.current(id)
    }
    window.addEventListener(OPEN_INSTRUMENT_EVENT, handler)
    return () => window.removeEventListener(OPEN_INSTRUMENT_EVENT, handler)
  }, [])
  const instrumentChips = (opts: { cluster?: boolean; pane?: boolean } = {}): JSX.Element => (
    <InstrumentChips
      vis={visibility}
      inUse={inUse}
      showing={compact ? sheetTab === 'instruments' : true}
      cluster={opts.cluster}
      pane={opts.pane}
      onPick={pickChip}
      onBrowse={openCatalog}
      onCluster={() => {
        if (sheetTab === 'instruments') setSheetTab('console')
        else {
          revealSheetInstruments()
          raiseSheetIfMin()
        }
      }}
    />
  )

  // --- Board pop-out (modes review): the floating window and the Board MODE are
  // the same board in two homes, never both. Mirrors instrument undocking:
  //  - opening the window while Board mode is active (the toolbar knob, or the
  //    mini board's open button) POPS the board out → main window returns to Code
  //    (the switch happens inside the open handlers themselves — see toggleBoard
  //    and the board.onOpened subscription — so it batches with the open);
  //  - closing the window returns the board to being a mode (switch back);
  //  - picking the Board mode while the window is open re-docks (closes) it.
  switchWorkspaceRef.current = layout.switchWorkspace
  activeWsRef.current = layout.active
  // Any window — including a DETACHED instrument, which has no access to the
  // switcher — can ask for a workspace (#775). The main window owns the switch,
  // and hears its own request too, so a docked and an undocked instrument take
  // exactly the same path.
  useEffect(() => {
    const off = window.api.workspace.onShow((id) => {
      const target = coerceWorkspaceId(id)
      if (target) switchWorkspaceRef.current(target)
    })
    return off
  }, [])
  // …and the app menu is told which workspace is showing, so View ▸ Workspace's
  // radio tick follows the switcher however the switch was made — the switcher
  // itself, the menu, or another window's `workspace.show` (#914/#916). The menu
  // is built in the main process; this is the only place that knows the answer.
  // The recent folders behind File ▸ Open Recent (#915). In STATE so that
  // publishing them to the menu re-runs when a folder opens, and in a ref so the
  // menu subscription — set up once — reads the current list rather than the one
  // that existed when it subscribed.
  // Device state for the menu (#918). `deviceStatus` is read further down for
  // other reasons; the menu needs only the one fact.
  const menuSync = useSync()
  // Read where the menu state is published, not where `deviceStatus` is read
  // further down — that one is declared later and this effect runs first.
  const menuConnected = useDeviceStatus().state === 'connected'
  // The subscription is set up once, so the handler must read the CURRENT
  // `syncNow` rather than the one that existed when it subscribed.
  const syncNowRef = useRef(menuSync.syncNow)
  syncNowRef.current = menuSync.syncNow
  const [recentFolders, setRecentFolders] = useState<string[]>(() => readRecentFolders())
  const recentFoldersRef = useRef(recentFolders)
  recentFoldersRef.current = recentFolders
  useEffect(() => {
    setRecentFolders(readRecentFolders())
  }, [currentFolder])

  // The facts the menu greys items on — and the command palette (#1460)
  // explains, from the same object, so the two never disagree.
  const menuContext = useMemo<MenuContext>(
    () => ({
      workspace: layout.active,
      // Save / Save As / Close Tab grey out with nothing open (#915).
      hasActiveFile: activeId !== null,
      recentFolders,
      // Connect/Disconnect, Stop, Soft Reset and Sync follow the board (#918).
      connected: menuConnected,
      hasSyncedFiles: menuSync.syncedPaths.length > 0,
      // View ▸ Density follows the Settings choice (#1381).
      density
    }),
    [layout.active, activeId, recentFolders, menuConnected, menuSync.syncedPaths.length, density]
  )
  useEffect(() => {
    window.api.menu.setState(menuStateFrom(menuContext))
  }, [menuContext])
  useEffect(() => {
    const off = window.api.board.onClosed(() => {
      if (poppedFromBoardRef.current) {
        poppedFromBoardRef.current = false
        switchWorkspaceRef.current('board')
      }
    })
    return off
  }, [])
  useEffect(() => {
    if (layout.active === 'board' && boardOpened) {
      poppedFromBoardRef.current = false
      window.api.board.close()
    }
  }, [layout.active, boardOpened])

  // --- Offer to install the instrument library (#108) ------------------------
  // When the dock opens AND a board is connected, we check (once per connection)
  // whether the board already has `instruments.py` (#107). If not, a manila
  // banner at the top of the app offers a one-click install of `/lib/instruments.py`.
  //
  //  - `libState` is the per-connection install cache ('unknown' until probed,
  //    'present'/'absent' after). It RESETS to 'unknown' on every connection
  //    change (disconnect/reconnect), so a fresh board is re-probed.
  //  - `libDismissed` hides the banner this open-session; it resets to false when
  //    the dock CLOSES, so reopening the dock shows it again (per the issue).
  //  - `libInstalling` / `libError` drive the busy + error states on the banner.
  //
  // The detect + install run over the raw REPL (device.stat / mkdir / writeFile),
  // which momentarily interrupts a running program — so the probe is one-off
  // (gated on the dock opening, cached) and the install is user-initiated.
  const deviceStatus = useDeviceStatus()
  const connected = deviceStatus.state === 'connected'
  const [libState, setLibState] = useState<InstallState>('unknown')
  const [libDismissed, setLibDismissed] = useState(false)
  const [libInstalling, setLibInstalling] = useState(false)
  const [libError, setLibError] = useState<string | null>(null)

  // Is a program running on the board? The library probes below talk to the
  // board over the raw REPL, and a probe that starts while a program loops is
  // either blocked or reads nothing back. Read as "no version line", that made a
  // board with the CURRENT library look out of date: on the virtual board, Run
  // then Stop always offered "A newer Snakie … library" for both libraries. So a
  // probe waits for the board to be idle, and one a Run interrupts is thrown away
  // (the effect re-runs, and probes again, once the program stops).
  const [programRunning, setProgramRunning] = useState(false)
  useEffect(() => {
    const onRun = (e: Event): void =>
      setProgramRunning(!!(e as CustomEvent<ProgramRunDetail>).detail?.running)
    window.addEventListener(PROGRAM_RUN_EVENT, onRun)
    return () => window.removeEventListener(PROGRAM_RUN_EVENT, onRun)
  }, [])

  // Reset the per-connection cache whenever the connection state flips, so a
  // newly connected (or reconnected) board is re-probed and a disconnect clears
  // any stale 'absent'/'present' result.
  useEffect(() => {
    setLibState('unknown')
  }, [deviceStatus.state, deviceStatus.path])

  // Reset the dismissal when the board (re)connects, so a fresh connection
  // re-offers the update even after a previous dismissal.
  useEffect(() => {
    setLibDismissed(false)
    setLibError(null)
  }, [deviceStatus.state, deviceStatus.path])

  // One-off probe: as soon as a board is connected (NOT gated on the dock — the
  // library backs any `import instruments` program), stat the two candidate paths.
  // A resolved stat ⇒ found; a rejected stat (OSError on a missing path) ⇒ treat
  // as not-found for that path. Tolerant of any error → 'absent' (offer install).
  useEffect(() => {
    if (!connected || programRunning || libState !== 'unknown') return
    let active = true
    const probe = (path: string): Promise<boolean> =>
      window.api.device
        .stat(path)
        .then(() => true)
        .catch(() => false)
    void (async (): Promise<void> => {
      const [libFound, rootFound] = await Promise.all([
        probe(INSTRUMENTS_LIB_PATH),
        probe(INSTRUMENTS_ROOT_PATH)
      ])
      if (!active) return
      if (!libFound && !rootFound) {
        setLibState('absent')
        return
      }
      // Present — compare the installed version against the bundled one to decide
      // present vs OUTDATED. A legacy copy with no `__version__` parses to null →
      // differs from the bundled version → 'outdated'.
      //
      // PREFER the ROOT copy when present: `''` (cwd `/`) sits BEFORE `/lib` on
      // MicroPython's sys.path, so `/instruments.py` SHADOWS `/lib` — it's the
      // copy actually imported, so its freshness is what matters (otherwise a
      // current /lib masks a stale root copy and we'd never offer the update).
      const path = rootFound ? INSTRUMENTS_ROOT_PATH : INSTRUMENTS_LIB_PATH
      // Ask the board for the VERSION LINE, not the file (#700). Reading the whole
      // library back to keep one line put 161 KB of hex on the wire — 14 s at
      // 115200 baud against a 10 s limit — so this check could never complete: it
      // froze the REPL on every connect and then spilled the undelivered remainder
      // into the user's terminal.
      const [boardSrc, bundledSrc] = await Promise.all([
        window.api.device.readFileLine(path, '__version__').catch(() => null),
        window.api.instruments.librarySource().catch(() => null)
      ])
      if (!active) return
      const state = classifyPresentCopy(boardSrc, bundledSrc)
      if (state === null) {
        // Couldn't read our OWN bundled library (empty/unreadable source), so we
        // can neither compare versions nor install. DON'T silently settle on
        // 'present' — that hid a genuinely out-of-date board. Warn (so it's
        // visible in devtools / the dev terminal, alongside the main-process path
        // log) and leave libState 'unknown' so re-opening the dock or reconnecting
        // the board RETRIES instead of sticking on a wrong result.
        console.warn(
          '[instruments] could not read the bundled library to compare versions — leaving the board unchanged; re-open the dock or reconnect to retry'
        )
        return
      }
      // Always log the outcome so a mis-detected banner is diagnosable at a glance.
      console.info('[instruments] library version check', {
        path,
        boardVersion: parseLibVersion(boardSrc),
        bundledVersion: parseLibVersion(bundledSrc),
        state
      })
      setLibState(state)
    })()
    return () => {
      active = false
    }
  }, [connected, libState, programRunning])

  // Install action: read the bundled source, ensure /lib exists (tolerate
  // "already exists"), write /lib/instruments.py, then mark present (hiding the
  // banner). Surfaces a brief error on failure; never crashes.
  const installInstrumentsLib = useCallback((): void => {
    if (libInstalling) return
    setLibInstalling(true)
    setLibError(null)
    void (async (): Promise<void> => {
      try {
        // Queued (#837): this banner and the missing-library banner below can be
        // on screen together for a freshly connected board, and taking both
        // offers used to start both writes at once.
        await enqueueDeviceTask({
          key: 'instruments-lib',
          label: 'Installing the instruments library',
          run: async (ctx): Promise<void> => {
            const source = await window.api.instruments.librarySource()
            if (!source) throw new Error('library source unavailable')
            // A legacy copy at the FS root (`/instruments.py`) shadows `/lib` on
            // MicroPython's sys.path, so updating only `/lib` would leave the OLD
            // root copy being imported. If one is there, overwrite it with the same
            // new source so `import instruments` gets the current code wherever it
            // resolves from.
            const rootShadow = await window.api.device
              .stat(INSTRUMENTS_ROOT_PATH)
              .then(() => true)
              .catch(() => false)
            // The `snakie.py` hardware umbrella goes beside it (best-effort — an
            // older bundle without it just skips this), so `from snakie import Servo`
            // works and a vendor `servo` module can't shadow ours.
            const umbrella = await window.api.instruments.umbrellaSource().catch(() => '')
            // Both questions — is there a root shadow, is there an umbrella — are
            // answered BEFORE the first write, so the step list is the real one
            // rather than one that grows as it goes (#895).
            const writes = [
              { path: INSTRUMENTS_LIB_PATH, contents: source },
              ...(rootShadow ? [{ path: INSTRUMENTS_ROOT_PATH, contents: source }] : []),
              ...(umbrella ? [{ path: SNAKIE_LIB_PATH, contents: umbrella }] : []),
              ...(umbrella && rootShadow ? [{ path: SNAKIE_ROOT_PATH, contents: umbrella }] : [])
            ]
            ctx.setSteps(writes.map((w) => installStepLabel(w.path)))
            await window.api.device.mkdir(INSTRUMENTS_LIB_DIR).catch(() => undefined)
            for (const [index, write] of writes.entries()) {
              ctx.step(index, 'running')
              await window.api.device.writeFile(write.path, write.contents)
              ctx.step(index, 'done')
            }
          }
        })
        setLibState('present')
        // The device's files changed — tell every window so e.g. the Device
        // Files tree re-lists and shows the fresh /lib/instruments.py.
        window.api.modules.notifyChanged()
      } catch (err) {
        setLibError(err instanceof Error ? err.message : String(err))
      } finally {
        setLibInstalling(false)
      }
    })()
  }, [libInstalling])

  const dismissLibBanner = useCallback((): void => setLibDismissed(true), [])

  const showLibBanner = shouldShowBanner({
    connected,
    installState: libState,
    dismissed: libDismissed
  })

  // --- Offer to install the turtle graphics library (#1003) ------------------
  // Same one-click install flow as the instruments library above, for the
  // independent `turtle.py` module — it has no umbrella and isn't required by
  // `instruments.py`, so it gets its own probe/install/banner rather than
  // riding along with the instruments-library install (a program can `import
  // instruments` without ever touching turtle graphics, and vice versa).
  const [turtleLibState, setTurtleLibState] = useState<InstallState>('unknown')
  const [turtleLibDismissed, setTurtleLibDismissed] = useState(false)
  const [turtleLibInstalling, setTurtleLibInstalling] = useState(false)
  const [turtleLibError, setTurtleLibError] = useState<string | null>(null)

  useEffect(() => {
    setTurtleLibState('unknown')
  }, [deviceStatus.state, deviceStatus.path])

  useEffect(() => {
    setTurtleLibDismissed(false)
    setTurtleLibError(null)
  }, [deviceStatus.state, deviceStatus.path])

  useEffect(() => {
    if (!connected || programRunning || turtleLibState !== 'unknown') return
    let active = true
    const probe = (path: string): Promise<boolean> =>
      window.api.device
        .stat(path)
        .then(() => true)
        .catch(() => false)
    void (async (): Promise<void> => {
      const [libFound, rootFound] = await Promise.all([
        probe(TURTLE_LIB_PATH),
        probe(TURTLE_ROOT_PATH)
      ])
      if (!active) return
      if (!libFound && !rootFound) {
        setTurtleLibState('absent')
        return
      }
      // Prefer the root copy when present — see the matching instruments-library
      // comment above: `''` sits before `/lib` on sys.path, so a root copy shadows
      // `/lib` and is the one actually imported.
      const path = rootFound ? TURTLE_ROOT_PATH : TURTLE_LIB_PATH
      const [boardSrc, bundledSrc] = await Promise.all([
        window.api.device.readFileLine(path, '__version__').catch(() => null),
        window.api.instruments.turtleSource().catch(() => null)
      ])
      if (!active) return
      const state = classifyPresentCopy(boardSrc, bundledSrc)
      if (state === null) {
        console.warn(
          '[turtle] could not read the bundled library to compare versions — leaving the board unchanged; re-open the dock or reconnect to retry'
        )
        return
      }
      console.info('[turtle] library version check', {
        path,
        boardVersion: parseLibVersion(boardSrc),
        bundledVersion: parseLibVersion(bundledSrc),
        state
      })
      setTurtleLibState(state)
    })()
    return () => {
      active = false
    }
  }, [connected, turtleLibState, programRunning])

  const installTurtleLib = useCallback((): void => {
    if (turtleLibInstalling) return
    setTurtleLibInstalling(true)
    setTurtleLibError(null)
    void (async (): Promise<void> => {
      try {
        // Queued alongside the instruments-library install (#837) so a freshly
        // connected board offering both doesn't start two writes at once.
        await enqueueDeviceTask({
          key: 'turtle-lib',
          label: 'Installing the turtle graphics library',
          run: async (ctx): Promise<void> => {
            const source = await window.api.instruments.turtleSource()
            if (!source) throw new Error('library source unavailable')
            const rootShadow = await window.api.device
              .stat(TURTLE_ROOT_PATH)
              .then(() => true)
              .catch(() => false)
            const writes = [
              { path: TURTLE_LIB_PATH, contents: source },
              ...(rootShadow ? [{ path: TURTLE_ROOT_PATH, contents: source }] : [])
            ]
            ctx.setSteps(writes.map((w) => installStepLabel(w.path)))
            await window.api.device.mkdir(INSTRUMENTS_LIB_DIR).catch(() => undefined)
            for (const [index, write] of writes.entries()) {
              ctx.step(index, 'running')
              await window.api.device.writeFile(write.path, write.contents)
              ctx.step(index, 'done')
            }
          }
        })
        setTurtleLibState('present')
        window.api.modules.notifyChanged()
      } catch (err) {
        setTurtleLibError(err instanceof Error ? err.message : String(err))
      } finally {
        setTurtleLibInstalling(false)
      }
    })()
  }, [turtleLibInstalling])

  const dismissTurtleLibBanner = useCallback((): void => setTurtleLibDismissed(true), [])

  const showTurtleLibBanner = shouldShowBanner({
    connected,
    installState: turtleLibState,
    dismissed: turtleLibDismissed
  })

  // What the toolbar's library chip offers. A new user's first minute stays
  // quiet (#1361): the chip waits for their first Run, like the other extras.
  const libOffers = useMemo((): BoardLibOffer[] => {
    if (pipHeld) return []
    const offers: BoardLibOffer[] = []
    if (showLibBanner)
      offers.push({
        key: 'instruments',
        name: 'instrument',
        outdated: libState === 'outdated',
        installing: libInstalling,
        error: libError,
        detail:
          libState === 'outdated'
            ? 'Gets the latest instruments (buzzer, scanners, …) and fixes onto your board.'
            : 'Lets your program stream live scope, meter and plotter readings.',
        onInstall: installInstrumentsLib,
        onDismiss: dismissLibBanner
      })
    if (showTurtleLibBanner)
      offers.push({
        key: 'turtle',
        name: 'turtle',
        outdated: turtleLibState === 'outdated',
        installing: turtleLibInstalling,
        error: turtleLibError,
        detail:
          turtleLibState === 'outdated'
            ? 'Gets the latest turtle graphics fixes onto your board.'
            : 'Lets your program draw with forward(), right() and friends.',
        onInstall: installTurtleLib,
        onDismiss: dismissTurtleLibBanner
      })
    return offers
  }, [
    pipHeld,
    showLibBanner,
    libState,
    libInstalling,
    libError,
    installInstrumentsLib,
    dismissLibBanner,
    showTurtleLibBanner,
    turtleLibState,
    turtleLibInstalling,
    turtleLibError,
    installTurtleLib,
    dismissTurtleLibBanner
  ])

  // --- Parts import check (#166) ---------------------------------------------
  // The project's placed parts may link MicroPython libraries. When the board
  // connects or a .py file opens, flag any required module the file doesn't import
  // and/or the board doesn't have installed, and offer to install the missing ones.
  const [requiredModules, setRequiredModules] = useState<RequiredModule[]>([])
  // Bumped whenever the project's parts change, so the required-modules load below
  // re-runs and the banner reflects the current build.
  //
  // THREE sources, because the load below reads robot.yml *and* the part libraries,
  // and an edit can come from this window or another one:
  //  - `robot.onChanged` — robot.yml saved anywhere (now including this window, so
  //    removing a part in the embedded Electronics workspace clears its nag);
  //  - `parts.onChanged`  — a library changed in ANOTHER window (e.g. the pop-out
  //    Part Editor changing which drivers a part needs);
  //  - `PARTS_CHANGED_EVENT` — the same, in THIS window, which the IPC deliberately
  //    doesn't echo back.
  const [robotNonce, setRobotNonce] = useState(0)
  useEffect(() => window.api.robot.onChanged(() => setRobotNonce((n) => n + 1)), [])
  useEffect(() => window.api.parts.onChanged(() => setRobotNonce((n) => n + 1)), [])
  // A placement bridge rewrote the project .urdf on disk (#716). Refresh this
  // window's stale surfaces: a CLEAN open .urdf buffer adopts the new text (its
  // next save would otherwise write stale content over the appended part bodies
  // — a dirty buffer is the user's and is left alone), and the save is announced
  // so the file tree lists a first-created robot.urdf/meshes and skeleton.json
  // regenerates (the same refresh "New robot" fires).
  useEffect(
    () =>
      window.api.robot.onUrdfChanged(() => {
        void (async (): Promise<void> => {
          if (!currentFolder) return
          const robot = await window.api.robot.load(currentFolder).catch(() => null)
          const rel = robot ? readRobotModel(robot)?.urdf : undefined
          // robot.yml's `urdf:` is a link the user sets by picking a file, so it
          // is not trusted to name a robot model (#782). This handler REPLACES a
          // buffer's text with whatever is at that path — pointed at a `.py` it
          // would be reading and re-announcing the user's program as the robot.
          if (!rel || !isUrdfPath(rel)) return
          const path = `${currentFolder.replace(/[/\\]$/, '')}/${rel.replace(/^[/\\]/, '')}`
          const content = await window.api.fs.readFile(path).catch(() => null)
          if (content == null) return
          const open = openFiles.find((f) => f.source === 'local' && f.path === path)
          if (open && !open.dirty && open.content !== content) reloadContent(open.id, content)
          announceSaved('local', path, content)
        })()
      }),
    [currentFolder, openFiles, reloadContent]
  )
  useEffect(() => {
    const bump = (): void => setRobotNonce((n) => n + 1)
    window.addEventListener(PARTS_CHANGED_EVENT, bump)
    return () => window.removeEventListener(PARTS_CHANGED_EVENT, bump)
  }, [])
  // Belt-and-braces reconcile: parts are usually added/removed in the SEPARATE
  // Board View window, so the user's next move is to click back to THIS window. Re-
  // read robot.yml whenever the main window regains focus/visibility, so the parts
  // banner always reflects the current build even if the live robot:didChange push
  // was missed while this window was backgrounded.
  useEffect(() => {
    const bump = (): void => setRobotNonce((n) => n + 1)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') bump()
    }
    window.addEventListener('focus', bump)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', bump)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  const [installedModules, setInstalledModules] = useState<Set<string> | null>(null)
  const [partsInstalling, setPartsInstalling] = useState(false)
  const [partsInstallError, setPartsInstallError] = useState<string | null>(null)

  // Load the required modules from the project's robot.yml + installed libraries.
  // Refreshed on connect / file-open / folder change AND when the Board View saves
  // the robot (robotNonce) — so removing a part clears its import nag.
  useEffect(() => {
    let active = true
    void (async (): Promise<void> => {
      try {
        const [robotDef, libs] = await Promise.all([
          window.api.robot.load(boardFolder),
          window.api.parts.listLibraries()
        ])
        if (active) setRequiredModules(requiredPartModules(robotDef, libs))
      } catch {
        if (active) setRequiredModules([])
      }
    })()
    return () => {
      active = false
    }
  }, [boardFolder, boardFileName, connected, robotNonce])

  // Modules WE successfully installed onto this board (ground truth for this
  // connection): a re-probe that races a running program / busy REPL can read
  // nothing back — it must never resurrect the "Install servo" button for a
  // driver we just copied. Merged into every probe result below.
  const selfInstalledRef = useRef<Set<string>>(new Set())
  // Probe the board (once per connection, and again on a project change) for which
  // required modules import. Including boardFolder avoids a stale probe set when you
  // switch projects while staying connected (modules change but the cache wouldn't).
  useEffect(() => {
    selfInstalledRef.current = new Set()
    setInstalledModules(null)
  }, [deviceStatus.state, deviceStatus.path, boardFolder])
  // Re-probe when ANY window installs a driver/library (e.g. the Board View's
  // Driver Install banner copies a file to the board), so the "missing library"
  // banner clears once the module is actually present — not only after the main
  // window's own install.
  useEffect(() => window.api.modules.onChanged(() => setInstalledModules(null)), [])
  useEffect(() => {
    if (!connected || requiredModules.length === 0 || installedModules !== null) return
    let active = true
    void (async (): Promise<void> => {
      const present = await window.api.modules.probeInstalled(requiredModules.map((m) => m.module))
      if (active) setInstalledModules(new Set([...present, ...selfInstalledRef.current]))
    })()
    return () => {
      active = false
    }
  }, [connected, requiredModules, installedModules])

  // A stale install error belongs to the file / connection it happened on.
  useEffect(() => {
    setPartsInstallError(null)
  }, [boardFileName, deviceStatus.state, deviceStatus.path])

  // A part driven through its INSTRUMENT (e.g. servo_showcase.py uses the Servo
  // instrument via `inst.start(servo_pin=…)`) needs neither its driver imported
  // NOR the driver file on the board — so drop such modules from both nags when a
  // matching instrument is in use.
  const missImports = useMemo(
    () =>
      (boardIsPython ? computeMissingImports(requiredModules, boardSource) : []).filter(
        (m) => m.used.length > 0 || !!m.corrects || !moduleCoveredByInstrument(m.module, inUse)
      ),
    [boardIsPython, requiredModules, boardSource, inUse]
  )
  const missBoard = useMemo(() => {
    // Instrument coverage only excuses a module the file DOESN'T import: a
    // direct `import bme280` will fail on a board without the driver, however
    // in-use its instrument looks (the instrument hints match the very same
    // module name the import mentions), so that nag — and its one-click
    // install — must stand.
    const imported = boardIsPython ? parsePyImports(boardSource) : new Set<string>()
    for (const m of missImports) if (m.used.length > 0 || m.corrects) imported.add(m.module)
    return (
      installedModules ? computeMissingOnBoard(requiredModules, installedModules) : []
    ).filter((m) => imported.has(m.module) || !moduleCoveredByInstrument(m.module, inUse))
  }, [installedModules, requiredModules, inUse, boardIsPython, boardSource, missImports])
  // #621: this is a notice ABOUT THE OPEN FILE ("this file doesn't import servo"),
  // so it belongs to the Code workspace only. It used to render above all three,
  // where it was noise in Electronics and Build — neither has a file to fix.
  //
  // Not for a file that isn't saved in the project: the parts belong to the
  // project's robot, and a lesson's example opened from an "Open in Snakie" link
  // (an unsaved buffer with no path) is not that robot's program. It used to be
  // told it was "missing 2 imports" for a robot it has nothing to do with.
  const activeInProject = !!activeFile && activeFile.path !== ''
  // Shown in the editor's Drivers chip (no dismiss: a chip is out of the way).
  const showPartsNotice =
    (layout.active === 'code' || layout.active === 'blocks') &&
    activeInProject &&
    requiredModules.length > 0 &&
    (missImports.length > 0 || missBoard.length > 0)

  // The card's "Add import": the lines go in with the file's other imports, as
  // an edit Undo takes back. Blocks has no text editor to put them in, so it
  // moves to Code and adds them as soon as the editor is there.
  const { switchWorkspace } = layout
  const addMissingImports = useCallback((): void => {
    const add = (): boolean => {
      const ed = getActiveEditor()
      const model = ed?.getModel()
      if (!ed || !model) return false
      // Corrections first: they don't move any other line.
      for (const { corrects: c } of missImports)
        if (c && model.getLineContent(c.line).trim() === c.from) replaceImportLine(ed, model, c, 'parts-import')
      for (const m of missImports) {
        if (m.corrects) continue
        const [, names] = m.statement.split(' import ')
        const edit = addImportEdit(model.getValue(), m.module, names)
        if (edit) applyImportEdit(ed, model, edit, 'parts-import')
      }
      return true
    }
    if (add()) return
    switchWorkspace('code')
    let off: (() => void) | undefined
    off = subscribeActiveEditor((ed) => {
      if (!ed) return
      // After this mount finishes: the editor announces itself before its file is in it.
      window.setTimeout(() => {
        off?.()
        off = undefined
        add()
      }, 0)
    })
  }, [missImports, switchWorkspace])

  const installMissingLibs = useCallback((): void => {
    // Installable = the module ships bundled driver file(s) (copied straight to
    // the board — the SG90/BME280/ICM20948 model) or declares a mip source URL.
    const targets = missBoard.filter((m) => (m.drivers?.length ?? 0) > 0 || m.url)
    if (partsInstalling || targets.length === 0) return
    setPartsInstalling(true)
    setPartsInstallError(null)
    void (async (): Promise<void> => {
      try {
        for (const t of targets) {
          if (t.drivers && t.drivers.length > 0 && t.libraryId && t.partId) {
            for (const d of t.drivers) {
              const res = await installPartDriver(t.libraryId, t.partId, d)
              if (!res.ok) throw new Error(res.message || `Failed to install ${t.module}`)
            }
          } else {
            // Queued like every other device file operation (#837) — the driver
            // route above already is, via `installPartDriver`.
            const res = await enqueueDeviceTask({
              key: `package:${t.url as string}`,
              label: `Installing ${t.module}`,
              // Per-file steps (#895) — a `mip` spec can bring dependencies, and
              // this banner is one of the places an install looked like a hang.
              run: (ctx) =>
                window.api.packages.install(t.url as string, undefined, installStepReporter(ctx))
            })
            if (!res.ok) throw new Error(res.log || `Failed to install ${t.module}`)
          }
        }
        // The installs SUCCEEDED — that's ground truth, so mark those modules
        // present directly and the banner clears at once. (A `null` reset +
        // re-probe here could race a running program / busy REPL, read garbage,
        // and leave the "Install servo" button stuck on screen.) The ref keeps
        // them present across any later re-probe this connection.
        for (const t of targets) selfInstalledRef.current.add(t.module)
        setInstalledModules((prev) => new Set([...(prev ?? []), ...targets.map((t) => t.module)]))
        // Tell the OTHER windows too (the Board View's driver banner re-probes,
        // the device file tree re-lists).
        window.api.modules.notifyChanged()
      } catch (err) {
        setPartsInstallError(err instanceof Error ? err.message : String(err))
      } finally {
        setPartsInstalling(false)
      }
    })()
  }, [missBoard, partsInstalling])

  // Opening an instrument must RELIABLY reveal it docked. We carry the FULL
  // parsed connection (`conn`) from the board node in the payload, so the
  // instrument is SELF-CONTAINED — it renders from `conn` regardless of the main
  // editor's active file (the fix for the scope/meter never reaching the dock).
  // Three things have to line up, so we route them through a ref the
  // once-registered IPC listener reads live (no stale closure): (1) add it to
  // `openInstruments` (deduped by kind+conn.variable; default `docked` is true →
  // it resolves into the DOCK, not the float layer); (2) re-dock it + turn its
  // KIND's visibility back ON, so an instrument that was floated/closed (hidden)
  // earlier comes back docked + visible; (3) expand the dock panel if collapsed
  // so the 404px window actually has room.
  const revealForOpen = useCallback(
    (kind: 'scope' | 'meter', conn: UsedPins): void => {
      setOpenInstruments((cur) =>
        cur.some((it) => it.kind === kind && it.conn.variable === conn.variable)
          ? cur
          : [...cur, { kind, conn }]
      )
      setKindVisible(kind, true)
      redockKind(kind)
      setDockOpen(true) // reveal the dock region
      revealSheetInstruments()
    },
    [setKindVisible, redockKind, setDockOpen, revealSheetInstruments]
  )
  const revealForOpenRef = useRef(revealForOpen)
  revealForOpenRef.current = revealForOpen

  useEffect(() => {
    // Registered once; the handler delegates to the live ref so it never goes
    // stale across re-renders (the dock reveal can't race the open). The relayed
    // payload's `conn` is the preload's structural `InstrumentConn`; it's the
    // same shape as `UsedPins` (the renderer's `PinType` union narrows `type`),
    // so we cast at the IPC boundary.
    const off = window.api.instruments.onOpen((payload) => {
      revealForOpenRef.current(payload.kind, payload.conn as UsedPins)
    })
    return off
  }, [])

  // A block that belongs to an instrument was dragged onto the canvas (#1013), so
  // show that instrument. Both halves matter: turning the id's visibility ON (it
  // may have been toggled off, or never defaulted on) and opening the dock region
  // (which may be collapsed) — one without the other looks like nothing happened,
  // which is exactly the impression this exists to prevent.
  //
  // Registered once and reading the live values through a ref, like the
  // instrument-open relay above: the reveal must not be able to race a re-render.
  const revealInstrumentRef = useRef<(ids: readonly string[]) => void>(() => {})
  revealInstrumentRef.current = (ids: readonly string[]): void => {
    // ONE write for the whole set. `setVisibility` stores the object whole, so
    // a loop of `setKindVisible` calls in a single burst would each start from
    // the same pre-render value and the last would win — which is exactly what
    // happened: a program driving four instruments revealed one.
    const next = { ...visibility }
    for (const id of ids) next[id] = true
    setVisibility(next)
    setDockOpen(true)
    revealSheetInstruments()
    // A sheet folded down to its bar (e.g. by the instrument catalogue) comes
    // back up, or the instrument would open where nobody can see it.
    raiseSheetIfMin()
    // And SCROLL IT INTO VIEW. The dock is a column with the mini board and the
    // always-on Plotter above, so a newly shown instrument lands below the fold
    // on a laptop screen — "opened" in the sense that it exists somewhere, which
    // is not the sense a child dragging their first turtle block means. Two
    // frames out, because the panel does not exist until React has re-rendered
    // with the visibility we just set.
    // Scroll to the FIRST of them: several panels cannot all be at the top, and
    // the one the program mentions first is the one to land on.
    const name = ids.map((id) => instrumentById(id)?.name).find(Boolean)
    if (!name) return
    // Matched case-INSENSITIVELY: the dock renders its instrument titles in caps,
    // so the label reads `TURTLE instrument` while the registry says `Turtle`. An
    // exact selector silently matches nothing, which looks exactly like a reveal
    // that worked and an instrument that stayed put.
    const label = `${name} instrument`.toLowerCase()
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const panel = [...document.querySelectorAll('.instr-dock section.instr')].find(
          (el) => (el.getAttribute('aria-label') ?? '').toLowerCase() === label
        )
        panel?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      })
    )
  }
  useEffect(() => {
    const handler = (e: Event): void => {
      const detail = (e as CustomEvent<RevealInstrumentDetail>).detail
      if (detail?.ids?.length) revealInstrumentRef.current(detail.ids)
    }
    window.addEventListener(REVEAL_INSTRUMENT_EVENT, handler)
    return () => window.removeEventListener(REVEAL_INSTRUMENT_EVENT, handler)
  }, [])

  // A program raised `ImportError: no module named 'instruments'` (#1015), so
  // put the one-click install back in front of them.
  //
  // The banner already appears when a board connects WITHOUT the library — but a
  // child who dismissed it, or whose board carries an old copy that passed the
  // version check, meets the problem again as a traceback they cannot act on.
  // Un-dismissing is the whole fix: the install button is already built, already
  // queued behind the other device work, and already knows what to write.
  const [libChipOpenSignal, setLibChipOpenSignal] = useState(0)
  const needLibraryRef = useRef<(library: 'instruments' | 'turtle') => void>(() => {})
  needLibraryRef.current = (library: 'instruments' | 'turtle'): void => {
    if (library === 'turtle') setTurtleLibDismissed(false)
    else setLibDismissed(false)
    // Open the card too: the traceback is the moment they need the button.
    setLibChipOpenSignal((n) => n + 1)
  }
  useEffect(() => {
    const handler = (e: Event): void => {
      const detail = (e as CustomEvent<NeedLibraryDetail>).detail
      if (detail?.library) needLibraryRef.current(detail.library)
    }
    window.addEventListener(NEED_LIBRARY_EVENT, handler)
    return () => window.removeEventListener(NEED_LIBRARY_EVENT, handler)
  }, [])

  // Drive the Find & Replace window (issue #146): it has no editor access, so it
  // relays find/replace commands here; we run them against the live Monaco editor
  // (`findController`) and push the match status back to the window.
  useEffect(() => {
    const off = window.api.find.onCommand((cmd) => {
      const status = runFindCommand(cmd as Parameters<typeof runFindCommand>[0])
      window.api.find.sendStatus(status)
    })
    return off
  }, [])

  // The Files panel's own collapse chevron (in the LocalFileTree header, #…) is
  // deep in the tree, so it signals the shell by event to collapse the RRP files
  // Panel — leaving the activity-bar Files toggle to reopen it.
  useEffect(() => {
    const handler = (): void => toggle(filesRef)
    window.addEventListener('snakie:toggle-files', handler)
    return () => window.removeEventListener('snakie:toggle-files', handler)
  }, [toggle])

  // The phone toolbar's ☰: open the activity bar and the side panel together
  // (Electronics/Build have no side panel, so just the activity bar there).
  useEffect(() => {
    const handler = (): void => {
      setMenuOpen((open) => {
        const next = !open
        if (!soloRef.current) {
          if (next) filesRef.current?.expand()
          else filesRef.current?.collapse()
        } else if (!next) setSoloSide(null)
        return next
      })
    }
    window.addEventListener('snakie:toggle-menu', handler)
    return () => window.removeEventListener('snakie:toggle-menu', handler)
  }, [])

  // Which view the left sidebar shows, driven by the ActivityBar — remembered
  // per workspace (part of the layout store).
  const setActivityView = layout.setActivityView
  const setLeftCollapsed = layout.setCollapsed

  // Settings dialog (issues #80/#81, tabbed in #83/#84) — opened from the
  // toolbar gear (Editor tab) or the chat's ⚙ (Chat tab, via settingsBus).
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('editor')

  const openSettings = useCallback((tab: SettingsTab): void => {
    setSettingsTab(tab)
    setSettingsOpen(true)
  }, [])

  // Let any component (e.g. the chat panel) deep-link a settings tab via a
  // window event, so we don't have to thread a callback through the tree.
  useEffect(() => {
    const handler = (e: Event): void => {
      const tab = (e as CustomEvent<SettingsTab>).detail ?? 'editor'
      openSettings(tab)
    }
    window.addEventListener(OPEN_SETTINGS_EVENT, handler)
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, handler)
  }, [openSettings])

  // An instrument's `?` (or any deep link) reveals the Help view + opens an
  // article. `nonce` bumps so re-clicking the same instrument re-opens it.
  const [helpTarget, setHelpTarget] = useState<{ id: string; nonce: number } | undefined>(undefined)
  useEffect(() => {
    const handler = (e: Event): void => {
      const detail = (e as CustomEvent<HelpEventDetail>).detail
      if (!detail?.articleId) return
      setActivityView('help')
      // Reveal the left sidebar. A SOLO workspace (Electronics/Build) has no RRP
      // files panel to expand and gates the lesson panel's rendering on the store's
      // `filesCollapsed` flag — so the imperative expand was a no-op there and Help
      // never appeared. Flip the store flag (what the ActivityBar's own Help button
      // does), and also expand the RRP panel for the Code workspace. Both idempotent.
      setLeftCollapsed('files', false)
      filesRef.current?.expand()
      setHelpTarget((prev) => ({ id: detail.articleId, nonce: (prev?.nonce ?? 0) + 1 }))
    }
    window.addEventListener(HELP_EVENT, handler)
    return () => window.removeEventListener(HELP_EVENT, handler)
  }, [setActivityView, setLeftCollapsed])

  // The course builder and class links (#1421) ask for the Learn panel: show it
  // (on a phone, open the drawer it lives in).
  useEffect(() => {
    const handler = (): void => {
      setActivityView('learn')
      setLeftCollapsed('files', false)
      filesRef.current?.expand()
      if (phone) setMenuOpen(true)
    }
    window.addEventListener(OPEN_LEARN_EVENT, handler)
    return () => window.removeEventListener(OPEN_LEARN_EVENT, handler)
  }, [setActivityView, setLeftCollapsed, phone])

  // A lesson link (`#/learn/<course>/<n>`, e.g. a class bookmark) opens on the
  // Learn panel: the panel reads the link when it mounts, and Files is the
  // default panel, so without this the lesson never opened.
  useEffect(() => {
    if (parseCourseLink(window.location.hash)) window.dispatchEvent(new Event(OPEN_LEARN_EVENT))
  }, [])

  // On a small screen, picking a lesson in the builder closes the drawer so the
  // lesson tab (in the editor area) is what you see.
  // Only when folded: full screen (#1561), the page shows the lesson itself.
  const builderLessonKey = builder.folded && builder.tabFocused && builder.lesson ? builder.lesson.id : ''
  useEffect(() => {
    if (!compact || !builderLessonKey) return
    filesRef.current?.collapse()
    setMenuOpen(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builderLessonKey])

  // A Welcome action link (#1392) opens a side panel: the same reveal as Help's.
  useEffect(() => {
    const handler = (e: Event): void => {
      const view = (e as CustomEvent<OpenViewDetail>).detail?.view
      if (!view) return
      setActivityView(view)
      setLeftCollapsed('files', false)
      filesRef.current?.expand()
    }
    window.addEventListener(OPEN_VIEW_EVENT, handler)
    return () => window.removeEventListener(OPEN_VIEW_EVENT, handler)
  }, [setActivityView, setLeftCollapsed])

  // THE APP MENU'S COMMANDS (#914) — one subscription for the whole menu.
  //
  // File ▸ Open Folder… (#882): the main toolbar's folder icon was a duplicate of
  // the Local Files panel's, so it went — but the panel can be COLLAPSED (and
  // Electronics/Build have no files panel at all), which would have left no way
  // in. The menu is always there, so this is the reachable path; revealing the
  // Files view first means the folder lands somewhere the user can see, rather
  // than silently behind a collapsed panel. Both reveal calls are the ones the
  // Help deep-link above uses, for the same solo-workspace reason.
  //
  // View ▸ Workspace (#916) goes through the LAYOUT STORE's own switch — the very
  // call the in-app switcher makes — so Electronics/Build get their sidebar gating
  // right and Monaco stays mounted.
  // Help ▸ Keyboard Shortcuts / ⌘⇧/ (#920). The binding is the menu item's
  // accelerator, so Electron catches it before Monaco does; this only holds
  // whether the sheet is showing.
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  useEffect(() => {
    const show = (): void => setShortcutsOpen(true)
    window.addEventListener(SHORTCUTS_EVENT, show)
    return () => window.removeEventListener(SHORTCUTS_EVENT, show)
  }, [])

  // THE COMMAND PALETTE (#1460). One palette for the whole app: View ▸ Command
  // Palette (⇧⌘P on the desktop, where the menu takes the key), the same keys
  // or F1 on the web, and the toolbar's search button for touch. `null` =
  // closed; otherwise the text it opens with.
  const [paletteQuery, setPaletteQuery] = useState<string | null>(null)
  useEffect(() => {
    const open = (e: Event): void =>
      setPaletteQuery((e as CustomEvent<{ query?: string }>).detail?.query ?? '')
    // Capture phase, so the key reaches the palette before Monaco, whose own F1
    // palette this one replaces.
    const onKey = (e: KeyboardEvent): void => {
      if (!isPaletteShortcut(e)) return
      e.preventDefault()
      e.stopPropagation()
      // Already open: stay open (as VS Code does), keeping what was typed.
      setPaletteQuery((q) => (q === null ? '' : q))
    }
    window.addEventListener(OPEN_PALETTE_EVENT, open)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener(OPEN_PALETTE_EVENT, open)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])

  // --- Ask AI (#1408, #1407): a tab in the console sheet ----------------------
  // The palette's Ask AI rows, Ctrl/Cmd+I and (#1409) an error raise
  // ASK_AI_EVENT; the sheet opens on its Ask AI tab and ChatPanel attaches what
  // was asked about. Before AI is set up (the web) or with AI help off, Ctrl/Cmd+I
  // opens the palette on the Ask AI row, which says why and offers the next
  // step. With AI hidden (a class switch, or the student role), the key does
  // nothing at all and Monaco keeps it. A phone opens the sheet to the top,
  // since a sliver of chat is no use.
  const aiAccess = useAiAccess()
  const aiTabShown = useAiTabShown()
  // The PIO workbench (#1480): the editor's "Step through it" chips and marks,
  // and opening the sheet (to the top on a phone) when it's asked for.
  const pioTab = usePioTab()
  useEffect(() => installPioEditor(), [])
  // The assembler workbench (#1471) the same way.
  const asmTab = useAsmTab()
  useEffect(() => installAsmEditor(), [])
  const timingTabShown = useTimingTabShown()
  const hasTimings = useHasTimings()
  // Explain this error (#1409): watch the console stream for tracebacks.
  useEffect(() => watchErrors(), [])
  // A Run always goes back to the Console tab.
  useEffect(() => followRuns(), [])
  useEffect(() => followRunsForTiming(), [])
  const openAiTab = useCallback((): void => {
    showAiTab()
    raiseSheetIfMin()
    if (phoneRef.current) {
      requestAnimationFrame(() => {
        const snaps = sheetSnaps(columnHeight(), sheetBarPx())
        setSheetSize(snaps[snaps.length - 1], true)
      })
    }
  }, [raiseSheetIfMin, setSheetSize])
  useEffect(() => {
    const open = (): void => {
      if (!aiAllowed()) return
      openAiTab()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!isAskAiShortcut(e, platformIsMac())) return
      const access = getAiAccess()
      if (aiHidden(access)) return
      e.preventDefault()
      e.stopPropagation()
      if (access === 'on') askAi('file')
      else setPaletteQuery('Ask AI about this file')
    }
    window.addEventListener(ASK_AI_EVENT, open)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener(ASK_AI_EVENT, open)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [openAiTab])
  useEffect(() => {
    const open = (): void => {
      raiseSheetIfMin()
      if (phoneRef.current) {
        requestAnimationFrame(() => {
          const snaps = sheetSnaps(columnHeight(), sheetBarPx())
          setSheetSize(snaps[snaps.length - 1], true)
        })
      }
    }
    window.addEventListener(OPEN_PIO_EVENT, open)
    window.addEventListener(OPEN_ASM_EVENT, open)
    return () => {
      window.removeEventListener(OPEN_PIO_EVENT, open)
      window.removeEventListener(OPEN_ASM_EVENT, open)
    }
  }, [raiseSheetIfMin, setSheetSize])
  useEffect(
    () =>
      registerPaletteSource(() => [
        {
          id: 'pio.workbench',
          title: 'PIO workbench: step through a PIO program',
          category: 'Code',
          keywords: ['pio', 'rp2', 'asm_pio', 'state machine', 'simulate', 'step', 'timing', 'pico'],
          hint: 'Step an @rp2.asm_pio program one clock cycle at a time, no board needed',
          run: () => openPioWorkbench(null)
        },
        {
          id: 'pio.commands',
          title: 'PIO commands: every instruction, explained',
          category: 'Code',
          keywords: ['pio', 'rp2', 'asm_pio', 'instructions', 'reference', 'help', 'cheat sheet', 'commands'],
          hint: 'All 16 PIO commands with examples, and a button to put one in your program',
          run: () => openPioCommands()
        },
        ...PIO_COMMANDS.map((c) => ({
          id: `pio.command.${c.key}`,
          title: `PIO command: ${c.key}`,
          category: 'Code',
          keywords: ['pio', 'rp2', 'asm_pio', c.key.replace(/[^a-z_]/g, '')],
          hint: c.doc.summary.replace(/`/g, ''),
          run: () => openPioCommands(c.key)
        })),
        ...(
          [
            ['pio_uart_tx', 'serial (UART) transmit'],
            ['pio_neopixel', 'NeoPixels (WS2812)'],
            ['pio_square_wave', 'square wave'],
            ['pio_blink', 'blink']
          ] as const
        ).map(([id, label]) => ({
          id: `pio.example.${id}`,
          title: `PIO example: ${label}`,
          category: 'Code',
          keywords: ['pio', 'example', 'rp2'],
          hint: 'Opens the example and steps through it in the PIO workbench',
          run: () => {
            dispatchAction({ kind: 'open-example', example: id })
            setTimeout(() => openPioWorkbench(null), 50)
          }
        })),
        {
          id: 'asm.workbench',
          title: 'Assembler workbench: step through an asm_thumb function',
          category: 'Code',
          keywords: ['asm', 'assembler', 'asm_thumb', 'arm', 'thumb', 'registers', 'emulator', 'step', 'cycles', 'pico'],
          hint: 'Step an @micropython.asm_thumb function one instruction at a time, no board needed',
          run: () => openAsmWorkbench(null)
        },
        ...(
          [
            ['asm_checksum', 'add up a buffer'],
            ['asm_add', 'add two numbers'],
            ['asm_count_bits', 'count the 1 bits'],
            ['asm_reverse', 'reverse a bytearray']
          ] as const
        ).map(([id, label]) => ({
          id: `asm.example.${id}`,
          title: `Assembler example: ${label}`,
          category: 'Code',
          keywords: ['asm', 'asm_thumb', 'assembler', 'example', 'arm'],
          hint: 'Opens the example and steps through it in the assembler workbench',
          run: () => {
            dispatchAction({ kind: 'open-example', example: id })
            setTimeout(() => openAsmWorkbench(null), 50)
          }
        }))
      ]),
    []
  )
  // AI hidden while its tab is open (a course with AI off, or the student
  // role): back to the console, so nothing AI stays on screen. Switched off in
  // Settings, the tab stays and offers to switch it on again.
  useEffect(() => {
    if (aiHidden(aiAccess)) hideAiTab()
  }, [aiAccess])

  /**
   * The Board Finder on its own (#917).
   *
   * It also lives INSIDE the flash dialog, where the pick lands in the dialog
   * you are already looking at (#896) — unchanged. This is the other door, and
   * it is mounted HERE rather than in the status bar on purpose: #896 moved the
   * gallery out of the status bar so there were not two entry points that
   * disagreed about where a pick lands, and putting one back there would undo
   * exactly that. The app frame owns a menu-opened modal; the status bar owns
   * its own dialog.
   *
   * The two doors agree about the destination: a pick always ends in the
   * flasher. From inside, the flasher is mounted and hears it. From here, the
   * request is retained by the bus, the flasher is asked to open, and it reads
   * the request as it mounts.
   */
  const [finderOpen, setFinderOpen] = useState(false)
  useEffect(() => onOpenTool('boardFinder', () => setFinderOpen(true)), [])
  useEffect(() => {
    const onFlash = (): void => {
      setFinderOpen(false)
      dispatchOpenTool('flasher')
    }
    window.addEventListener(FLASH_BOARD_EVENT, onFlash)
    return () => window.removeEventListener(FLASH_BOARD_EVENT, onFlash)
  }, [])

  // --- what File ▸ … needs to know (#915) ------------------------------------
  //
  // Refs, not the values, because the menu subscription is set up once: reading
  // `activeId` from the closure would save whichever file was open when the
  // listener was created, which is the wrong file forever after the first tab
  // switch.
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId

  /** Put the Files view in front — an Open that left the tree hidden would look
   *  like it had done nothing (#775: Electronics and Build gate on the store). */
  const revealFiles = useCallback((): void => {
    setActivityView('files')
    setLeftCollapsed('files', false)
    filesRef.current?.expand()
  }, [setActivityView, setLeftCollapsed])

  /**
   * Save the active file — what File ▸ Save, the menu's ⌘S accelerator, the
   * editor's own ⌘S binding and the global ⌘S below all reach. Reads the ref so
   * a listener set up once still saves the file that is active NOW.
   */
  const saveActive = useCallback((): void => {
    if (!activeIdRef.current) return
    void saveFile(activeIdRef.current).catch(
      reporter('save', { notify: "Couldn't save the file." })
    )
  }, [saveFile])

  // Ctrl/Cmd+S anywhere in the window -> save the active file. On the desktop
  // the menu accelerator takes the key before `keydown` fires, and inside
  // Monaco the editor's own binding does, so this is for everywhere else: the
  // web build has no native menu, and with focus in the file tree, the shell or
  // a panel, ⌘S otherwise reaches the browser's "Save page as…" dialog. Plain
  // ⌘S only — ⇧⌘S is Save As, and the browser's default there is harmless.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
      if (e.key !== 's' && e.key !== 'S') return
      e.preventDefault()
      if (e.repeat) return
      saveActive()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [saveActive])

  useEffect(() => {
    const handle = (id: unknown): void => {
      runMenuCommand(id, {
        switchWorkspace: (target) => switchWorkspaceRef.current(target),
        setDensity: (d) => setDensityRef.current(d),
        showShortcuts: () => setShortcutsOpen(true),
        openCommandPalette: () => setPaletteQuery(''),
        openFolder: () => {
          revealFiles()
          void openFolder().catch(reporter('open folder', { notify: "Couldn't open the folder." }))
        },
        // --- File (#915) -------------------------------------------------
        newFile: () => newFile(),
        openFile: () =>
          void openFileDialog().catch(
            reporter('open file', { notify: "Couldn't open that file." })
          ),
        openRecent: (i) => {
          // The list the MENU was built from, so slot i means the folder the
          // user actually read there — not whatever the list says now.
          const folder = recentFoldersRef.current[i]
          if (!folder) return
          revealFiles()
          openFolderPath(folder)
        },
        save: saveActive,
        saveAs: () => {
          if (!activeIdRef.current) return
          void saveFileAs(activeIdRef.current).catch(
            reporter('save as', { notify: "Couldn't save the file." })
          )
        },
        // The toolbar's print button owns the export (#1114) — busy state,
        // status line and all — so the menu only pulls the trigger.
        exportPdf: () => dispatchExportPdf(),
        // Through the tabs' own close, which prompts on a dirty buffer (#915).
        closeTab: () => dispatchCloseTab(),
        // --- Device (#918) -------------------------------------------------
        // Run and Stop reach the TOOLBAR's handlers; Connect and Disconnect
        // reach ConnectionControl's. Reimplementing Run here would drop the
        // auto-connect and the soft reboot #871 turns on.
        connect: () => dispatchDeviceAction('connect'),
        disconnect: () => dispatchDeviceAction('disconnect'),
        useVirtualBoard: () =>
          void switchToVirtualBoard().catch(
            reporter('use the virtual board', { notify: "Couldn't start the virtual board." })
          ),
        run: () => dispatchDeviceAction('run'),
        stop: () => dispatchDeviceAction('stop'),
        // These two have no component state behind them — one API call and one
        // store call — so routing a message to somebody who would do the same
        // would only add a place for it to go missing.
        softReset: () =>
          void window.api.device
            .softReset()
            .catch(reporter('soft reset', { notify: "Couldn't reset the board." })),
        syncNow: () =>
          void syncNowRef
            .current()
            .catch(reporter('sync now', { notify: "Couldn't sync to the board." })),
        showHelp: () => dispatchOpenHelp(''),
        showWhatsNew: openWhatsNew,
        showWelcome,
        chooseRole: () => {
          unfoldRoleChoice()
          showWelcome()
        },
        // --- Tools (#917) ---------------------------------------------------
        // The first two are the status bar's; the rest already answer to an
        // event, which is the one-line case this dispatcher was built for.
        openFlasher: () => dispatchOpenTool('flasher'),
        openAboutFirmware: () => dispatchOpenTool('aboutFirmware'),
        openBoardFinder: () => dispatchOpenTool('boardFinder'),
        // In the OTHER window. The main process opens it and relays.
        openPartsCatalog: () =>
          void window.api.board
            .openTool('partsCatalog')
            .catch(reporter('parts catalog', { notify: "Couldn't open the Parts Catalog." })),
        openSpriteEditor: () =>
          window.dispatchEvent(new CustomEvent(OPEN_SPRITE_EDITOR_EVENT, { detail: {} })),
        openFind: () => dispatchOpenFind(false),
        openSettings: () => window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT))
      })
    }
    const off = window.api.menu.onCommand(handle)
    // Action links (#1392) run menu commands through the same handlers.
    const onLocal = (e: Event): void => handle((e as CustomEvent<unknown>).detail)
    window.addEventListener(MENU_COMMAND_EVENT, onLocal)
    return () => {
      off()
      window.removeEventListener(MENU_COMMAND_EVENT, onLocal)
    }
  }, [
    openFolder,
    openFolderPath,
    openFileDialog,
    newFile,
    saveActive,
    saveFileAs,
    setActivityView,
    setLeftCollapsed,
    revealFiles
  ])

  // The Parts Library + Part Editor live in the Board Viewer window now (it's the
  // only place that uses parts), so the main window no longer hosts them.

  // The Sprite editor overlay — opened by the Display instrument's SPRITES key,
  // or by clicking an inline sprite thumbnail in the code editor (#790), via the
  // window-event seam (the Part Editor pattern). The event carries the `.spr` to
  // load, or null for the parked draft; the state holds a `{ path }` box so
  // re-opening the SAME file remounts the editor onto it.
  const [spriteOpen, setSpriteOpen] = useState<OpenSpriteEditorDetail | null>(null)
  useEffect(() => {
    const handler = (e: Event): void => {
      const detail = (e as CustomEvent<OpenSpriteEditorDetail>).detail
      setSpriteOpen({ path: detail?.path ?? null })
    }
    window.addEventListener(OPEN_SPRITE_EDITOR_EVENT, handler)
    return () => window.removeEventListener(OPEN_SPRITE_EDITOR_EVENT, handler)
  }, [])

  // Everything the palette lists, built when it opens so each source reads the
  // app as it is now: the menu's commands (with why one can't run, from the
  // same facts the menu greys on), the shell's panels, skin, instruments and
  // help, whatever else registered a source (Ask AI, #1408), and the editor's
  // own actions.
  const paletteOpen = paletteQuery !== null
  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    if (!paletteOpen) return []
    const commands = [
      ...menuPaletteCommands({
        isMac: platformIsMac(),
        isWeb: IS_WEB,
        ctx: menuContext,
        deps: {
          runRenderer: (id) => dispatchMenuCommand(id),
          openBoardWindow: () =>
            void window.api.board
              .open()
              .catch(reporter('board view', { notify: "Couldn't open Board View." })),
          checkForUpdates: () =>
            void window.api.updates
              .check()
              .catch(reporter('check for updates', { notify: "Couldn't check for updates." }))
        }
      }),
      ...shellPaletteCommands({
        openView: (id) => dispatchOpenView(id as ActivityView),
        isDesktop: isElectron(),
        theme,
        setTheme,
        instruments: shippedInstruments(),
        showInstrument: (id) => dispatchRevealInstruments([id]),
        openInstrumentCatalog: openCatalog,
        help: HELP_SECTIONS,
        openHelp: (id) => dispatchOpenHelp(id)
      }),
      ...aiPaletteCommands({
        access: aiAccess,
        mac: platformIsMac(),
        fileName: activeFile?.name,
        ask: askAi,
        // Setting AI up happens in its tab; once it's on, the keys live in Settings.
        openSettings: () => (aiAccess === 'on' ? openSettings('chat') : openAiTab()),
        setAiHelp: setAiSetting
      }),
      ...errorPaletteCommands({
        aiOn: aiAccess === 'on',
        showConsole: () => showSheetTab('console'),
        askAiAboutError
      }),
      ...sourcedCommands(),
      ...editorPaletteCommands()
    ]
    // One row per id: a source can't list a menu command a second time.
    const seen = new Set<string>()
    return commands.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
  }, [paletteOpen, menuContext, theme, setTheme, aiAccess, activeFile?.name, openSettings, showSheetTab, openAiTab])

  // Libraries (#1453): one provider shares what is on the board, the
  // catalogue and running installs with the side panel, the catalogue, the
  // console's error card and the editor's missing-import quick fix.
  const shell = (
    <div
      className="shell"
      data-size={viewport}
      data-files-open={compact && !filesCollapsed && !soloWorkspace ? '' : undefined}
      data-menu-open={phone && menuOpen ? '' : undefined}
      data-solo={soloWorkspace ? '' : undefined}
    >
      {/* Previewing a course as a pupil (#1424): a calm row above the toolbar. */}
      <CoursePreviewBanner />
      <GithubCopyWatcher />
      <ProjectUpdateHost />
      {/* The board-library offers (#108, #1003) are a chip in the toolbar, not
          rows above it: as full-width notices they pushed the code down. */}
      <Toolbar
        boardNotices={<BoardLibChip offers={libOffers} openSignal={libChipOpenSignal} />}
      />
      <LessonSeeder />

      <div className="shell__body shell__main">
        <ActivityBar
          active={activityView}
          onOpenSettings={() => openSettings('appearance')}
          onSelect={(view) => {
            // In focus mode, any activity click just restores the Robot layout.
            if (exitFocus()) {
              setActivityView(view)
              return
            }
            // Solo workspaces (Electronics/Build) have no RRP files panel — only a
            // lesson (Learn/Help) opens a sidebar there, driven by the store flag.
            if (soloWorkspace) {
              const lessonView = SOLO_PANEL_VIEWS.has(view)
              if (!lessonView) {
                // Files/Parts/Search/etc.: open beside the workspace, and close
                // again on a second tap. Kept out of the store flag (see soloSide).
                setActivityView(view)
                layout.setCollapsed('files', true)
                setSoloSide((open) => (open === view && view === activityView ? null : view))
              } else if (view === activityView && soloLessonOpen) {
                layout.setCollapsed('files', true) // toggle the open lesson closed
              } else {
                setSoloSide(null)
                setActivityView(view)
                layout.setCollapsed('files', false) // open the lesson
              }
              return
            }
            // Clicking the already-active view toggles the left panel collapse
            // (issue #86): collapse it when open, re-expand it when collapsed.
            if (view === activityView) {
              toggle(filesRef)
              return
            }
            // Switching to a different view selects it and reveals the sidebar
            // if it was collapsed.
            setActivityView(view)
            openPanel(filesRef)
          }}
        />
        {/* Electronics + Build (#…) get a dedicated, NON-RRP layout: a single main
            surface (the Board View / the URDF 3-D pose editor) fills the whole area
            — no code editor, console or instrument dock. A tutorial/help lesson
            carried in from another workspace shows in a left panel beside it;
            otherwise there's no sidebar. Keeping these out of the resizable panel
            group makes the code panels structurally absent (no persisted flag can
            resurface them) and avoids RRP collapse races. */}
        <div className="shell__workarea">
          {/* Code's panel group is ALWAYS mounted (#…) so the console terminal + editor
            keep their state across a workspace switch, instead of remounting blank.
            The solo overlay (below) covers it for Electronics/Build. Sizes are
            recorded per-workspace via onLayout and applied imperatively on switch. */}
          <PanelGroup
            direction="horizontal"
            ref={hGroupRef}
            onLayout={(sizes) => {
              layout.recordSizes('horizontal', sizes)
              // A drag of the side-panel divider sets the one width all side
              // panels share.
              if (sideDragging.current && !compact && sizes[0] > 5) {
                const groupPx = document.querySelector('.shell__panels')?.getBoundingClientRect().width ?? 0
                if (groupPx > 0) {
                  const px = Math.round((sizes[0] / 100) * groupPx)
                  setSidePx(px)
                  writeSidePanelPx(px)
                }
              }
            }}
            className="shell__panels"
          >
            <Panel
              ref={filesRef}
              order={1}
              collapsible
              collapsedSize={0}
              defaultSize={initialSizes.current.h[0]}
              minSize={16}
              onCollapse={() => layout.setCollapsed('files', true)}
              onExpand={() => layout.setCollapsed('files', false)}
            >
              <LeftView view={activityView} helpTarget={helpTarget} />
            </Panel>

            {/* Hide the stitch when Files is collapsed — the panel isn't reopened by
              dragging this divider (any activity-bar button opens it for a purpose),
              so a visible resize thread there would be misleading (#…). */}
            <PanelResizeHandle
              onDragging={(d) => {
                sideDragging.current = d
              }}
              className={`resize-handle resize-handle--vertical resize-handle--files${filesCollapsed ? ' is-collapsed' : ''}`}
            />

            <Panel
              ref={centreRef}
              order={2}
              collapsible
              collapsedSize={0}
              defaultSize={initialSizes.current.h[1]}
              minSize={30}
              onCollapse={() => layout.setCollapsed('centre', true)}
              onExpand={() => layout.setCollapsed('centre', false)}
            >
              <div className="shell__center-col">
                <PanelGroup
                  direction="vertical"
                  ref={vGroupRef}
                  className="shell__vgroup"
                  onLayout={(sizes) => layout.recordSizes('vertical', sizes)}
                >
                  <Panel order={1} minSize={20}>
                    <div className="shell__editor-region">
                      <EditorArea
                        catalog={catalogProps}
                        partsNotice={
                          showPartsNotice
                            ? {
                                missingImports: missImports,
                                missingOnBoard: missBoard,
                                installing: partsInstalling,
                                error: partsInstallError,
                                onInstall: installMissingLibs,
                                onAddImports: addMissingImports
                              }
                            : undefined
                        }
                      />
                    </div>
                    {/* The wide-screen mini board floats over the code (#1403), the
                        same card as the phone's floating board. It lives in the
                        editor's panel so it never reaches over the console. */}
                    {!compact &&
                      dockWorkspace &&
                      !focus &&
                      !lessonWriting &&
                      !catalogTab.focused &&
                      !(boardSheet && !shellCollapsed) && (
                        <FloatingBoard
                          source={boardSource}
                          isPython={boardIsPython}
                          held={pipHeld}
                          onOpenFull={openBoardSheet}
                        />
                      )}
                    {/* Small screens: the same floating board card (#1403), over the
                        editor (not over an open side drawer, #1406). A brand-new user's waits for their first Run (#1361);
                        a running program brings it back even if it was closed (#1362). */}
                    {compact &&
                      dockWorkspace &&
                      !focus &&
                      !lessonWriting &&
                      filesCollapsed &&
                      (!pipHeld || pipPeek) &&
                      sheetTab !== 'board' && (
                        <FloatingBoard
                          compact
                          source={boardSource}
                          isPython={boardIsPython}
                          peek={pipPeek}
                          onOpenFull={() => showSheetTab('board')}
                          onClosed={() => setPeekClosedRun(livePins.run)}
                        />
                      )}
                  </Panel>

                  <PanelResizeHandle className="resize-handle resize-handle--horizontal" />

                  <Panel
                    ref={shellRef}
                    order={2}
                    collapsible
                    collapsedSize={0}
                    defaultSize={initialSizes.current.v[1]}
                    // The sheet (phone and wide alike) minimises to just its bar (a
                    // pixel height, a few percent of the column), so the floor is
                    // low and sheet-snap.ts sets the real stops.
                    minSize={4}
                    onCollapse={() => layout.setCollapsed('shell', true)}
                    onExpand={() => layout.setCollapsed('shell', false)}
                  >
                    {/* Wide screens: the console is a pull-up sheet over the code,
                        like the phone's (WideSheet). Small screens keep the
                        CompactSheet below, which sits on the same panel. */}
                    {compact ? (
                      <ShellPanel
                        board={
                          !compact && dockWorkspace ? (
                            <MiniViewer source={boardSource} isPython={boardIsPython} large />
                          ) : undefined
                        }
                        boardShown={boardSheet}
                        onShowBoard={(shown) => (shown ? openBoardSheet() : setBoardSheet(false))}
                      />
                    ) : (
                      <WideSheet
                        size={() => vGroupRef.current?.getLayout()[1] ?? 0}
                        onSize={setSheetSize}
                      >
                        <ShellPanel
                            board={
                            !compact && dockWorkspace ? (
                              <MiniViewer source={boardSource} isPython={boardIsPython} large />
                            ) : undefined
                          }
                          boardShown={boardSheet}
                          onShowBoard={(shown) => (shown ? openBoardSheet() : setBoardSheet(false))}
                          chips={dockWorkspace ? instrumentChips() : undefined}
                          instruments={
                            dockWorkspace && openInstrumentCount > 0 ? (
                              <InstrumentDockRegion
                                host={instruments}
                                vis={visibility}
                                inUse={inUse}
                                onToggleVisible={toggleVisible}
                                hideMiniBoard
                                row
                              />
                            ) : undefined
                          }
                          onTabPick={raiseSheetIfMin}
                        />
                      </WideSheet>
                    )}
                    {compact && (
                      <CompactSheet
                        tab={
                          pioTab.open && pioTab.shown
                            ? 'pio'
                            : asmTab.open && asmTab.shown
                            ? 'asm'
                            : aiTabShown && !aiHidden(aiAccess)
                            ? 'ai'
                            : timingTabShown && hasTimings
                              ? 'timing'
                              : dockWorkspace || sheetTab === 'lesson'
                              ? sheetTab === 'ai'
                                ? 'console'
                                : sheetTab
                              : 'console'
                        }
                        ai={!aiHidden(aiAccess)}
                        pio={pioTab.open}
                        asm={asmTab.open}
                        timing={hasTimings}
                        lesson={lessonOpen ? <LessonView variant="sheet" /> : undefined}
                        lessonNav={lessonOpen ? <LessonSheetNav /> : undefined}
                        lessonStep={lessonOpen ? <LessonStepLabel /> : undefined}
                        backTip={lessonBackTip}
                        onBackTipDone={doneLessonBackTip}
                        liveWarning={
                          liveWarningVisible(
                            instrumentsLive,
                            deviceStatus.state === 'connected',
                            openInstruments.length
                          ) ? (
                            <span
                              className="csheet__live"
                              title="The instrument live poll enters the REPL and interrupts a running program every ~0.8s"
                            >
                              Live polling is interrupting the board
                              <button type="button" onClick={stopInstrumentsLive}>
                                Stop
                              </button>
                            </span>
                          ) : undefined
                        }
                        onTab={(tab) => {
                          if (tab === 'pio') {
                            hideTimingTab()
                            showPioTab()
                            raiseSheetIfMin()
                            return
                          }
                          if (tab === 'asm') {
                            showAsmTab()
                            raiseSheetIfMin()
                            return
                          }
                          hidePioTab()
                          hideAsmTab()
                          if (tab === 'ai') {
                            hideTimingTab()
                            showAiTab()
                            raiseSheetIfMin()
                            return
                          }
                          if (tab === 'timing') {
                            showTimingTab()
                            raiseSheetIfMin()
                            return
                          }
                          hideAiTab()
                          hideTimingTab()
                          setSheetTab(tab)
                          if (tab === 'board') setFloatBoard({ mode: 'card' }, 'compact')
                          raiseSheetIfMin()
                        }}
                        onGrip={snapSheet}
                        onSize={setSheetSize}
                        board={
                          dockWorkspace ? (
                            <MiniViewer source={boardSource} isPython={boardIsPython} large />
                          ) : null
                        }
                        chips={dockWorkspace ? instrumentChips({ cluster: phone }) : undefined}
                        instruments={
                          dockWorkspace ? (
                            <>
                              {phone && instrumentChips({ pane: true })}
                              <InstrumentDockRegion
                                host={instruments}
                                vis={visibility}
                                inUse={inUse}
                                onToggleVisible={toggleVisible}
                                hideMiniBoard
                                row
                              />
                            </>
                          ) : null
                        }
                      />
                    )}
                  </Panel>
                </PanelGroup>
                {/* Reopen rail (#592): when the console is collapsed to nothing, a
                  slim clickable bar is its own reopen affordance (the global
                  toolbar toggle is gone). */}
                {shellCollapsed && !focus && (
                  <button
                    type="button"
                    className="shell__reopen shell__reopen--bottom"
                    onClick={() => openPanel(shellRef)}
                    title="Show the console"
                  >
                    {/* Collapsed → UP chevron (the console expands upward). */}
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 16 16"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path
                        d="M4 10l4-4 4 4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>Console</span>
                  </button>
                )}
              </div>
            </Panel>

            {/* (The Board View is NOT a panel here anymore — Electronics renders it in
              the solo overlay below, so the group stays a stable Code layout.) */}

          </PanelGroup>
          {/* Electronics + Build overlay the Code panel group (which stays mounted
            underneath). A lesson — opened here, deep-linked, or carried in by a
            tutorial that asked for this workspace — shows in a left panel. */}
          {/* Small screens: the Files drawer floats over the editor; tapping the
              dimmed editor closes it. */}
          {compact && !soloWorkspace && (!filesCollapsed || (phone && menuOpen)) && (
            <button
              type="button"
              className="shell__scrim"
              onClick={() => {
                filesRef.current?.collapse()
                setMenuOpen(false)
              }}
              aria-label="Close the side panel"
            />
          )}
          {soloWorkspace && (
            <div className="shell__solo shell__solo--overlay">
              {/* Small screens: the side panel is a drawer over the workspace.
                  Its scrim lives in here, inside the overlay's stacking context,
                  so the drawer can sit above it. */}
              {compact && (soloPanelOpen || (phone && menuOpen)) && (
                <button
                  type="button"
                  className="shell__scrim"
                  onClick={() => {
                    setSoloSide(null)
                    if (soloLessonOpen) layout.setCollapsed('files', true)
                    setMenuOpen(false)
                  }}
                  aria-label="Close the side panel"
                />
              )}
              {soloPanelOpen && (
                <aside
                  className="shell__solo-lesson"
                  aria-label="Side panel"
                  style={
                    compact
                      ? undefined
                      : ({ width: `${sideWidthPx(lastGroupPx.current || window.innerWidth)}px` } as React.CSSProperties)
                  }
                >
                  <LeftView view={activityView} helpTarget={helpTarget} />
                  {!compact && (
                    <SoloPanelResizer
                      onResize={(px) => {
                        setSidePx(px)
                        writeSidePanelPx(px)
                      }}
                    />
                  )}
                </aside>
              )}
              {robotMain ? (
                <div className="shell__robot-main">
                  <Suspense fallback={<div className="shell__robot3d-loading">Loading 3D…</div>}>
                    <RobotDockPanel full />
                  </Suspense>
                </div>
              ) : (
                <div className="shell__solo-board">
                  <Suspense
                    fallback={
                      <div className="board-pane__loading" role="status">
                        Loading Board View…
                      </div>
                    }
                  >
                    <BoardPane key={projectRevision} />
                  </Suspense>
                </div>
              )}
            </div>
          )}
          {learnFull && <LearnPage onClose={closeLearn} />}
          {builderFull && <CourseBuilderPage onClose={closeLearn} />}
        </div>

      </div>

      {/* Which board to run on, when there is none (#1397). */}
      <BoardDialogHost />
      <StatusBar
        instrumentsLive={instrumentsLive}
        instrumentCount={openInstruments.length}
        onStopLive={stopInstrumentsLive}
        build={robotMain}
      />

      {/* App-root float layer: undocked scope/meter windows float over the WHOLE
          window (above the panels, below modals). Click-through layer. */}
      <InstrumentFloatLayer
        host={instruments}
        vis={visibility}
        visible={instrumentsVisible}
        onToggleVisible={toggleVisible}
      />

      {settingsOpen && (
        <SettingsDialog
          initialTab={settingsTab}
          theme={theme}
          setTheme={setTheme}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {spriteOpen && (
        <Suspense fallback={null}>
          <SpriteEditor openPath={spriteOpen.path} onClose={() => setSpriteOpen(null)} />
        </Suspense>
      )}

      {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
      {paletteQuery !== null && (
        <CommandPalette
          commands={paletteCommands}
          initialQuery={paletteQuery}
          shortcutHint={`${paletteKeys(platformIsMac())} or F1`}
          onClose={() => setPaletteQuery(null)}
        />
      )}
      {/* Tools ▸ Board Finder (#917) — the standalone door; the other is inside
          the flash dialog, and both end a pick in the same place. */}
      {finderOpen && <BoardFinder onClose={() => setFinderOpen(false)} />}
      {/* Find & Replace floats in the page on the web (desktop: its own window). */}
      {IS_WEB && <FindPanel />}
    </div>
  )
  return <LibrariesProvider requiredModules={requiredModules}>{shell}</LibrariesProvider>
}
