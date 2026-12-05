import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import {
  importSpans,
  missingMessage
} from '../src/renderer/src/components/libraries/library-markers'

/**
 * Libraries (#1453): one word, one catalogue. These are asserted against the
 * source because the regressions are quiet ones: an old word creeping back
 * into a label still renders, and a removed panel coming back still works.
 */
const read = (p: string): string => readFileSync(p, 'utf8')

/** Text a person reads: string literals and JSX text, with comments stripped. */
function userText(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s\/\/ .*$/gm, '')
}

const USER_FACING = [
  'src/renderer/src/components/ActivityBar.tsx',
  'src/renderer/src/components/ErrorCard.tsx',
  'src/renderer/src/components/DriverInstallBanner.tsx',
  'src/renderer/src/components/libraries/LibrariesPanel.tsx',
  'src/renderer/src/components/libraries/LibraryCatalog.tsx',
  'src/renderer/src/components/libraries/OnBoardList.tsx',
  'src/renderer/src/components/libraries/library-bits.tsx',
  'src/renderer/src/lib/explain-error.ts',
  'src/renderer/src/lib/palette-sources.ts'
]

describe('one name: libraries (#1455)', () => {
  it('never labels this feature Packages, Modules or Drivers', () => {
    for (const file of USER_FACING) {
      const text = userText(read(file))
      // Labels and sentences, not identifiers like `packages` or `drivers:`.
      expect(text, file).not.toMatch(/['">`]\s*(Packages|Modules|Drivers)\b/)
      expect(text, file).not.toMatch(
        /\b(Get libraries|On this board|Packages panel|Modules panel)\b/
      )
    }
  })

  it('says "packages or modules" once, in the panel, so people who know those words find it', () => {
    expect(read('src/renderer/src/components/libraries/LibrariesPanel.tsx')).toMatch(
      /also called packages or modules/
    )
  })

  it('calls the activity bar item and the palette panel Libraries', () => {
    expect(read('src/renderer/src/components/ActivityBar.tsx')).toContain(
      "{ id: 'packages', label: 'Libraries' }"
    )
    expect(read('src/renderer/src/lib/palette-sources.ts')).toContain("label: 'Libraries'")
    expect(read('src/renderer/src/lib/palette-sources.ts')).toContain(
      "title: 'Browse all libraries'"
    )
  })
})

describe('the catalogue replaces the slide-out panels (#1456)', () => {
  it('has no Packages or Modules panel any more', () => {
    expect(existsSync('src/renderer/src/components/PackagesPanel.tsx')).toBe(false)
    expect(existsSync('src/renderer/src/components/ModulesPanel.tsx')).toBe(false)
    const shell = read('src/renderer/src/components/AppShell.tsx')
    expect(shell).toContain('<LibrariesPanel />')
    expect(shell).toContain('<LibrariesProvider requiredModules={requiredModules}>')
  })

  it('shows On your board first, and a guide (not a dead button) with no board', () => {
    const cat = read('src/renderer/src/components/libraries/LibraryCatalog.tsx')
    const board = cat.indexOf('On your board')
    expect(board).toBeGreaterThan(-1)
    expect(board).toBeLessThan(cat.indexOf("'Popular'"))
    expect(cat).toContain('<NoBoardGuide libs={libs} />')
    for (const f of [
      'LibraryCatalog.tsx',
      'LibrariesPanel.tsx',
      'OnBoardList.tsx',
      'library-bits.tsx'
    ])
      expect(read(`src/renderer/src/components/libraries/${f}`), f).not.toMatch(/\bdisabled[=\s{]/)
  })

  it('keeps PyPI one step away, under "Can\'t find it?"', () => {
    const cat = read('src/renderer/src/components/libraries/LibraryCatalog.tsx')
    expect(cat).toContain('Search PyPI and GitHub too')
  })
})

describe('missing imports in the editor (#1457)', () => {
  it('finds every imported module and where it is written', () => {
    const src =
      'from machine import Pin\nimport time, umqtt.simple as mq\n  from ssd1306 import X\nx = 1\n'
    expect(importSpans(src)).toEqual([
      { name: 'machine', line: 1, startCol: 6, endCol: 13 },
      { name: 'time', line: 2, startCol: 8, endCol: 12 },
      { name: 'umqtt.simple', line: 2, startCol: 14, endCol: 26 },
      { name: 'ssd1306', line: 3, startCol: 8, endCol: 15 }
    ])
  })

  it('says what is missing and how to fix it', () => {
    expect(
      missingMessage({ importName: 'ssd1306', library: 'ssd1306', what: 'SSD1306 OLED' })
    ).toBe("ssd1306 isn't on your board yet (SSD1306 OLED). Use the quick fix to install it.")
    expect(
      missingMessage({ importName: 'umqtt', library: 'umqtt.simple', what: 'MQTT client' })
    ).toContain('It comes in the umqtt.simple library.')
  })
})
