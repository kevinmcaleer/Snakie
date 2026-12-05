# Snakie design system

The charter for epic #1377 (Flat design pass), which supersedes the
skeuomorphic parts of Soft Shell (#573). The tokens and rules live in
`src/renderer/src/flat.css`, which loads last. `design_handoff_snakie_soft_shell/`
is historical.

## Charter

Snakie is a tool people learn with: beginners writing their first loop, and
makers wiring a robot. The design system exists so that every screen:

- **reads the same in both skins.** Light (warm parchment, `data-theme='skeuomorph'`)
  and dark (warm charcoal, `data-theme='dark'`) are two renderings of one design,
  never two designs.
- **meets WCAG AA**: 4.5:1 for text, 3:1 for large text, icons and control
  borders. This is measured, not assumed.
- **uses colour only to mean something**, so a learner can trust it.
- **is built from a small set of components** with stories, instead of a
  bespoke button per panel.

## Guiding principles (Snakie 2.0)

1. **No simple/advanced toggle.** There is one app. Advanced features appear in
   context, where the work calls for them, and through the command palette.
   They are not unlocked by a mode switch. (The command palette does not exist
   yet; it is the home for anything that would otherwise need a toggle.)
2. **Never grey out options. Guide the user to the next step instead.** A
   disabled control says "no" without saying why. Show the control live, and
   when it cannot work yet, say what to do: "Connect a board to flash
   firmware", "Save the file to run it". The empty state is where this
   guidance lives.
3. **One primary green action per view.** Green means "press this". If two
   things are green, neither is the next step.

## Visual rules (Flat)

- Solid fills. No gradients, gloss, bevels or inset shadows. A shadow is only
  for things that float (menus, popovers, dialogs): `--fl-float-shadow`.
- 1px hairlines (`--shellbd`) separate surfaces. Control borders need their own
  token at 3:1 or more (`--border-control`, pass 2).
- 32px controls, 16px icons (20 on the rail), 6px control radius, 8px for
  cards. Toolbar 48px, status bar 24px.
- Labels use sentence case in the UI font (`--font-ui`, Plus Jakarta Sans), not
  spaced-out mono capitals. `--font-mono` (IBM Plex Mono) is for code, the
  console and telemetry.
- **Fixed surfaces** keep their own palette in both skins: the console, the
  instrument dock, the instruments and the mini board view stay dark; the
  Electronics mat stays blueprint blue (`--blueprint`, `--bptext`,
  `--bpsurface`). Each fixed surface has its own inks. Chrome ink never goes
  on a fixed surface (see the Problems list in the parity audit).

## Colour roles

| Role | Means | Tokens | Light | Dark |
|---|---|---|---|---|
| Desk / shell | App background | `--shell`, `--desk`, `--bg` | #efeadf | #141611 |
| Panel | Sidebars, toolbar, side views | `--panel`, `--bg-elevated` | #f7f3ea | #1b1e18 |
| Sunken | Headers, tracks, rows | `--panel2`, `--bg-sunken` | #ebe5d8 | #23271f |
| Card / editor | The one card; dialogs | `--card`, `--editor` | #fbf8f1 | #23271f / #171a14 |
| Hairline | Decorative separation, button edges | `--shellbd`, `--line` | #e2dccd | #2c3027 |
| Input edge | Text boxes and dropdowns, the selected chip's ring (3:1) | `--border-control`, `--sel-ring` | #9b8b62 | #697260 |
| Ink | Headings, body | `--head`, `--text` | #24261f | #e4e7df |
| Ink 2 / 3 | Secondary, tertiary | `--txt2`, `--txt3` | #5b5a4f / #6b6858 | #a6ab9e / #9aa093 |
| Ink 4 / 5 | Captions, placeholders (AA since #1274) | `--txt4`, `--txt5` | #736f60 / #746f5d | #828678 |
| **Green = pressable** | Primary buttons, Run, Add, links | `--green` fill + `--fl-on-primary`; `--greentext` for text actions; `--greenpill` | #1d8150 / #fff | #3fb97a / #0f2a1b |
| State on / OK | Live, connected, saved, pinned, a bus line asserted (not pressable) | `--success` (same hue as green, different role; `test/actionGreen.test.ts` keeps `--green` on pressable things) | #1d8150 | #3fb97a |
| **Red = stop, reset, errors** | Reset, destructive actions, error text | `--danger` (fill, with white); `--danger-ink` for text | #c2412d | #c2412d / text #d96c5b |
| **Amber = warnings only** | The simulated-device dot, unsaved changes, warnings | `--warn`, `--gold`, `--goldbg` / `--goldink` | #9a6b1e | #d6a23f |
| **Selected** | Current tab, segment, mode | `--sel` fill, `--sel-ink`, `--sel-ring` | #fffdf8 / #24261f | #31362c / #fff |
| Rail | Activity rail (dark in both skins) | `--fl-rail`, `--fl-rail-ink`, `--fl-rail-on` | #2b2e29 | #10120e |
| Blueprint (fixed) | Electronics mat | `--blueprint`, `--bptext`, `--bpsurface` | #1f4e6b | #16324a |
| Focus | Keyboard focus ring, 2px with a 2px offset | `--focus-ring` (= `--green`) | #1d8150 | #3fb97a |
| Console (fixed) | Console | `--con`, `--conbd`, `--con-*` inks | #14160f | #0c0e08 |
| Instruments (fixed) | Instrument windows, readouts | `--ins-*` (surfaces, inks, phosphor / alarm / caution readouts) | same | #1b1e18 |
| Board view (fixed) | Chrome around the Electronics mat, part canvas, mini board | `--bv-*`, and `--bp-*` for panels floating on the mat | same | #26282d |
| Blocks (fixed) | Block categories, same in both skins | `--block-*` | luminance 0.15 | same |
| *Legacy* | Soft Shell brass accent: **retire** | `--accent`, `--accent-ink`, `--accent-contrast` | #b07d1e | #d6a23f |
| *Retired names* | Still defined for older code, but `lint:design` fails a stylesheet that uses them | `--text` → `--head`, `--text-muted` → `--txt2`, `--border` → `--shellbd`, `--bg` → `--shell`, `--bg-elevated` → `--panel`, `--bg-sunken` → `--panel2` | | |

`--accent` (brass) is still used 592 times as the active, selected or link
colour. Under Flat, a selected or active state is `--sel`, an action is green,
and amber is only a warning. See `theme-parity-audit.md`.

## Type scale

Seven sizes, as tokens in `flat.css`: `--fs-xs` 11px (status bar, captions),
`--fs-sm` 12px (headers, tabs, small buttons), `--fs-md` 13px (body and
controls), `--fs-lg` 14px (comfortable body, lead text), `--fs-xl` 16px
(section titles), `--fs-2xl` 20px (dialog and page titles), `--fs-3xl` 24px
(display). They don't change with density; the `--d-*` tokens do that. A size
off the scale is a deliberate exception, such as an instrument readout.

## Measuring

| Command | Use it when |
|---|---|
| `npm run design:contrast` | You change a token. It exits 1 if any graded pairing fails (also runs in `npm test`) |
| `npm run lint:design` | Always runs in `npm test`. Fails when a stylesheet adds raw colours, font sizes, font families or off-grid spacing. After removing some, `npm run lint:design -- --update` lowers the baseline |
| `npm run design:rendered` | You change a screen. It renders 16 screens in both skins and scores every run of text against the pixels behind it |
| `npm run design:audit` | You want the raw-value, fallback, sprawl and Soft Shell residue counts, or want to check that no component sheet out-ranks `flat.css` |

## Tokens and Storybook

**Token export.** `docs/design/tokens/` holds the tokens in Tokens Studio JSON,
for Penpot or anything else that reads it: `core.json` (fonts, type, 4px
spacing, radius, border widths, elevation, z-index, motion, and the compact and
comfortable densities), `color-light.json` (`data-theme='skeuomorph'`),
`color-dark.json`, `$themes.json` (Light and Dark) and `$metadata.json`. Colours
use the role names in the table above (`color.surface.panel`,
`color.text.tertiary`, `color.action.default`, `color.sel.ring`,
`color.border.control`, `color.fixed.instrument.*` …), and each token names its
CSS custom property in `$extensions["com.snakie"].css`.

The CSS is still the source of truth. The JSON is generated from the real
cascade (index.css, then flat.css, which wins), never edited by hand:

```bash
npm run design:tokens              # regenerate after changing a token
npm run design:tokens -- --check   # exit 1 if the committed JSON is stale
```

`test/designTokens.test.ts` runs the same check in `npm test`, so CI fails when
a token changes without the JSON. The type, spacing, radius, z-index and motion
scales are pass 2's decisions and not CSS tokens yet; they live in `SCALES` in
`scripts/design/tokens.mjs` until pass 3 adds them to flat.css.

**Storybook.** The canonical components, with their states, in both skins:

```bash
npm run storybook          # http://localhost:6006
npm run build-storybook    # static build in storybook-static/ (gitignored)
```

The toolbar's Theme and Density menus set `data-theme` and `data-density` on
`<html>`, as the app does. Storybook loads the app's fonts, `index.css` and
`flat.css` (last), so a story shows exactly what the app renders. Config is in
`.storybook/`, stories in `stories/` (outside `src/renderer`, so nothing reaches
the app bundle). Stories use the app's real components and classes where they
exist; where a pattern has no shared class yet (chip, card), the story is the
proposed shape, built from tokens. *Tokens → Contrast pairs* shows every graded
pair with its ratio in both skins. A disabled control only ever appears labelled
"Legacy, do not use".

## The three passes

1. **Measure** (#1273, this pass). Scripts, the parity audit
   (`theme-parity-audit.md`), the inventory (`ui-inventory.md`) and this
   charter. No UI change.
2. **Decide and build** (#1274). One token family: the Flat tokens, with the
   legacy chrome tokens aliased to them and then removed. Semantic roles
   (surfaces, ink ramp, green / red / amber / selected, `--border-control`,
   focus ring), fixed surfaces with their own inks, and scales for type,
   4px-based spacing, radius, elevation, z-index and motion. Fix the ramps until
   `design:contrast` passes in both skins. Tokens go to Penpot, and canonical
   components to Storybook in the order given in `ui-inventory.md`.
3. **Migrate** (#1275). A `lint:design` baseline that can only go down,
   `design:contrast` in CI, and `design:rendered` per migrated screen until it
   finds zero AA failures. Screens move worst parity first (Help, Flash
   firmware, notices, Settings, Electronics, Part editor, instruments …). Each
   PR deletes the old CSS rather than converting its values. Then the TS/TSX
   colours, the 970 literal `var()` fallbacks and the legacy tokens go.
   (`flat.css`'s `:root:not(#flat)` prefix was already dropped in #1379.)
