import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  fuzzyMatch,
  isKnownMenuCommand,
  menuGuidance,
  menuPaletteEntries,
  pushRecent,
  rankEntries,
  RECENT_LIMIT,
  sentenceCase
} from '../src/shared/command-palette'
import {
  DENSITY_IDS,
  MAIN_MENU_COMMANDS,
  RECENT_FOLDER_SLOTS,
  RENDERER_MENU_COMMANDS,
  menuStateFrom,
  type MenuContext
} from '../src/shared/menu-commands'
import { WORKSPACE_IDS } from '../src/shared/workspaces'
import { isPaletteShortcut, menuPaletteCommands } from '../src/renderer/src/lib/command-palette'
import {
  helpArticles,
  PALETTE_PANELS,
  shellPaletteCommands
} from '../src/renderer/src/lib/palette-sources'
import { shippedInstruments } from '../src/renderer/src/components/instruments-registry'
import { HELP_SECTIONS } from '../src/renderer/src/components/help-content'

/**
 * The command palette is tied to the command table (#1460): every menu command
 * is in it, every side panel, instrument and help article is in it, and a
 * command the menu greys out is explained rather than left dead.
 */

const FOLDERS = RECENT_FOLDER_SLOTS.map((i) => `/projects/robot-${i}`)

const CTX: MenuContext = {
  workspace: WORKSPACE_IDS[0],
  hasActiveFile: true,
  recentFolders: FOLDERS,
  connected: true,
  hasSyncedFiles: true,
  density: 'compact'
}

describe('menu commands in the palette', () => {
  for (const isMac of [true, false]) {
    it(`lists every command in the menu table (${isMac ? 'macOS' : 'Windows/Linux'})`, () => {
      const ids = menuPaletteEntries({ isMac, state: menuStateFrom(CTX) }).map((e) => e.id)
      for (const id of [...RENDERER_MENU_COMMANDS, ...MAIN_MENU_COMMANDS]) {
        expect(ids, `${id} is in the command table but not in the palette`).toContain(id)
      }
      // …and nothing twice.
      expect(new Set(ids).size).toBe(ids.length)
    })
  }

  it('carries the key and the menu it lives in', () => {
    const entries = menuPaletteEntries({ isMac: false })
    const run = entries.find((e) => e.id === 'device.run')
    expect(run).toMatchObject({ title: 'Run', category: 'Device', keys: 'Ctrl+R' })
    const palette = entries.find((e) => e.id === 'view.commandPalette')
    expect(palette?.accelerator).toBe('CmdOrCtrl+Shift+P')
    expect(
      menuPaletteEntries({ isMac: true }).find((e) => e.id === 'view.commandPalette')?.keys
    ).toBe('⌘⇧P')
  })

  it('names nested items with their submenu, in sentence case', () => {
    const entries = menuPaletteEntries({ isMac: false, state: menuStateFrom(CTX) })
    const ws = entries.find((e) => e.id === `workspace.show.${WORKSPACE_IDS[0]}`)
    expect(ws?.title).toMatch(/^Workspace: /)
    expect(entries.find((e) => e.id === `view.density.${DENSITY_IDS[0]}`)?.title).toMatch(
      /^Density: /
    )
    // A recent folder keeps its path as written.
    expect(entries.find((e) => e.id === 'file.openRecent.0')?.title).toBe(
      `Open recent: ${FOLDERS[0]}`
    )
    expect(entries.find((e) => e.id === 'tools.find')?.title).toBe('Find & replace')
  })

  it("files the macOS app menu's commands under Help", () => {
    const entries = menuPaletteEntries({ isMac: true })
    expect(entries.find((e) => e.id === 'app.checkForUpdates')?.category).toBe('Help')
  })
})

