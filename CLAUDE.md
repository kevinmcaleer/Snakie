# CLAUDE.md — working in the Snakie repo

Snakie is a cross-platform **Electron MicroPython editor** (electron-vite + React +
TypeScript, Monaco editor, `serialport` raw-REPL device layer, electron-builder
packaging, and a Python plugin system).

## Commands

```bash
npm run dev        # launch the Electron app (needs a display)
npm run build      # bundle main/preload/renderer into out/
npm run lint       # eslint
npm run typecheck  # tsc (node + web)
npm test           # vitest unit tests
npm run dist       # build installers (electron-builder)
# Python plugin tests:
PYTHONPATH=python python3 -m unittest discover -s python/tests
```

Always keep `lint`, `typecheck`, `test`, and `build` green before merging.

## Layout

- `src/main/**` — Electron main (window, IPC, device/fs/git/plugins/updater layers).
- `src/preload/**` — the `contextBridge` exposing `window.api`. **Built as
  `index.cjs`** (package.json is `"type": "module"`, so a `.js` preload fails with
  `ERR_REQUIRE_ESM`), and `sandbox: false` (the preload `require()`s node modules).
  Don't change those without re-verifying the bridge loads in real Electron.
- `src/renderer/src/**` — React UI (activity bar + left views, editor, shell,
  status bar, plugins panel). IPC handlers return a serializable `IpcResult<T>`
  that the preload unwraps.
- `python/` — the `snakie` Python SDK + plugin host. `examples/plugins/` — bundled
  example/default plugins. Design: `docs/plugin-system.md`, `docs/writing-plugins.md`.

## Versioning & releases (SemVer, pre-1.0)

**The PATCH number bumps itself.** Every pull request merged into `master` gets
its own patch bump (`0.92.0` → `0.92.1` → `0.92.2` …) from
`.github/workflows/version-bump.yml`, committed straight to `master` by
`github-actions[bot]`. **Don't touch `version` in `package.json` /
`package-lock.json` in a feature branch** for an ordinary change: the bot does
it after the merge, so open PRs never conflict on that line.

- **New feature → MINOR bump** (`0.MINOR.0`) is still a human call. Either set it
  in the PR (`npm version 0.93.0 --no-git-tag-version`) or in the release commit.
  A push that already changed the version is left alone, so the next merged PR
  after it becomes `0.93.1`.
- (Breaking changes would be a MAJOR bump once we reach `1.0.0`.)
- Direct pushes to `master` that aren't a PR merge don't bump.

**Changelog entries:** never edit `CHANGELOG.md` in a feature branch — every
branch writing to the same place is what made nearly every PR conflict there
(and `.gitattributes`' `merge=union` only fixes it locally; GitHub's
server-side merge ignores merge drivers). Add a fragment instead:

```bash
npm run changelog -- new added "Short title" --issue 1246   # writes changelog.d/…
npm run changelog -- preview                                # what the next release gets
```

One file per change, so branches never touch the same lines. CI asks any PR
touching shipping code for a fragment unless it is labelled `no changelog`.
Details in `changelog.d/README.md`.

**What's new notes:** every PR people would notice also adds a plain-language
note for the in-app What's new card and list (modelled on BetterCAD's):
`src/renderer/src/whatsnew/notes/YYYY-MM-DD-short-name.md` (the merge day), a
`# Feature name` line in sentence case, then a sentence or two (or a short `- `
list, after a blank line) saying what someone can now do and where. No issue
numbers or code-level detail: that goes in the changelog fragment. The web app
ships on every merge, so notes are keyed by file name, not version, and stay in
the bundle. `test/whatsNew.test.ts*` checks the format.

**Desktop releases ship themselves.** After every merge (once the patch bump
lands), `version-bump.yml` dispatches `release.yml` on `master`: it builds the
installers (macOS arm64+x64 signed and notarized, Linux x64 + arm64, Windows
x64), creates the `vX.Y.Z` tag on that commit and **publishes** the GitHub
Release, so desktop users get the same changes as app.snakie.org within the
hour. Its notes are the What's new notes added since the last release plus
GitHub's list of merged PRs. A burst of merges builds only the newest (an older
automatic run is cancelled), and a version that already has a published release
is skipped. Nobody needs to push a tag.

**Cutting a minor release** (new features, curated changelog):
1. `npm run changelog -- release X.Y.0` — folds the `changelog.d/` fragments
   and anything still in `[Unreleased]` into a new dated `[X.Y.0]` section,
   merging duplicate headings, leaves a fresh empty `[Unreleased]`, updates the
   compare links, and deletes the fragments. Review the diff.
2. `npm version X.Y.0 --no-git-tag-version`.
3. Open it as a PR and merge it. The bump workflow sees the version changed,
   leaves it alone, and starts the desktop release; its notes start with the
   `[X.Y.0]` changelog section.

A hand-pushed `v*` tag still works for a one-off rebuild: it makes a **draft**
release to review and publish (skipped if that version is already published).

The in-app updater (electron-updater) reads published GitHub Releases, so the
update notification (#74) only fires for **packaged** builds against a newer
published release. If the macOS job fails (usually an Apple developer agreement
to accept, see the "Check Apple notarization login" step), nothing is published
for that version and the next merge tries again.

## Conventions

- Match surrounding code style; co-locate component CSS and import it; theme via
  the CSS custom-property tokens (both the `skeuomorph`/`dark` skins).
- **Design direction: Flat** (epic #1377, which supersedes the skeuomorphic parts
  of Soft Shell #573). Snakie keeps its warm character (parchment light skin, warm
  charcoal dark skin, green primary) but no gradients, gloss, bevels or inset
  shadows; a shadow only on things that float. Colour rule: **green = something
  you can press**, red = stop/reset/errors, **amber = warnings only**, and the
  current tab/segment/mode is the calm `--sel` chip (`--sel-ink`, `--sel-ring`).
  The console, instrument dock, instruments and mini board view stay dark in both
  skins; the Electronics mat stays blueprint blue. Labels are sentence case in the
  UI font, not spaced-out mono capitals. Tokens and rules live in `flat.css`
  (imported last) as plain `:root .x` rules: when a component rule wins, fix
  the component rule, don't add specificity. Two densities via `data-density`
  on `<html>`: compact (today's sizes) and comfortable (40px controls, 44px
  touch targets); size things with the density tokens in `flat.css`. Spec and
  colour roles: `docs/design/design-system.md`; `design_handoff_snakie_soft_shell/`
  is historical. Fonts: **`--font-mono` = IBM Plex Mono**, **`--font-ui` = Plus
  Jakarta Sans** (bundled via @fontsource).
- **Snakie 2.0 principles:** (1) no simple/advanced toggle: advanced features
  appear in context and through the command palette; (2) never grey out or
  disable options: keep them live and guide the user to the next step; (3) one
  primary green action per view.
- `window.prompt` does NOT work in Electron's renderer — use the in-app
  `usePrompt()` modal. `window.confirm` is fine.
- Process management on the dev box: `pkill -f`/`pgrep -f` self-match their own
  command line — manage by port (`lsof -ti:PORT`) or the `[e]lectron` bracket trick.
