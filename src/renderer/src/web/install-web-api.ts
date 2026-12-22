/**
 * Install the WEB backends over the preload fallback (epic #267, Phase W1).
 * =============================================================================
 *
 * `main.tsx` imports the preload FALLBACK first, which installs a full no-op
 * `window.api` stub so the UI renders in the browser. This then swaps the
 * `device` namespace for the REAL WASM simulator ({@link createWebDeviceApi}), so
 * the shell can connect to the "Simulated device (offline)" port and actually run
 * Python. The other namespaces keep the safe fallback until later web phases.
 *
 * Loaded only in the web build (guarded by `import.meta.env.VITE_SNAKIE_WEB` in
 * `main.tsx`, via a dynamic import), so the Electron bundle never pulls in the
 * MicroPython WASM.
 */
import { createWebDeviceRouter } from './web-device-router'
import { createWebFsApi, opfsFallbackAvailable } from './web-fs'
import { createWebMpyApi, type WebMpyFs } from './web-mpy'
import { createWebRobotApi, type WebRobotFs } from './web-robot'
import { createWebUpdatesApi } from './web-updates'
import { createWebPartsApi, webPartMeshes } from './web-parts'
import { INSTRUMENTS_PY, SNAKIE_PY, TURTLE_PY } from './web-lib-sources'
import { createWebFeedbackApi, captureTabScreenshot } from './web-feedback'
import { createWebKevsrobotsApi } from './web-kevsrobots'
import { createWebGithubApi } from './web-github'
import { createWebModulesApi } from './web-modules'
import { createWebPackagesApi } from './web-packages'
import { createWebLlmApi } from './web-llm'
import { installWebBoardMain, installWebBoardWindow } from './web-board'
import {
  installWebInstrumentsMain,
  installWebInstrumentWindow,
  instrumentKeyFromHash
} from './web-instruments'
import { installWebConsoleMain, installWebConsoleWindow } from './web-console'
import { VIRTUAL_PORT_PATH } from '../../../shared/virtual-device'
import { createWebLintApi } from './web-lint'
import { inPageFind } from '../lib/in-page-find'

/** Which renderer entry is installing: the main editor (`main.tsx`), the
 *  popped-out Board View window (`board-main.tsx`), a popped-out instrument
 *  (`instrument-window-main.tsx`) or the popped-out console
 *  (`console-window-main.tsx`, #810). */
export type WebWindowKind = 'main' | 'board' | 'instrument' | 'console'

/**
 * Install the web backends for one renderer entry. Returns whether the entry got
 * a working backend — only the popup entries can fail (they need their editor
 * window), and they render a plain "disconnected" state when they do.
 */
