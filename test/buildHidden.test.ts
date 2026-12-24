import { describe, expect, it } from 'vitest'
import {
  findNode,
  hiddenCount,
  linksBeneath,
  loadHidden,
  renameHidden,
  saveHidden,
  setHidden,
  toggleHidden
} from '../src/renderer/src/components/build-hidden'
import type { HierarchyNode } from '../src/renderer/src/components/hierarchy-tree'

const n = (link: string | null, children: HierarchyNode[] = [], key = `link:${link}`): HierarchyNode =>
  ({ key, kind: 'link', label: link ?? key, link, children }) as unknown as HierarchyNode

// body ─ arm ─ hand ─ finger ; body ─ ghost (no 3-D body) ─ lamp
const tree = [n('body', [n('arm', [n('hand', [n('finger')])]), n(null, [n('lamp')], 'p1')])]
const memory = (): Storage => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as Storage
}

describe('hiding parts in Build', () => {
  it('finds a row and the bodies beneath it', () => {
    expect(linksBeneath(findNode(tree, 'link:arm')!)).toEqual(['arm', 'hand', 'finger'])
    expect(linksBeneath(findNode(tree, 'p1')!)).toEqual(['lamp'])
    expect(findNode(tree, 'nope')).toBeNull()
  })

  it('a plain click hides only that part, never the parts joined to it', () => {
    const h = toggleHidden(new Set(), findNode(tree, 'link:arm')!, false)
    expect([...h]).toEqual(['arm'])
    expect([...toggleHidden(h, findNode(tree, 'link:arm')!, false)]).toEqual([])
  })

  it('Shift takes everything beneath to the same state as the row', () => {
    const arm = findNode(tree, 'link:arm')!
    // hand was hidden already: one Shift+click hides the rest, the next shows all
    const h = toggleHidden(new Set(['hand']), arm, true)
    expect([...h].sort()).toEqual(['arm', 'finger', 'hand'])
    expect([...toggleHidden(h, arm, true)]).toEqual([])
  })

  it('a row with no 3-D body has nothing to hide', () => {
    const h = new Set<string>()
    expect(toggleHidden(h, findNode(tree, 'p1')!, false)).toBe(h)
  })

  it('returns the same set when nothing changes', () => {
    const h: ReadonlySet<string> = new Set(['arm'])
    expect(setHidden(h, ['arm'], true)).toBe(h)
    expect(renameHidden(h, 'hand', 'paw')).toBe(h)
  })

  it('a renamed part stays hidden', () => {
    expect([...renameHidden(new Set(['arm']), 'arm', 'wing')]).toEqual(['wing'])
  })

  it('counts only parts still in the robot', () => {
    expect(hiddenCount(new Set(['arm', 'gone']), tree)).toBe(1)
  })

  it('remembers hidden parts per robot and forgets a robot with none', () => {
    const s = memory()
    saveHidden(s, 'A', new Set(['arm']))
    saveHidden(s, 'B', new Set(['x', 'y']))
    expect([...loadHidden(s, 'A')]).toEqual(['arm'])
    saveHidden(s, 'A', new Set())
    expect(loadHidden(s, 'A').size).toBe(0)
    expect(s.getItem('snakie.build.hidden')).toBe('{"B":["x","y"]}')
    expect(loadHidden(undefined, 'A').size).toBe(0)
  })

  it('survives junk in storage', () => {
    const s = memory()
    s.setItem('snakie.build.hidden', '[1,2')
    expect(loadHidden(s, 'A').size).toBe(0)
  })
})
