import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { ACTION_URI_OK, markActionLinks } from '../lib/action-link-html'

/**
 * The Welcome markdown as HTML (#1391, #1392): sanitised, with `snakie:` action
 * links marked up for the page's click handler and anything unknown turned
 * into plain text. Welcome is Snakie's own content, so its links are trusted
 * as bundled.
 */
export function renderWelcomeHtml(md: string): string {
  if (!md.trim()) return ''
  const raw = marked.parse(md, { async: false, gfm: true, breaks: true }) as string
  const clean = DOMPurify.sanitize(raw, { ALLOWED_URI_REGEXP: ACTION_URI_OK })
  const tpl = document.createElement('template')
  tpl.innerHTML = clean
  for (const a of Array.from(tpl.content.querySelectorAll('a'))) {
    if (/^https?:\/\//i.test(a.getAttribute('href') ?? '')) {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
    }
  }
  markActionLinks(tpl.content, 'bundled', { stepClass: 'welcome-step' })
  return tpl.innerHTML
}
