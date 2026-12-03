// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { htmlToMarkdown, markdownToHtml } from '../src/renderer/src/lib/rich-text'

const md = (html: string): string => {
  const d = document.createElement('div')
  d.innerHTML = html
  return htmlToMarkdown(d)
}

describe('rich text cards (#1561)', () => {
  it('keeps bold, italic, code and links', () => {
    expect(md('<p>Press <b>Run</b> and <i>watch</i> the <code>LED</code>. See <a href="https://x.org">this</a>.</p>')).toBe(
      'Press **Run** and _watch_ the `LED`. See [this](https://x.org).'
    )
  })
  it('turns paragraphs, divs and breaks into lines', () => {
    expect(md('<p>One</p><p>Two<br>three</p>')).toBe('One\n\nTwo\nthree')
    expect(md('First<div>Second</div><div><br></div><div>Third</div>')).toBe('First\n\nSecond\n\nThird')
  })
  it('writes lists, nested too', () => {
    expect(md('<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>')).toBe('- a\n- b\n  - c')
    expect(md('<ol><li><p>one</p></li><li>two</li></ol>')).toBe('1. one\n2. two')
  })
  it('keeps spaces outside bold markers', () => {
    expect(md('<p>a<b> bold </b>word</p>')).toBe('a **bold** word')
  })
  it('never writes a step heading from a text card, and keeps a lesson title', () => {
    expect(md('<h2>Try it</h2><p>x</p>')).toBe('### Try it\n\nx')
    expect(md('<h1>Blink</h1>')).toBe('# Blink')
  })
  it('keeps a soft line break as one break', () => {
    expect(md(markdownToHtml('called\n**Python**, and more'))).toBe('called\n**Python**, and more')
    expect(md('<p>one\ntwo</p>')).toBe('one two')
  })
  it('round-trips what the builder writes', () => {
    const src = 'Press **Run**.\n\n- **Easier:** blink faster\n- **Extension:** add a button\n\nRead [the docs](https://docs.snakie.org).'
    expect(md(markdownToHtml(src))).toBe(src)
  })
})
