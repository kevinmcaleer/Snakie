import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { actionIcon, isActionHref, parseActionLink } from '../lib/action-link'

/**
 * The Welcome markdown as HTML (#1391, #1392): sanitised, with `snakie:` action
 * links marked up for the page's click handler and anything unknown turned
 * into plain text.
 */

/** Small line icons for the "next step" list, keyed by `actionIcon()`. */
const ICONS: Record<string, string> = {
  run: '<path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
  connect:
    '<path d="M12 3v14M9 6l3-3 3 3M7 11v2l5 3M17 9v3l-5 3"/><circle cx="12" cy="19" r="2"/>',
  learn: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  wire: '<rect x="3" y="6" width="7" height="12" rx="1.5"/><path d="M10 9h4c3 0 3 6 6 6"/>',
  robot: '<rect x="5" y="8" width="14" height="10" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01"/>',
  library: '<path d="M4 5h4v14H4zM10 5h4v14h-4zM16 6l3.5-1 3 13.5-3.5 1z"/>',
  files: '<path d="M3 6a1 1 0 011-1h5l2 2h9a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.5M12 17h.01"/>'
}
const svg = (body: string, size: number): string =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

/** `snakie:` joins the schemes DOMPurify keeps on a link. */
const URI_OK = /^(?:(?:https?|mailto|snakie):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

/**
 * Markdown → sanitised HTML with action links marked up. Unknown `snakie:`
 * addresses become plain text. Runs in the browser (needs `document`).
 */
export function renderWelcomeHtml(md: string): string {
  if (!md.trim()) return ''
  const raw = marked.parse(md, { async: false, gfm: true, breaks: true }) as string
  const clean = DOMPurify.sanitize(raw, { ALLOWED_URI_REGEXP: URI_OK })
  const tpl = document.createElement('template')
  tpl.innerHTML = clean
  for (const a of Array.from(tpl.content.querySelectorAll('a'))) {
    const href = a.getAttribute('href') ?? ''
    if (!isActionHref(href)) {
      if (/^https?:\/\//i.test(href)) {
        a.setAttribute('target', '_blank')
        a.setAttribute('rel', 'noopener noreferrer')
      }
      continue
    }
    const action = parseActionLink(href)
    if (!action) {
      a.replaceWith(document.createTextNode(a.textContent ?? ''))
      continue
    }
    const button = a.getAttribute('title') === 'button'
    a.removeAttribute('title')
    a.setAttribute('href', '#')
    a.setAttribute('role', 'button')
    a.dataset.action = href
    a.className = button ? 'welcome-action welcome-action--button' : 'welcome-action'
    if (button && action.kind === 'run-starter') a.insertAdjacentHTML('afterbegin', svg(ICONS.run, 15))
    // A list item that starts with an action is a "next step": icon, link,
    // and the line below it as a description.
    const li = a.parentElement
    if (li?.tagName === 'LI' && li.firstElementChild === a && !button) {
      li.classList.add('welcome-step')
      li.insertAdjacentHTML(
        'afterbegin',
        `<span class="welcome-step__icon">${svg(ICONS[actionIcon(action)] ?? ICONS.code, 17)}</span>`
      )
    }
  }
  return tpl.innerHTML
}

