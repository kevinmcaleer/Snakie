import type { MenuItemConstructorOptions } from 'electron'
import {
  DENSITY_IDS,
  densityMenuCommand,
  EMPTY_MENU_STATE,
  RECENT_FOLDER_SLOTS,
  recentFolderMenuCommand,
  workspaceMenuCommand,
  type DensityId,
  type MenuCommand,
  type MenuState
} from './menu-commands'
import { WORKSPACE_IDS, WORKSPACE_INFO } from './workspaces'

/**
 * The application menu as PLAIN DATA (#914).
 *
 * Split out of `menu.ts` so the shape of the menu — which items exist, what
 * each one fires, which are ticked or greyed — is a pure function of the app
 * name, the platform and the renderer's {@link MenuState}. `menu.ts` keeps the
 * two lines that need Electron (`app.name` and `Menu.buildFromTemplate`), and
 * the decisions are testable directly, without a running app.
 *
 * It lives in `src/shared/` rather than `src/main/` (where #914 first put it)
 * because the RENDERER reads it too now: the shortcut cheatsheet (#920) is
 * generated from these `accelerator` strings, so the sheet and the menu cannot
 * drift apart. Nothing here needs a running Electron — the one Electron import
 * is a type.
 *
 * Every item that DOES something goes through `onCommand(id)`: one callback for
 * the whole menu, rather than a positional argument per item (which is how
 * `buildAppMenu(onCheckForUpdates, onOpenBoard, onOpenFolder)` was heading).
 * `menu.ts` routes each id to the main process or to the main window.
 */

export interface MenuTemplateOptions {
  /** `app.name` — the macOS app menu's title. */
  appName: string
  /** macOS puts About / Check for Updates in the app menu, and keeps Close
   *  rather than Quit at the bottom of File. */
  isMac: boolean
  /** What the renderer last said about itself (ticks + greyed-out items).
   *  Defaults to "nothing to say", so the menu built at startup is complete. */
  state?: MenuState
  /** Fires when any command item is clicked. */
  onCommand: (id: MenuCommand) => void
}

/** A menu item that fires `id`, wearing whatever the renderer said about it. */
function commandItem(
  id: MenuCommand,
  label: string,
  o: MenuTemplateOptions,
  extra: Omit<MenuItemConstructorOptions, 'label' | 'click' | 'enabled' | 'checked'> = {}
): MenuItemConstructorOptions {
  const state = o.state ?? EMPTY_MENU_STATE
  // Electron only reads `checked` on a checkbox or radio item, so a plain item
  // doesn't carry one — a tick nothing can show is a claim about the menu that
  // isn't true.
  const ticks = extra.type === 'radio' || extra.type === 'checkbox'
  return {
    label,
    // Absent from the map = normal. Only an explicit `false` greys an item out,
    // so an item nobody has published state for is usable rather than dead.
    enabled: state.enabled[id] !== false,
    ...(ticks ? { checked: state.checked[id] === true } : {}),
    click: () => o.onCommand(id),
    ...extra
  }
}

/**
 * View ▸ Workspace (#916) — built from `WORKSPACE_IDS`, labelled from
 * `WORKSPACE_INFO`, so a fourth workspace appears here on its own and the menu
 * can never disagree with the in-app switcher about what the three are called.
 *
 * `type: 'radio'` with the active one ticked from {@link MenuState}: the switch
 * can happen in either place, and the tick follows.
 *
 * Cmd/Ctrl 1-2-3-4 (#920 asks for exactly these). Monaco binds Cmd+S, Cmd+F,
 * Cmd+H and Cmd+Shift+1 — but nothing that is a plain modifier plus a digit —
 * so the accelerators are free. Numbering stops at 9 because there is no Cmd+10.
 *
 * The number is the POSITION, not a per-workspace constant, so adding Blocks at
 * the front of the switcher (#1009) shifted Code from ⌘1 to ⌘2. Deliberate: a
 * View menu whose first item isn't ⌘1 is its own small bug, and pinning the
 * digits to ids instead would mean the menu and the switcher disagreed about
 * their own order the first time either one changed.
 */
export function workspaceSubmenu(o: MenuTemplateOptions): MenuItemConstructorOptions[] {
  return WORKSPACE_IDS.map((id, i) =>
    commandItem(workspaceMenuCommand(id), WORKSPACE_INFO[id].label, o, {
      type: 'radio',
      ...(i < 9 ? { accelerator: `CmdOrCtrl+${i + 1}` } : {})
    })
  )
}

