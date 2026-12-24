/**
 * MY PARTS IN THE BROWSER (#652).
 * =============================================================================
 *
 * The desktop saves a part into `<parts>/my-parts/<id>/`. The browser has no
 * parts folder, so the Part Editor's Save had nowhere to go and failed. This
 * keeps the user's own parts in IndexedDB instead: one row per part, holding
 * the part as the editor hands it over (its photos ride along as data URLs).
 *
 * The store is written against a tiny backend so it is tested without a
 * browser; {@link idbPartsBackend} is the real one. A browser that refuses
 * storage (some private windows) still keeps parts for the visit, and the save
 * result says so in plain words.
 */
import type { PartDefinition, PartLibraryWithParts } from '../../../shared/part'

/** The library a user's own parts live in (mirrors `LOCAL_LIBRARY_ID` in main). */
export const WEB_MY_PARTS_ID = 'my-parts'

export interface MyPartsBackend {
  all(): Promise<PartDefinition[]>
  put(id: string, part: PartDefinition): Promise<void>
  remove(id: string): Promise<void>
}

export interface MyPartsWriteResult {
  ok: boolean
  error?: string
  id?: string
  libraryId?: string
  /** Saved, but only until this tab closes: the browser refused storage. */
  note?: string
}

/** The same id rule the desktop uses for a part's folder name. */
function partId(input: unknown): string {
  return String(input ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const DB_NAME = 'snakie-web-parts'
const STORE = 'parts'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('The parts store is busy in another tab.'))
  })
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode)
        const req = run(t.objectStore(STORE))
        t.oncomplete = () => {
          db.close()
          resolve(req.result)
        }
        t.onerror = () => {
          db.close()
          reject(t.error ?? req.error)
        }
        t.onabort = () => {
          db.close()
          reject(t.error ?? new Error('The browser stopped the save.'))
        }
      })
  )
}

/** The real backend: one IndexedDB row per part, keyed by its id. */
export function idbPartsBackend(): MyPartsBackend {
  return {
    all: () => tx<PartDefinition[]>('readonly', (s) => s.getAll() as IDBRequest<PartDefinition[]>),
    put: (id, part) => tx('readwrite', (s) => s.put(part, id)).then(() => undefined),
    remove: (id) => tx('readwrite', (s) => s.delete(id)).then(() => undefined)
  }
}

export interface MyPartsStore {
  /** My Parts as a library, or null while it holds nothing. */
  library(): Promise<PartLibraryWithParts | null>
  save(part: PartDefinition): Promise<MyPartsWriteResult>
  remove(id: string): Promise<MyPartsWriteResult>
}

/**
 * The user's own parts. Reads are cached after the first; a backend that fails
 * falls back to memory, so a part made in a private window is still usable
 * until the tab closes.
 */
export function createMyPartsStore(backend: MyPartsBackend, onChange: () => void): MyPartsStore {
  let cache: Map<string, PartDefinition> | null = null
  let kept = true
  const load = async (): Promise<Map<string, PartDefinition>> => {
    if (cache) return cache
    const map = new Map<string, PartDefinition>()
    try {
      for (const p of await backend.all()) if (p?.id) map.set(p.id, p)
    } catch {
      kept = false
    }
    cache = map
    return map
  }
  return {
    library: async () => {
      const map = await load()
      if (map.size === 0) return null
      return {
        id: WEB_MY_PARTS_ID,
        name: 'My Parts',
        description: 'Parts you made. They are kept in this browser.',
        source: 'local',
        parts: [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
      }
    },
    save: async (part) => {
      const id = partId(part?.id) || partId(part?.name)
      if (!id) return { ok: false, error: 'Give the part a name first, then save it.' }
      const map = await load()
      // `sourceHash` is the desktop's on-disk stamp; nothing to compare it to here.
      const stored: PartDefinition = { ...part, id }
      delete stored.sourceHash
      let note: string | undefined
      try {
        await backend.put(id, stored)
        kept = true
      } catch (err) {
        kept = false
        const full = (err as { name?: string } | null)?.name === 'QuotaExceededError'
        note = full
          ? 'This browser is out of storage, so the part is kept only until you close this tab. Free some space, then save again.'
          : 'This browser would not store the part (private browsing does this), so it is kept only until you close this tab.'
      }
      map.set(id, stored)
      onChange()
      return { ok: true, id, libraryId: WEB_MY_PARTS_ID, ...(note ? { note } : {}) }
    },
    remove: async (rawId) => {
      const id = partId(rawId)
      const map = await load()
      if (!map.has(id)) return { ok: true, id, libraryId: WEB_MY_PARTS_ID }
      try {
        if (kept) await backend.remove(id)
      } catch {
        return { ok: false, error: 'The browser would not delete the part. Try again.' }
      }
      map.delete(id)
      onChange()
      return { ok: true, id, libraryId: WEB_MY_PARTS_ID }
    }
  }
}
