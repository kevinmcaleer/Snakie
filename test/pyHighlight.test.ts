import { describe, expect, it } from 'vitest'
import { highlightPython } from '../src/renderer/src/lib/py-highlight'

describe('python highlighter (#1561)', () => {
  it('marks keywords, strings, numbers and comments', () => {
    expect(highlightPython('from time import sleep # wait\nled.value(1)\nprint("hi <3")')).toBe(
      '<span class="py-kw">from</span> time <span class="py-kw">import</span> sleep <span class="py-com"># wait</span>\n' +
        'led.value(<span class="py-num">1</span>)\nprint(<span class="py-str">"hi &lt;3"</span>)'
    )
  })
  it('leaves keywords inside names alone', () => {
    expect(highlightPython('format = 2')).toBe('format = <span class="py-num">2</span>')
  })
})
