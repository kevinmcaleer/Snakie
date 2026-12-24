import { describe, expect, it } from 'vitest'
import { shareSteps } from '../src/renderer/src/components/PartShare'

describe('shareSteps (#1442)', () => {
  it('walks the four lines in order', () => {
    expect(shareSteps('signing-in', undefined).map((s) => s.state)).toEqual(['now', 'later', 'later', 'later'])
    expect(shareSteps('sending', 'kev').map((s) => s.state)).toEqual(['done', 'now', 'later', 'later'])
    expect(shareSteps('checking', 'kev').map((s) => s.state)).toEqual(['done', 'done', 'now', 'later'])
    expect(shareSteps('live', 'kev').every((s) => s.state === 'done')).toBe(true)
  })
  it('names who it goes as', () => {
    expect(shareSteps('sending', 'kev')[0].label).toBe('Signed in as kev')
  })
  it('stops at the check when it wants a fix or a person', () => {
    const fix = shareSteps('fix', 'kev')
    expect(fix[2]).toEqual({ label: 'The check found something to fix', state: 'stuck' })
    expect(fix[3].state).toBe('later')
    expect(shareSteps('waiting', 'kev')[2].label).toMatch(/Waiting/)
  })
})
