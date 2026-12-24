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

/** A library as the code should import it, and the names its docs import from it. */
export interface ImportableLibrary {
  module: string
  members?: readonly string[]
}

/** A wrong import line and the line it should be. */
export interface ImportCorrection {
  /** The library it was meant to name. */
  module: string
  /** 1-based line of the wrong import. */
  line: number
  from: string
  to: string
}

/**
 * The line `import Servo` should have been: `from servo import Servo`.
 *
 * Catches a library written with the wrong capitals and a class imported as if
 * it were a library. `name` limits it to the import the board refused. Lines
 * importing several things at once are left alone, and so is anything a library
 * really is called.
 */
export function correctImport(
  source: string,
  libraries: readonly ImportableLibrary[],
  name?: string
): ImportCorrection | null {
  const lines = source.split(/\r?\n/)
  for (const [i, text] of lines.entries()) {
    const m =
      /^(from)\s+(\w+)\s+(import\s+.+)$/.exec(text.trim()) ??
      /^(import)\s+(\w+)(\s+as\s+\w+)?\s*(?:#.*)?$/.exec(text.trim())
    if (!m) continue
    const [, kind, wrote, rest] = m
    if ((name && wrote !== name) || libraries.some((l) => l.module === wrote)) continue
    const same = (n: string): boolean => n.toLowerCase() === wrote.toLowerCase()
    const lib =
      libraries.find((l) => same(l.module) && l.members?.some(same)) ??
      libraries.find((l) => same(l.module)) ??
      (kind === 'import' ? libraries.find((l) => l.members?.includes(wrote)) : undefined)
    if (!lib) continue
    let to: string
    const member = lib.members?.find((n) => n === wrote) ?? lib.members?.find(same)
    if (kind === 'from') to = `from ${lib.module} ${rest}`
    else if (rest) to = `import ${lib.module}${rest}`
    // `Servo.Servo(2)` uses the name as the library, so keep that working.
    else if (new RegExp(`(?<![\\w.])${wrote}\\.\\w`).test(source)) to = `import ${lib.module} as ${wrote}`
    else to = importStatement(lib.module, member)
    return { module: lib.module, line: i + 1, from: text.trim(), to }
  }
  return null
}
