/**
 * WHERE DOES AN AI CODE BLOCK GO? (#1407, Kev 2026-12-02)
 * =============================================================================
 *
 * Ask AI used to "Apply" a code block by replacing the whole file with it. Most
 * answers are a line or two, so that wiped the program. Now a block changes
 * only the lines it matches, and the button says which: "Change line 11".
 *
 * {@link planCodeChange} is pure: given the file and the block, it finds the
 * run of lines the block is a new version of.
 *   - 'lines': replace lines `from`..`to` (1-based, inclusive) with `text`,
 *     re-indented to sit where the old lines were.
 *   - 'file':  the block is the whole program (most of the file's lines, or
 *     the file is empty): replace it all.
 *   - 'same':  the block is already in the file; nothing to change.
 *   - 'insert': it matches nowhere; put it in at the cursor.
 */

export type CodeChange =
  | { kind: 'lines'; from: number; to: number; text: string }
  | { kind: 'file'; text: string }
  | { kind: 'same'; from: number; to: number }
  | { kind: 'insert'; text: string }

const norm = (l: string): string => l.trim().replace(/\s+/g, ' ')

function splitLines(s: string): string[] {
  return s.replace(/\r\n/g, '\n').split('\n')
}

/** Trim blank lines off both ends. */
function trimBlank(lines: string[]): string[] {
  let a = 0
  let b = lines.length
  while (a < b && !lines[a].trim()) a++
  while (b > a && !lines[b - 1].trim()) b--
  return lines.slice(a, b)
}

function tokens(l: string): string[] {
  return norm(l).match(/[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|\S/g) ?? []
}

/** How alike two lines are, 0..1 (token overlap, in order-agnostic bags). */
export function lineLikeness(a: string, b: string): number {
  if (norm(a) === norm(b)) return 1
  const ta = tokens(a)
  const tb = tokens(b)
  if (!ta.length || !tb.length) return 0
  const bag = new Map<string, number>()
  for (const t of ta) bag.set(t, (bag.get(t) ?? 0) + 1)
  let common = 0
  for (const t of tb) {
    const n = bag.get(t) ?? 0
    if (n > 0) {
      common++
      bag.set(t, n - 1)
    }
  }
  return (2 * common) / (ta.length + tb.length)
}

function indentOf(l: string): string {
  return /^[ \t]*/.exec(l)?.[0] ?? ''
}

/** Re-indent `block` so its first line sits at `indent`, keeping its shape. */
function reindent(block: string[], indent: string): string[] {
  const first = block.find((l) => l.trim()) ?? ''
  const have = indentOf(first)
  if (have === indent) return block
  return block.map((l) => {
    if (!l.trim()) return l
    const own = indentOf(l)
    if (own.startsWith(have)) return indent + own.slice(have.length) + l.slice(own.length)
    return indent + l.trimStart()
  })
}

export function planCodeChange(file: string, code: string): CodeChange {
  const block = trimBlank(splitLines(code))
  const text = block.join('\n')
  const lines = splitLines(file)
  const real = lines.filter((l) => l.trim()).length
  if (!block.length) return { kind: 'insert', text }
  if (real === 0) return { kind: 'file', text: text + '\n' }
  // A whole program: most of the file's lines, or it starts with its imports.
  const blockReal = block.filter((l) => l.trim()).length
  if (blockReal >= Math.max(4, Math.ceil(real * 0.6))) return { kind: 'file', text: text + '\n' }

  // Slide windows a little shorter and longer than the block over the file and
  // keep the most alike (lines matched in order).
  let best: { from: number; to: number; score: number } | null = null
  const n = block.length
  for (let len = Math.max(1, n - 2); len <= n + 2; len++) {
    for (let i = 0; i + len <= lines.length; i++) {
      const win = lines.slice(i, i + len)
      if (!win[0].trim() || !win[len - 1].trim()) continue
      // Line-by-line in order, allowing the shorter one to skip.
      const m = Math.max(len, n)
      let score = 0
      for (let k = 0, j = 0; k < n && j < len; ) {
        const s = lineLikeness(block[k], win[j])
        if (s >= 0.5) {
          score += s
          k++
          j++
        } else if (n - k > len - j) k++
        else j++
      }
      const avg = score / m
      if (!best || avg > best.score) best = { from: i + 1, to: i + len, score: avg }
    }
  }
  if (!best || best.score < 0.5) return { kind: 'insert', text }
  const old = lines.slice(best.from - 1, best.to)
  if (old.length === n && old.every((l, k) => norm(l) === norm(block[k])))
    return { kind: 'same', from: best.from, to: best.to }
  return {
    kind: 'lines',
    from: best.from,
    to: best.to,
    text: reindent(block, indentOf(old[0])).join('\n')
  }
}

/** The button's words for a change (#1407): "Change line 11". */
export function changeLabel(c: CodeChange, fileName?: string | null): string {
  switch (c.kind) {
    case 'lines':
      return c.from === c.to ? `Change line ${c.from}` : `Change lines ${c.from} to ${c.to}`
    case 'file':
      return fileName ? `Replace ${fileName}` : 'Replace the whole file'
    case 'same':
      return c.from === c.to ? `Show line ${c.from}` : `Show lines ${c.from} to ${c.to}`
    case 'insert':
      return 'Put in at the cursor'
  }
}

/** What the button says once done. */
export function changedLabel(c: CodeChange, fileName?: string | null): string {
  switch (c.kind) {
    case 'lines':
      return c.from === c.to ? `Changed line ${c.from}` : `Changed lines ${c.from} to ${c.to}`
    case 'file':
      return fileName ? `Replaced ${fileName}` : 'Replaced the file'
    case 'same':
      return 'Already in your code'
    case 'insert':
      return 'Put in'
  }
}
