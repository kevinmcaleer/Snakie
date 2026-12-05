/**
 * Parts Library + Part Editor IPC layer (#129 / #130).
 *
 * Mirrors the Board View's IPC module: the renderer has no filesystem/network,
 * so every parts operation is an `invoke` handled here. All handlers return a
 * serialisable value (data, or a `{ ok, error }` {@link WriteResult}) and NEVER
 * throw across the bridge.
 *
 *   parts:listLibraries  → installed libraries + their parts (image inlined)
 *   parts:openPartsFolder → reveal <userData>/parts in the OS file manager
 *   parts:partsFolder     → the absolute path of <userData>/parts (shown in the editor)
 *   parts:savePart        → write a part's parts.yml + image asset
 *   parts:deletePart      → delete a part folder
 *   parts:createLibrary   → create an empty library (manifest)
 *   parts:deleteLibrary   → delete a whole library folder
 *   parts:fetchRegistry   → fetch the master community registry
 *   parts:installLibrary  → clone a registry library into the parts folder
 *   parts:checkUpdates    → which installed libraries have a newer registry version
 *   parts:bundledStatus   → per bundled part: edited? behind the shipped bundle?
 *   parts:resetToBundled  → restore one bundled part to the version this app ships
 *   parts:importMesh      → copy a chosen STL/DAE into the part's own folder (#741)
 *   parts:fetchProductPage → read a shop page into a starting point for a new part
 */

import { BrowserWindow, dialog, ipcMain, net, shell } from 'electron'
import { promises as fsp } from 'fs'
import { MESH_EXTENSIONS } from '../../shared/part-mesh-file'
import {
  LOCAL_LIBRARY_ID,
  bundledPartStatuses,
  createLibrary,
  deleteLibrary,
  deletePart,
  ensureLibrary,
  importPartMesh,
  partsDir,
  type MeshImportResult,
  promoteToStandard,
  publishStandardLibrary,
  readDriverSource,
  readDriverSourceBytes,
  listPartDriverFiles,
  readLibraries,
  resetPartToBundled,
  seedStandardLibrary,
  writePart
} from './library'
import { checkUpdates, fetchRegistry, installLibrary } from './registry'
import { fetchProductPage } from '../../shared/product-page-fetch'
import { lastCatalogueIndex, syncCommunityParts } from './community'
import type { LibraryUpdate, PartDefinition, PartLibrary, RegistryEntry } from '../../shared/part'

/** Result of the most recent update check — primed once on startup (#194) so the
 *  parts UI can show an "update available" indicator instantly. */
let cachedUpdates: LibraryUpdate[] = []

/** Tell every OTHER window that the parts/libraries on disk changed, so their
 *  cached board list + pin dropdowns (I²C-detect) refresh without an app reload.
 *  The originating window updates itself via its own PARTS_CHANGED_EVENT. */
function broadcastPartsChanged(exceptSenderId?: number): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w.webContents.id !== exceptSenderId) {
      w.webContents.send('parts:didChange')
    }
  }
}

/** Payload for `parts:savePart`. */
interface SavePartArgs {
  libraryId?: string
  part: PartDefinition
  /** The folder the part was OPENED from (#787) — so a linked model left behind
   *  there follows the part when the save lands in a different one. */
  assetsFrom?: { libraryId?: string; partId?: string }
}

/** Payload for `parts:deletePart`. */
interface DeletePartArgs {
  libraryId: string
  partId: string
}

