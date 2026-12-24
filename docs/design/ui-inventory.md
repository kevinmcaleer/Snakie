# UI inventory (design system pass 1)

Issue #1273, epic #1377 (Flat). This is a map of the screens and a tally of
the patterns they are built from. Together they set the build order for the
canonical components in pass 2 (#1274) and the migration in pass 3 (#1275).
The pattern counts come from `npm run design:audit` (section 6). The screens
are the ones `npm run design:rendered` visits.

## Screen map

| Area | Screen / surface | Main stylesheets | Audited by `design:rendered` |
|---|---|---|---|
| Shell | Toolbar (project chip, file actions, Run / Reset, workspace switcher) | `Toolbar.css`, `WorkspaceSwitcher.css`, `ProjectSwitcher.css`, `flat.css` | every screen |
| | Activity rail | `index.css` (`.activitybar`), `flat.css` | every screen |
| | Status bar | `StatusBar.css`, `CoffeeLink.css` | every screen |
| Code | Files (local + device trees) | `LocalFileTree.css`, `DeviceFileTree.css` | `code` |
| | Editor card (tabs, Monaco, Find) | `EditorTabs.css`, `FindReplace.css`, Monaco theme in `store/editorThemes.ts` | `code` |
| | Console / Problems | `ShellPanel.css`, `Terminal.tsx` (xterm theme) | `code`, `problems` |
| | Mini board / 3D viewer | `BoardMeter.css`, `MiniViewer` | `code` |
| | Instrument dock + instruments (25) | `InstrumentHost.css`, `InstrumentWindow.css`, `*Instrument.css`, `Multimeter.css`, `Oscilloscope.css` | `code`, `add-instrument` |
| | First-run simulated-device notice | `SimulatedDeviceNotice` | `code` |
| Blocks | Blocks canvas + Python beside | `BlocksCanvas.css`, `BlocksSplit.css`, `lib/blocks/theme.ts` | `blocks` |
| Electronics | Board View (breadboard / schematic), browser card, connections, ERC | `BoardGraph.css`, `WiringCanvas.css`, `ErcPanel.css` | `electronics` |
| | Parts library | `PartsPanel.css`, `PartCatalog.css` | `electronics` |
| | Part editor | `PartEditor.css`, `PartCanvas.css` | not yet |
| Build | Robot view, dock, properties, pose timeline | `RobotView.css`, `RobotDockPanel.css`, `RobotBuildPanel.css`, `RobotPropertiesDialog.css` | `build` |
| Left views | Packages | `PackagesPanel.css` | `packages` |
| | Inspect (outline / variables) | `index.css` | `inspect` |
| | Report bug | `BugReportPanel.css` | `report-bug` |
| | Learn | `BuildChecklist.css`, learn views | `learn` |
| | Help | `HelpPanel.css` | `help` |
| | Source control | `SourcePanel.css`, `GithubProject.css` (web and desktop); `GitPanel.css`, `.git` rules in `index.css` (desktop only) | not yet |
| | Plugins *(desktop only)* | `PluginsPanel.css` | not in web build |
| | Chat | `ChatPanel.css`, `ChatSettings.css` | not yet |
| Floating | Settings dialog (Appearance, Editor, Chat) | settings sheet | `settings`, `settings-editor` |
| | Virtual board pop-up and settings | `VirtualBadge.css`, `VirtualBoardSettings.css` | `virtual-board` |
| | Flash firmware | `FirmwareFlasher.css`, `BoardFinder.css` | `flash-firmware` |
| | Project menu | `ProjectSwitcher.css` | `project` |
| | Add-instrument palette | `InstrumentHost.css` | `add-instrument` |
| | Notices / banners | `Notice.css`, `DriverInstallBanner.css` | partly (`code`) |
| | What's new, Data view, Sprite editor, Export progress, Device queue | own sheets | not yet |

These are still **not covered** by the rendered audit: the Part editor, Source
control, Plugins, Chat, Data view, Sprite editor, the pop-out windows, most
instruments in their open state, phone width, and hover, focus and pressed
states. Each is a one-line addition to `SCREENS` in
`scripts/design/contrast-probe.js`.

## Pattern tally

These are distinct class names that match each pattern, and how many
components (BEM blocks) define their own version. 3,532 class names in all.

| Pattern | Classes | Components | Canonical component (pass 2) |
|---|---:|---:|---|
| Panel / section header | 180 | 78 | `PanelHeader` |
| List / tree row | 118 | 67 | `Row` (tree, list, table) |
| Button | 78 | 57 | `Button` (primary green, secondary, ghost, danger, icon) |
| Badge / chip / pill / tag | 77 | 30 | `Chip` / `Badge` / `StatusPill` |
| Input / select / search | 70 | 43 | `Field`, `Select`, `Search` |
| Dialog / modal / sheet | 62 | 26 | `Dialog` |
| Empty state | 54 | 42 | `EmptyState` |
| Card | 46 | 11 | `Card` |
| Tooltip / popover / menu | 32 | 14 | `Popover`, `Menu` |
| Tabs | 30 | 17 | `Tabs` |
| Notice / banner / toast | 23 | 8 | `Notice` |
| Segmented control | 19 | 9 | `Segmented` (selected = `--sel` chip) |

## Build order for pass 2

The order weighs reach (how many components each pattern would replace)
against risk (how often the pattern shows up in the rendered failures):

1. **Button.** 57 bespoke variants, and it carries the colour rule: green =
   pressable, red = stop. One primary per view.
2. **Segmented control and Tabs.** These carry the `--sel` chip. The 4.47
   `--txt3` failures (mini viewer, Board View tabs, connections header) all
   live here.
3. **Panel header.** Present in 78 components, and still the main source of
   spaced mono capitals.
4. **Dialog.** The Flash firmware and Simulated memory parity gaps.
5. **Chip / badge / status pill.** Amber is often used as selection here; the
   ERC and help counts fail.
6. **Empty state.** Present in 42 components; it is where the "guide to the
   next step" principle lives.
7. **Field / select / search.** Placeholder contrast (`--txt5`, #757575)
   fails on almost every search box.
8. **Notice / banner.** Notice.css still has 7 gradients.
9. **Popover / menu, tooltip.**
10. **Row (tree / list / table), card.**
11. **Instrument chrome.** Shared across 25 instruments, on the fixed dark
    surface.
