// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { Markdown } from '../src/renderer/src/components/Markdown'

/** Lessons are hard-wrapped prose: a single newline must not break the line. */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function render(el: JSX.Element): HTMLDivElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  act(() => createRoot(host).render(el))
  return host
}

const SRC = 'it makes something\nhappen that you can see.\n\nA new paragraph.'

describe('Markdown line breaks', () => {
  it('flows a wrapped paragraph as one line when breaks are off (lessons)', () => {
    const host = render(<Markdown source={SRC} breaks={false} />)
    expect(host.querySelectorAll('br')).toHaveLength(0)
    expect(host.querySelectorAll('p')).toHaveLength(2)
  })

  it('keeps single newlines as breaks by default (part help)', () => {
    const host = render(<Markdown source={SRC} />)
    expect(host.querySelectorAll('br')).toHaveLength(1)
  })
})
