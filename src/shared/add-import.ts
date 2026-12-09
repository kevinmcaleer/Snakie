/**
 * "+ Add import" from About this firmware's module list (#1597).
 *
 * Where an import line goes in a Python file: after the last top-of-file
 * import, or after the leading comments and docstring when there is none.
 * Already imported (the same line, or the name in an existing
 * `from module import …`) means nothing to do. Pure.
 */
export interface ImportEdit {
  /** 1-based line the new line is inserted BEFORE (`lines + 1` appends). */
  line: number
  text: string
}

/** The import statement for `member` of `module`, or the module itself. */
export function importStatement(module: string, member?: string): string {
  return member ? `from ${module} import ${member}` : `import ${module}`
}

export function addImportEdit(source: string, module: string, member?: string): ImportEdit | null {
  const lines = source.split(/\r?\n/)
  const text = importStatement(module, member)
  const esc = module.replace(/\./g, '\\.')
  for (const l of lines) {
    const t = l.trim()
    if (t === text) return null
    if (!member && new RegExp(`^import\\s+(.*,\\s*)?${esc}(\\s*,|\\s+as\\s|\\s*$)`).test(t)) return null
    if (member) {
      const m = new RegExp(`^from\\s+${esc}\\s+import\\s+(.+)$`).exec(t)
      if (m) {
        const names = m[1].replace(/[()]/g, '').split(',').map((n) => n.trim().split(/\s+as\s+/)[0])
        if (names.includes(member) || names.includes('*')) return null
      }
    }
  }
  let lastImport = -1
  let headerEnd = 0
  let inDoc: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (inDoc) {
      if (t.includes(inDoc)) {
        inDoc = null
        headerEnd = i + 1
      }
      continue
    }
    if (/^(import|from)\s/.test(lines[i])) {
      lastImport = i
      continue
    }
    if (t === '' || t.startsWith('#')) {
      if (lastImport < 0) headerEnd = i + 1
      continue
    }
    const q = /^("""|''')/.exec(t)
    if (q && lastImport < 0) {
      const rest = t.slice(3)
      if (rest.includes(q[1])) headerEnd = i + 1
      else inDoc = q[1]
      continue
    }
    break
  }
  if (lastImport >= 0) return { line: lastImport + 2, text }
  // Keep a blank line between the header comments and the import.
  let at = headerEnd
  while (at > 0 && lines[at - 1].trim() === '') at--
  return { line: at + 1, text }
}
