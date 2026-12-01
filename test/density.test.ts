import { describe, it, expect } from 'vitest'
import {
  DENSITIES,
  DENSITY_KEY,
  applyDensity,
  densityForRole,
  isDensity,
  resolveDensity
} from '../src/renderer/src/store/settings'
import {
  DENSITY_IDS,
  RENDERER_MENU_COMMANDS,
  densityMenuCommand,
  menuStateFrom
} from '../src/shared/menu-commands'
import { menuCommandHandlers } from '../src/renderer/src/lib/menuCommands'
import { appMenuTemplate, densitySubmenu } from '../src/shared/menu-template'

/** Comfortable and compact chrome (#1381, epic #1377). */

describe('density default and manual choice', () => {
  it('students and teachers start comfortable, makers and experts compact', () => {
    expect(densityForRole('student')).toBe('comfortable')
    expect(densityForRole('teacher')).toBe('comfortable')
    expect(densityForRole('maker')).toBe('compact')
    expect(densityForRole('expert')).toBe('compact')
  })

  it('with no role (there is no role setting yet) it is compact, the old chrome', () => {
    expect(densityForRole(undefined)).toBe('compact')
    expect(densityForRole(null)).toBe('compact')
    expect(densityForRole('someone-new')).toBe('compact')
  })

  it('a manual choice beats the role, both ways', () => {
    expect(resolveDensity('compact', 'student')).toBe('compact')
    expect(resolveDensity('comfortable', 'expert')).toBe('comfortable')
    expect(resolveDensity('comfortable', undefined)).toBe('comfortable')
  })

  it('no choice, or a corrupt stored value, falls back to the role', () => {
    expect(resolveDensity(null, 'student')).toBe('comfortable')
    expect(resolveDensity(undefined, 'maker')).toBe('compact')
    expect(resolveDensity('huge', 'teacher')).toBe('comfortable')
    expect(resolveDensity(42, undefined)).toBe('compact')
  })

  it('knows exactly the two densities', () => {
    expect([...DENSITIES].sort()).toEqual(['comfortable', 'compact'])
    for (const d of DENSITIES) expect(isDensity(d)).toBe(true)
    expect(isDensity('cozy')).toBe(false)
    expect(isDensity(undefined)).toBe(false)
  })

  it('is stored under its own key', () => {
    expect(DENSITY_KEY).toBe('snakie.ui.density')
  })

  it('is applied as data-density on the root element', () => {
    const attrs: Record<string, string> = {}
    const root = {
      setAttribute: (k: string, v: string) => {
        attrs[k] = v
      }
    } as unknown as Element
    applyDensity('comfortable', root)
    expect(attrs['data-density']).toBe('comfortable')
    applyDensity('compact', root)
    expect(attrs['data-density']).toBe('compact')
  })
})

describe('density commands (View ▸ Density, and the command table)', () => {
  it('the shared ids match the store densities', () => {
    expect([...DENSITY_IDS].sort()).toEqual([...DENSITIES].sort())
  })

  it('has one renderer command per density', () => {
    for (const id of DENSITY_IDS) expect(RENDERER_MENU_COMMANDS).toContain(densityMenuCommand(id))
  })

  it('each command sets its own density', () => {
    for (const id of DENSITY_IDS) {
      const set: string[] = []
      const deps = {
        setDensity: (d: string) => {
          set.push(d)
        }
      } as unknown as Parameters<typeof menuCommandHandlers>[0]
      menuCommandHandlers(deps)[densityMenuCommand(id)]()
      expect(set).toEqual([id])
    }
  })

  const ctx = {
    workspace: 'code' as const,
    hasActiveFile: true,
    recentFolders: [],
    connected: false,
    hasSyncedFiles: false
  }

  it('the tick follows the current density, and neither is ever greyed out', () => {
    const state = menuStateFrom({ ...ctx, density: 'comfortable' })
    expect(state.checked['view.density.comfortable']).toBe(true)
    expect(state.checked['view.density.compact']).toBe(false)
    expect(state.enabled['view.density.comfortable']).toBeUndefined()
    expect(state.enabled['view.density.compact']).toBeUndefined()
  })

  it('says nothing when the caller has no density to report', () => {
    const state = menuStateFrom(ctx)
    expect(state.checked['view.density.comfortable']).toBeUndefined()
  })

  it('View has a Density radio submenu wired to the commands', () => {
    const fired: string[] = []
    const o = {
      appName: 'Snakie',
      isMac: false,
      onCommand: (id: string) => {
        fired.push(id)
      },
      state: menuStateFrom({ ...ctx, density: 'compact' })
    }
    const view = appMenuTemplate(o).find((m) => m.label === 'View')
    const items = Array.isArray(view?.submenu) ? view.submenu : []
    expect(items.find((m) => m.label === 'Density')).toBeTruthy()
    const sub = densitySubmenu(o)
    expect(sub.map((m) => m.label)).toEqual(['Comfortable', 'Compact'])
    expect(sub.every((m) => m.type === 'radio' && m.enabled === true)).toBe(true)
    expect(sub.find((m) => m.label === 'Compact')?.checked).toBe(true)
    ;(sub[0].click as () => void)()
    expect(fired).toEqual(['view.density.comfortable'])
  })
})
