import { useMemo, type JSX } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { dispatchAction, parseActionLink, type ActionTrust } from '../lib/action-link'
import { ACTION_URI_OK, actionHrefAt, markActionLinks } from '../lib/action-link-html'
import './ActionLink.css'
import './Markdown.css'

/**
 * Render plain **markdown** as sanitised HTML. Used by the part mini-help viewer
 * (the Board View help drawer), the Part Editor's help preview, and the Help
 * Library articles.
 *
 * Bundled part help is authored by the user / the build-part-from-image skill and
 * community parts are cloned verbatim, so the markdown is UNTRUSTED — every render
 * is piped through DOMPurify. Links are left in the output but open in the user's
 * real browser via `window.api.openExternal` (a click handler on the container),
 * never navigating the Electron renderer. Each code block gets a hover **copy**
 * button (added AFTER sanitising, so the trusted button markup is preserved).
 */

/** The copy/check button injected into every `<pre>` (trusted, post-sanitise). */
const COPY_BUTTON =
  '<button type="button" class="md-copy" title="Copy code" aria-label="Copy code">' +
  '<svg class="md-copy-i" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>' +
  '<svg class="md-copy-ok" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>' +
  '</button>'

/** A lesson's code-block actions (#1416), trusted, added post-sanitise. */
const CODE_ACTIONS =
  '<div class="md-code-acts">' +
  '<button type="button" class="md-act md-act--put" data-act="put">' +
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M2.5 13.5h11"/></svg>' +
  '<span>Put in editor</span></button>' +
  '<button type="button" class="md-act" data-act="run">' +
  '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z" fill="currentColor"/></svg>' +
  '<span>Run this</span></button></div>'

export type CodeAction = 'put' | 'run'

export function Markdown({
  source,
  className,
  onCodeAction,
  actions,
  breaks = true
}: {
  source: string
  className?: string
  /** Give each code block Put in editor / Run this buttons (lessons, #1416). */
  onCodeAction?: (action: CodeAction, code: string, button: HTMLButtonElement) => void
  /**
   * Turn `snakie:` action links into green actions (#1392), with what this
   * markdown's source may do: `'bundled'` for Snakie's own, `'remote'` for
   * anything that arrived from elsewhere. Left out, a `snakie:` link is
   * stripped like any other unknown address (part help, community parts).
   */
  actions?: ActionTrust
  /**
   * Whether a single newline is a line break. On by default, for part help
   * typed in a text box where Enter means a new line. Lessons turn it off:
   * their files are hard-wrapped prose, and a break at every wrap put
   * "makes something / happen" on two lines in the lesson panel.
   */
  breaks?: boolean
}): JSX.Element {
  const withActions = !!onCodeAction
  const html = useMemo(() => {
    const raw = marked.parse(source ?? '', { async: false, gfm: true, breaks }) as string
    let clean = DOMPurify.sanitize(
      raw,
      actions ? { ADD_ATTR: ['target', 'rel'], ALLOWED_URI_REGEXP: ACTION_URI_OK } : { ADD_ATTR: ['target', 'rel'] }
    )
    if (actions && typeof document !== 'undefined' && /snakie:/i.test(clean)) {
      const tpl = document.createElement('template')
      tpl.innerHTML = clean
      markActionLinks(tpl.content, actions)
      clean = tpl.innerHTML
    }
    // Wrap each code block in a positioned container + a copy button.
    return clean
      .replace(/<pre>/g, `<div class="md-code${withActions ? ' md-code--acts' : ''}">${COPY_BUTTON}<pre>`)
      .replace(/<\/pre>/g, `</pre>${withActions ? CODE_ACTIONS : ''}</div>`)
  }, [source, withActions, actions, breaks])

  const onClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const el = e.target as HTMLElement
    const act = el.closest?.('.md-act') as HTMLButtonElement | null
    if (act && onCodeAction) {
      e.preventDefault()
      const code = act.closest('.md-code')?.querySelector('pre')?.textContent ?? ''
      onCodeAction(act.dataset.act === 'run' ? 'run' : 'put', code, act)
      return
    }
    // An action link (#1392): parse it again with this markdown's trust, so
    // an address can only do what the renderer agreed to.
    const actionHref = actions ? actionHrefAt(el) : null
    if (actionHref) {
      e.preventDefault()
      const action = parseActionLink(actionHref, actions)
      if (action) dispatchAction(action)
      return
    }
    // Copy button → copy the sibling <pre>'s text.
    const copy = el.closest?.('.md-copy') as HTMLButtonElement | null
    if (copy) {
      e.preventDefault()
      const code = copy.parentElement?.querySelector('pre')?.textContent ?? ''
      void navigator.clipboard
        ?.writeText(code)
        .then(() => {
          copy.classList.add('is-copied')
          window.setTimeout(() => copy.classList.remove('is-copied'), 1400)
        })
        .catch(() => undefined)
      return
    }
    // External links open in the real browser, not the renderer.
    const a = el.closest?.('a') as HTMLAnchorElement | null
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) {
      e.preventDefault()
      void window.api?.openExternal?.(href).catch(() => undefined)
    }
  }

  return (
    <div
      className={`md${className ? ` ${className}` : ''}`}
      onClick={onClick}
      // Sanitised above; the injected copy button is trusted, added post-sanitise.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
