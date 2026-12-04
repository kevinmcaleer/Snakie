/**
 * MISSING IMPORTS, MARKED BEFORE RUN (#1457)
 * =============================================================================
 *
 * The Libraries provider knows what is on the board and what the catalogue
 * offers; the editor (lazy-loaded, with Monaco) draws the squiggles. This tiny
 * store is the bridge, so neither has to import the other: the provider
 * publishes a `lookup`, the editor reads it whenever the file or the board
 * changes.
 *
 * Only imports the catalogue KNOWS are marked: an unknown name might be the
 * user's own file, and a squiggle that says "install it" for that would be
 * wrong. And nothing is marked until a board has said what it has, so a
 * disconnected editor stays quiet.
 */

export interface MissingLibrary {
  /** The import as written. */
  importName: string
  /** The catalogue library that provides it. */
  library: string
  /** What it is, in a few words. */
  what: string
}

export type MissingLookup = (importName: string) => MissingLibrary | null

let lookup: MissingLookup | null = null
const listeners = new Set<() => void>()

export function setMissingLibraryLookup(fn: MissingLookup | null): void {
  lookup = fn
  for (const l of listeners) l()
}

export function getMissingLibraryLookup(): MissingLookup | null {
  return lookup
}

export function subscribeMissingLibraries(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** An import on a line, with its 1-based columns. */
export interface ImportSpan {
  name: string
  line: number
  startCol: number
  endCol: number
}

/** Every top-level module a Python file imports, with where it is written. */
export function importSpans(source: string): ImportSpan[] {
  const out: ImportSpan[] = []
  const lines = source.split(/\r?\n/)
  lines.forEach((text, i) => {
    const from = /^(\s*from\s+)([A-Za-z_][\w.]*)\s+import\b/.exec(text)
    if (from) {
      const start = from[1].length
      out.push({
        name: from[2],
        line: i + 1,
        startCol: start + 1,
        endCol: start + from[2].length + 1
      })
      return
    }
    const imp = /^(\s*import\s+)(.+)$/.exec(text)
    if (!imp) return
    let offset = imp[1].length
    for (const piece of imp[2].split(',')) {
      const lead = piece.length - piece.trimStart().length
      const name = /^[A-Za-z_][\w.]*/.exec(piece.trimStart())?.[0]
      if (name)
        out.push({
          name,
          line: i + 1,
          startCol: offset + lead + 1,
          endCol: offset + lead + name.length + 1
        })
      offset += piece.length + 1
    }
  })
  return out
}

/** The marker text for one missing library. */
export function missingMessage(m: MissingLibrary): string {
  const same = m.library.toLowerCase() === m.importName.toLowerCase()
  const from = same ? '' : ` It comes in the ${m.library} library.`
  return `${m.importName} isn't on your board yet (${m.what}).${from} Use the quick fix to install it.`
}

/** Window events the provider listens for: install by import name, open the catalogue. */
export const INSTALL_LIBRARY_EVENT = 'snakie:install-library'
export const OPEN_LIBRARY_CATALOG_EVENT = 'snakie:open-library-catalog'

export function requestLibraryInstall(name: string): void {
  window.dispatchEvent(new CustomEvent(INSTALL_LIBRARY_EVENT, { detail: { name } }))
}

export function requestLibraryCatalog(detail: { query?: string; focus?: string } = {}): void {
  window.dispatchEvent(new CustomEvent(OPEN_LIBRARY_CATALOG_EVENT, { detail }))
}
