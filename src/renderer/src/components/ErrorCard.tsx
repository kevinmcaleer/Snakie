import { Fragment, useEffect, useState } from 'react'
import {
  applyErrorFix,
  dismissLastError,
  goToErrorLine,
  useLastError
} from '../lib/error-card-store'
import { useAiAccess } from '../lib/ai-access'
import type { ErrorCard as ErrorCardModel } from '../lib/explain-error'
import type { ImportCorrection } from '../../../shared/add-import'
import { askAiAboutError } from '../lib/ask-ai'
import { dispatchMenuCommand, dispatchOpenHelp, dispatchOpenView } from './editorBridge'
import { useLibraries, type LibrariesApi } from './libraries/LibrariesProvider'
import { progressText } from './libraries/library-bits'
import './ErrorCard.css'

/**
 * EXPLAIN THIS ERROR: THE CARD UNDER THE CONSOLE (#1409, #1367, epic #1407)
 *
 * Shown when a Run stops with a traceback. Plain words first, with no network;
 * one green action (the fix, or the line); "Ask AI about this" only where AI is
 * allowed, and absent (not greyed out) where it isn't, with a line saying
 * exactly what it sends. The board's traceback stays in the console above it.
 */
export function ErrorCard(): JSX.Element | null {
  const last = useLastError()
  const access = useAiAccess()
  const libs = useLibraries()
  if (!last || last.dismissed) return null
  const wrongImport =
    last.card.action === 'libraries' && last.card.module && !last.fixed
      ? libs?.correctImport(last.code, last.card.module)
      : null
  const card = wrongImport ? wrongImportCard(last.card, wrongImport) : last.card
  const ai = access === 'on'

  if (last.fixed) {
    return (
      <div className="err-card err-card--fixed" role="status">
        <div className="err-card__title">Fixed. Run it again to check.</div>
        <div className="err-card__row">
          <button
            type="button"
            className="err-card__btn err-card__btn--go"
            onClick={() => dispatchMenuCommand('device.run')}
          >
            Run again
          </button>
          <button
            type="button"
            className="err-card__close"
            aria-label="Close"
            onClick={dismissLastError}
          >
            ✕
          </button>
        </div>
      </div>
    )
  }

  const showLine = card.line !== null
  return (
    <div className="err-card" role="alert" aria-label={`${card.error} explained`}>
      <button
        type="button"
        className="err-card__close err-card__close--corner"
        aria-label="Close the explanation"
        title="Close"
        onClick={dismissLastError}
      >
        ✕
      </button>
      <div className="err-card__kicker">
        <span className="err-card__dot" aria-hidden="true" />
        {card.error}
        {card.line !== null ? ` · line ${card.line}` : ''}
      </div>
      <div className="err-card__title">
        <Code text={card.title} />
      </div>
      <p className="err-card__body">
        <Code text={card.body} />
      </p>
      <div className="err-card__row">
        {card.fix && (
          <button
            type="button"
            className="err-card__btn err-card__btn--go"
            onClick={() => applyErrorFix(card.fix)}
          >
            {card.fix.label}
          </button>
        )}
        {card.action === 'libraries' && <LibraryFix module={card.module} green={!card.fix} />}
        {showLine && (
          <button
            type="button"
            className={`err-card__btn${card.fix || card.action ? '' : ' err-card__btn--go'}`}
            onClick={goToErrorLine}
          >
            Go to line {card.line}
          </button>
        )}
        {ai && (
          <button type="button" className="err-card__btn" onClick={askAiAboutError}>
            <span className="err-card__spark" aria-hidden="true">
              ✦
            </span>
            Ask AI about this
          </button>
        )}
        {card.helpId && (
          <button
            type="button"
            className="err-card__link"
            onClick={() => dispatchOpenHelp(card.helpId!)}
          >
            {card.helpLabel ?? 'Help'} ›
          </button>
        )}
      </div>
      {ai && (
        <p className="err-card__fine">
          Ask AI sends only this error and the lines just above it
          {last.fileName ? ` in ${last.fileName}` : ''}, using your own AI account.
        </p>
      )}
    </div>
  )
}

/**
 * `import Servo` where the library is `servo`: the board says it has no such
 * library, but installing one can't help. Name the mistake and offer the line.
 */
function wrongImportCard(card: ErrorCardModel, wrong: ImportCorrection): ErrorCardModel {
  return {
    ...card,
    title: `The library is called \`${wrong.module}\`, not \`${card.module}\``,
    body: `Capital letters matter in Python. The line should be \`${wrong.to}\`.`,
    line: wrong.line,
    fix: { label: 'Fix the import', line: wrong.line, from: wrong.from, to: wrong.to },
    action: undefined
  }
}

