import { describe, expect, it } from 'vitest'
import { ALL_RULES } from '../src/shared/refactor/rules'
import { RULE_GUIDES } from '../src/shared/refactor/guides'
import { parsePython } from '../src/shared/refactor/parser'

describe('refactor "Show me how" guides', () => {
  it('every hint Snakie will not rewrite has a guide, so no hint is a dead end', () => {
    const missing = ALL_RULES.filter((r) => r.hintOnly && !RULE_GUIDES[r.id]).map((r) => r.id)
    expect(missing).toEqual([])
  })

  it('every guide belongs to a rule that exists', () => {
    const ids = new Set(ALL_RULES.map((r) => r.id))
    expect(Object.keys(RULE_GUIDES).filter((id) => !ids.has(id))).toEqual([])
  })

  for (const [id, guide] of Object.entries(RULE_GUIDES)) {
    it(`${id}: before and after are valid Python and actually differ`, () => {
      expect(parsePython(guide.before).errors, 'before').toEqual([])
      expect(parsePython(guide.after).errors, 'after').toEqual([])
      expect(guide.after).not.toBe(guide.before)
      expect(guide.how.length).toBeGreaterThan(20)
    })
  }
})
