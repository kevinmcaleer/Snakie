import { describe, expect, it, vi } from 'vitest'
import {
  aiDefaultFor,
  aiOffFromLink,
  courseAiOff,
  resolveAiAccess
} from '../src/renderer/src/lib/ai-access'
import {
  aiPaletteCommands,
  isAskAiShortcut,
  type AiPaletteDeps
} from '../src/renderer/src/lib/ask-ai'
import {
  courseFromFiles,
  courseToFiles,
  manifestAi,
  newCourse,
  pupilCopy
} from '../src/shared/course-doc'

describe('AI access (#1407, #1410)', () => {
  it('a link can switch AI off, never on', () => {
    expect(aiOffFromLink('?ai=off')).toBe(true)
    expect(aiOffFromLink('?role=student&ai=OFF')).toBe(true)
    expect(aiOffFromLink('', '#/learn/x?ai=no')).toBe(true)
    expect(aiOffFromLink('?ai=on')).toBe(false)
    expect(aiOffFromLink('?ai=')).toBe(false)
    expect(aiOffFromLink(null)).toBe(false)
  })

  it('is hidden for students only', () => {
    expect(aiDefaultFor('student')).toBe(false)
    expect(aiDefaultFor('maker')).toBe(true)
    expect(aiDefaultFor('teacher')).toBe(true)
    expect(aiDefaultFor(null)).toBe(true)
  })

  it('a teacher beats everything, then the student role, the setting, the web setup', () => {
    const base = { classOff: false, isWeb: false, setting: null, role: null } as const
    expect(resolveAiAccess(base)).toBe('on')
    expect(resolveAiAccess({ ...base, role: 'student' })).toBe('student')
    expect(resolveAiAccess({ ...base, role: 'student', setting: true, adult: true })).toBe(
      'student'
    )
    expect(resolveAiAccess({ ...base, role: 'teacher' })).toBe('on')
    expect(resolveAiAccess({ ...base, setting: false })).toBe('setting')
    // The web needs "I'm 18 or older" first; the desktop doesn't ask again.
    expect(resolveAiAccess({ ...base, isWeb: true })).toBe('setup')
    expect(resolveAiAccess({ ...base, isWeb: true, setting: true })).toBe('setup')
    expect(resolveAiAccess({ ...base, isWeb: true, adult: true })).toBe('on')
    expect(resolveAiAccess({ ...base, isWeb: true, adult: true, setting: false })).toBe('setting')
    expect(resolveAiAccess({ ...base, classOff: true, isWeb: true, adult: true })).toBe('class')
  })

  it('reads a course’s ai field as YAML writes it', () => {
    expect(courseAiOff('off')).toBe(true)
    expect(courseAiOff(false)).toBe(true)
    expect(courseAiOff('No')).toBe(true)
    expect(courseAiOff('on')).toBe(false)
    expect(courseAiOff(undefined)).toBe(false)
    expect(manifestAi(false)).toBe('off')
    expect(manifestAi('off')).toBe('off')
    expect(manifestAi(true)).toBe('on')
  })
})

describe('the course manifest carries the AI switch (#1410)', () => {
  it('starts new courses with AI off and keeps it through the pupil copy', () => {
    const doc = newCourse('Blink')
    expect(doc.ai).toBe('off')
    const files = courseToFiles(pupilCopy(doc), { pupil: true })
    expect(files['course.yml']).toMatch(/^ai: off$/m)
    expect(courseFromFiles(files, 'blink').ai).toBe('off')
  })

  it('leaves an older course (no ai field) alone', () => {
    const doc = { ...newCourse('Old'), ai: undefined }
    const files = courseToFiles(doc)
    expect(files['course.yml']).not.toMatch(/^ai:/m)
    expect(courseFromFiles(files, 'old').ai).toBeUndefined()
  })
})

function deps(access: AiPaletteDeps['access']): AiPaletteDeps & { ask: ReturnType<typeof vi.fn> } {
  return {
    access,
    mac: false,
    fileName: 'main.py',
    ask: vi.fn(),
    openSettings: vi.fn(),
    setAiHelp: vi.fn()
  }
}

describe('Ask AI in the command palette (#1408)', () => {
  it('lists Ask AI with Ctrl+I when AI is on', () => {
    const d = deps('on')
    const rows = aiPaletteCommands(d)
    const file = rows.find((r) => r.id === 'ai.askFile')!
    expect(file.keys).toBe('Ctrl+I')
    expect(file.hint).toContain('main.py')
    expect(file.guidance).toBeNull()
    file.run()
    expect(d.ask).toHaveBeenCalledWith('file')
    rows.find((r) => r.id === 'ai.askConsole')!.run()
    expect(d.ask).toHaveBeenCalledWith('console')
    expect(rows.some((r) => r.id === 'ai.turnOff')).toBe(true)
  })

  it('keeps the rows when AI help is off, and offers to turn it on', () => {
    const rows = aiPaletteCommands(deps('setting'))
    const file = rows.find((r) => r.id === 'ai.askFile')!
    expect(file.guidance?.next).toEqual(['ai.turnOn'])
    expect(rows.some((r) => r.id === 'ai.turnOn')).toBe(true)
  })

  it('on the web before setup, keeps the rows and leads to Set up AI', () => {
    const d = deps('setup')
    const rows = aiPaletteCommands(d)
    const file = rows.find((r) => r.id === 'ai.askFile')!
    expect(file.guidance?.reason).toMatch(/your own/)
    expect(file.guidance?.next[0]).toBe('ai.setup')
    rows.find((r) => r.id === 'ai.setup')!.run()
    expect(d.openSettings).toHaveBeenCalled()
  })

  it('lists nothing for the student role', () => {
    expect(aiPaletteCommands(deps('student'))).toEqual([])
  })

  it('with AI off for a class, lists no AI command, only why', () => {
    const rows = aiPaletteCommands(deps('class'))
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe('ai.offForClass')
    expect(rows[0].guidance?.reason).toMatch(/teacher/)
    expect(rows.some((r) => r.id.startsWith('ai.ask'))).toBe(false)
  })

  it('Ctrl/Cmd+I opens Ask AI; Ctrl+Shift+I is left for the developer tools', () => {
    const k = (
      o: Partial<KeyboardEvent>
    ): Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> => ({
      key: 'i',
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      ...o
    })
    expect(isAskAiShortcut(k({ ctrlKey: true }), false)).toBe(true)
    expect(isAskAiShortcut(k({ metaKey: true }), true)).toBe(true)
    expect(isAskAiShortcut(k({ ctrlKey: true }), true)).toBe(false)
    expect(isAskAiShortcut(k({ ctrlKey: true, shiftKey: true, key: 'I' }), false)).toBe(false)
    expect(isAskAiShortcut(k({ key: 'i' }), false)).toBe(false)
  })
})