const DENSITY_LABELS: Record<DensityId, string> = {
  comfortable: 'Comfortable',
  compact: 'Compact'
}

/**
 * View ▸ Density (#1381): comfortable or compact chrome, a radio pair ticked
 * from {@link MenuState} so a switch in Settings moves the tick too. No
 * accelerators: it is a once-in-a-while choice, not a keyboard habit.
 */
export function densitySubmenu(o: MenuTemplateOptions): MenuItemConstructorOptions[] {
  return DENSITY_IDS.map((id) =>
    commandItem(densityMenuCommand(id), DENSITY_LABELS[id], o, { type: 'radio' })
  )
}

/**
 * Application menu (issue #89).
 *
 * Snakie previously relied on Electron's default menu (and `autoHideMenuBar`).
 * To add a "Check for Updates…" command we build an explicit menu from the
 * standard roles so the normal Edit / View / Window behaviour is preserved —
 * we only insert our own items. "Check for Updates…" goes:
 *
 *   - macOS  → in the app menu (first menu, named after the app), just after
 *              "About Snakie", matching the platform convention;
 *   - Win/Linux → in a Help menu (created here, since the default template has
 *              none) alongside the About item.
 *
 * File ▸ Open Folder… (#882), View ▸ Board View and View ▸ Workspace (#916) sit
 * where their platform conventions put them, and carry the accelerators that
 * make them reachable without hunting for a button.
 */