/**
 * INSTALL IN CONTEXT (#1457): a missing import gets its fix right here.
 *
 * A library the catalogue knows: "Install and run again" (one green action),
 * with progress in the button's place, then the program runs. One it doesn't
 * know: say so plainly, install nothing, and offer to search the catalogue.
 */
function LibraryFix({ module, green }: { module?: string; green: boolean }): JSX.Element {
  const libs = useLibraries()
  const [runAfter, setRunAfter] = useState<string | null>(null)
  const lib = module && libs ? libs.findForImport(module) : null
  // A computer-only library with a board stand-in (scservo_sdk -> sts_servo).
  const standIn = module && libs && !lib ? libs.findReplacement(module) : null
  const st = lib && libs ? libs.installs[lib.id] : undefined
  const standInSt = standIn && libs ? libs.installs[standIn.id] : undefined

  // Run again once the install lands.
  useEffect(() => {
    if (!runAfter || !libs) return
    const s = libs.installs[runAfter]
    if (s?.status === 'done') {
      setRunAfter(null)
      dismissLastError()
      dispatchMenuCommand('device.run')
    } else if (s?.status === 'error') setRunAfter(null)
  }, [runAfter, libs])

  if (!libs) {
    return (
      <button
        type="button"
        className={`err-card__btn${green ? ' err-card__btn--go' : ''}`}
        onClick={() => dispatchOpenView('packages')}
      >
        Libraries
      </button>
    )
  }
  if (!lib && standIn) {
    const onBoard = libs.isOnBoard(standIn)
    const forPart = standIn.parts[0] ? ` for the ${standIn.parts[0].name}` : ''
    return (
      <>
        <span className="err-card__note">
          <code>{module}</code> runs on a computer, not on a board. On the board, use Snakie&rsquo;s{' '}
          <code>{standIn.name}</code> library{forPart} instead: change the import to{' '}
          <code>from {standIn.name} import &hellip;</code>.
          {onBoard ? ` It's already on the board.` : ''}
        </span>
        {standInSt?.status === 'installing' ? (
          <span className="err-card__progress" role="status">
            {progressText(standInSt.total, standInSt.done)}
          </span>
        ) : (
          !onBoard && (
            <button
              type="button"
              className={`err-card__btn${green ? ' err-card__btn--go' : ''}`}
              onClick={() => libs.install(standIn)}
            >
              {standInSt?.status === 'error' ? 'Try the install again' : `Install ${standIn.name}`}
            </button>
          )
        )}
        <button
          type="button"
          className="err-card__btn"
          onClick={() => libs.openCatalog({ focus: standIn.id })}
        >
          See {standIn.name} in Libraries
        </button>
        {standInSt?.status === 'error' && standInSt.message && (
          <span className="err-card__note">{standInSt.message}</span>
        )}
      </>
    )
  }
  if (!lib) {
    return (
      <>
        <span className="err-card__note">
          Snakie doesn&rsquo;t know a library called <code>{module}</code>, so nothing was
          installed. Check the spelling, or search for it.
        </span>
        <button
          type="button"
          className={`err-card__btn${green ? ' err-card__btn--go' : ''}`}
          onClick={() => libs.openCatalog({ query: module ?? '' })}
        >
          Search libraries for &ldquo;{module}&rdquo;
        </button>
      </>
    )
  }
  return (
    <>
      <span className="err-card__note">{describe(lib, libs)}</span>
      {st?.status === 'installing' ? (
        <span className="err-card__progress" role="status">
          {progressText(st.total, st.done)}
        </span>
      ) : (
        <button
          type="button"
          className={`err-card__btn${green ? ' err-card__btn--go' : ''}`}
          onClick={() => {
            setRunAfter(lib.id)
            libs.install(lib)
          }}
        >
          {st?.status === 'error' ? 'Try the install again' : 'Install and run again'}
        </button>
      )}
      <button
        type="button"
        className="err-card__btn"
        onClick={() => libs.openCatalog({ focus: lib.id })}
      >
        See it in Libraries
      </button>
      {st?.status === 'error' && st.message && <span className="err-card__note">{st.message}</span>}
    </>
  )
}

function describe(
  lib: ReturnType<LibrariesApi['findForImport']> & object,
  libs: LibrariesApi
): string {
  const what = lib.title ?? lib.description.replace(/\.$/, '')
  const part = lib.parts[0] ? ` It's the driver for the ${lib.parts[0].name}.` : ''
  const board = libs.board?.short ? `your ${libs.board.short}` : 'the board'
  return `${lib.name}: ${what}.${part} Snakie can put it on ${board} and run your program again.`
}

/** `backticks` in the rules' words become code. */
function Code({ text }: { text: string }): JSX.Element {
  const parts = text.split('`')
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : <Fragment key={i}>{p}</Fragment>))}
    </>
  )
}
