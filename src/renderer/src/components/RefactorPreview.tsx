import { useCallback, useEffect, useMemo, useState } from 'react'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { diffLines, diffStats } from '../../../shared/refactor/diff'
import { dispatchOpenHelp } from './editorBridge'
import {
  REFACTOR_GUIDE_EVENT,
  REFACTOR_PREVIEW_EVENT,
  suppressPreview,
  type RefactorGuideDetail,
  type RefactorPreviewDetail
} from './refactor-bus'
import { RefactorBenchmark } from './RefactorBenchmark'
import './RefactorPreview.css'

/**
 * The diff preview shown before any refactoring touches the file (#634 §2.4).
 *
 * Non-negotiable for trust: this feature rewrites people's working robot code,
 * so nothing is applied until they have seen exactly what changes. The modal
 * carries three things beyond the diff itself:
 *
 * - **"Why?"** — every rule has a help article, and this is where the teaching
 *   payload of the whole epic actually reaches the user.
 * - **A warning** for rules that are not provably behaviour-preserving (the
 *   §3.7 speed trade-offs, the ones that change what callers must do).
 * - **"Don't ask again"** per rule id, for the ones a user has come to trust.
 *
 * Mounted once near the app root; it listens for {@link REFACTOR_PREVIEW_EVENT}
 * and renders nothing until a refactoring is proposed. It also listens for
 * {@link REFACTOR_GUIDE_EVENT}: a hint Snakie will not rewrite (or could not
 * rewrite safely here) gets a "Show me how" card with the steps and a small
 * before/after example, so pressing a hint's button never leads nowhere.
 */
export function RefactorPreview(): JSX.Element | null {
  const [guide, setGuide] = useState<RefactorGuideDetail | null>(null)

  useEffect(() => {
    const onGuide = (event: Event): void => {
      setGuide((event as CustomEvent<RefactorGuideDetail>).detail)
    }
    window.addEventListener(REFACTOR_GUIDE_EVENT, onGuide)
    return () => window.removeEventListener(REFACTOR_GUIDE_EVENT, onGuide)
  }, [])

  if (guide) return <RefactorGuide detail={guide} onClose={() => setGuide(null)} />
  return <RefactorDiffPreview />
}

