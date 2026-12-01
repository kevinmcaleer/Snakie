// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { Markdown } from '../src/renderer/src/components/Markdown'
import { ACTION_EVENT, type SnakieAction } from '../src/renderer/src/lib/action-link'

/** Action links in lesson markdown (#1392). */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function render(el: JSX.Element): HTMLDivElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  act(() => createRoot(host).render(el))
  return host
}

const SRC =
  '[Connect a board](snakie:connect) [Run it](snakie:run-starter "button") ' +
  '[Fade](snakie:open-example/fade) [Compact](snakie:command/view.density.compact) [Bad](snakie:format-disk)'

describe('Markdown action links (#1392)', () => {
  it('leaves snakie: links out of markdown that has not asked for them', () => {
    const host = render(<Markdown source={SRC} />)
    expect(host.querySelectorAll('a.action-link')).toHaveLength(0)
    expect(host.innerHTML).not.toContain('snakie:')
  })

  it('draws bundled links as green actions and drops unknown ones to text', () => {
    const host = render(<Markdown source={SRC} actions="bundled" />)
    const links = [...host.querySelectorAll<HTMLAnchorElement>('a.action-link')]
    expect(links.map((a) => a.dataset.action)).toEqual([
      'snakie:connect',
      'snakie:run-starter',
      'snakie:open-example/fade',
      'snakie:command/view.density.compact'
    ])
    expect(links[1].classList.contains('action-link--button')).toBe(true)
    expect(host.textContent).toContain('Bad')
  })

  it("keeps remote markdown to the remote list", () => {
    const host = render(<Markdown source={SRC} actions="remote" />)
    const links = [...host.querySelectorAll<HTMLAnchorElement>('a.action-link')]
    expect(links.map((a) => a.dataset.action)).toEqual(['snakie:connect', 'snakie:open-example/fade'])
    expect(host.textContent).toContain('Run it')
    expect(host.textContent).toContain('Compact')
  })

  it('raises the action when a link is pressed', () => {
    const host = render(<Markdown source={SRC} actions="remote" />)
    const seen = vi.fn()
    const on = (e: Event): void => seen((e as CustomEvent<SnakieAction>).detail)
    window.addEventListener(ACTION_EVENT, on)
    act(() => host.querySelector<HTMLAnchorElement>('a.action-link')!.click())
    window.removeEventListener(ACTION_EVENT, on)
    expect(seen).toHaveBeenCalledWith({ kind: 'connect' })
  })
})
