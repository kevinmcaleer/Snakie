import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { Dialect } from '../../../../shared/dialect'
import { useDeviceStatus } from '../../hooks/useDeviceStatus'
import { useDiscoveredModules } from '../../hooks/useDiscoveredModules'
import { firmwareOnlyNames } from '../../../../shared/module-discovery'
import { MODULES, modulesForDialect } from '../../../../shared/modules-catalog'
import {
  boardCaps,
  buildCatalogue,
  libraryForImport,
  libraryReplacing,
  type BoardCaps,
  type CataloguePartInput,
  type Library
} from '../../../../shared/libraries/catalogue'
import { snapshotIndex, type MipIndex } from '../../../../shared/libraries/mip-index'
import { isNewerVersion } from '../../../../shared/version-compare'
import { delScratch } from '../../../../shared/device-scratch'
import { VIRTUAL_PORT_PATH } from '../../../../shared/virtual-device'
import {
  buildVersionProbe,
  libEntryToPackage,
  parseVersionProbe,
  type BoardPackage
} from '../../lib/board-packages'
import { enqueueDeviceTask } from '../../lib/device-queue'
import { installStepReporter } from '../../lib/install-steps'
import { installPartDriver } from '../driver-install'
import { helpImportMembers } from '../part-imports'
import { correctImport, type ImportCorrection } from '../../../../shared/add-import'
import { requestBoard } from '../board-dialog-bus'
import { setVirtualChosen } from '../../lib/board-choice'
import { PARTS_CHANGED_EVENT } from '../PartsPanel'
import type { RequiredModule } from '../part-imports'
import type { InstallFileProgress } from '../../../../shared/install-file-progress'
import { LibraryCatalog } from './LibraryCatalog'
import {
  INSTALL_LIBRARY_EVENT,
  OPEN_LIBRARY_CATALOG_EVENT,
  setMissingLibraryLookup
} from './library-markers'
import { MICROPYTHON_BUILTINS } from '../../lib/board-packages'

/**
 * ONE PLACE THAT KNOWS ABOUT LIBRARIES (#1453)
 * =============================================================================
 *
 * The side panel, the full catalogue, the console's error card and the
 * editor's quick fix all ask the same questions: what is on the board, what
 * could go on it, and is something installing right now. They share this one
 * provider, so an install started from the error card shows its progress on
 * the catalogue's card, and the board is read once rather than four times.
 *
 * Installs reuse the three engines that already work (the host-side mip
 * resolver, the instrument driver installer and a part's own driver files),
 * each through the device queue, so two installs take turns at the port.
 *
 * Never a dead Install (Kev's rule): with no board, pressing Install puts the
 * library on a waiting list, asks for a board, and installs it the moment one
 * connects.
 */

export interface LibraryInstallState {
  status: 'installing' | 'done' | 'error'
  /** Files to write, once the plan is known. */
  total?: number
  /** Files written so far. */
  done?: number
  /** A plain sentence for an error. */
  message?: string
}

export interface FlashUsage {
  usedKb: number
  totalKb: number
}

/** A file in the board's root that isn't a library: someone's own module. */
export interface BoardOwnFile {
  name: string
  path: string
}

export interface LibraryOptions {
  overwrite: boolean
  mpy: boolean
  index: string
}

export interface OpenCatalogOptions {
  query?: string
  /** A library to open the peek on. */
  focus?: string
}

export interface LibrariesState {
  catalogue: Library[]
  /** When the micropython-lib list was read, or null for none yet. */
  indexUpdated: string | null
  connected: boolean
  virtual: boolean
  dialect: Dialect | null
  board: BoardCaps | null
  /** What is in /lib, or null when there is no board or it hasn't answered. */
  onBoard: BoardPackage[] | null
  ownFiles: BoardOwnFile[]
  flash: FlashUsage | null
  /** Modules the firmware has built in. */
  builtIn: string[]
  /** Libraries for the parts placed in this project, with the part names. */
  forParts: Library[]
  installs: Record<string, LibraryInstallState>
  /** Libraries waiting for a board. */
  waiting: Library[]
  /** The last library installed, for the "Run again" toast. */
  justInstalled: Library | null
  options: LibraryOptions
}

