# Theme parity audit (design system pass 1)

Issue #1273, part of epic #1377 (Flat design pass), which supersedes the
skeuomorphic parts of Soft Shell (#573). Measured on commit `92ca870` ("Retire
the Soft Shell skin chrome rules under Flat"), after 105 skin rules were
deleted from `index.css`.

This is a measuring pass. Nothing in the UI changed. The numbers come from
three scripts, which you can run again at any time:

| Command | Script | What it measures |
|---|---|---|
| `npm run design:contrast` | `scripts/check-contrast.mjs` | 41 token pairings in both skins, resolved through the real cascade (`index.css`, then `flat.css`, then the component sheets that declare root tokens) |
| `npm run design:rendered` | `scripts/design/rendered-contrast.py` + `contrast-probe.js` | 16 screens of the web build in both skins in headless Chromium. Every visible run of text is scored against the real background pixels under it |
| `npm run design:audit` | `scripts/token-audit.mjs` | Tokens per skin, raw values, skin scoping, `var()` fallbacks, TS/TSX colours, pattern sprawl, Soft Shell residue, and how much `flat.css` depends on its `:root:not(#flat)` prefix |

The rendered audit writes screenshots to `dist-design/rendered/`, which git
ignores. For each screen it saves the light shot, the dark shot, a
side-by-side pair (`<screen>-pair.png`) and the background-only shot it
scored. It also writes `report.md` and `report.json`.

## Headline

- **Token pairs: 18 of 82 fail** (light 11, dark 7). The base text ramp
  (`--head`, `--txt2`) passes everywhere. The failures are the quiet end of
  the ramp, control borders, and the light skin's status and syntax colours.
- **Rendered text: 397 of 2,578 runs fail AA** (light 245, dark 152; another 20
  are on disabled controls). They come from **39 distinct elements**. Monaco's
  line-number gutter accounts for 172 of them and light-skin comments for 58.
  Without the editor there are 167 failing runs from 37 elements.
- **Worst parity gap:** in the light skin the **Problems list is unreadable**.
  It draws dark ink (`--head`, `--txt2`, `--accent-ink`) on the console's
  always-dark surface: **1.19:1**. In the dark skin it is fine.
- **Second worst:** the **Help panel is still a Soft Shell surface.** It keeps
  its parchment paper, gold plate, mono type and green pills in both skins, so
  in the dark skin it is a light island. `.help__version` scores **1.94:1**
  there.
- **Amber is still the app's selection colour.** `var(--accent)` (brass) is
  used **592 times in 65 stylesheets**. Under Flat, amber is for warnings
  only. Examples: the Flash firmware runtime picker, the Simulated memory radio
  card, the Help legend and the instrument "in use" dot.
- **Soft Shell residue:** 156 gradients, 167 inset shadows and 108 skin-scoped
  rules remain in 53 stylesheets (see the #1378 section).

## 1. Token pairings (`npm run design:contrast`)

AA thresholds: text 4.5, large text and icons 3.0, control borders 3.0.

| Pairing | Light | Dark | Notes |
|---|---:|---:|---|
| `--head` on `--shell` / `--panel` / `--card` | 12.8 / 13.8 / 14.4 | 14.6 / 13.5 / 12.2 | ✓ |
| `--txt2` on `--panel2` | 5.54 | 6.47 | ✓ |
| `--txt3` on `--panel2` | **4.47** | 5.66 | Light misses by 0.03: tabs, segments, the mini viewer's Board / 3D, "Connections" |
| `--txt4` on `--panel` | **2.68** | **3.64** | Counts, chips, carets, "Live", the parts search placeholder |
| `--txt5` on `--panel` | **2.36** | **3.64** | Placeholders. In the dark skin `--txt5` equals `--txt4`, so the ramp has one step fewer there |
| `--sel-ink` on `--sel` | 15.1 | 12.4 | ✓ The selection chip reads well |
| `--sel-ring` on `--panel` | **1.52** | **1.56** | The chip's edge. Fine while the fill carries the state; fails only if the ring is meant to |
| `--fl-border-strong` on `--panel` / `--card` | **1.52 / 1.59** | **1.56 / 1.41** | Input and button borders are below 3:1 in both skins. #1274 needs a `--border-control` |
| `--fl-on-primary` on `--green` | 4.87 | 6.17 | ✓ Primary green |
| `--greentext` on `--panel` / `--greenpill` | 4.81 / 4.70 | 11.4 / 8.36 | ✓ |
| `--green` (icon) on `--panel` | 4.40 | 6.77 | ✓ As large text or icon. Fails if used for small text, as `--success` is (next row) |
| `--success` on `--panel` | **4.40** | 6.77 | Light skin |
| `--danger` on `--panel` | 4.64 | **3.28** | Dark skin: red error text on charcoal |
| `--warn` on `--panel` | **4.22** | 7.31 | Light skin: the one colour Flat reserves for warnings |
| `--accent-contrast` on `--accent` | **3.56** | 7.83 | Light: text on brass fills (legacy active segments) |
| `--str` / `--com` on `--editor` | **3.78 / 2.71** | 9.28 / **3.89** | Syntax: strings (light), comments (both skins) |
| `--bptext` on `--blueprint` / `--bpsurface` | 6.78 / 12.9 | 10.1 / 13.5 | ✓ Fixed blueprint surfaces |

**Root causes.** Flat redefined the surfaces and the top of the text ramp in
`flat.css`, but `--txt4`, `--txt5`, `--warn`, `--accent*`, `--str` and `--com`
still carry their Soft Shell values from `index.css`. Those values were tuned
for different backgrounds. `--danger` became one value for both skins (#c2412d)
and is too dark for text on the dark skin.

## 2. Rendered contrast (`npm run design:rendered`)

Each screen is rendered at 1366×768 with DPR 1. Text runs are taken from the
text nodes' own ranges and clipped to their scroll containers. Runs that are
covered or visually hidden are skipped. The background is the dominant pixel
colour in a second screenshot with all text made transparent. Where no colour
covers half of the run's area, the worst significant colour counts.

| Screen | Light runs / fails | Dark runs / fails |
|---|---|---|
| Code (with the first-run notice) | 93 / 20 | 93 / 13 |
| Blocks | 72 / 9 | 72 / 3 |
| Electronics | 159 / 13 | 159 / 11 |
| Build | 48 / 1 | 48 / 2 |
| Code → Problems | 102 / **41** | 102 / 13 |
| Packages | 109 / 21 | 109 / 14 |
| Inspect | 85 / 20 | 85 / 13 |
| Report bug | 101 / **31** | 101 / 17 |
| Learn | 116 / 20 | 116 / 13 |
| Help | 121 / **30** | 121 / **25** |
| Settings → Appearance | 34 / 0 | 34 / 0 |
| Settings → Editor | 33 / 0 | 33 / 0 |
| Simulated memory dialog | 34 / 0 | 34 / 0 |
| Add instrument palette | 86 / 25 | 86 / 18 |
| Flash firmware dialog | 21 / 3 | 21 / 1 |
| Project menu | 83 / 11 | 83 / 9 |

Most screens include the Code workspace behind them, so the editor gutter and
the status bar repeat across rows. The per-element list below counts each
element once.

### Every failing component, worst first

| Ratio | Skin | Element | Ink on background | Cause |
|---:|---|---|---|---|
| 1.03 | light | `.wc__tree-caret` (Electronics, Connections header) | #d7e4e9 on #ebe5d8 | Blueprint ink (`--bptext`) used on a parchment header |
| 1.19 | light | `.problems__msg`, `__source` 1.90, `__loc` / `__sev` 2.62, `__why` 1.89 | #24261f on #14160f | Chrome ink on the always-dark console surface |
| 1.38 | light | `.erc__badge-count--ok` (ERC ✓) | #46e06a on #ebe5d8 | Literal bright green, picked for dark |
| 1.91 / 3.46 | both | Monaco line numbers (inactive) | #b8ad8c on paper / #6e7488 on #1f2128 | Editor theme colours (`store/editorThemes.ts`), not tokens |
| 1.94 | dark | `.help__version` | #a6ab9e on #eee9dc | The Help panel stays parchment in the dark skin |
| 2.23 | light | Flash firmware "Browse…" (`.btn--ghost`) | #5b5a4f on #1f2430 | Light ghost-button ink inside a dialog that is always dark |
| 2.30 | both | `.help__search-mag` | #b0a488 on #fbf7ec | Help literals |
| 2.35 | both | `.instr-palette__search` placeholder | #4a4f57 on #0c0e10 | Instrument literals |
| 2.56 | both | `.help__legend-item` | #b8892b on #ede7da | Amber legend text |
| 2.68 / 3.64 | light / dark | `.boardgraph__chip`, `.boardgraph__live`, `.cpanel__badge`, `.cpanel__chevron` | `--txt4` on `--panel` | Ramp (`--txt4`) |
| 2.69 / 3.27 | light / dark | `.projsw__caret` | `--txt4`-like on the chip | Ramp |
| 2.71 | light | Monaco comments (`.mtki`) | #9a9075 on #f2eddf | Paper editor theme |
| 2.80 / 3.28 | light / dark | `.pl__search-input` placeholder, `.boardgraph__picker-caret` | `--txt4` on `--card` | Ramp |
| 2.88 | light | Blockly comment / label field | #ffffff on #989898 | Blockly label on the grey Python block |
| 2.99 | both | `.help__search input` placeholder | #9a8f75 on #fbf7ec | Help literals |
| 3.07 | both | `.firmware-input` placeholder | #676869 on #171b24 | Flash dialog literals |
| 3.22 / 4.21 | light / dark | `.statusbar__runtime-caret`, `.pl__cat-count`, `.bugpanel__label em` | #8a887e / #7c8176 | Muted mixes below `--txt3` |
| 3.30 / 3.67 / 4.34 | both | `.pkgs__search-input`, `.bugpanel__input` placeholders | #757575 | Browser-default placeholder grey |
| 3.77 | both | `.help__plate-caption` | #6a5322 on #dcb560 | Gold plate |
| 3.78 | both | `.instr-palette__desc` | #6b7079 on #0f1213 | Instrument literals |
| 3.87 | dark | `.boardgraph__help-count` | #4a3209 on #91938f | `--ongold` on a badge that is no longer gold |
| 4.17 | both | `.help-dialect__caption` | #7d7359 on #f5f1e9 | Help literals |
| 4.32 | dark | `.coffee__link` | #b7b7b6 on #4b4c49 | Status bar hover chip |
| 4.44 | light | `.bugpanel__hint` | #727166 on #f7f3ea | Muted mix |
| 4.47 | light | `.miniviewer__seg-btn`, `.boardgraph__viewtab`, `.wc__table-head` | `--txt3` on `--panel2` | Ramp, misses by 0.03 |

Elements that fail in **one skin only** (parity gaps): 14 in light only
(Problems ×5, Connections header ×2, ERC badge, the Flash dialog's ghost
button, mini viewer segment, Board View tabs, Monaco comments, Blockly label,
Report bug hint) and 3 in dark only (Help version, Board View help count,
Coffee link).

### Parity findings that are not contrast failures

- **The Flash firmware dialog is dark navy in both skins**, and its selected
  runtime is a brass-outlined chip. Amber is being used for selection.
- **The Simulated memory dialog** marks the chosen radio with an amber dot and
  an amber left rule. Amber is again the selection colour; it should be the
  `--sel` chip.
- **The Build left panel** keeps a slate card with mono labels in the light
  skin, and its toolbar buttons (`Open…`, `STL / DAE`, `Export URDF`) are mono
  and look disabled.
- **Packages and Report bug** still use mono body text and spaced capitals
  ("POPULAR LIBRARIES", "CURATED", "INSTALL"). At the default panel width the
  Packages search field shows only "Searc".
- **The Electronics browser card** is blueprint navy in both skins. That is
  intended, because it sits on the mat.

## 3. Tokens and raw values (`npm run design:audit`)

- **110 root tokens in each skin.** None is light-only or dark-only. 45 are
  the same in both skins: the block palette, the blueprint and pin colours,
  `--ongold`, the fonts and the metrics. There are 383 root declarations: 261
  in `index.css`, 99 in `flat.css` (which redeclares 34 of the `index.css`
  ones), 14 in `ErcPanel.css` and 9 in `SpriteDecorations.css`. Root tokens
  should live in one file.
- One root token is never used: `--stitch`. Four tokens are referenced but
  never declared: `--bc-grid`, `--bc-mat`, `--paper`, `--right`. There are
  also 85 custom properties scoped to components.
- **Raw values outside the token blocks:**
  - 2,272 colour uses with 875 distinct values. The heaviest files are
    PluginsPanel, WiringCanvas, HelpPanel and the instruments.
  - 72 font sizes, mixing px and rem.
  - 9 literal font stacks, for example `'JetBrains Mono'` ×20 and Georgia ×9.
  - 118 spacing values. 2,312 of 3,311 spacing uses sit off a 4px grid once
    rem is converted at 16px.
  - 43 border radii, 227 distinct box shadows, and 33 z-index values from 1 to
    1250.
- **970 `var()` fallbacks carry a literal value, 802 of them colours.** The
  most common are `--accent` ×132, `--text-muted` ×88, `--text` ×86 and
  `--border` ×83. The fallbacks are mostly Soft Shell colours, so they hide a
  missing token instead of showing it. BoardGraph, RobotPropertiesDialog,
  RobotView and RobotBuildPanel have the most.
- **662 colour literals in TS/TSX, in 61 files.** The main ones are
  `part-body.tsx` 93, `BoardGraph.tsx` 75, `PartCanvas.tsx` 49,
  `instruments-registry.ts` 48, `Terminal.tsx` 40, `blocks/theme.ts` 39 and
  `editorThemes.ts` 36. Some of these are legitimate fixed surfaces (part art,
  the console and the editor themes). They should read named fixed tokens.
- **Skin scoping:** 90 light-skin rules and 19 dark-skin rules remain in 11
  files. Nine files style the light skin only (FindReplace 16, PartEditor 12,
  RobotView 9, WiringCanvas 8 …). Those overrides are Soft Shell skin rules
  without a dark twin.

## Quick wins (token-only, for #1274)

1. Light `--txt3` → about #67644f (4.5+ on `--panel2`). That fixes every tab,
   segment and table head at 4.47.
2. `--txt4` and `--txt5` → at least 4.5:1 on `--panel` in both skins. Keep
   `--txt5` for placeholders only and give `::placeholder` a token
   (#757575 is the browser default).
3. Add `--border-control`, at least 3:1 on `--panel` and `--card`, for inputs
   and buttons.
4. Light `--warn` and `--success` → 4.5+. Dark `--danger-ink` for text (the
   fill can stay).
5. Light `--str` and `--com`, and dark `--com`, plus the paper editor
   theme's line numbers.
6. **Problems list:** use the console's fixed inks (the console surface stays
   dark in both skins).
7. **Help panel:** move it onto Flat surfaces and tokens (#1275, first
   migration).
8. Replace `--accent` as a selection or active colour with `--sel`, and keep
   amber for `--warn`.

---

## Spike #1378: how flat is each surface, and what Soft Shell is left?

### Surfaces

Judged from the rendered pairs (`dist-design/rendered/*-pair.png`) and the
residue counts below. "Flat" means solid fills, hairlines, sentence-case UI
type, green only on pressables and `--sel` for selection.

| Surface | Status | What is left |
|---|---|---|
| **Code** (toolbar, rail, files, editor card, status bar) | **Flat** | Console is dark by design. Problems tab breaks in light (dark ink on the console). Light paper editor still has Soft Shell paper colours for comments and line numbers |
| **Electronics** (Board View chrome, library, connections) | **Partly flat** | Chrome and library are flat. `WiringCanvas.css` keeps 8 light-only skin rules plus gradient and inset; "CONNECTIONS" header is spaced caps with a blueprint caret on parchment. ERC badge uses a literal green |
| **Build** (Robot view) | **Partly flat** | Flat toolbar and empty state. Left panel is a slate card with mono labels; `RobotView.css` has 9 light skin rules plus 2 gradients; `RobotDockPanel.css` has 4 |
| **Learn** | **Partly flat** | Flat panel. Mono step chips ("Board View") and tight cards |
| **Help** | **Still Soft Shell** | Parchment paper in both skins, gold plate header, mono tree, green pill links, amber legend. `HelpPanel.css`: 9 gradients, 6 insets, 93 colour literals |
| **Settings** | **Flat** | Clean in both skins; 0 failures |
| **Parts** (library, Part editor) | **Partly flat** | Library is flat. `PartEditor.css` has 12 light-only skin rules, 5 gradients and 5 insets; `PartCanvas.css` has 5 skin rules and 3 insets |
| **Packages** | **Partly flat** | Mono item titles, spaced caps ("POPULAR LIBRARIES", "CURATED", "INSTALL"), truncated search |
| **Source control** | **Still Soft Shell** (by CSS; not in the web build) | `index.css` still holds the green-felt `.git` rules: felt background, dashed stitch, inset inputs, brass gradient primary button |
| **Instrument dock** | **Partly flat** | Dock chrome is flat. The instruments keep their Soft Shell hardware faces: Buzzer 12 gradients, Multimeter 10, Display, Gamepad, Range, Data logger … Add-instrument palette is mono with literal greys |
| **Dialogs** | **Partly flat** | Settings is flat. Simulated memory uses amber selection and a mono title. Flash firmware is dark navy in both skins with a brass selected chip and literal input colours. Find and replace (`FindReplace.css`) has 16 light-only skin rules, 7 gradients and 8 insets. Notices (`Notice.css`) have 7 gradients |

### Stylesheets still holding skeuomorph rules, largest first

Counts are gradients + inset box-shadows + `[data-theme]` skin rules (root
token blocks excluded), from `npm run design:audit` section 7.

| # | Stylesheet | Gradients | Insets | Skin rules | Total |
|---:|---|---:|---:|---:|---:|
| 1 | `index.css` | 10 | 9 | 39 | 58 |
| 2 | `PluginsPanel.css` | 18 | 22 | 0 | 40 |
| 3 | `FindReplace.css` | 7 | 8 | 16 | 31 |
| 4 | `PartEditor.css` | 5 | 5 | 12 | 22 |
| 5 | `BuzzerInstrument.css` | 12 | 8 | 0 | 20 |
| 6 | `Multimeter.css` | 10 | 9 | 0 | 19 |
| 7 | `ShellPanel.css` | 4 | 3 | 11 | 18 |
| 8 | `DisplayInstrument.css` | 7 | 9 | 0 | 16 |
| 9 | `GamepadInstrument.css` | 6 | 9 | 0 | 15 |
| 10 | `HelpPanel.css` | 9 | 6 | 0 | 15 |
| 11 | `RangeInstrument.css` | 9 | 6 | 0 | 15 |
| 12 | `RobotView.css` | 2 | 1 | 9 | 12 |
| 13 | `BoardGraph.css` | 4 | 7 | 0 | 11 |
| 14 | `DataLoggerInstrument.css` | 7 | 4 | 0 | 11 |
| 15 | `WiringCanvas.css` | 2 | 1 | 8 | 11 |
| 16 | `I2cDetectInstrument.css`, `ImuInstrument.css`, `Notice.css`, `PartCanvas.css` | | | | 8 each |
| 20 | `BluetoothInstrument.css`, `LedInstrument.css`, `WifiScanInstrument.css` | | | | 7 each |
| | 33 more files with 1 to 5 each | | | | |

In total, 53 files hold 156 gradients, 167 inset shadows and 108 skin rules.
Some gradients are not chrome: instrument screens, meters and the board art
draw with them on purpose. Those belong to the fixed dark surfaces and can stay
once they read tokens.

### The `:root:not(#flat)` prefix is still needed

`flat.css` wins by giving each of its 95 chrome rules one id's worth of
specificity. An earlier trial dropped the prefix, and 2–18% of pixels changed
on several screens. `npm run design:audit` section 8 shows why. These
stylesheets set the same property on the same element, in the same state and
skin, more specifically than the strongest unprefixed `flat.css` rule would:

| Stylesheet | Out-ranks | Ties | Properties | Example |
|---|---:|---:|---|---|
| `index.css` | 13 | 28 | background, border, border-radius, box-shadow, font-size/weight, height, padding, transform | `:root[data-theme='skeuomorph'] .btn-seg .btn` (0,4,0) beats `.toolbar__seg .btn` (0,2,0); `.btn--sm.btn--ghost` beats `.btn--sm` |
| `ShellPanel.css` | 12 | 16 | background, border, border-radius, box-shadow, color, gap, padding | `:root[data-theme='skeuomorph'] .region.region--shell` (0,4,0) beats `.shell__panels > [data-panel-id] > .region` (0,3,0) |
| `AppShell.css` | 2 | 2 | gap | `.shell[data-size='phone'] .toolbar` |
| `ProjectSwitcher.css` | 2 | 0 | gap | the phone toolbar rule, itself prefixed |
| `DeviceFileTree.css` | 1 | 0 | font-size, font-weight | `.devicetree__actions .btn` |
| `LocalFileTree.css` | 1 | 0 | line-height | `.btn.btn--icon` |
| `WorkspaceSwitcher.css`, `EditorTabs.css`, `StatusBar.css`, `Toolbar.css`, `EmbedApp.css` | 0 | 11 / 9 / 5 / 4 / 1 | | Equal specificity. Load order decides, and lazy chunks load after `flat.css` |

The checker only sees conflicts where the competing selector names the same
classes as the `flat.css` rule. The real number is a floor, not a ceiling.

### Recommended removal order

1. **`index.css` skin rules (39) and `ShellPanel.css` (11).** These are what
   out-rank `flat.css`. Delete the `[data-theme]` button, segment, region and
   console rules first. After that, dropping the prefix from the shell and
   button rules should be pixel-neutral (check with the `shoot.cjs`-style diff
   and `npm run design:rendered`). The `.git` felt block goes in the same pass.
2. **`FindReplace.css` (16 light-only rules) and `WorkspaceSwitcher.css` /
   `EditorTabs.css` ties.** These are the remaining chrome the user sees on
   every screen.
3. **`HelpPanel.css`.** This is the worst surface for parity. Rebuild it on
   Flat tokens rather than converting it value by value (#1275).
4. **`PartEditor.css`, `PartCanvas.css`, `WiringCanvas.css`, `RobotView.css`,
   `RobotDockPanel.css`.** These are the Electronics and Build workspaces,
   which are all light-only skin rules.
5. **`PluginsPanel.css`, `Notice.css`, `BoardGraph.css`, dialogs (Flash
   firmware, Simulated memory).**
6. **The instruments last** (Buzzer, Multimeter, Display, Gamepad, Range,
   Data logger …). They are fixed dark surfaces, so their gradients and insets
   only need to become flat fills from instrument tokens. They never fight
   `flat.css`.
7. When `npm run design:audit` section 8 shows no out-ranking sheets, **drop
   the `:root:not(#flat)` prefix** and fold `flat.css` into the token file.
