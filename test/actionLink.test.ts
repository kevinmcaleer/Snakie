import { describe, expect, it } from 'vitest'
import { actionIcon, isActionHref, parseActionLink } from '../src/renderer/src/lib/action-link'

describe('action links (#1392)', () => {
  it('parses the simple actions', () => {
    expect(parseActionLink('snakie:run-starter')).toEqual({ kind: 'run-starter' })
    expect(parseActionLink('snakie:open-starter')).toEqual({ kind: 'open-starter' })
    expect(parseActionLink('snakie:connect')).toEqual({ kind: 'connect' })
  })

  it('is forgiving about case, spaces and a trailing slash', () => {
    expect(parseActionLink('  SNAKIE:Connect/ ')).toEqual({ kind: 'connect' })
  })

  it('opens Learn, a course, or a 1-based lesson', () => {
    expect(parseActionLink('snakie:learn')).toEqual({ kind: 'learn', courseId: null, lessonIndex: null })
    expect(parseActionLink('snakie:learn/beginner')).toEqual({
      kind: 'learn',
      courseId: 'beginner',
      lessonIndex: null
    })
    expect(parseActionLink('snakie:learn/beginner/3')).toEqual({
      kind: 'learn',
      courseId: 'beginner',
      lessonIndex: 2
    })
    // A bad lesson number is the course's start, never a guessed lesson.
    expect(parseActionLink('snakie:learn/beginner/0')).toMatchObject({ lessonIndex: null })
    expect(parseActionLink('snakie:learn/beginner/two')).toMatchObject({ lessonIndex: null })
  })

  it('switches to a real workspace and opens a known panel', () => {
    expect(parseActionLink('snakie:workspace/board')).toEqual({ kind: 'workspace', workspace: 'board' })
    expect(parseActionLink('snakie:view/packages')).toEqual({ kind: 'view', view: 'packages' })
    expect(parseActionLink('snakie:workspace/kitchen')).toBeNull()
    expect(parseActionLink('snakie:view/settings')).toBeNull()
  })

  it('rejects anything not on the list', () => {
    for (const href of [
      '',
      null,
      'https://example.com',
      'javascript:alert(1)',
      'snakie:',
      'snakie:format-disk',
      'snakie:connect/now',
      'snakie:run-starter/x',
      'snakie:learn/../../etc',
      'snakie:learn/a/1/2',
      'snakie:%E0%A4%A'
    ]) {
      expect(parseActionLink(href)).toBeNull()
    }
  })

  it('tells action addresses from web links', () => {
    expect(isActionHref('snakie:anything')).toBe(true)
    expect(isActionHref('https://snakie.org')).toBe(false)
  })

  it('names an icon for each action', () => {
    expect(actionIcon({ kind: 'connect' })).toBe('connect')
    expect(actionIcon({ kind: 'view', view: 'packages' })).toBe('library')
    expect(actionIcon({ kind: 'workspace', workspace: 'board' })).toBe('wire')
  })
})