export interface LibrariesApi extends LibrariesState {
  install: (lib: Library) => void
  cancelWaiting: (id: string) => void
  remove: (pkg: BoardPackage) => Promise<void>
  /** The catalogue record for an installed package, if there is one. */
  libraryFor: (pkgName: string) => Library | null
  /** The newer version for an installed package, when the catalogue knows one. */
  updateFor: (pkg: BoardPackage) => string | null
  /** Whether a library is on the board (in /lib, or built in). */
  isOnBoard: (lib: Library) => boolean
  findForImport: (importName: string) => Library | null
  /** The right line for an import the board refused because it is misspelt
   *  (`import Servo` for the servo library), or null. */
  correctImport: (source: string, importName: string) => ImportCorrection | null
  /** The board library standing in for a computer-only import (scservo_sdk -> sts_servo). */
  findReplacement: (importName: string) => Library | null
  dismissJustInstalled: () => void
  setOptions: (o: Partial<LibraryOptions>) => void
  connectBoard: () => void
  useVirtualBoard: () => void
  refreshBoard: () => void
  openCatalog: (o?: OpenCatalogOptions) => void
  closeCatalog: () => void
}

const Ctx = createContext<LibrariesApi | null>(null)

/** The shared library state. Outside the provider (tests, embeds) it is null. */
export function useLibraries(): LibrariesApi | null {
  return useContext(Ctx)
}

/** Library ids by board package name: the id is the import name, lowercased. */
const keyOf = (s: string): string => s.toLowerCase()

