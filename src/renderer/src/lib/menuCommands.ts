import {
  DENSITY_IDS,
  densityMenuCommand,
  isRendererMenuCommand,
  RECENT_FOLDER_SLOTS,
  recentFolderMenuCommand,
  workspaceMenuCommand,
  type DensityId,
  type RendererMenuCommand
} from '../../../shared/menu-commands'
import { WORKSPACE_IDS, type WorkspaceId } from '../../../shared/workspaces'

/**
 * THE RENDERER HALF OF THE MENU COMMAND CHANNEL (#914).
 *
 * One table: command id → what it does. AppShell subscribes once, and a new
 * menu item is an id in `RENDERER_MENU_COMMANDS` plus a line here — not a
 * channel, a relay, a subscription, a web stub and another argument on
 * `buildAppMenu`.
 *
 * The table is a `Record<RendererMenuCommand, …>`, so an id with no handler is a
 * COMPILE error, and `test/menuCommands.test.ts` checks the reverse at runtime:
 * every id has a handler, every handler an id. A menu item that silently does
 * nothing is the failure this whole seam exists to prevent.
 *
 * Handlers take no arguments and reach the app through {@link MenuCommandDeps},
 * so this module is pure and testable in a node environment — no React, no
 * `window`. A command that maps to one of the window events live components
 * already listen for (`snakie:open-find`, `snakie:open-help`,
 * `snakie:open-settings`, `snakie:open-part-editor`, `snakie:open-sprite-editor`)
 * is one line: `() => window.dispatchEvent(new CustomEvent(HELP_EVENT))`, with
 * no new listener anywhere.
 */

export interface MenuCommandDeps {
  /**
   * Show a workspace (#916).
   *
   * MUST be the layout store's `switchWorkspace` — the same call the in-app
   * switcher makes. Electronics and Build are SOLO workspaces whose sidebar is
   * gated on the store's `filesCollapsed` flag (#775), so a switch that rebuilt
   * the layout instead would land the user in a workspace whose sidebar will not
   * open — and would remount Monaco, which the store goes out of its way to
   * avoid by keeping the editor mounted behind a zero-width panel.
   */
  switchWorkspace: (id: WorkspaceId) => void
  /** Raise the folder picker and open what it returns (#882). The picker belongs
   *  to the renderer — `fs.openFolderDialog` is what turns a chosen directory
   *  into the workspace's `currentFolder` — so the menu only pulls the trigger. */
  openFolder: () => void
  /** Open the command palette (#1460): every command, searchable. */
  openCommandPalette: () => void
  /** Show the keyboard-shortcut cheatsheet (#920). The sheet is generated from
   *  the menu template, so this only has to raise it. */
  showShortcuts: () => void

  // --- File (#915) ---------------------------------------------------------

  /** A new untitled buffer — the store's `newFile`, which is what the toolbar's
   *  + does. NOT the Files panel's "new file here", which needs a folder. */
  newFile: () => void
  /** Raise the file picker and open what it returns. */
  openFile: () => void
  /** Open the folder in recent slot `i`. Out-of-range slots do nothing: the
   *  menu only shows the slots it has folders for, but the id survives a state
   *  update that shortened the list. */
  openRecent: (index: number) => void
  /** Save the active file. Greyed out with none, so this is not reached then. */
  save: () => void
  /** Save the active file somewhere new, and follow it there. */
  saveAs: () => void
  /**
   * Close the active TAB — not the window.
   *
   * MUST go through the tabs' own close, which prompts when the buffer is
   * dirty. A menu item that discarded unsaved work while the × beside it asks
   * first is the kind of inconsistency nobody reports and everybody gets bitten
   * by once.
   */
  closeTab: () => void

  // --- Device (#918) -------------------------------------------------------

  /** Connect to the selected port — `ConnectionControl`'s own connect. */
  connect: () => void
  /** Disconnect, freeing the serial port (#845 — this is how the flasher gets
   *  at the board, and the documented escape from an install that looks stuck). */
  disconnect: () => void
  /** Switch to the virtual board (#1400), leaving a real board if need be. */
  useVirtualBoard: () => void
  /**
   * Run the active file.
   *
   * MUST be the toolbar's own Run. It auto-connects, prefers a real board over
   * the simulator, says so when the board it was using has vanished, and does a
   * soft reboot so `boot.py` runs again (#871). A second Run that skipped any of
   * that would be a different Run wearing the same word.
   */
  run: () => void
  /** Interrupt the running program, or soft-reset when nothing is running —
   *  the toolbar's Stop, which decides between the two. */
  stop: () => void
  /** Soft reset the board. One API call, so the menu makes it. */
  softReset: () => void
  /** Push the tagged files to the board now. */
  syncNow: () => void

