import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { describe, expect, it } from 'vitest'
import init, { PositionEncoding, Workspace } from '@astral-sh/ruff-wasm-web'
import { isLintablePython, ruffToDiagnostics, RUFF_SETTINGS } from '../src/shared/ruff-lint'

describe('ruff findings -> diagnostics (web linting, #1615)', () => {
  it('prefixes the code, sets severity like the desktop plugin, and keeps single-edit fixes', () => {
    const d = ruffToDiagnostics([
      {
        code: 'F401',
        message: '`os` imported but unused',
        start_location: { row: 1, column: 8 },
        end_location: { row: 1, column: 10 },
        fix: {
          message: 'Remove unused import: `os`',
          edits: [{ content: null, location: { row: 1, column: 1 }, end_location: { row: 2, column: 1 } }]
        }
      },
      {
        code: 'E711',
        message: 'Comparison to `None` should be `cond is None`',
        start_location: { row: 3, column: 9 },
        end_location: { row: 3, column: 13 },
        fix: null
      },
      {
        code: 'invalid-syntax',
        message: 'unexpected EOF while parsing',
        start_location: { row: 9, column: 1 },
        end_location: { row: 9, column: 1 },
        fix: null
      }
    ])
    expect(d[0]).toEqual({
      line: 1,
      column: 8,
      endLine: 1,
      endColumn: 10,
      severity: 'error',
      message: 'F401: `os` imported but unused',
      source: 'ruff',
      fixes: [
        {
          title: 'Remove unused import: `os`',
          edit: { line: 1, column: 1, endLine: 2, endColumn: 1, newText: '' }
        }
      ]
    })
    expect(d[1]).toMatchObject({ severity: 'warning', message: expect.stringMatching(/^E711: /) })
    expect(d[1].fixes).toBeUndefined()
    expect(d[2]).toMatchObject({ severity: 'error', message: 'Syntax error: unexpected EOF while parsing' })
  })

  it('skips a fix with more than one edit, and anything malformed', () => {
    const d = ruffToDiagnostics([
      {
        code: 'F811',
        message: 'x',
        start_location: { row: 1, column: 1 },
        end_location: { row: 1, column: 2 },
        fix: {
          message: 'two',
          edits: [
            { content: '', location: { row: 1, column: 1 }, end_location: { row: 1, column: 2 } },
            { content: '', location: { row: 2, column: 1 }, end_location: { row: 2, column: 2 } }
          ]
        }
      },
      null,
      { code: 'F401' }
    ])
    expect(d).toHaveLength(1)
    expect(d[0].fixes).toBeUndefined()
    expect(ruffToDiagnostics('nope')).toEqual([])
  })

  it('lints .py files only', () => {
    expect(isLintablePython('main.py')).toBe(true)
    expect(isLintablePython('BOOT.PY')).toBe(true)
    expect(isLintablePython('robot.yml')).toBe(false)
  })
})

describe('the WASM ruff with Snakie settings', () => {
  it('reports the ruff CLI default rules (no import sorting) on MicroPython code', async () => {
    const require = createRequire(import.meta.url)
    const wasm = require.resolve('@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm')
    await init({ module_or_path: readFileSync(wasm) })
    const ws = new Workspace(RUFF_SETTINGS, PositionEncoding.Utf16)
    const src = [
      'import os',
      'from machine import Pin',
      'led = Pin("LED", Pin.OUT)',
      'if led.value() == None: print(undefined_thing)'
    ].join('\n')
    const codes = ruffToDiagnostics(ws.check(src)).map((x) => x.message.split(':')[0]).sort()
    expect(codes).toEqual(['E701', 'E711', 'F401', 'F821'])
  }, 30000)
})