export function LibrariesProvider({
  requiredModules,
  children
}: {
  requiredModules: readonly RequiredModule[]
  children: ReactNode
}): JSX.Element {
  const status = useDeviceStatus()
  const connected = status.state === 'connected'
  const virtual = connected && status.path === VIRTUAL_PORT_PATH
  const dialect = connected ? (status.runtime?.dialect ?? null) : null
  const board = useMemo(
    () => (connected ? boardCaps(status.runtime?.machine) : null),
    [connected, status.runtime?.machine]
  )

  // --- The catalogue ---------------------------------------------------------
  const [index, setIndex] = useState<MipIndex>(() => snapshotIndex())
  const [parts, setParts] = useState<CataloguePartInput[]>([])
  const [partsNonce, setPartsNonce] = useState(0)
  const liveTried = useRef(false)

  const refreshIndex = useCallback((): void => {
    if (liveTried.current) return
    liveTried.current = true
    void window.api.packages
      .libraryIndex?.()
      .then((live) => {
        if (live && live.packages.length > 0) setIndex(live)
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    const bump = (): void => setPartsNonce((n) => n + 1)
    window.addEventListener(PARTS_CHANGED_EVENT, bump)
    return () => window.removeEventListener(PARTS_CHANGED_EVENT, bump)
  }, [])
  useEffect(() => {
    let active = true
    window.api.parts
      .listLibraries()
      .then((libs) => {
        if (!active) return
        const out: CataloguePartInput[] = []
        for (const lib of libs)
          for (const p of lib.parts ?? [])
            if (p.library?.module)
              out.push({
                libraryId: lib.id,
                id: p.id,
                name: p.name,
                imageData: p.imageData,
                library: p.library,
                members: helpImportMembers(p.helpText, p.library.module),
                drivers: p.drivers,
                description: p.description
              })
        setParts(out)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [partsNonce])

  const catalogue = useMemo(
    () =>
      buildCatalogue({
        index: dialect === 'circuitpython' ? [] : index.packages,
        modules: modulesForDialect(dialect ?? undefined, MODULES),
        parts
      }),
    [index, parts, dialect]
  )
  const byId = useMemo(() => new Map(catalogue.map((l) => [l.id, l])), [catalogue])

  // --- The board -------------------------------------------------------------
  const [onBoard, setOnBoard] = useState<BoardPackage[] | null>(null)
  const [ownFiles, setOwnFiles] = useState<BoardOwnFile[]>([])
  const [flash, setFlash] = useState<FlashUsage | null>(null)
  const [boardNonce, setBoardNonce] = useState(0)
  const refreshBoard = useCallback(() => setBoardNonce((n) => n + 1), [])
  useEffect(() => window.api.modules.onChanged(refreshBoard), [refreshBoard])

  useEffect(() => {
    if (!connected) {
      setOnBoard(null)
      setOwnFiles([])
      setFlash(null)
      return
    }
    let active = true
    void (async (): Promise<void> => {
      // /lib, with versions read from the files without importing them.
      let pkgs: BoardPackage[] = []
      try {
        pkgs = (await window.api.device.listDir('/lib'))
          .map((e) => libEntryToPackage(e))
          .filter((x): x is BoardPackage => x !== null)
        if (pkgs.length > 0) {
          try {
            const versions = parseVersionProbe(
              await window.api.device.eval(buildVersionProbe(pkgs))
            )
            for (const p of pkgs) if (versions[p.name]) p.version = versions[p.name]
          } catch {
            /* versions are best-effort */
          }
        }
      } catch {
        pkgs = [] // no /lib yet
      }
      if (active) setOnBoard(pkgs.sort((a, b) => a.name.localeCompare(b.name)))
      // The board's own .py files (copied from a project), not main/boot.
      try {
        const root = await window.api.device.listDir('/')
        const own = root
          .filter((e) => !e.isDir && /\.py$/.test(e.name) && !/^(main|boot|code)\.py$/.test(e.name))
          .map((e) => ({ name: e.name, path: `/${e.name}` }))
        if (active) setOwnFiles(own)
      } catch {
        if (active) setOwnFiles([])
      }
      // Storage, via os.statvfs.
      try {
        const out = await window.api.device.eval(
          [
            'import os',
            "_snk_s=os.statvfs('/')",
            'print(_snk_s[1]*_snk_s[2], _snk_s[1]*(_snk_s[2]-(_snk_s[4] if _snk_s[4] else _snk_s[3])))',
            delScratch('_snk_s')
          ].join('\n')
        )
        const [total, used] = out.trim().split(/\s+/).map(Number)
        if (active)
          setFlash(
            Number.isFinite(total) && Number.isFinite(used) && total > 0
              ? { usedKb: Math.round(used / 1024), totalKb: Math.round(total / 1024) }
              : null
          )
      } catch {
        if (active) setFlash(null)
      }
    })()
    return () => {
      active = false
    }
  }, [connected, status.path, boardNonce])

  const discovery = useDiscoveredModules(connected)
  const builtIn = useMemo(() => firmwareOnlyNames(discovery.found).sort(), [discovery.found])

  // --- Installs ----------------------------------------------------------------
  const [installs, setInstalls] = useState<Record<string, LibraryInstallState>>({})
  const [waiting, setWaiting] = useState<Library[]>([])
  const [justInstalled, setJustInstalled] = useState<Library | null>(null)
  const [options, setOptionsState] = useState<LibraryOptions>({
    overwrite: true,
    mpy: false,
    index: ''
  })
  const optionsRef = useRef(options)
  optionsRef.current = options

  const patch = useCallback((id: string, s: LibraryInstallState | null): void => {
    setInstalls((prev) => {
      const next = { ...prev }
      if (s) next[id] = s
      else delete next[id]
      return next
    })
  }, [])

  const runInstall = useCallback(
    async (lib: Library): Promise<void> => {
      patch(lib.id, { status: 'installing' })
      const onProgress = (p: InstallFileProgress): void => {
        if (p.files) patch(lib.id, { status: 'installing', total: p.files.length, done: 0 })
        else if (p.fileIndex !== undefined && p.fileState === 'done')
          setInstalls((prev) => {
            const cur = prev[lib.id]
            if (!cur || cur.status !== 'installing') return prev
            return { ...prev, [lib.id]: { ...cur, done: (p.fileIndex ?? 0) + 1 } }
          })
      }
      try {
        let ok = true
        let message = ''
        const route = lib.install
        if (route.kind === 'package') {
          const o = optionsRef.current
          const res = await enqueueDeviceTask({
            key: `package:${route.spec}`,
            label: `Installing ${lib.name}`,
            run: (ctx) =>
              window.api.packages.install(
                route.spec,
                { overwrite: o.overwrite, mpy: o.mpy, index: o.index.trim() || undefined },
                installStepReporter(ctx, onProgress)
              )
          })
          ok = res.ok
          message = res.log
        } else if (route.kind === 'module') {
          const res = await enqueueDeviceTask({
            key: `module:${route.id}`,
            label: `Installing ${lib.title ?? lib.name}`,
            run: (ctx) => window.api.modules.install(route.id, installStepReporter(ctx, onProgress))
          })
          ok = res.ok
          message = res.log
        } else {
          patch(lib.id, { status: 'installing', total: route.drivers.length, done: 0 })
          for (const [i, d] of route.drivers.entries()) {
            const res = await installPartDriver(route.libraryId, route.partId, d)
            if (!res.ok) {
              ok = false
              message = res.message || `Couldn't copy ${d.label ?? d.source} to the board.`
              break
            }
            patch(lib.id, { status: 'installing', total: route.drivers.length, done: i + 1 })
          }
        }
        if (ok) {
          patch(lib.id, { status: 'done' })
          setJustInstalled(lib)
          window.api.modules.notifyChanged()
        } else {
          patch(lib.id, { status: 'error', message: plainError(message, lib) })
        }
      } catch (err) {
        patch(lib.id, {
          status: 'error',
          message: plainError(err instanceof Error ? err.message : String(err), lib)
        })
      } finally {
        refreshBoard()
      }
    },
    [patch, refreshBoard]
  )

  const install = useCallback(
    (lib: Library): void => {
      if (installs[lib.id]?.status === 'installing') return
      if (connected) {
        void runInstall(lib)
        return
      }
      setWaiting((w) => (w.some((x) => x.id === lib.id) ? w : [...w, lib]))
    },
    [connected, installs, runInstall]
  )

  // A board arrived: install everything that was waiting, in order.
  useEffect(() => {
    if (!connected || waiting.length === 0) return
    const todo = waiting
    setWaiting([])
    for (const lib of todo) void runInstall(lib)
  }, [connected, waiting, runInstall])

  // The editor's quick fix asks by import name.
  useEffect(() => {
    const onInstall = (e: Event): void => {
      const name = (e as CustomEvent<{ name?: string }>).detail?.name
      const lib = name ? libraryForImport(catalogue, name) : null
      if (lib) install(lib)
    }
    window.addEventListener(INSTALL_LIBRARY_EVENT, onInstall)
    return () => window.removeEventListener(INSTALL_LIBRARY_EVENT, onInstall)
  }, [catalogue, install])

  const remove = useCallback(
    async (pkg: BoardPackage): Promise<void> => {
      try {
        await window.api.device.remove(pkg.path)
        window.api.modules.notifyChanged()
      } finally {
        patch(keyOf(pkg.name), null)
        refreshBoard()
      }
    },
    [patch, refreshBoard]
  )

  // --- Lookups ---------------------------------------------------------------
  const libraryFor = useCallback(
    (pkgName: string): Library | null => byId.get(keyOf(pkgName)) ?? null,
    [byId]
  )
  const updateFor = useCallback(
    (pkg: BoardPackage): string | null => {
      const lib = byId.get(keyOf(pkg.name))
      // No version on the board means we can't tell: no badge (Kev's pick).
      if (!lib?.version || !pkg.version) return null
      return isNewerVersion(lib.version, pkg.version) ? lib.version : null
    },
    [byId]
  )
  const onBoardNames = useMemo(() => {
    const s = new Set<string>()
    for (const p of onBoard ?? []) s.add(keyOf(p.name))
    for (const b of builtIn) s.add(keyOf(b))
    return s
  }, [onBoard, builtIn])
  const isOnBoard = useCallback(
    (lib: Library): boolean =>
      onBoardNames.has(lib.id) ||
      onBoardNames.has(lib.id.split('.')[0]) ||
      installs[lib.id]?.status === 'done',
    [onBoardNames, installs]
  )
  const findForImport = useCallback(
    (name: string): Library | null => libraryForImport(catalogue, name),
    [catalogue]
  )
  const fixImport = useCallback(
    (source: string, name: string): ImportCorrection | null =>
      correctImport(
        source,
        // Parts first: their help pages say which names to import.
        [
          ...parts.map((p) => ({ module: p.library?.module ?? '', members: p.members })),
          ...catalogue.map((l) => ({ module: l.name }))
        ],
        name
      ),
    [parts, catalogue]
  )
  const findReplacement = useCallback(
    (name: string): Library | null => libraryReplacing(catalogue, name),
    [catalogue]
  )

  // The editor's missing-import squiggles (#1457): only once the board has
  // said what it has, and only for libraries the catalogue knows.
  useEffect(() => {
    if (!connected || onBoard === null) {
      setMissingLibraryLookup(null)
      return
    }
    const have = new Set<string>(MICROPYTHON_BUILTINS)
    for (const b of builtIn) have.add(keyOf(b))
    for (const p of onBoard) have.add(keyOf(p.name))
    for (const f of ownFiles) have.add(keyOf(f.name.replace(/\.py$/, '')))
    for (const [id, st] of Object.entries(installs))
      if (st.status === 'done') have.add(id.split('.')[0])
    setMissingLibraryLookup((imp) => {
      const lower = keyOf(imp)
      if (have.has(lower) || have.has(lower.split('.')[0])) return null
      const lib = libraryForImport(catalogue, imp)
      if (!lib) return null
      return {
        importName: imp,
        library: lib.name,
        what:
          lib.title ??
          (lib.parts[0]
            ? `the ${lib.parts[0].name} driver`
            : lib.description.replace(/\.$/, '') || 'a library')
      }
    })
  }, [connected, onBoard, builtIn, ownFiles, installs, catalogue])
  useEffect(() => () => setMissingLibraryLookup(null), [])

  const forParts = useMemo(() => {
    const out: Library[] = []
    for (const r of requiredModules) {
      const lib = byId.get(keyOf(r.module))
      if (lib && !out.includes(lib)) out.push(lib)
    }
    return out
  }, [requiredModules, byId])

  // --- The catalogue overlay ---------------------------------------------------
  const [catalog, setCatalog] = useState<OpenCatalogOptions | null>(null)
  const openCatalog = useCallback(
    (o: OpenCatalogOptions = {}): void => {
      refreshIndex()
      setCatalog({ ...o })
    },
    [refreshIndex]
  )
  const closeCatalog = useCallback(() => setCatalog(null), [])
  useEffect(() => {
    const onOpen = (e: Event): void =>
      openCatalog((e as CustomEvent<OpenCatalogOptions>).detail ?? {})
    window.addEventListener(OPEN_LIBRARY_CATALOG_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_LIBRARY_CATALOG_EVENT, onOpen)
  }, [openCatalog])
  // The side panel also reads the live list once it is shown.
  useEffect(() => {
    if (connected) refreshIndex()
  }, [connected, refreshIndex])

  const api: LibrariesApi = {
    catalogue,
    indexUpdated: index.updated,
    connected,
    virtual,
    dialect: dialect ?? null,
    board,
    onBoard,
    ownFiles,
    flash,
    builtIn,
    forParts,
    installs,
    waiting,
    justInstalled,
    options,
    install,
    cancelWaiting: (id) => setWaiting((w) => w.filter((x) => x.id !== id)),
    remove,
    libraryFor,
    updateFor,
    isOnBoard,
    findForImport,
    findReplacement,
    correctImport: fixImport,
    dismissJustInstalled: () => setJustInstalled(null),
    setOptions: (o) => setOptionsState((prev) => ({ ...prev, ...o })),
    connectBoard: () => void requestBoard('notfound'),
    useVirtualBoard: () => {
      setVirtualChosen(true)
      void window.api.device.connect(VIRTUAL_PORT_PATH).catch(() => undefined)
    },
    refreshBoard,
    openCatalog,
    closeCatalog
  }

  return (
    <Ctx.Provider value={api}>
      {children}
      {catalog && <LibraryCatalog initial={catalog} onClose={closeCatalog} />}
    </Ctx.Provider>
  )
}

/** One plain sentence for a failed install; the raw log goes to the device queue's details. */
export function plainError(log: string, lib: Library): string {
  const first = log
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean)
  if (!first) return `${lib.name} didn't install. Check the board is still connected and try again.`
  return first.length > 160 ? `${first.slice(0, 157)}…` : first
}
