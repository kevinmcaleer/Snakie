import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PREFS,
  WELCOME_KEY,
  readWelcomePrefs,
  shouldOpenWelcome,
  welcomeAfterRestore,
  showsOnStartup,
  withStartup,
  withWin,
  writeWelcomePrefs
} from '../src/renderer/src/welcome/welcome-state'
import {
  contentFiles,
  selectSections,
  splitAtRoles,
  welcomeMarkdown
} from '../src/renderer/src/welcome/welcome-content'
import { parseActionLink } from '../src/renderer/src/lib/action-link'

function memory(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v)
  }
}

describe('Welcome tab rules (#1391)', () => {
  it('opens for a new user, and not over an "Open in Snakie" link', () => {
    expect(shouldOpenWelcome(DEFAULT_PREFS, false)).toBe(true)
    expect(shouldOpenWelcome(DEFAULT_PREFS, true)).toBe(false)
  })

  it('stops opening by itself after the first win', () => {
    const won = withWin(DEFAULT_PREFS)
    expect(showsOnStartup(won)).toBe(false)
    expect(shouldOpenWelcome(won, false)).toBe(false)
  })

  it('a tick or an untick always wins', () => {
    expect(shouldOpenWelcome(withStartup(withWin(DEFAULT_PREFS), true), false)).toBe(true)
    expect(shouldOpenWelcome(withStartup(DEFAULT_PREFS, false), false)).toBe(false)
    // …but an "Open in Snakie" link still comes first.
    expect(shouldOpenWelcome(withStartup(DEFAULT_PREFS, true), true)).toBe(false)
  })

  it('round-trips through storage and survives junk or no storage', () => {
    const s = memory()
    expect(readWelcomePrefs(s)).toEqual(DEFAULT_PREFS)
    expect(writeWelcomePrefs(s, { startup: 'always', won: true })).toBe(true)
    expect(readWelcomePrefs(s)).toEqual({ startup: 'always', won: true })
    s.setItem(WELCOME_KEY, '{not json')
    expect(readWelcomePrefs(s)).toEqual(DEFAULT_PREFS)
    expect(readWelcomePrefs(null)).toEqual(DEFAULT_PREFS)
    expect(writeWelcomePrefs(null, DEFAULT_PREFS)).toBe(false)
  })
})

describe('Welcome content (#1391)', () => {
  const md = [
    '# Hi',
    '<!-- before-first-win -->',
    'before',
    '<!-- after-first-win -->',
    'after',
    '<!-- end -->',
    'always'
  ].join('\n')

  it('shows the first-win part that fits', () => {
    expect(selectSections(md, false)).toBe('# Hi\nbefore\nalways')
    expect(selectSections(md, true)).toBe('# Hi\nafter\nalways')
  })

  it('splits where the role choice goes', () => {
    expect(splitAtRoles('a\n<!-- roles -->\nb')).toEqual(['a\n', '\nb'])
    expect(splitAtRoles('no marker')).toEqual(['no marker', ''])
  })

  it('ships a default file with a heading and the run button', () => {
    const files = contentFiles()
    expect(Object.keys(files)).toContain('default')
    const text = welcomeMarkdown(null, files)
    expect(text).toMatch(/^# /)
    expect(text).toContain('snakie:run-starter "button"')
    expect(welcomeMarkdown('no-such-role', files)).toBe(text)
  })

  it('every action link in the content is one Snakie knows', () => {
    for (const [name, text] of Object.entries(contentFiles())) {
      for (const m of text.matchAll(/\]\((snakie:[^)\s]+)/g)) {
        expect(parseActionLink(m[1]), `${name}: ${m[1]}`).not.toBeNull()
      }
    }
  })
})

describe('never an empty editor', () => {
  it('Welcome opens when nothing came back, whatever the start-up box says', () => {
    expect(welcomeAfterRestore({ openTabs: 0, openLink: false })).toBe(true)
  })
  it('not when tabs came back, or a shared link is opening', () => {
    expect(welcomeAfterRestore({ openTabs: 2, openLink: false })).toBe(false)
    expect(welcomeAfterRestore({ openTabs: 0, openLink: true })).toBe(false)
  })
})
