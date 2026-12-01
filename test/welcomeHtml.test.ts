// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderWelcomeHtml } from '../src/renderer/src/welcome/welcome-html'

describe('Welcome markdown rendering (#1391, #1392)', () => {
  it('keeps known action links and marks the button', () => {
    const html = renderWelcomeHtml('[Run](snakie:run-starter "button") [Connect](snakie:connect)')
    const doc = document.createElement('div')
    doc.innerHTML = html
    const links = doc.querySelectorAll('a.welcome-action')
    expect(links).toHaveLength(2)
    expect(links[0].classList.contains('welcome-action--button')).toBe(true)
    expect(links[0].getAttribute('data-action')).toBe('snakie:run-starter')
    expect(links[0].hasAttribute('title')).toBe(false)
    expect(links[1].getAttribute('href')).toBe('#')
  })

  it('turns an unknown action into plain text', () => {
    const html = renderWelcomeHtml('[Wipe](snakie:format-disk)')
    expect(html).not.toContain('<a')
    expect(html).toContain('Wipe')
  })

  it('strips scripts and javascript: links', () => {
    expect(renderWelcomeHtml('<script>alert(1)</script>\n\nHi')).not.toContain('<script')
    const html = renderWelcomeHtml('[x](javascript:alert(1))')
    expect(html).not.toContain('href="javascript')
  })

  it('draws a list item that starts with an action as a next step', () => {
    const html = renderWelcomeHtml('- [Connect a board](snakie:connect)\n  Plug it in.')
    expect(html).toContain('class="welcome-step"')
    expect(html).toContain('welcome-step__icon')
  })
})
