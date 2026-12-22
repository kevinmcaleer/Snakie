/**
 * RUFF FINDINGS -> SNAKIE DIAGNOSTICS (#1615)
 * =============================================================================
 *
 * The web build lints Python with ruff's WebAssembly build (`@astral-sh/ruff-wasm-web`)
 * instead of the desktop's `python_linter` plugin, which runs the ruff CLI with
 * the Python on the computer. Both must land as the SAME diagnostics, so the
 * squiggles, quick fixes, Problems rows and the refactor hints' overlap check
 * (`rulesCoveredByLinter`, which reads the `CODE:` prefix) behave identically.
 *
 * This file is the web half of `parse_ruff_json` in
 * `examples/plugins/python_linter/__init__.py`, kept pure so it tests without
 * the WASM:
 *
 *  - message is `"<code>: <message>"`; severity `error` for `E9*`, `F*` and
 *    syntax errors, else `warning`; source `ruff`;
 *  - a fix with exactly one edit becomes a ranged quick fix.
 *
 * The rule set is the ruff CLI's default (`E4`, `E7`, `E9`, `F`), which is what
 * the desktop plugin gets: it runs `ruff check` with no `--select`. The WASM's
 * own `defaultSettings()` is the playground's and adds import sorting, so it is
 * set explicitly here.
 */
import type { Diagnostic, DiagnosticFix } from '../main/plugins/types'

/** The ruff settings both builds lint with (the CLI's defaults). */
export const RUFF_SETTINGS = { lint: { select: ['E4', 'E7', 'E9', 'F'] } } as const

interface RuffPos {
  row: number
  column: number
}

/** One finding as ruff's WASM `Workspace.check` returns it. */
export interface RuffFinding {
  code: string | null
  message: string
  start_location: RuffPos
  end_location: RuffPos
  fix: {
    message: string | null
    edits: { content: string | null; location: RuffPos; end_location: RuffPos }[]
  } | null
}

/** Ruff reports a parse failure with this code rather than a rule number. */
const SYNTAX_CODE = 'invalid-syntax'

/** Only `.py` files are linted, as on desktop. */
export function isLintablePython(name: string): boolean {
  return /\.py$/i.test(name)
}

function severityFor(code: string): 'error' | 'warning' {
  if (!code || code === SYNTAX_CODE) return 'error'
  return code.startsWith('E9') || code.startsWith('F') ? 'error' : 'warning'
}

function fixFor(f: RuffFinding, code: string): DiagnosticFix | undefined {
  if (!f.fix || f.fix.edits.length !== 1) return undefined
  const edit = f.fix.edits[0]
  return {
    title: f.fix.message || (code ? `Fix ${code}` : 'Fix'),
    edit: {
      line: edit.location.row,
      column: edit.location.column,
      endLine: edit.end_location.row,
      endColumn: edit.end_location.column,
      newText: edit.content ?? ''
    }
  }
}

/** Map ruff's findings to Snakie diagnostics. Malformed items are skipped. */
export function ruffToDiagnostics(findings: unknown): Diagnostic[] {
  if (!Array.isArray(findings)) return []
  const out: Diagnostic[] = []
  for (const raw of findings as RuffFinding[]) {
    if (!raw || typeof raw !== 'object' || !raw.start_location) continue
    const code = (raw.code ?? '').trim()
    const message =
      code === SYNTAX_CODE
        ? `Syntax error: ${raw.message}`
        : code
          ? `${code}: ${raw.message}`
          : raw.message
    const fix = fixFor(raw, code)
    out.push({
      line: raw.start_location.row,
      column: raw.start_location.column,
      endLine: raw.end_location?.row,
      endColumn: raw.end_location?.column,
      severity: severityFor(code),
      message,
      source: 'ruff',
      ...(fix ? { fixes: [fix] } : {})
    })
  }
  return out
}