  /** Open the Help panel (#918). */
  showHelp: () => void
  /** Open the What's new list (the release notes). */
  showWhatsNew: () => void
  /** Bring back the Welcome tab (#1391). */
  showWelcome: () => void
  /** Open Welcome at the role question (#1393): student, maker or teacher. */
  chooseRole: () => void
  /** Export the whole project as a PDF (#1114). Reaches the TOOLBAR's print
   *  button, which owns the busy state and the error surface — a second
   *  implementation here would drift from the one the button runs. */
  exportPdf: () => void

  // --- Tools (#917) --------------------------------------------------------

  /** The firmware flasher, which lives in the status bar. */
  openFlasher: () => void
  openAboutFirmware: () => void
  /** The board gallery, on its own rather than inside the flash dialog. */
  openBoardFinder: () => void
  /** The Parts Catalog — in the BOARD VIEWER window, so this opens that window
   *  first and then asks it. */
  openPartsCatalog: () => void
  /** The Sprite editor, via the event it already answers to. */
  openSpriteEditor: () => void
  /** Find & Replace, via the event the editor already answers to. */
  openFind: () => void
  /** The settings dialog, via the event it already answers to. */
  openSettings: () => void

  // --- View (#1381) --------------------------------------------------------

  /** Switch the chrome density — the settings store's `setDensity`, the same
   *  call the Settings segmented control makes, so the choice is remembered. */
  setDensity: (density: DensityId) => void
}

/** Every renderer menu command and what it does. */
export function menuCommandHandlers(
  deps: MenuCommandDeps
): Record<RendererMenuCommand, () => void> {
  const handlers = {
    'file.new': () => deps.newFile(),
    'file.openFile': () => deps.openFile(),
    'file.openFolder': () => deps.openFolder(),
    // The top bar's project switcher owns both, and listens for these.
    'file.newProject': () => void window.dispatchEvent(new CustomEvent('snakie:new-project')),
    'file.closeProject': () => void window.dispatchEvent(new CustomEvent('snakie:close-project')),
    'file.save': () => deps.save(),
    'file.saveAs': () => deps.saveAs(),
    'file.exportPdf': () => deps.exportPdf(),
    'file.closeTab': () => deps.closeTab(),
    'device.connect': () => deps.connect(),
    'device.disconnect': () => deps.disconnect(),
    'device.useVirtual': () => deps.useVirtualBoard(),
    'device.run': () => deps.run(),
    'device.stop': () => deps.stop(),
    'device.softReset': () => deps.softReset(),
    'device.syncNow': () => deps.syncNow(),
    'tools.flasher': () => deps.openFlasher(),
    'tools.aboutFirmware': () => deps.openAboutFirmware(),
    'tools.boardFinder': () => deps.openBoardFinder(),
    'tools.partsCatalog': () => deps.openPartsCatalog(),
    'tools.spriteEditor': () => deps.openSpriteEditor(),
    'tools.find': () => deps.openFind(),
    'tools.settings': () => deps.openSettings(),
    'help.snakieHelp': () => deps.showHelp(),
    'help.whatsNew': () => deps.showWhatsNew(),
    'help.welcome': () => deps.showWelcome(),
    'help.chooseRole': () => deps.chooseRole(),
    'help.shortcuts': () => deps.showShortcuts(),
    'view.commandPalette': () => deps.openCommandPalette()
  } as Record<RendererMenuCommand, () => void>
  // Derived from the slot list, like the workspaces below: the submenu's ids are
  // fixed and its labels come from the renderer's state, so a ninth slot is one
  // number in `RECENT_FOLDER_SLOTS`.
  for (const i of RECENT_FOLDER_SLOTS) {
    handlers[recentFolderMenuCommand(i)] = () => deps.openRecent(i)
  }
  // Derived from WORKSPACE_IDS, like the menu itself: a fourth workspace gets
  // its menu item AND its handler with no edit here.
  for (const id of WORKSPACE_IDS) {
    handlers[workspaceMenuCommand(id)] = () => deps.switchWorkspace(id)
  }
  for (const id of DENSITY_IDS) {
    handlers[densityMenuCommand(id)] = () => deps.setDensity(id)
  }
  return handlers
}

/**
 * Run the command `id` names. Returns whether anything ran.
 *
 * The id crosses a process boundary, so it is validated rather than trusted: a
 * command from a newer main process (or a stale window) is dropped, the same way
 * `coerceWorkspaceId` drops a workspace this build doesn't have.
 */
export function runMenuCommand(id: unknown, deps: MenuCommandDeps): boolean {
  if (!isRendererMenuCommand(id)) return false
  menuCommandHandlers(deps)[id]()
  return true
}
