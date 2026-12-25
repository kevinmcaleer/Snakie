/**
 * WHERE the folders kept in browser storage are, by path (`GitHub/<owner>/<name>`,
 * `Projects`), so a project can be found again on the next visit.
 *
 * A folder picked from the disk can only come back through its handle, kept in
 * IndexedDB (web-idb.ts). A browser-storage folder needs no handle, and must not
 * use one: WebKit didn't let a FileSystemHandle be cloned for years and added
 * cloning without storage first, so on an iPhone or iPad the handle is refused
 * (and the project forgotten) or reading it back is new, untested ground at the
 * worst moment, before the app has drawn anything.
 */
const PLACES_KEY = 'snakie.browserFolders'
const GITHUB_DIR = 'GitHub'
const RECENT_MAX = 12

interface Places {
  /** The folder open now, or null when it is one from the disk. */
  last: string[] | null
  /** Newest first. The last segment is the name the project's paths start with. */
  recent: string[][]
}

const isPlace = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && s.length > 0)

function read(): Places {
  try {
    const raw = JSON.parse(window.localStorage.getItem(PLACES_KEY) ?? '{}') as Partial<Places>
    return {
      last: isPlace(raw.last) ? raw.last : null,
      recent: Array.isArray(raw.recent) ? raw.recent.filter(isPlace) : []
    }
  } catch {
    return { last: null, recent: [] }
  }
}

function write(places: Places): void {
  try {
    window.localStorage.setItem(PLACES_KEY, JSON.stringify(places))
  } catch {
    /* storage off or full: the project just isn't reopened by itself */
  }
}

const nameOf = (place: string[]): string => place[place.length - 1]

/** `place` is now the open folder. */
export function rememberPlace(place: string[]): void {
  const others = read().recent.filter((p) => nameOf(p) !== nameOf(place))
  write({ last: place, recent: [place, ...others].slice(0, RECENT_MAX) })
}

/** A folder from the disk is open instead. One of the same name takes over in Recent. */
export function forgetLastPlace(name?: string): void {
  const { recent } = read()
  write({ last: null, recent: name ? recent.filter((p) => nameOf(p) !== name) : recent })
}

export function lastPlace(): string[] | null {
  return read().last
}

export function recentPlace(name: string): string[] | null {
  return read().recent.find((p) => nameOf(p) === name) ?? null
}

type Dir = {
  kind: string
  getDirectoryHandle(name: string): Promise<Dir>
  entries(): AsyncIterable<[string, Dir]>
}

/** Find a copy opened from GitHub before places were kept, by its name. */
export async function findCopy(name: string): Promise<string[] | null> {
  if (!name) return null
  try {
    const opfs = (await navigator.storage.getDirectory()) as unknown as Dir
    const github = await opfs.getDirectoryHandle(GITHUB_DIR)
    for await (const [owner, dir] of github.entries()) {
      if (dir.kind !== 'directory') continue
      const found = await dir.getDirectoryHandle(name).catch(() => null)
      if (found) return [GITHUB_DIR, owner, name]
    }
  } catch {
    /* nothing opened from GitHub here */
  }
  return null
}
