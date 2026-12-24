/**
 * Part import requirements (#166) — pure helpers backing the "your code is missing
 * imports / libraries for the connected parts" check.
 *
 * A project's `robot.yml` lists placed parts; a part may link a MicroPython library
 * (`library.module` + url/docs). When the board connects or a `.py` file is opened
 * we cross-check those required modules against (a) the file's `import`s and (b)
 * what's installed on the board, and surface a banner. All DOM-free + unit-tested.
 */
import type { RobotDefinition } from '../../../shared/robot'
import { correctImport, importStatement, type ImportCorrection } from '../../../shared/add-import'
import type { DriverFile, PartDefinition } from '../../../shared/part'

/** A library module the project's parts need, with where to get it + which parts. */
export interface RequiredModule {
  module: string
  url?: string
  docs?: string
  /** Part labels that need this module (for the banner copy). */
  parts: string[]
  /** The part that declares this module (drives the bundled-driver install). */
  libraryId?: string
  partId?: string
  /** Bundled driver file(s) the part ships — the banner's Install copies these
   *  to the board when there's no mip `url` (the SG90/BME280/ICM20948 model). */
  drivers?: DriverFile[]
  /** The names its parts' help pages import from it (`Servo`), in help order. */
  members?: string[]
}

/** A module the file should import, and the line that does it. */
export interface MissingImport extends RequiredModule {
  /** Names the code already uses without importing them; Python stops on these. */
  used: string[]
  /** The import line to add, e.g. `from servo import Servo`. */
  statement: string
  /** The wrong line that {@link statement} replaces (`import Servo`), if there is one. */
  corrects?: ImportCorrection
}

/** Top-level module names a Python source file imports (best-effort, line-based). */
export function parsePyImports(source: string): Set<string> {
  const mods = new Set<string>()
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim()
    let m = /^from\s+([.\w]+)\s+import\b/.exec(line)
    if (m) {
      const mod = m[1].replace(/^\.+/, '').split('.')[0]
      if (mod) mods.add(mod)
      continue
    }
    m = /^import\s+(.+)$/.exec(line)
    if (m) {
      // `import a, b.c as d` → a, b
      for (const part of m[1].split(',')) {
        const name = part
          .trim()
          .split(/\s+as\s+/)[0]
          .trim()
          .split('.')[0]
        if (name) mods.add(name)
      }
    }
  }
  return mods
}

/**
 * The names a part's help page imports from `module`: the first
 * `from <module> import A, B` in it. The help shows the line the part's own
 * driver needs, so nothing has to guess a class name from a module name.
 */
export function helpImportMembers(helpText: string | undefined, module: string): string[] {
  const esc = module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`^[ \\t]*from[ \\t]+${esc}[ \\t]+import[ \\t]+([^#\\r\\n]+)`, 'm').exec(
    helpText ?? ''
  )
  return (m?.[1] ?? '')
    .replace(/[()]/g, '')
    .split(',')
    .map((n) => n.trim().split(/\s+/)[0])
    .filter((n) => /^[A-Za-z_]\w*$/.test(n))
}

/** Which of `names` the code calls without importing or defining them. */
function calledUndefined(names: readonly string[], source: string): string[] {
  // Strings and comments go first: "Servo(2)" in either is not a call.
  const code = source.replace(
    /("{3}|'{3})[\s\S]*?\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#.*/g,
    (t) => (t.startsWith('#') ? '' : '""')
  )
  if (/^\s*from\s+\S+\s+import\s+\*/m.test(code)) return []
  return names.filter((n) => {
    if (!new RegExp(`(?<![\\w.])${n}\\s*\\(`).test(code)) return false
    const bound = new RegExp(
      `^\\s*(?:(?:class|def)\\s+${n}\\b|${n}\\s*=[^=]|(?:from\\b.*)?\\bimport\\b(?:[^\\n(]|\\([^)]*)*\\b${n}\\b)`,
      'm'
    )
    return !bound.test(code)
  })
}

/** The library modules the project's placed parts need (deduped by module). */
export function requiredPartModules(
  robot: RobotDefinition,
  libraries: { id: string; parts: PartDefinition[] }[]
): RequiredModule[] {
  const byModule = new Map<string, RequiredModule>()
  for (const ref of robot.parts ?? []) {
    const lib = libraries.find((l) => l.id === ref.lib)
    const part = lib?.parts.find((p) => p.id === ref.part)
    const mod = part?.library?.module?.trim()
    if (!mod) continue
    const label = ref.label || part?.name || ref.part
    const members = helpImportMembers(part?.helpText, mod)
    const existing = byModule.get(mod)
    if (existing) {
      existing.members = [...new Set([...(existing.members ?? []), ...members])]
      if (!existing.parts.includes(label)) existing.parts.push(label)
    } else {
      byModule.set(mod, {
        module: mod,
        url: part?.library?.url,
        docs: part?.library?.docs,
        parts: [label],
        // Where the module's bundled drivers live (for the one-click install).
        libraryId: lib?.id,
        partId: part?.id,
        drivers: part?.drivers,
        members
      })
    }
  }
  return [...byModule.values()]
}

/**
 * The required modules `source` still needs an import for: ones it doesn't
 * import at all, and ones whose names it uses without importing (`Servo(2)`
 * under a plain `import servo`).
 */
export function missingImports(required: RequiredModule[], source: string): MissingImport[] {
  const imported = parsePyImports(source)
  return required.flatMap((r) => {
    const members = r.members ?? []
    const used = calledUndefined(members, source)
    if (imported.has(r.module) && used.length === 0) return []
    const corrects = correctImport(source, required)
    if (corrects?.module === r.module)
      return [{ ...r, used, statement: corrects.to, corrects }]
    const names = used.length > 0 ? used : members
    return [{ ...r, used, statement: importStatement(r.module, names.join(', ')) }]
  })
}

/** The required modules NOT importable on the board (given the probed-present set). */
export function missingOnBoard(required: RequiredModule[], installed: Set<string>): RequiredModule[] {
  return required.filter((r) => !installed.has(r.module))
}
