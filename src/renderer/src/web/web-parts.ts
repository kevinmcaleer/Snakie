/**
 * WEB parts-library backend — epic #267 / #475.
 * =============================================================================
 *
 * Implements the read side of `window.api.parts` in the browser. The desktop
 * reads installed part libraries off disk (`examples/parts/snakie-standard` +
 * the user's `my-parts`); the browser has none, so we serve the bundled Standard
 * Parts library that the {@link ../../../../vite-plugin-standard-parts} plugin
 * inlined at build time (part geometry as JSON, images as emitted assets).
 *
 * This is what lets the board view resolve a placed part's shapes/pins — without
 * it, a wired-up servo renders as just its title. Only READ operations are real
 * (listLibraries + a no-op update check), plus the user's own parts, which are
 * kept in this browser by {@link ./web-my-parts} (#652).
 */
import standardLibraries, {
  bundledHashes,
  driverSources,
  meshUrls
} from 'virtual:snakie-standard-parts'
import type { PartDefinition, PartLibraryWithParts } from '../../../shared/part'
import { driverFileFallbacks, missingDriverFileMessage } from '../../../shared/part-driver-file'
import { fetchProductPage } from '../../../shared/product-page-fetch'
import {
  COMMUNITY_LIBRARY,
  catalogueFileUrl,
  fetchCatalogueIndex,
  fetchCommunityParts,
  fetchVerifiedUpdates
} from '../../../shared/part-community'
import { communityPartDefinition } from './community-part'
import { WEB_MY_PARTS_ID, createMyPartsStore, idbPartsBackend } from './web-my-parts'

interface DriverSourceResult {
  ok: boolean
  contents?: string
  error?: string
}

/** Decode one bundled driver. The plugin inlines them base64 so binary survives. */
function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * One part's driver file: the copy this build carries, or else the parts
 * catalogue's. A Community part, and one the catalogue made Verified after this
 * build, exist only there; without that their driver could never be installed
 * from the browser.
 */
async function driverBytes(
  libraryId: string,
  partId: string,
  source: string
): Promise<{ ok: boolean; bytes?: Uint8Array; error?: string }> {
  const file = String(source ?? '').trim()
  const { bundled, catalogueUrl } = driverFileFallbacks(libraryId, partId, file)
  const b64 = bundled ? (driverSources as Record<string, string>)[`${partId}/${file}`] : undefined
  if (b64 != null) return { ok: true, bytes: base64Bytes(b64) }
  if (catalogueUrl) {
    try {
      const res = await fetch(catalogueUrl, { signal: AbortSignal.timeout(15_000) })
      if (res.ok) return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()) }
    } catch {
      // offline or blocked: say so below
    }
  }
  return { ok: false, error: missingDriverFileMessage(file, { triedCatalogue: !!catalogueUrl }) }
}

/**
 * The bundled parts' 3-D models, for the web robot layer's `importPartMesh`:
 * which library they belong to, and each model's static asset URL.
 */
export function webPartMeshes(): { libraryId: string; urls: Record<string, string> } {
  const lib = (standardLibraries as PartLibraryWithParts[])[0]
  return { libraryId: lib?.id ?? 'snakie-standard', urls: liveMeshUrls }
}

/**
 * The 3-D model URLs, by `<partId>/<mesh>`. Starts as the bundled ones; a
 * Verified part the catalogue has changed points at the catalogue's copy of
 * its model instead (fetched only when someone opens or places it).
 */
const liveMeshUrls: Record<string, string> = { ...(meshUrls as Record<string, string>) }

/** Where a part's 3-D model can be fetched from in the browser, if anywhere. */
export function webPartMeshUrl(libraryId: string, partId: string, mesh: string): string | null {
  const lib = (standardLibraries as PartLibraryWithParts[])[0]
  if (libraryId !== (lib?.id ?? 'snakie-standard')) return null
  return liveMeshUrls[`${partId}/${mesh.trim()}`] ?? null
}