export function installWebApi(kind: WebWindowKind = 'main'): boolean {
  const w = window as typeof window & { api?: Record<string, unknown> }
  if (!w.api) return false // the fallback runs first and sets this; guard defensively
  // An instrument popup builds NOTHING of its own: a second device backend would
  // be a second simulator (and a real board's serial port can't be shared across
  // browser contexts anyway). It runs on the EDITOR window's api instead — see
  // web-instruments.ts.
  if (kind === 'instrument')
    return installWebInstrumentWindow(instrumentKeyFromHash(window.location.hash))
  // Same for the console popup (#810): it reads and writes the SAME board as the
  // editor tab, through that tab's api — see web-console.ts.
  if (kind === 'console') return installWebConsoleWindow()
  // Report the real app version (injected from package.json by vite.web.config) so
  // the status bar shows it — the fallback returns '' (no Electron `app.getVersion`).
  const version =
    (import.meta.env as unknown as { VITE_SNAKIE_VERSION?: string }).VITE_SNAKIE_VERSION ?? ''
  w.api.appVersion = (async () => version) as unknown as Window['api']['appVersion']
  // Real bug reporting (#513): submissions post straight to the feedback API
  // (key baked in at build time; CSP allowlists the endpoint), and diagnostics
  // report the web build — no more "Snakie undefined · undefined undefined".
  const fb = createWebFeedbackApi(version)
  w.api.feedback = fb.feedback as unknown as Window['api']['feedback']
  w.api.diagnostics = fb.diagnostics as unknown as Window['api']['diagnostics']
  // Optional Sign in with kevsrobots + Send to kevsrobots (#1310): popup sign-in,
  // then the projects API straight from the page (CSP allowlists both hosts).
  const kevsrobots = createWebKevsrobotsApi()
  w.api.kevsrobots = kevsrobots as unknown as Window['api']['kevsrobots']
  // Optional Sign in with GitHub, to send part fixes to the parts catalogue (#1441).
  w.api.github = createWebGithubApi(kevsrobots) as unknown as Window['api']['github']
  // The modules-changed broadcast is Electron IPC on desktop; on the web the
  // fallback stubs made it a silent no-op, so a driver/instruments install
  // never refreshed the Packages panel's ON BOARD list or the device tree.
  // Bridge it with a window event — same-window is all the web build needs.
  const MODULES_EVENT = 'snakie:modules-changed'
  const modules = (w.api.modules ?? {}) as Record<string, unknown>
  // Real driver/library installs (#513): catalog + probe + install over the web
  // device — the fallback stub made every Modules-panel install fail silently.
  Object.assign(modules, createWebModulesApi())
  modules.notifyChanged = (): void => {
    window.dispatchEvent(new CustomEvent(MODULES_EVENT))
  }
  modules.onChanged = (cb: () => void): (() => void) => {
    const h = (): void => cb()
    window.addEventListener(MODULES_EVENT, h)
    return () => window.removeEventListener(MODULES_EVENT, h)
  }
  w.api.modules = modules as unknown as Window['api']['modules']
  // Real package installs (#776 follow-on): the curated list, PyPI search and a
  // download-then-write install, all on the page. The fallback stub returned
  // `ok:false` from `install`, so the Packages tab's Install button did nothing
  // at all in the browser. Hosts a page can't reach are refused by name — see
  // web-hosts.ts.
  const pkgs = (w.api.packages ?? {}) as Record<string, unknown>
  Object.assign(pkgs, createWebPackagesApi())
  w.api.packages = pkgs as unknown as Window['api']['packages']
  // Screenshots come from the Screen Capture API (browser tab picker) — the
  // Electron multi-window composite doesn't exist here.
  w.api.captureScreenshot = captureTabScreenshot as unknown as Window['api']['captureScreenshot']
  // External links (docs.snakie.org, etc.) open in a new browser tab — the Electron
  // `shell.openExternal` has no web equivalent, so the fallback was a silent no-op.
  w.api.openExternal = (async (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer')
  }) as unknown as Window['api']['openExternal']
  // Keep the page on the deployed build (#971). This also REGISTERS the service
  // worker: vite-plugin-pwa no longer injects a registration script, because the
  // one it injected had no update handling and its presence disabled
  // `registerType: 'autoUpdate'` outright. Main window only — the worker's scope
  // is the whole origin, so the pop-out windows are covered by this one
  // registration and would only duplicate it.
  w.api.updates = createWebUpdatesApi(version) as unknown as Window['api']['updates']
  // Ask AI with the person's own key, straight from the browser (#1407).
  w.api.llm = createWebLlmApi({
    session: safeStorage(() => window.sessionStorage),
    local: safeStorage(() => window.localStorage)
  }) as unknown as Window['api']['llm']
  // Python linting (#1615): ruff's WebAssembly build in a worker answers the
  // lint calls the editors make, in place of the desktop's Python plugin.
  // The rest of `plugins` keeps the fallback stub.
  const plugins = (w.api.plugins ?? {}) as Record<string, unknown>
  Object.assign(plugins, createWebLintApi())
  w.api.plugins = plugins as unknown as Window['api']['plugins']
  // The device namespace multiplexes the WASM simulator + real Web Serial boards.
  w.api.device = createWebDeviceRouter() as unknown as Window['api']['device']
  // Serve the bundled MicroPython library sources so the "Install library" banner
  // + its version check work on the web (the fallback returns '' → the install
  // failed with "library source unavailable"). The sim also auto-seeds these into
  // its VFS on connect (see the worker), so imports work without an install step.
  const instruments = (w.api.instruments ?? {}) as Record<string, unknown>
  instruments.librarySource = async (): Promise<string> => INSTRUMENTS_PY
  instruments.umbrellaSource = async (): Promise<string> => SNAKIE_PY
  instruments.turtleSource = async (): Promise<string> => TURTLE_PY
  // The Turtle instrument's last-drawn picture (#1003), held here in the EDITOR
  // window's closure — an instrument popup runs on this same `window.api` object
  // via the opener bridge (see web-instruments.ts), so this one variable is
  // already shared between the docked instrument and its detached popup with no
  // extra plumbing: whichever mounts next picks up exactly where the other left
  // off. Mirrors the desktop's main-process buffer (`src/main/index.ts`).
  let turtleStateSnapshot: unknown = null
  instruments.turtleStateGet = async (): Promise<unknown> => turtleStateSnapshot
  instruments.turtleStateSet = async (state: unknown): Promise<void> => {
    turtleStateSnapshot = state
  }
  w.api.instruments = instruments as unknown as Window['api']['instruments']
  // Serve the bundled Standard Parts library (read-only) so the board view can
  // resolve a placed part's shapes/pins — otherwise a wired servo shows only its
  // title (#475). Authoring/registry writes keep the honest fallback stub.
  const parts = (w.api.parts ?? {}) as Record<string, unknown>
  Object.assign(parts, createWebPartsApi())
  w.api.parts = parts as unknown as Window['api']['parts']
  // Local files via the File System Access API (Chromium), or — where the picker
  // doesn't exist but OPFS does (iPadOS Safari, #525) — an origin-private
  // `Projects/` folder in browser storage, so Open Folder / New robot work there
  // too. The robot.yml layer rides on the same backend (bindings/poses/urdf
  // link), so it's gated with it — elsewhere the honest fallback stub remains.
  if ('showDirectoryPicker' in window || opfsFallbackAvailable()) {
    const fs = createWebFsApi()
    w.api.fs = fs as unknown as Window['api']['fs']
    w.api.robot = createWebRobotApi(
      fs as unknown as WebRobotFs,
      webPartMeshes()
    ) as unknown as Window['api']['robot']
    // "Compile to .mpy" (#970). mpy-cross is WebAssembly, so the browser can run
    // it as well as the main process can — it was only ever wired to one of
    // them. Gated with the fs backend on purpose: a compile reads a `.py` from
    // the local file tree and writes the `.mpy` beside it, and without a folder
    // there is neither. Elsewhere the menu item keeps saying "(unavailable)".
    w.api.mpy = createWebMpyApi(fs as unknown as WebMpyFs) as unknown as Window['api']['mpy']
  }
  // Find & Replace (#146) is its own OS window on desktop. Here it floats inside
  // the page (FindPanel), on the same find contract; the fallback's no-op stub
  // made the Find button and Ctrl/Cmd-F do nothing.
  w.api.find = inPageFind() as unknown as Window['api']['find']
  // Board View popup (the desktop's floating BrowserWindow, as a browser window):
  // each side gets its half of the BroadcastChannel relay. AFTER the robot api
  // above, so the relay can wrap `robot.save` with the cross-window notify.
  if (kind === 'board') {
    installWebBoardWindow()
  } else {
    installWebBoardMain()
    // Undocking an instrument opens a real browser window running on THIS
    // window's device (#781). AFTER the board relay, which shares the same
    // `instruments` namespace.
    installWebInstrumentsMain()
    // And the console does the same (#810) — one window, no key.
    installWebConsoleMain()
  }
  // eslint-disable-next-line no-console
  console.info(
    '[Snakie] Web backend ready — press Run, then choose a USB board or the virtual board; ' +
      'Open Folder to edit local files.'
  )
  return true
}

/**
 * Connect the virtual board shortly after first render. Only called when the
 * user asked for it: a `?board=virtual` link, or a reload in a tab where they
 * already chose it (#1397, #1400). The delay lets the shell terminal mount its
 * data subscription first so the MicroPython banner lands on screen; the status
 * check keeps us from double-connecting if the user beat us to it.
 */
export function autoConnectSimulator(delayMs = 400): void {
  window.setTimeout(() => {
    void (async () => {
      try {
        const device = window.api.device
        const status = await device.getStatus()
        if (status.state === 'disconnected') await device.connect(VIRTUAL_PORT_PATH)
      } catch {
        // Auto-connect is best-effort — the manual Connect button still works.
      }
    })()
  }, delayMs)
}

/** A storage the browser may refuse (a private window, blocked site data). */
function safeStorage(get: () => Storage): Storage | null {
  try {
    return get()
  } catch {
    return null
  }
}
