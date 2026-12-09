import { describe, expect, it } from 'vitest'
import {
  actionIcon,
  isActionHref,
  LINKABLE_COMMANDS,
  parseActionLink,
  REMOTE_COMMANDS
} from '../src/renderer/src/lib/action-link'
import { EXAMPLES, findExample } from '../src/renderer/src/examples'
import { RENDERER_MENU_COMMANDS } from '../src/shared/menu-commands'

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

  it('opens a bundled example, and only a bundled one', () => {
    expect(parseActionLink('snakie:open-example/fade')).toEqual({ kind: 'open-example', example: 'fade' })
    expect(parseActionLink('snakie:open-example/Blink/')).toEqual({ kind: 'open-example', example: 'blink' })
    expect(parseActionLink('snakie:open-example/nope')).toBeNull()
    expect(parseActionLink('snakie:open-example')).toBeNull()
    expect(parseActionLink('snakie:open-example/fade/2')).toBeNull()
  })

  it('opens the instrument catalogue', () => {
    expect(parseActionLink('snakie:instruments')).toEqual({ kind: 'instruments' })
    expect(parseActionLink('snakie:instruments/plotter')).toBeNull()
  })

  it('runs menu commands from the one shared list, matched without case', () => {
    expect(parseActionLink('snakie:command/tools.settings')).toEqual({ kind: 'command', command: 'tools.settings' })
    expect(parseActionLink('snakie:command/tools.boardfinder')).toEqual({
      kind: 'command',
      command: 'tools.boardFinder'
    })
    expect(parseActionLink('snakie:command/workspace.show.board')).toEqual({
      kind: 'command',
      command: 'workspace.show.board'
    })
    // Every linkable command is a real menu command.
    for (const c of LINKABLE_COMMANDS) expect(RENDERER_MENU_COMMANDS).toContain(c)
  })

  it('never links a command that saves, closes, stops, resets or runs', () => {
    for (const id of [
      'device.run',
      'device.stop',
      'device.softReset',
      'device.syncNow',
      'device.disconnect',
      'file.save',
      'file.saveAs',
      'file.closeTab',
      'file.closeProject',
      'file.openRecent.0',
      'app.checkForUpdates',
      'made.up'
    ]) {
      expect(parseActionLink(`snakie:command/${id}`)).toBeNull()
    }
  })

  it('gives markdown from outside Snakie a shorter list', () => {
    // Opening things is fine…
    expect(parseActionLink('snakie:connect', 'remote')).toEqual({ kind: 'connect' })
    expect(parseActionLink('snakie:open-example/blink', 'remote')).toMatchObject({ kind: 'open-example' })
    expect(parseActionLink('snakie:learn/beginner/2', 'remote')).toMatchObject({ kind: 'learn' })
    expect(parseActionLink('snakie:instruments', 'remote')).toEqual({ kind: 'instruments' })
    expect(parseActionLink('snakie:command/tools.find', 'remote')).toMatchObject({ kind: 'command' })
    // …running code or changing a setting is not.
    expect(parseActionLink('snakie:run-starter', 'remote')).toBeNull()
    expect(parseActionLink('snakie:command/view.density.compact', 'remote')).toBeNull()
    expect(parseActionLink('snakie:command/view.density.compact', 'bundled')).toMatchObject({ kind: 'command' })
    expect(REMOTE_COMMANDS.some((c) => c.startsWith('view.density.'))).toBe(false)
  })
})

describe('bundled examples (#1392)', () => {
  it('ships the examples the docs and content name', () => {
    expect(EXAMPLES.map((e) => e.id)).toEqual([
      'asm_add',
      'asm_checksum',
      'asm_count_bits',
      'asm_reverse',
      'blink',
      'button',
      'fade',
      'pio_blink',
      'pio_dotstar',
      'pio_neopixel',
      'pio_pulse_in',
      'pio_pwm',
      'pio_square_wave',
      'pio_uart_tx',
      'temperature'
    ])
    for (const e of EXAMPLES) {
      expect(e.name).toBe(`${e.id}.py`)
      expect(e.code).toMatch(/^# /)
      expect(e.code.trim().length).toBeGreaterThan(40)
    }
    expect(findExample('fade')?.code).toContain('PWM')
    expect(findExample('nope')).toBeUndefined()
  })
})

describe('the virtual board as an action (#1400)', () => {
  it('parses snakie:virtual-board for bundled and remote markdown', () => {
    expect(parseActionLink('snakie:virtual-board')).toEqual({ kind: 'virtual-board' })
    expect(parseActionLink('snakie:virtual-board', 'remote')).toEqual({ kind: 'virtual-board' })
    expect(parseActionLink('snakie:virtual-board/now')).toBeNull()
    expect(parseActionLink('snakie:command/device.useVirtual', 'remote')).toEqual({
      kind: 'command',
      command: 'device.useVirtual'
    })
  })
})
