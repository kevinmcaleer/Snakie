/**
 * One fingerprint per part folder, so Snakie can tell when the catalogue's copy
 * of a Verified part differs from the one it ships (epic #1436).
 * =============================================================================
 *
 * The catalogue's index Action, Snakie's web build and the desktop all hash a
 * part folder the same way: every file (dot-files skipped), sorted by path,
 * written out like `sha256sum` does (`<sha256>  <path>` per line), and that text
 * hashed once more. Two folders with the same files get the same hash whatever
 * machine or filesystem order they came from.
 *
 * Pure: callers hand in each file's sha256, so this runs anywhere. The Node
 * side (which reads the files and hashes them) is `partFolderHash` in
 * `part-content-hash-node.ts`.
 */

/** Whether a file in a part folder counts towards its hash. */
export function hashedFile(path: string): boolean {
  return path !== '' && !path.split('/').some((s) => s === '' || s.startsWith('.'))
}

/** The text a part's hash is taken over: one `<sha256>  <path>` line per file. */
export function partHashText(files: Array<{ path: string; sha256: string }>): string {
  return files
    .filter((f) => hashedFile(f.path))
    .map((f) => ({ path: f.path.split('\\').join('/'), sha256: f.sha256.toLowerCase() }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => `${f.sha256}  ${f.path}\n`)
    .join('')
}