/** The diff preview proper. */
function RefactorDiffPreview(): JSX.Element | null {
  const [request, setRequest] = useState<RefactorPreviewDetail | null>(null)
  const [skipNextTime, setSkipNextTime] = useState(false)
  const dialogRef = useFocusTrap<HTMLDivElement>(!!request)

  useEffect(() => {
    const onPreview = (event: Event): void => {
      setSkipNextTime(false)
      setRequest((event as CustomEvent<RefactorPreviewDetail>).detail)
    }
    window.addEventListener(REFACTOR_PREVIEW_EVENT, onPreview)
    return () => window.removeEventListener(REFACTOR_PREVIEW_EVENT, onPreview)
  }, [])

  const hunks = useMemo(
    () => (request ? diffLines(request.before, request.after) : []),
    [request]
  )
  const stats = useMemo(() => diffStats(hunks), [hunks])

  const close = useCallback((): void => {
    setRequest(null)
    setSkipNextTime(false)
  }, [])

  const onApply = useCallback((): void => {
    if (!request) return
    if (skipNextTime) suppressPreview(request.ruleId)
    request.onApply()
    close()
  }, [request, skipNextTime, close])

  if (!request) return null

  return (
    <div
      className="refactor-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        className="refactor-modal"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={request.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
      >
        <header className="refactor-modal__head">
          <h2 className="refactor-modal__title">{request.title}</h2>
          <button
            type="button"
            className="refactor-modal__why"
            onClick={() => dispatchOpenHelp(request.helpArticle)}
            title="Read why this refactoring matters"
          >
            Why?
          </button>
        </header>

        <p className="refactor-modal__message">{request.message}</p>

        {!request.safe && (
          <p className="refactor-modal__caution" role="note">
            This one is a judgement call, not a guaranteed-equivalent rewrite — read the diff
            before you accept it.
          </p>
        )}

        <div className="refactor-modal__stats">
          <span className="refactor-modal__stat refactor-modal__stat--add">+{stats.added}</span>
          <span className="refactor-modal__stat refactor-modal__stat--remove">−{stats.removed}</span>
          <span className="refactor-modal__stat">
            {request.editCount} {request.editCount === 1 ? 'change' : 'changes'}
          </span>
        </div>

        <div className="refactor-diff" aria-label="Proposed changes">
          {hunks.length === 0 ? (
            <p className="refactor-diff__empty">Nothing would change.</p>
          ) : (
            hunks.map((hunk, hi) => (
              <div className="refactor-diff__hunk" key={`${hunk.beforeStart}:${hi}`}>
                {hunk.lines.map((line, li) => (
                  <div
                    className={`refactor-diff__line refactor-diff__line--${line.kind}`}
                    key={`${hi}:${li}`}
                  >
                    <span className="refactor-diff__gutter" aria-hidden="true">
                      {line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '}
                    </span>
                    <span className="refactor-diff__num">
                      {line.kind === 'add' ? line.afterLine : line.beforeLine}
                    </span>
                    <code className="refactor-diff__text">{line.text || ' '}</code>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>

        <RefactorBenchmark request={request} />

        <footer className="refactor-modal__actions">
          <label className="refactor-modal__skip">
            <input
              type="checkbox"
              checked={skipNextTime}
              onChange={(e) => setSkipNextTime(e.target.checked)}
            />
            Don&apos;t ask again for this refactoring
          </label>
          <div className="refactor-modal__buttons">
            <button type="button" className="btn btn--ghost" onClick={close}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary" onClick={onApply} autoFocus>
              Apply
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}

/** The before/after example, as tinted code lines. */
function GuideExample({ label, code, kind }: { label: string; code: string; kind: 'remove' | 'add' }): JSX.Element {
  const lines = code.replace(/\n$/, '').split('\n')
  return (
    <figure className="refactor-guide__example">
      <figcaption className="refactor-guide__label">{label}</figcaption>
      <div className="refactor-diff">
        {lines.map((line, i) => (
          <div className={`refactor-diff__line refactor-guide__line refactor-diff__line--${kind}`} key={i}>
            <code className="refactor-diff__text">{line || ' '}</code>
          </div>
        ))}
      </div>
    </figure>
  )
}

/**
 * "Show me how": the steps for a hint Snakie leaves to the author, with a small
 * example of the change. Nothing here touches the file.
 */
function RefactorGuide({ detail, onClose }: { detail: RefactorGuideDetail; onClose: () => void }): JSX.Element {
  const dialogRef = useFocusTrap<HTMLDivElement>(true)
  const { guide } = detail
  return (
    <div
      className="refactor-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="refactor-modal refactor-guide"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={detail.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
      >
        <header className="refactor-modal__head">
          <h2 className="refactor-modal__title">{detail.title}</h2>
          <button
            type="button"
            className="refactor-modal__why"
            onClick={() => dispatchOpenHelp(detail.helpArticle)}
            title="Read why this matters"
          >
            Why?
          </button>
        </header>

        <p className="refactor-modal__message">{detail.message}</p>

        <p className="refactor-guide__reason">
          {detail.reason === 'declined'
            ? 'Snakie couldn\u2019t make this change safely on this line, so here is how to do it yourself.'
            : 'This change needs a decision only you can make, so Snakie shows you how instead of changing your code.'}
        </p>

        {guide ? (
          <>
            <p className="refactor-guide__how">{guide.how}</p>
            <div className="refactor-guide__examples">
              <GuideExample label="Before" code={guide.before} kind="remove" />
              <GuideExample label="After" code={guide.after} kind="add" />
            </div>
          </>
        ) : (
          <p className="refactor-guide__how">
            Press Why? for the full explanation, with examples of how to fix it.
          </p>
        )}

        <footer className="refactor-modal__actions refactor-guide__actions">
          <button type="button" className="btn btn--primary" onClick={onClose} autoFocus>
            Got it
          </button>
        </footer>
      </div>
    </div>
  )
}
