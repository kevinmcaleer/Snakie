import { describe, expect, it } from 'vitest'
import {
  classLink,
  isRole,
  readRole,
  ROLE_KEY,
  roleFromLink,
  writeRole
} from '../src/renderer/src/lib/role'
import { densityForRole, resolveDensity } from '../src/renderer/src/store/settings'
import { contentFiles, roleSection, welcomeMarkdown } from '../src/renderer/src/welcome/welcome-content'

function mem(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init))
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size
    }
  } as Storage
}

describe('role from a link (#1393)', () => {
  it('reads ?role= in the query, forgiving about case and spaces', () => {
    expect(roleFromLink('?role=student')).toBe('student')
    expect(roleFromLink('?x=1&role=%20Teacher%20')).toBe('teacher')
    expect(roleFromLink('role=maker')).toBe('maker')
  })

  it('works next to a course link, and inside the hash', () => {
    expect(roleFromLink('?role=student', '#/learn/beginner/3')).toBe('student')
    expect(roleFromLink('', '#/learn/beginner/3?role=student')).toBe('student')
  })

  it('ignores anything that is not a role', () => {
    for (const q of ['', '?role=', '?role=expert', '?role=admin', '?roles=student', null]) {
      expect(roleFromLink(q)).toBeNull()
    }
    expect(isRole('expert')).toBe(false)
  })
})

describe('the role to start with (#1393)', () => {
  it('a link wins over a remembered choice', () => {
    expect(readRole(mem({ [ROLE_KEY]: 'maker' }), '?role=student')).toEqual({
      role: 'student',
      source: 'link'
    })
  })

  it('remembers a choice, and forgets it', () => {
    const s = mem()
    writeRole(s, 'teacher')
    expect(readRole(s, '')).toEqual({ role: 'teacher', source: 'chosen' })
    writeRole(s, null)
    expect(readRole(s, '')).toEqual({ role: null, source: null })
  })

  it('works in a guest profile with no storage', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      }
    } as unknown as Storage
    expect(readRole(broken, '?role=student')).toEqual({ role: 'student', source: 'link' })
    expect(readRole(null, '?role=student')).toEqual({ role: 'student', source: 'link' })
    expect(readRole(broken, '')).toEqual({ role: null, source: null })
    expect(() => writeRole(broken, 'maker')).not.toThrow()
  })

  it('ignores a corrupt stored value', () => {
    expect(readRole(mem({ [ROLE_KEY]: 'wizard' }), '')).toEqual({ role: null, source: null })
  })

  it('makes the class bookmark', () => {
    expect(classLink()).toBe('https://app.snakie.org/?role=student')
    expect(classLink('http://localhost:4173')).toBe('http://localhost:4173/?role=student')
  })
})

describe('what a role changes (#1393)', () => {
  it('sets the starting density, which a manual pick still beats', () => {
    expect(densityForRole('student')).toBe('comfortable')
    expect(densityForRole('teacher')).toBe('comfortable')
    expect(densityForRole('maker')).toBe('compact')
    expect(resolveDensity('compact', 'student')).toBe('compact')
    expect(resolveDensity(null, 'student')).toBe('comfortable')
  })

  it('swaps only what Welcome suggests below the role choice', () => {
    const files = contentFiles()
    const md = welcomeMarkdown(null, files)
    for (const role of ['student', 'maker', 'teacher']) {
      expect(files[role], role).toBeTruthy()
      const below = roleSection(md, role, files)
      expect(below).toMatch(/^## /m)
      // A role file holds only the part below: the start card stays shared.
      expect(below).not.toContain('snakie:run-starter')
    }
    expect(roleSection(md, null, files)).toContain('## Then try')
    expect(roleSection(md, 'expert', files)).toBe(roleSection(md, null, files))
    expect(files.teacher).toContain('?role=student')
  })
})
