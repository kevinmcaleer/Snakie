import { actionIcon, isActionHref, parseActionLink, type ActionTrust } from './action-link'

/**
 * Action links in rendered markdown (#1392): the DOM half of `action-link.ts`,
 * shared by the Welcome tab and the lessons' Markdown.
 *
 * Runs on sanitised HTML, after DOMPurify. A known `snakie:` link becomes a
 * green action (`.action-link`, `--button` for a `"button"` title) whose
 * `data-action` the click handler parses again; an unknown one, or one this
 * `trust` may not use, becomes its own words as plain text.
 */

/** `snakie:` joins the schemes DOMPurify keeps on a link. */
export const ACTION_URI_OK = /^(?:(?:https?|mailto|snakie):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

/** Small line icons keyed by `actionIcon()`. */
export const ACTION_ICONS: Record<string, string> = {
  run: '<path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
  connect:
    '<path d="M12 3v14M9 6l3-3 3 3M7 11v2l5 3M17 9v3l-5 3"/><circle cx="12" cy="19" r="2"/>',
  learn: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  wire: '<rect x="3" y="6" width="7" height="12" rx="1.5"/><path d="M10 9h4c3 0 3 6 6 6"/>',
  robot: '<rect x="5" y="8" width="14" height="10" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01"/>',
  library: '<path d="M4 5h4v14H4zM10 5h4v14h-4zM16 6l3.5-1 3 13.5-3.5 1z"/>',
  files: '<path d="M3 6a1 1 0 011-1h5l2 2h9a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.5M12 17h.01"/>',
  gauge: '<path d="M4 16a8 8 0 1116 0"/><path d="M12 16l4-5"/>'
}

export const actionSvg = (body: string, size: number): string =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

export interface MarkOptions {
  /** A list item that starts with an action becomes a "next step" with an
   *  icon (the Welcome tab's list), classed `<stepClass>`. */
  stepClass?: string
}

/** Mark up the action links under `root` in place. */
export function markActionLinks(root: ParentNode, trust: ActionTrust, opts: MarkOptions = {}): void {
  const doc = (root as Node).ownerDocument ?? document
  for (const a of Array.from(root.querySelectorAll('a'))) {
    const href = a.getAttribute('href') ?? ''
    if (!isActionHref(href)) continue
    const action = parseActionLink(href, trust)
    if (!action) {
      a.replaceWith(doc.createTextNode(a.textContent ?? ''))
      continue
    }
    const button = a.getAttribute('title') === 'button'
    a.removeAttribute('title')
    a.removeAttribute('target')
    a.setAttribute('href', '#')
    a.setAttribute('role', 'button')
    a.dataset.action = href
    a.className = button ? 'action-link action-link--button' : 'action-link'
    if (button && action.kind === 'run-starter') {
      a.insertAdjacentHTML('afterbegin', actionSvg(ACTION_ICONS.run, 15))
    }
    const li = a.parentElement
    if (opts.stepClass && li?.tagName === 'LI' && li.firstElementChild === a && !button) {
      li.classList.add(opts.stepClass)
      li.insertAdjacentHTML(
        'afterbegin',
        `<span class="${opts.stepClass}__icon">${actionSvg(ACTION_ICONS[actionIcon(action)] ?? ACTION_ICONS.code, 17)}</span>`
      )
    }
  }
}

/**
 * The click half: if `target` is inside an action link, return its address
 * (and the caller parses it with the same trust). `null` otherwise.
 */
export function actionHrefAt(target: EventTarget | null): string | null {
  const a = (target as HTMLElement | null)?.closest?.('a.action-link') as HTMLAnchorElement | null
  return a?.dataset.action ?? null
}
