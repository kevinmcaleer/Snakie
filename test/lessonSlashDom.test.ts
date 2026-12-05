// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { enterInHeading, htmlToMarkdown } from '../src/renderer/src/lib/rich-text'
import { splitAtMark } from '../src/renderer/src/lib/lesson-slash'

describe('lesson / menu in formatted text', () => {
  it('survives the trip through markdown, so the text can be cut there', () => {
    const MARK = '⁣SNAKIE-SLASH⁣'
    const d = document.createElement('div')
    d.innerHTML = `<p>Hello <b>there</b></p><p>${MARK}</p><ul><li>one</li></ul>`
    expect(splitAtMark(htmlToMarkdown(d), MARK)).toEqual(['Hello **there**', '- one'])
  })

  it('keeps ## for steps in the lesson text, ### in cards', () => {
    const d = document.createElement('div')
    d.innerHTML = '<h2>Try it</h2><p>Press Run</p>'
    expect(htmlToMarkdown(d, { steps: true })).toBe('## Try it\n\nPress Run')
    expect(htmlToMarkdown(d)).toBe('### Try it\n\nPress Run')
  })
})

describe('only headings make steps', () => {
  it('drops an emptied heading instead of writing an empty step', () => {
    const d = document.createElement('div')
    d.innerHTML = '<h2>Try it</h2><h2><br></h2><p>Press Run</p>'
    expect(htmlToMarkdown(d, { steps: true })).toBe('## Try it\n\nPress Run')
  })

  const caretIn = (node: Node, offset: number): Selection => {
    const s = window.getSelection()!
    const r = document.createRange()
    r.setStart(node, offset)
    r.collapse(true)
    s.removeAllRanges()
    s.addRange(r)
    return s
  }

  it('Enter at the end of a heading starts an ordinary line', () => {
    const d = document.createElement('div')
    d.innerHTML = '<h2>Try it</h2>'
    document.body.appendChild(d)
    const s = caretIn(d.querySelector('h2')!.firstChild!, 6)
    expect(enterInHeading(d, s)).toBe(true)
    expect(d.innerHTML).toBe('<h2>Try it</h2><p><br></p>')
    expect(htmlToMarkdown(d, { steps: true })).toBe('## Try it')
    d.remove()
  })

  it('Enter in the middle moves the rest to a line, not a new step', () => {
    const d = document.createElement('div')
    d.innerHTML = '<h2>Try it now</h2>'
    document.body.appendChild(d)
    const s = caretIn(d.querySelector('h2')!.firstChild!, 6)
    enterInHeading(d, s)
    expect(htmlToMarkdown(d, { steps: true })).toBe('## Try it\n\nnow')
    d.remove()
  })

  it('Enter at the start puts a blank line above; in an empty heading it makes a line', () => {
    const d = document.createElement('div')
    d.innerHTML = '<h2>Try it</h2>'
    document.body.appendChild(d)
    enterInHeading(d, caretIn(d.querySelector('h2')!.firstChild!, 0))
    expect(d.innerHTML).toBe('<p><br></p><h2>Try it</h2>')
    d.innerHTML = '<h2><br></h2>'
    enterInHeading(d, caretIn(d.querySelector('h2')!, 0))
    expect(d.innerHTML).toBe('<p><br></p>')
    expect(enterInHeading(d, caretIn(d.querySelector('p')!, 0))).toBe(false)
    d.remove()
  })
})