describe('never greyed out: guidance for every command the menu disables', () => {
  /** Every combination of the facts the menu greys on. */
  function* contexts(): Generator<MenuContext> {
    for (const hasActiveFile of [true, false])
      for (const connected of [true, false])
        for (const hasSyncedFiles of [true, false])
          yield { ...CTX, hasActiveFile, connected, hasSyncedFiles }
  }

  it('explains exactly the commands the menu greys out', () => {
    for (const ctx of contexts()) {
      const { enabled } = menuStateFrom(ctx)
      for (const id of [...RENDERER_MENU_COMMANDS, ...MAIN_MENU_COMMANDS]) {
        const greyed = enabled[id] === false
        const guidance = menuGuidance(id, ctx)
        expect(!!guidance, `${id} in ${JSON.stringify(ctx)}`).toBe(greyed)
        if (guidance) expect(guidance.reason.length).toBeGreaterThan(0)
      }
    }
  })

  it('offers a next step that exists (or is on its way)', () => {
    const shellIds = new Set(PALETTE_PANELS.map((p) => `panel.${p.id}`))
    // Use the Virtual Board arrives with #1400 (PR #1543); the palette drops
    // ids it doesn't have, so naming it early is safe.
    const pending = new Set(['device.useVirtual'])
    for (const ctx of contexts()) {
      for (const id of RENDERER_MENU_COMMANDS) {
        const g = menuGuidance(id, ctx)
        if (!g) continue
        expect(g.next.length, `${id} should offer a next step`).toBeGreaterThan(0)
        for (const next of g.next) {
          expect(isKnownMenuCommand(next) || shellIds.has(next) || pending.has(next), next).toBe(
            true
          )
        }
      }
    }
  })

  it('the web build explains the desktop-only windows rather than hiding them', () => {
    const cmds = menuPaletteCommands({
      isMac: false,
      isWeb: true,
      ctx: CTX,
      deps: { runRenderer: () => {}, openBoardWindow: () => {}, checkForUpdates: () => {} }
    })
    expect(cmds.find((c) => c.id === 'view.boardWindow')?.guidance?.reason).toMatch(/desktop app/)
    // No keys on the web until #1461 makes them work there.
    expect(cmds.every((c) => !c.keys)).toBe(true)
    // The palette doesn't list itself.
    expect(cmds.some((c) => c.id === 'view.commandPalette')).toBe(false)
  })

  it('routes each command to the side that runs it', () => {
    const ran: string[] = []
    const cmds = menuPaletteCommands({
      isMac: false,
      isWeb: false,
      ctx: CTX,
      deps: {
        runRenderer: (id) => ran.push(id),
        openBoardWindow: () => ran.push('board-window'),
        checkForUpdates: () => ran.push('updates')
      }
    })
    for (const id of ['device.run', 'view.boardWindow', 'app.checkForUpdates']) {
      cmds.find((c) => c.id === id)?.run()
    }
    expect(ran).toEqual(['device.run', 'board-window', 'updates'])
    expect(cmds.find((c) => c.id === 'device.run')?.keys).toBe('Ctrl+R')
  })
})

describe('commands with no menu item', () => {
  const noop = (): void => {}
  const shell = shellPaletteCommands({
    openView: noop,
    isDesktop: false,
    theme: 'skeuomorph',
    setTheme: noop,
    instruments: shippedInstruments(),
    showInstrument: noop,
    openInstrumentCatalog: noop,
    help: HELP_SECTIONS,
    openHelp: noop
  })
  const ids = new Set(shell.map((c) => c.id))

  it('has every side panel in the activity bar', () => {
    const src = readFileSync('src/renderer/src/components/ActivityBar.tsx', 'utf8')
    const union = src.match(/export type ActivityView =([\s\S]*?)\n\n/)?.[1] ?? ''
    const views = [...union.matchAll(/'([a-z-]+)'/g)].map((m) => m[1])
    expect(views.length).toBeGreaterThan(4)
    for (const v of views) expect(ids, `panel ${v}`).toContain(`panel.${v}`)
  })

  it('explains desktop-only panels on the web instead of hiding them', () => {
    expect(shell.find((c) => c.id === 'panel.plugins')?.guidance?.reason).toMatch(/desktop/)
    expect(shell.find((c) => c.id === 'panel.source-control')?.guidance).toBeNull()
    expect(shell.find((c) => c.id === 'panel.files')?.guidance).toBeNull()
  })

  it('has every instrument people can find, and the catalogue', () => {
    expect(ids).toContain('instruments.catalogue')
    for (const def of shippedInstruments()) expect(ids).toContain(`instrument.${def.id}`)
  })

  it('has both skins', () => {
    expect(ids).toContain('theme.dark')
    expect(ids).toContain('theme.skeuomorph')
  })

  it('has every help article, found by searching', () => {
    const articles = helpArticles(HELP_SECTIONS)
    expect(articles.length).toBeGreaterThan(10)
    for (const a of articles) {
      const cmd = shell.find((c) => c.id === `help:${a.id}`)
      expect(cmd?.searchOnly).toBe(true)
    }
  })
})

