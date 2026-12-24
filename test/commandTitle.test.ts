import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { commandKeys, commandTitle, modKeys, redoKeys } from '../src/renderer/src/lib/command-title'
import { paletteKeys } from '../src/renderer/src/lib/command-palette'

const mac = { mac: true, desktop: true }
const pc = { mac: false, desktop: true }
const web = { mac: true, desktop: false }

describe('command tooltips', () => {
  it('adds the menu key, as the platform prints it', () => {
    expect(commandTitle('Save main.py', 'file.save', mac)).toBe('Save main.py (⌘S)')
    expect(commandTitle('Save main.py', 'file.save', pc)).toBe('Save main.py (Ctrl+S)')
    expect(commandKeys('device.run', pc)).toBe('Ctrl+R')
  })

  it('leaves a command with no key alone', () => {
    expect(commandTitle('Sync now', 'device.syncNow', mac)).toBe('Sync now')
  })

  it('names only the keys that work in a browser tab', () => {
    expect(commandKeys('file.save', web)).toBe('⌘S')
    expect(commandKeys('view.commandPalette', web)).toBe(paletteKeys(true))
    expect(commandTitle('New file', 'file.new', web)).toBe('New file')
    expect(commandKeys('device.run', web)).toBeUndefined()
  })

  it('prints undo and redo for the platform', () => {
    expect([modKeys('Z', true), redoKeys(true)]).toEqual(['⌘Z', '⌘⇧Z'])
    expect([modKeys('Z', false), redoKeys(false)]).toEqual(['Ctrl+Z', 'Ctrl+Shift+Z'])
  })
})

describe('keys stay off the face of controls', () => {
  it('no button prints a key: it goes in the tooltip', () => {
    const dir = join(__dirname, '../src/renderer/src/components')
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) =>
      f.endsWith('.tsx')
    )
    const offenders = files.filter((f) => {
      const source = readFileSync(join(dir, f), 'utf8')
      return (source.match(/<button\b[\s\S]*?<\/button>/g) ?? []).some((b) => b.includes('<kbd'))
    })
    // CommandPalette's rows are the list of keys itself.
    expect(offenders.filter((f) => f !== 'CommandPalette.tsx')).toEqual([])
  })
})
