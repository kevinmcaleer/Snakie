// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { htmlToMarkdown } from '../src/renderer/src/lib/rich-text'
import { splitAtMark } from '../src/renderer/src/lib/lesson-slash'

describe('lesson / menu in formatted text', () => {
  it('survives the trip through markdown, so the text can be cut there', () => {
    const MARK = '⁣SNAKIE-SLASH⁣'
    const d = document.createElement('div')
    d.innerHTML = `<p>Hello <b>there</b></p><p>${MARK}</p><ul><li>one</li></ul>`
    expect(splitAtMark(htmlToMarkdown(d), MARK)).toEqual(['Hello **there**', '- one'])
  })
})