/** Register every Parts IPC handler. Idempotent enough for one-time setup. */
export function registerPartsIpc(): void {
  // Seed the bundled Standard Boards library before the first listing, so the
  // board selector has its canonical boards on a fresh install (idempotent).
  ipcMain.handle('parts:listLibraries', async () => {
    await seedStandardLibrary()
    return readLibraries()
  })

  // Community parts from the catalogue (#1440): mirrored into their own library
  // folder, then every window reloads its parts when anything changed.
  ipcMain.handle('parts:syncCommunity', async () => {
    const res = await syncCommunityParts()
    if (res.changed) broadcastPartsChanged()
    return res
  })

  // The last catalogue index (#1445): credits, badges and use counts on the
  // part page, and the version a project pins.
  ipcMain.handle('parts:catalogueIndex', () => lastCatalogueIndex())

  // #633: the Part Editor shows WHERE a saved part lands, so "My Parts" is a
  // place on disk rather than an abstraction.
  ipcMain.handle('parts:partsFolder', () => partsDir())

  // The guided Part editor's "Paste a product page" start. Main fetches it, so
  // the shop's CORS headers don't matter on the desktop.
  ipcMain.handle('parts:fetchProductPage', (_e, url: string) => fetchProductPage(url, (u, init) => net.fetch(u, init)))

  ipcMain.handle('parts:openPartsFolder', async () => {
    const dir = partsDir()
    try {
      await fsp.mkdir(dir, { recursive: true })
    } catch {
      // Best effort — still try to reveal it.
    }
    await shell.openPath(dir)
  })

  ipcMain.handle('parts:savePart', async (e, args: SavePartArgs) => {
    const libraryId = args?.libraryId?.trim() || LOCAL_LIBRARY_ID
    // Auto-provision the local "my-parts" library so a first save just works.
    if (libraryId === LOCAL_LIBRARY_ID) {
      await ensureLibrary({
        id: LOCAL_LIBRARY_ID,
        name: 'My Parts',
        description: 'Parts you authored in the Part Editor.',
        version: '0.1.0',
        source: 'local'
      })
    } else {
      await ensureLibrary({ id: libraryId, name: libraryId })
    }
    const res = await writePart(libraryId, args.part, { assetsFrom: args?.assetsFrom })
    broadcastPartsChanged(e.sender.id)
    return res
  })

  ipcMain.handle('parts:deletePart', async (e, args: DeletePartArgs) => {
    const res = await deletePart(args?.libraryId ?? '', args?.partId ?? '')
    broadcastPartsChanged(e.sender.id)
    return res
  })

  ipcMain.handle('parts:promoteToStandard', async (e, args: { libraryId: string; partId: string }) => {
    const res = await promoteToStandard(args?.libraryId ?? '', args?.partId ?? '')
    broadcastPartsChanged(e.sender.id)
    return res
  })

  ipcMain.handle('parts:publishStandard', (_e, message?: string) =>
    publishStandardLibrary(message || undefined)
  )

  ipcMain.handle('parts:createLibrary', async (e, meta: PartLibrary) => {
    const res = await createLibrary(meta)
    broadcastPartsChanged(e.sender.id)
    return res
  })

  ipcMain.handle('parts:deleteLibrary', async (e, libraryId: string) => {
    const res = await deleteLibrary(libraryId)
    broadcastPartsChanged(e.sender.id)
    return res
  })

  ipcMain.handle(
    'parts:readDriverSource',
    (_e, args: { libraryId: string; partId: string; source: string }) =>
      readDriverSource(args?.libraryId ?? '', args?.partId ?? '', args?.source ?? '')
  )

  // The BYTE reader (#959) — what the installer uses, so a `.mpy` driver is
  // copied rather than utf-8 mangled on the way to the board.
  ipcMain.handle(
    'parts:readDriverSourceBytes',
    (_e, args: { libraryId: string; partId: string; source: string }) =>
      readDriverSourceBytes(args?.libraryId ?? '', args?.partId ?? '', args?.source ?? '')
  )

  // #655: the .py/.mpy files shipped beside a part's parts.yml, so the Part
  // Editor's Drivers section can offer them and flag a source that isn't there.
  ipcMain.handle('parts:listPartFiles', (_e, args: { libraryId: string; partId: string }) =>
    listPartDriverFiles(args?.libraryId ?? '', args?.partId ?? '')
  )

  // #741: link a 3-D model to the part being edited — a native picker (skipped
  // when the renderer already has a path), then a copy INTO the part's own
  // folder. The copy is the point: the mesh has to travel with the part.
  ipcMain.handle(
    'parts:importMesh',
    async (
      e,
      args: { libraryId: string; partId: string; source?: string; replaces?: string }
    ): Promise<MeshImportResult & { cancelled?: boolean }> => {
      try {
        let source = args?.source?.trim()
        if (!source) {
          const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
          const opts = {
            title: 'Link a 3-D model',
            properties: ['openFile' as const],
            filters: [
              { name: '3D model', extensions: [...MESH_EXTENSIONS] },
              { name: 'All files', extensions: ['*'] }
            ]
          }
          const picked = win
            ? await dialog.showOpenDialog(win, opts)
            : await dialog.showOpenDialog(opts)
          if (picked.canceled || picked.filePaths.length === 0) return { ok: false, cancelled: true }
          source = picked.filePaths[0]
        }
        // NB: no `parts:didChange` broadcast. This writes an asset beside
        // `parts.yml` and changes nothing another window can see until the part
        // is SAVED — and that save broadcasts. Refreshing every window here
        // would reset their selections for nothing.
        return await importPartMesh(
          args?.libraryId ?? '',
          args?.partId ?? '',
          source,
          args?.replaces || undefined
        )
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    }
  )

  // #643: which bundled parts the user has edited, and which the app now ships a
  // newer version of — the data behind the "bundled version available" badge.
  ipcMain.handle('parts:bundledStatus', () => bundledPartStatuses())

  ipcMain.handle('parts:resetToBundled', async (e, partId: string) => {
    const res = await resetPartToBundled(partId ?? '')
    if (res.ok) broadcastPartsChanged(e.sender.id)
    return res
  })

  ipcMain.handle('parts:fetchRegistry', (_e, url?: string) => fetchRegistry(url || undefined))

  ipcMain.handle('parts:installLibrary', async (e, entry: RegistryEntry) => {
    const res = await installLibrary(entry)
    broadcastPartsChanged(e.sender.id)
    return res
  })

  ipcMain.handle('parts:checkUpdates', async (_e, url?: string) => {
    cachedUpdates = await checkUpdates(url || undefined)
    return cachedUpdates
  })

  ipcMain.handle('parts:cachedUpdates', () => cachedUpdates)

  // On startup (#194): check GitHub for newer library versions — including the
  // Standard library — once, in the background, and cache the result so the parts
  // UI shows the indicator immediately. Failures (offline) are swallowed.
  void checkUpdates()
    .then((u) => {
      cachedUpdates = u
      const n = u.filter((x) => x.updateAvailable).length
      if (n > 0) console.log(`[parts] ${n} library update(s) available`)
    })
    .catch(() => undefined)
}