/** Build the read-only `parts` Api object (merged onto `window.api.parts`). */
export function createWebPartsApi(): Record<string, unknown> {
  const libraries = standardLibraries as PartLibraryWithParts[]
  // Community parts (#1440): fetched from the catalogue on demand and kept for
  // this visit. 3-D models are skipped here (they're big, and the web robot
  // layer only knows bundled ones); the desktop keeps the whole folder.
  let community: PartLibraryWithParts | null = null
  let syncing: Promise<{ ok: boolean; changed: boolean; count: number; error?: string }> | null =
    null
  const listeners = new Set<() => void>()
  // The user's own parts, kept in this browser (#652).
  const mine = createMyPartsStore(idbPartsBackend(), () => {
    for (const cb of listeners) cb()
  })
  // Verified parts the catalogue has changed since this build (#1436): the
  // catalogue's copy replaces the bundled one for this visit. Fixes there are
  // checked before they merge, so a merged fix shows here within minutes
  // instead of waiting for someone to copy it into Snakie.
  const updated = new Map<string, PartDefinition>()
  // Which catalogue version of each is held, so a re-check (the tab regaining
  // focus, the catalogue opening) only downloads parts that changed again.
  const updatedHash: Record<string, string> = {}
  let lastIndex: Awaited<ReturnType<typeof fetchCatalogueIndex>> = null
  const noModels = (f: string): boolean => !/\.(stl|glb)$/i.test(f)
  const syncVerified = async (index: Awaited<ReturnType<typeof fetchCatalogueIndex>>): Promise<boolean> => {
    if (!index) return false
    const res = await fetchVerifiedUpdates((u) => fetch(u), bundledHashes as Record<string, string>, {
      want: noModels,
      index,
      have: updatedHash
    })
    if (!res.ok) return false
    let changed = false
    // One the catalogue no longer differs on goes back to the bundled copy.
    for (const id of [...updated.keys()]) {
      if (res.wanted[id]) continue
      updated.delete(id)
      delete updatedHash[id]
      changed = true
    }
    for (const p of res.parts) {
      const def = communityPartDefinition(p)
      if (!def) continue
      updated.set(p.id, def)
      if (p.hash) updatedHash[p.id] = p.hash
      const mesh = typeof def.mesh === 'string' ? def.mesh.trim() : ''
      if (mesh) liveMeshUrls[`${p.id}/${mesh}`] = `${catalogueFileUrl(p.id, mesh)}?v=${p.hash ?? ''}`
      changed = true
    }
    return changed
  }
  const sync = async (): Promise<{
    ok: boolean
    changed: boolean
    count: number
    error?: string
  }> => {
    const index = await fetchCatalogueIndex((u) => fetch(u))
    if (index) lastIndex = index
    const verifiedChanged = await syncVerified(index).catch(() => false)
    if (verifiedChanged) for (const cb of listeners) cb()
    const res = await fetchCommunityParts((u) => fetch(u), { want: noModels, index })
    if (!res.ok)
      return { ok: false, changed: false, count: community?.parts.length ?? 0, error: res.error }
    const parts = res.parts
      .map(communityPartDefinition)
      .filter((p): p is PartDefinition => p !== null)
      .sort((a, b) => a.name.localeCompare(b.name))
    const before = JSON.stringify(community?.parts.map((p) => [p.id, p.version]) ?? null)
    community = { ...COMMUNITY_LIBRARY, parts }
    const changed = before !== JSON.stringify(parts.map((p) => [p.id, p.version]))
    if (changed) for (const cb of listeners) cb()
    return { ok: true, changed, count: parts.length }
  }
  return {
    listLibraries: async (): Promise<PartLibraryWithParts[]> => {
      const shipped =
        updated.size === 0
          ? libraries
          : libraries.map((lib, i) =>
              i === 0
                ? {
                    ...lib,
                    parts: [
                      ...lib.parts.map((p) => updated.get(p.id) ?? p),
                      // Verified in the catalogue since this build shipped.
                      ...[...updated.values()].filter((u) => !lib.parts.some((p) => p.id === u.id))
                    ]
                  }
                : lib
            )
      const own = await mine.library()
      return [...shipped, ...(community ? [community] : []), ...(own ? [own] : [])]
    },
    // Saving always lands in My Parts here: the Standard and Community
    // libraries are copies of the catalogue, not somewhere to write.
    savePart: (_libraryId: string | undefined, part: PartDefinition) => mine.save(part),
    deletePart: async (libraryId: string, partId: string) =>
      libraryId === WEB_MY_PARTS_ID
        ? mine.remove(partId)
        : { ok: false, error: 'Only your own parts can be deleted.' },
    catalogueIndex: async () => lastIndex,
    syncCommunity: () => {
      if (!syncing) syncing = sync().finally(() => (syncing = null))
      return syncing
    },
    onChanged: (cb: () => void): (() => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    // The browser can only read shops that allow it (CORS); the editor says so
    // and offers the photo route when one refuses.
    fetchProductPage: (url: string) => fetchProductPage(url, (u, init) => fetch(u, init)),
    // Serve a bundled part's driver file (e.g. sg90 → servo.py) so the
    // "install driver" banner works on the web (#475/#476 follow-up). The
    // desktop reads it off disk past the CSP; here it's inlined at build time.
    readDriverSource: async (
      libraryId: string,
      partId: string,
      source: string
    ): Promise<DriverSourceResult> => {
      const res = await driverBytes(libraryId, partId, source)
      return res.ok
        ? { ok: true, contents: new TextDecoder().decode(res.bytes) }
        : { ok: false, error: res.error }
    },
    readDriverSourceBytes: driverBytes,
    // #655: the files "beside the part" on the web are whatever the build
    // inlined into driverSources for that part id.
    listPartFiles: async (_libraryId: string, partId: string): Promise<string[]> =>
      Object.keys(driverSources as Record<string, string>)
        .filter((k) => k.startsWith(`${partId}/`))
        .map((k) => k.slice(partId.length + 1))
        .sort(),
    // Read-only on the web: no per-user library storage, nothing to update. The
    // bundled parts ARE the install here, so none can be edited or fall behind
    // (#643) and there is nothing a reset could restore.
    checkUpdates: async () => [],
    cachedUpdates: async () => [],
    // No filesystem in the browser, so there is no folder to name or reveal.
    partsFolder: async () => '',
    // The browser fetches a part's model by URL instead (#1436).
    meshUrl: async (libraryId: string, partId: string, mesh: string) =>
      webPartMeshUrl(libraryId, partId, mesh),
    bundledStatus: async () => [],
    resetToBundled: async () => ({ ok: false, error: 'Parts are read-only on the web.' }),
    // #741: linking a model copies a file into the part's folder, and there is
    // no folder here. The 3-D view still SHOWS a bundled part's model.
    importMesh: async () => ({
      ok: false,
      error: 'Linking a 3-D model needs the desktop app — parts are read-only on the web.'
    })
  }
}