describe('search', () => {
  const E = [
    { id: 'a', title: 'Workspace: Code', category: 'View' },
    { id: 'b', title: 'Run', category: 'Device' },
    { id: 'c', title: 'Return to welcome', category: 'Help' },
    { id: 'd', title: 'Theme: Dark', category: 'View', keywords: ['skin'] },
    { id: 'e', title: 'Connect your board', category: 'Help article', searchOnly: true },
    { id: 'f', title: 'Soft reset', category: 'Device' }
  ]

  it('matches letters in order, like VS Code', () => {
    expect(fuzzyMatch('wsc', 'Workspace: Code')).not.toBeNull()
    expect(fuzzyMatch('xyz', 'Workspace: Code')).toBeNull()
    expect(fuzzyMatch('soft re', 'Soft reset')?.indices).toEqual([0, 1, 2, 3, 5, 6])
  })

  it('ranks the exact word first', () => {
    expect(rankEntries(E, 'run')[0].entry.id).toBe('b')
  })

  it('finds by category and keywords too', () => {
    expect(rankEntries(E, 'skin').map((r) => r.entry.id)).toContain('d')
    expect(rankEntries(E, 'device soft')[0].entry.id).toBe('f')
  })

  it('leads with recently used commands, and keeps search-only rows out of the empty list', () => {
    const empty = rankEntries(E, '', ['f', 'a'])
    expect(empty.slice(0, 2).map((r) => r.entry.id)).toEqual(['f', 'a'])
    expect(empty[0].recent).toBe(true)
    expect(empty.some((r) => r.entry.id === 'e')).toBe(false)
    expect(rankEntries(E, 'board').map((r) => r.entry.id)).toContain('e')
  })

  it('remembers a few recent commands, newest first', () => {
    let list: string[] = []
    for (let i = 0; i < RECENT_LIMIT + 3; i++) list = pushRecent(list, `c${i}`)
    list = pushRecent(list, 'c5')
    expect(list[0]).toBe('c5')
    expect(list).toHaveLength(RECENT_LIMIT)
    expect(new Set(list).size).toBe(list.length)
  })

  it('writes titles in sentence case, keeping names', () => {
    expect(sentenceCase("What's New")).toBe("What's new")
    expect(sentenceCase('Snakie Help')).toBe('Snakie help')
    expect(sentenceCase('Export to PDF…')).toBe('Export to PDF')
    expect(sentenceCase('Use the Virtual Board')).toBe('Use the virtual board')
  })
})

describe('opening it', () => {
  const key = (
    k: string,
    mods: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> = {}
  ) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...mods
  })
  it('opens on Ctrl/Cmd+Shift+P and F1, and not on print', () => {
    expect(isPaletteShortcut(key('P', { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isPaletteShortcut(key('p', { metaKey: true, shiftKey: true }))).toBe(true)
    expect(isPaletteShortcut(key('F1'))).toBe(true)
    expect(isPaletteShortcut(key('p', { ctrlKey: true }))).toBe(false)
  })
})

describe('search stays tight', () => {
  it("doesn't find words that only share scattered letters", () => {
    expect(fuzzyMatch('save', 'Slice with a memoryview')).toBeNull()
    expect(fuzzyMatch('save', 'Use a for loop over range')).toBeNull()
    expect(fuzzyMatch('wsc', 'Workspace: Code')).not.toBeNull()
    expect(fuzzyMatch('dsc', 'Device: Soft reset')).toBeNull()
  })
})
