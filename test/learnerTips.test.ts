import { describe, expect, it } from 'vitest'
import { setTipsShown, tipsHidden, tipsShown } from '../src/renderer/src/lib/learner-tips'

describe('learner tips (#1558)', () => {
  it('hides refactoring tips only for students who have not asked for them', () => {
    expect(tipsHidden('student', false)).toBe(true)
    expect(tipsHidden('student', true)).toBe(false)
    expect(tipsHidden('maker', false)).toBe(false)
    expect(tipsHidden('teacher', false)).toBe(false)
    expect(tipsHidden(null, false)).toBe(false)
  })

  it('remembers "Show tips"', () => {
    setTipsShown(true)
    expect(tipsShown()).toBe(true)
    setTipsShown(false)
    expect(tipsShown()).toBe(false)
  })
})