export function appMenuTemplate(o: MenuTemplateOptions): MenuItemConstructorOptions[] {
  const isMac = o.isMac

  // The same user-initiated GitHub update check the clickable status-bar version
  // triggers over IPC (see `updater.ts`): in packaged builds it checks GitHub
  // Releases and prompts to download; unpackaged it shows a friendly note.
  const checkForUpdatesItem = commandItem('app.checkForUpdates', 'Check for Updates…', o)

  // Opener for the Board View window (#185). The open windows themselves are
  // listed automatically by the `role: 'windowMenu'` Window menu (now that the
  // window has native chrome); this item just opens/focuses it from the keyboard.
  const boardViewItem = commandItem('view.boardWindow', 'Board View', o, {
    accelerator: 'CmdOrCtrl+Shift+B'
  })

  // Open Folder (#882). The main toolbar's folder icon was a duplicate of the
  // Local Files panel's own, so it went — but that button was ALSO the only
  // Open Folder reachable when the Files panel is collapsed, or in Electronics /
  // Build where there is no files panel at all. The action lives here now, with
  // the accelerator every editor uses for it, so removing the icon removed a
  // duplicate rather than the ability.
  const openFolderItem = commandItem('file.openFolder', 'Open Folder…', o, {
    // ⇧⌘O, not ⌘O, since #915. Open FILE took the plain accelerator, because
    // that is what it means in every editor people arrive from, and a folder is
    // the rarer of the two once a project is open.
    accelerator: 'CmdOrCtrl+Shift+O'
  })

  /**
   * File ▸ Open Recent (#915).
   *
   * Built from the renderer's list, so the labels are folders and the ids are
   * slots. An empty list still shows the submenu, greyed and saying so, rather
   * than vanishing — a menu whose items come and go is one people stop scanning.
   */
  const recents = (o.state ?? EMPTY_MENU_STATE).recentFolders
  const openRecentItem: MenuItemConstructorOptions = {
    label: 'Open Recent',
    enabled: recents.length > 0,
    submenu:
      recents.length === 0
        ? [{ label: 'No recent folders', enabled: false }]
        : recents
            .slice(0, RECENT_FOLDER_SLOTS.length)
            .map((folder, i) =>
              commandItem(recentFolderMenuCommand(RECENT_FOLDER_SLOTS[i]), folder, o)
            )
  }

  // Help ▸ Keyboard Shortcuts (#920) — the popup that lists every binding,
  // generated from THIS template (see `shared/shortcuts.ts`). It sits in Help on
  // every platform so it is findable by someone who doesn't know the shortcut
  // for finding shortcuts, and being a menu accelerator makes it self-listing:
  // the sheet shows its own key without anyone typing it anywhere.
  //
  // NOT ⌘H, which #920 originally asked for: on macOS that is Hide Application,
  // a system binding, and stealing it would annoy people far more often than the
  // sheet helps. NOT ⌘/ either, the usual editor choice — Monaco already binds
  // `CmdOrCtrl+Slash` to `editor.action.commentLine` (Toggle Line Comment) and,
  // while the suggest widget is open, to `toggleExplainMode`. A menu accelerator
  // is handled natively BEFORE the web contents sees it, so taking ⌘/ would have
  // silently killed commenting in a code editor — which is this issue's own
  // failure mode from the other direction. ⌘⇧/ (i.e. ⌘? on a US layout) is what
  // Slack, GitHub and Gmail use for this, and Monaco binds no Shift+Slash at all.
  const shortcutsItem = commandItem('help.shortcuts', 'Keyboard Shortcuts', o, {
    accelerator: 'CmdOrCtrl+Shift+/'
  })

  return [
    // macOS app menu (omitted on Windows/Linux). About → Check for Updates → …
    ...(isMac
      ? ([
          {
            label: o.appName,
            submenu: [
              { role: 'about' },
              checkForUpdatesItem,
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' }
            ]
          }
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: 'File',
      submenu: [
        // New means an UNTITLED BUFFER, which is what ⌘N means in an editor —
        // not the Files panel's "new file in this folder", which needs a folder
        // and a name first. The label says "File" so the two read as different
        // things rather than as one item in two places.
        commandItem('file.new', 'New File', o, { accelerator: 'CmdOrCtrl+N' }),
        { type: 'separator' },
        commandItem('file.openFile', 'Open File…', o, { accelerator: 'CmdOrCtrl+O' }),
        { type: 'separator' },
        // A PROJECT is the folder that holds the code, robot.yml (wiring + model
        // link) and the print files. The top bar's project switcher does the
        // same four things; these are its keyboard and menu-bar way in.
        commandItem('file.newProject', 'New Project…', o, { accelerator: 'CmdOrCtrl+Shift+N' }),
        openFolderItem,
        openRecentItem,
        commandItem('file.closeProject', 'Close Project', o),
        { type: 'separator' },
        commandItem('file.save', 'Save', o, { accelerator: 'CmdOrCtrl+S' }),
        commandItem('file.saveAs', 'Save As…', o, { accelerator: 'CmdOrCtrl+Shift+S' }),
        { type: 'separator' },
        // The whole PROJECT as a document — cover, blocks, listing, wiring
        // (#1105). ⌘P rather than a Print item, because there is nothing to
        // send to a printer directly: it writes a file the user then prints.
        commandItem('file.exportPdf', 'Export to PDF…', o, { accelerator: 'CmdOrCtrl+P' }),
        { type: 'separator' },
        // Distinct from closing the WINDOW, which is macOS's ⇧⌘W role below.
        // It goes through the tabs' own dirty prompt rather than around it.
        commandItem('file.closeTab', 'Close Tab', o, { accelerator: 'CmdOrCtrl+W' }),
        { type: 'separator' },
        // macOS keeps Close Window here rather than Quit. It is LABELLED and
        // re-bound, both deliberately: the role's own key is ⌘W, which Close Tab
        // now takes, and the role's own label ("Close Window") is invisible to
        // the cheatsheet, which lists items by label. Naming it costs the
        // platform's localised string and buys two adjacent items that cannot be
        // confused for each other.
        isMac
          ? { role: 'close', label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W' }
          : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac
          ? ([
              { role: 'pasteAndMatchStyle' },
              { role: 'delete' },
              { role: 'selectAll' }
            ] as MenuItemConstructorOptions[])
          : ([
              { role: 'delete' },
              { type: 'separator' },
              { role: 'selectAll' }
            ] as MenuItemConstructorOptions[]))
      ]
    },
    {
      label: 'View',
      submenu: [
        // `role: 'reload'` IS ⌘R, and #918 wants that key for Run — which in an
        // editor for running MicroPython is worth far more than reloading the
        // renderer. Reloading is not lost: `forceReload` is ⇧⌘R, does the
        // stronger version of the same thing, and is the one that helps when a
        // renderer is actually stuck. So the plain one stands down rather than
        // being given a third accelerator nobody would guess.
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        // The command palette (#1460): every command in this menu and more,
        // searchable. ⇧⌘P because that is what VS Code taught everyone, and a
        // menu accelerator reaches it before Monaco (whose F1 palette Snakie's
        // replaces, so there is one palette rather than two).
        commandItem('view.commandPalette', 'Command Palette…', o, {
          accelerator: 'CmdOrCtrl+Shift+P'
        }),
        { type: 'separator' },
        { label: 'Workspace', submenu: workspaceSubmenu(o) },
        { label: 'Density', submenu: densitySubmenu(o) },
        boardViewItem,
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Device',
      submenu: [
        // Exactly one of these is ever enabled (see `menuStateFrom`), so the
        // pair reads as a state rather than as two buttons.
        commandItem('device.connect', 'Connect', o),
        commandItem('device.disconnect', 'Disconnect', o),
        // A named choice, not a fallback (#1400): a class with no kit picks it
        // here, and it leaves a real board if one is connected.
        commandItem('device.useVirtual', 'Use the Virtual Board', o),
        { type: 'separator' },
        // ⌘R, freed above. Run stays enabled with no board connected because it
        // AUTO-CONNECTS — that is what makes it work for someone who has just
        // opened the app — so what it needs is a file, not a board.
        commandItem('device.run', 'Run', o, { accelerator: 'CmdOrCtrl+R' }),
        // ⌘. is the platform's own "stop what you are doing", and the nearest
        // thing to the Ctrl-C this sends. Monaco binds none of ⌘R, ⌘. or ⌘Enter,
        // so neither of these is taken out of the editor's hands.
        commandItem('device.stop', 'Stop', o, { accelerator: 'CmdOrCtrl+.' }),
        commandItem('device.softReset', 'Soft Reset', o),
        { type: 'separator' },
        commandItem('device.syncNow', 'Sync Now', o)
      ]
    },
    {
      label: 'Tools',
      submenu: [
        commandItem('tools.flasher', 'Firmware Flasher…', o),
        // What the board is running and how it differs from standard (#1591).
        commandItem('tools.aboutFirmware', 'About This Firmware…', o),
        // Its own item since #917, not only a button inside the flash dialog.
        // #934 gave it pinouts, photographs and models, so it answers "which
        // board is this?" — and making people open a firmware flasher to ask was
        // the wrong shape. Inside the flasher it stays exactly as it was (#896).
        commandItem('tools.boardFinder', 'Board Finder…', o),
        { type: 'separator' },
        // Lives in the Board Viewer window, so this opens that window first.
        commandItem('tools.partsCatalog', 'Parts Catalog…', o),
        commandItem('tools.spriteEditor', 'Sprite Editor…', o),
        { type: 'separator' },
        commandItem('tools.find', 'Find & Replace…', o, { accelerator: 'CmdOrCtrl+F' }),
        commandItem('tools.settings', 'Settings…', o, { accelerator: 'CmdOrCtrl+,' })
      ]
    },
    // The Window menu uses the standard `windowMenu` role so the OS manages it —
    // on macOS that AUTO-LISTS every open window (the main editor, the Board View
    // and Find & Replace), which is what #185 wanted; this works now that those
    // windows have native chrome (frameless windows were skipped by the OS list).
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        // On macOS "Check for Updates…" lives in the app menu, so the Help menu
        // only needs the About item on Windows/Linux (macOS already has About in
        // its app menu). Keep a Help menu everywhere for a consistent home.
        ...(isMac
          ? []
          : ([
              { role: 'about' },
              checkForUpdatesItem,
              { type: 'separator' }
            ] as MenuItemConstructorOptions[])),
        // Snakie has a whole help system — the Help panel, the "Why?" article
        // behind every refactoring — reachable until now only from inside the
        // panels that use it. On macOS the Help menu held nothing of Snakie's at
        // all (#918).
        // The Welcome tab (#1391): the first-run page, one click to bring back.
        commandItem('help.welcome', 'Welcome', o),
        commandItem('help.chooseRole', 'Choose who Snakie is set up for…', o),
        commandItem('help.snakieHelp', 'Snakie Help', o),
        // The release notes, newest first (modelled on BetterCAD's). After an
        // update a card names the new features once; this opens the list again.
        commandItem('help.whatsNew', "What's New", o),
        shortcutsItem
      ]
    }
  ]
}
