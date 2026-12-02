import { describe, it, expect } from 'vitest'
import {
  serialiseSession,
  saveSession,
  readSession,
  restoreMode,
  markRestoreStart,
  markRestoreDone,
  SESSION_KEY,
  RESTORE_GUARD_KEY,
  BUFFER_MAX_CHARS,
  BUFFERS_TOTAL_MAX_CHARS,
  pathsToCarry,
  sessionIsEmpty
} from '../src/renderer/src/store/session-restore'

/** In-memory SessionStorage. */
const mem = (seed: Record<string, string> = {}) => {
  const store: Record<string, string> = { ...seed }
  return {
    store,
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = v
    },
    removeItem: (k: string) => {
      delete store[k]
    }
  }
}

const f = (source: 'local' | 'device', path: string) => ({ source, path, id: `${source}:${path}` })

describe('serialiseSession (#266)', () => {
  it('keeps LOCAL files (in order) and the active path; drops device + unsaved', () => {
    const files = [f('local', '/a.py'), f('device', '/dev/x.py'), f('local', '/b.py'), f('local', '')]
    const s = serialiseSession(files, 'local:/b.py')
    expect(s.paths).toEqual(['/a.py', '/b.py'])
    expect(s.activePath).toBe('/b.py')
  })

  it('active on a non-local file → null active', () => {
    const s = serialiseSession([f('local', '/a.py'), f('device', '/d.py')], 'device:/d.py')
    expect(s.activePath).toBeNull()
    expect(s.paths).toEqual(['/a.py'])
  })
})

describe('save / read session (#266)', () => {
  it('round-trips', () => {
    const s = mem()
    saveSession(s, [f('local', '/a.py'), f('local', '/b.py')], 'local:/a.py')
    expect(readSession(s)).toEqual({ paths: ['/a.py', '/b.py'], activePath: '/a.py' })
  })

  it('an empty session removes the key (no stale restore)', () => {
    const s = mem({ [SESSION_KEY]: '{"paths":["/old.py"],"activePath":"/old.py"}' })
    saveSession(s, [f('device', '/d.py')], null) // no local files
    expect(s.getItem(SESSION_KEY)).toBeNull()
  })

  it('corrupt / wrong-shape stored session → null', () => {
    expect(readSession(mem({ [SESSION_KEY]: 'not json{{' }))).toBeNull()
    expect(readSession(mem({ [SESSION_KEY]: '{"paths":"nope"}' }))).toBeNull()
    expect(readSession(mem())).toBeNull()
  })

  it('sanitises non-string paths out of a stored list', () => {
    const s = mem({ [SESSION_KEY]: '{"paths":["/a.py",5,"",null,"/b.py"],"activePath":7}' })
    expect(readSession(s)).toEqual({ paths: ['/a.py', '/b.py'], activePath: null })
  })
})

describe('crash-guard (#266)', () => {
  it('no marker → safe to restore; sets + clears the marker', () => {
    const s = mem()
    expect(restoreMode(s)).toBe('safe')
    markRestoreStart(s)
    expect(s.getItem(RESTORE_GUARD_KEY)).toBe('1')
    markRestoreDone(s)
    expect(s.getItem(RESTORE_GUARD_KEY)).toBeNull()
  })

  it('a leftover marker from a crashed launch → recover (skip restore)', () => {
    const s = mem({ [RESTORE_GUARD_KEY]: '1' })
    expect(restoreMode(s)).toBe('recover')
  })

  it('models a crash loop then self-heal', () => {
    const s = mem()
    // Launch 1: safe → arm, then "crash" before markRestoreDone.
    expect(restoreMode(s)).toBe('safe')
    markRestoreStart(s)
    // Launch 2: marker survived → recover, and we clear it.
    expect(restoreMode(s)).toBe('recover')
    markRestoreDone(s)
    // Launch 3: clean again.
    expect(restoreMode(s)).toBe('safe')
  })
})

const buf = (n: number, name: string, content: string, dirty = true) => ({
  source: 'local' as const,
  path: '',
  id: `local:untitled-${n}`,
  name,
  content,
  dirty
})

describe('unsaved buffers come back too', () => {
  it('keeps edited untitled buffers, in order, with the active one', () => {
    const s = serialiseSession(
      [buf(1, 'main.py', 'a'), f('local', '/x.py'), buf(2, 'untitled-2.py', 'b')],
      'local:untitled-2'
    )
    expect(s.paths).toEqual(['/x.py'])
    expect(s.activePath).toBeNull()
    expect(s.buffers).toEqual([
      { name: 'main.py', content: 'a' },
      { name: 'untitled-2.py', content: 'b' }
    ])
    expect(s.activeBuffer).toBe(1)
  })

  it('leaves out untouched buffers (the starter comes back by its own rules)', () => {
    const s = serialiseSession([buf(1, 'main.py', 'starter', false)], 'local:untitled-1')
    expect(s.buffers).toBeUndefined()
    expect(sessionIsEmpty(s)).toBe(true)
  })

  it('stays inside the size budget', () => {
    const big = 'x'.repeat(BUFFER_MAX_CHARS + 1)
    expect(serialiseSession([buf(1, 'big.py', big)], null).buffers).toBeUndefined()
    const chunk = 'y'.repeat(BUFFER_MAX_CHARS)
    const many = Array.from({ length: 8 }, (_, i) => buf(i + 1, `u${i}.py`, chunk))
    const kept = serialiseSession(many, null).buffers ?? []
    expect(kept.length).toBe(Math.floor(BUFFERS_TOTAL_MAX_CHARS / BUFFER_MAX_CHARS))
  })

  it('a session of only buffers is saved and read back', () => {
    const s = mem()
    saveSession(s, [buf(1, 'main.py', 'print(1)')], 'local:untitled-1')
    expect(readSession(s)).toEqual({
      paths: [],
      activePath: null,
      buffers: [{ name: 'main.py', content: 'print(1)' }],
      activeBuffer: 0
    })
  })

  it('bad buffers in storage are dropped, a bad index is null', () => {
    const s = mem({
      [SESSION_KEY]: JSON.stringify({
        paths: [],
        activePath: null,
        buffers: [{ name: 'ok.py', content: 'x' }, { name: '', content: 'y' }, { name: 'n.py' }, null],
        activeBuffer: 7
      })
    })
    expect(readSession(s)).toEqual({
      paths: [],
      activePath: null,
      buffers: [{ name: 'ok.py', content: 'x' }],
      activeBuffer: null
    })
  })
})

describe('files in a folder waiting for access are carried', () => {
  it('carries only paths inside the waiting folder', () => {
    expect(pathsToCarry(['Robot/main.py', 'Robot/lib/a.py', 'Other/b.py'], 'Robot')).toEqual([
      'Robot/main.py',
      'Robot/lib/a.py'
    ])
    expect(pathsToCarry(['Robotics/x.py'], 'Robot')).toEqual([])
  })

  it('carries nothing when no folder is waiting (desktop: the file has gone)', () => {
    expect(pathsToCarry(['/home/me/a.py'], null)).toEqual([])
  })

  it('carried paths stay in the saved session after the open files', () => {
    const s = mem()
    saveSession(s, [f('local', 'Other/b.py')], null, ['Robot/main.py', 'Other/b.py'])
    expect(readSession(s)?.paths).toEqual(['Other/b.py', 'Robot/main.py'])
    // Nothing open yet, but carried files still keep the session.
    saveSession(s, [], null, ['Robot/main.py'])
    expect(readSession(s)?.paths).toEqual(['Robot/main.py'])
  })
})
