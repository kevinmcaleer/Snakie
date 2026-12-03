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
 * (listLibraries + a no-op update check); authoring/registry writes stay stubbed
 * (no per-user library storage on the web yet).
 */
import standardLibraries, { driverSources, meshUrls } from 'virtual:snakie-standard-parts'
import type { PartDefinition, PartLibraryWithParts } from '../../../shared/part'
import { fetchProductPage } from '../../../shared/product-page-fetch'
import { COMMUNITY_LIBRARY, fetchCommunityParts } from '../../../shared/part-community'
import { communityPartDefinition } from './community-part'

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
 * The bundled parts' 3-D models, for the web robot layer's `importPartMesh`:
 * which library they belong to, and each model's static asset URL.
 */
export function webPartMeshes(): { libraryId: string; urls: Record<string, string> } {
  const lib = (standardLibraries as PartLibraryWithParts[])[0]
  return { libraryId: lib?.id ?? 'snakie-standard', urls: meshUrls as Record<string, string> }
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
  const sync = async (): Promise<{
    ok: boolean
    changed: boolean
    count: number
    error?: string
  }> => {
    const res = await fetchCommunityParts((u) => fetch(u), {
      want: (f) => !/\.(stl|glb)$/i.test(f)
    })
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
    listLibraries: async (): Promise<PartLibraryWithParts[]> =>
      community ? [...libraries, community] : libraries,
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
      _libraryId: string,
      partId: string,
      source: string
    ): Promise<DriverSourceResult> => {
      // Base64 since #959, so a binary driver survives bundling. Decoded to text
      // here because that is what this channel promises; the byte channel below
      // is what the installer actually copies with.
      const b64 = (driverSources as Record<string, string>)[`${partId}/${source}`]
      return b64 != null
        ? { ok: true, contents: new TextDecoder().decode(base64Bytes(b64)) }
        : { ok: false, error: `No bundled driver "${source}" for ${partId}.` }
    },
    readDriverSourceBytes: async (
      _libraryId: string,
      partId: string,
      source: string
    ): Promise<{ ok: boolean; bytes?: Uint8Array; error?: string }> => {
      const b64 = (driverSources as Record<string, string>)[`${partId}/${source}`]
      return b64 != null
        ? { ok: true, bytes: base64Bytes(b64) }
        : { ok: false, error: `No bundled driver "${source}" for ${partId}.` }
    },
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
