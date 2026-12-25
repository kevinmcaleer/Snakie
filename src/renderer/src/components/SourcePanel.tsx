import type { JSX } from 'react'
import { useWorkspace } from '../store/workspace'
import { IS_WEB } from '../lib/env'
import { changeCount, inFolder, requestOpenFromGithub } from '../lib/github-project'
import { requestPublishToGithub } from '../lib/github-publish'
import { useGithubCopyStatus } from '../lib/github-copy-status'
import { reporter } from '../lib/report-error'
import { GithubCopyCard, GithubMark } from './GithubProject'
import { GitPanel } from './GitPanel'
import './SourcePanel.css'

/**
 * SOURCE CONTROL — the left panel.
 * =============================================================================
 * Everything about where the project lives on GitHub: the card (Send changes,
 * Get latest, View on GitHub) used to sit at the top of the Files panel and
 * pushed the files down.
 *
 *  - **Web**: the card and what changed, or the way onto GitHub when the
 *    project isn't there yet.
 *  - **Desktop**: the same card when the project is a GitHub copy, then what Git
 *    adds on a computer (branches, commits, the folder), drawn as one panel.
 */
export function SourcePanel(): JSX.Element {
  const { copy } = useGithubCopyStatus()
  if (!IS_WEB)
    return (
      <div className="srcpanel">
        <GithubCopyCard />
        <div className="srcpanel__git">
          <GitPanel
            underGithubCard={!!copy}
            // Downloaded without Git: the card and the list, as on the web.
            whenNotRepo={copy ? <ChangedFiles /> : undefined}
          />
        </div>
      </div>
    )
  return (
    <div className="srcpanel">
      {copy === undefined ? (
        <p className="srcpanel__note">Checking for changes…</p>
      ) : copy ? (
        <>
          <GithubCopyCard />
          <ChangedFiles />
        </>
      ) : (
        <NotOnGithub />
      )}
    </div>
  )
}

/** The files Send changes would offer, so the count isn't a mystery. */
function ChangedFiles(): JSX.Element | null {
  const { copy } = useGithubCopyStatus()
  const { openFile } = useWorkspace()
  if (!copy || changeCount(copy.changes) === 0) return null
  const { changed, added, removed } = copy.changes
  const rows = [
    ...changed.map((path) => ({ path, kind: 'changed' })),
    ...added.map((path) => ({ path, kind: 'new' })),
    ...removed.map((path) => ({ path, kind: 'deleted' }))
  ].sort((a, b) => a.path.localeCompare(b.path))
  return (
    <section className="srcpanel__changes" aria-label="Your changes">
      <h3 className="srcpanel__title">Your changes</h3>
      <ul className="srcpanel__list">
        {rows.map(({ path, kind }) => {
          const label = (
            <>
              <span className="srcpanel__path">{path}</span>
              <span className="srcpanel__kind">{kind}</span>
            </>
          )
          return (
            <li key={path}>
              {kind === 'deleted' ? (
                <div className="srcpanel__row" title={path}>
                  {label}
                </div>
              ) : (
                <button
                  type="button"
                  className="srcpanel__row"
                  title={`Open ${path}`}
                  onClick={() =>
                    void openFile('local', inFolder(copy.folder, path)).catch(
                      reporter('open changed file')
                    )
                  }
                >
                  {label}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function NotOnGithub(): JSX.Element {
  return (
    <div className="srcpanel__empty">
      <h3 className="srcpanel__title">This project isn&apos;t on GitHub yet</h3>
      <p className="srcpanel__note">
        Put it there to back it up and share it. After that, send your changes and get the latest
        from here.
      </p>
      <button type="button" className="btn btn--primary" onClick={requestPublishToGithub}>
        Publish to GitHub…
      </button>
      <button type="button" className="btn btn--ghost" onClick={() => requestOpenFromGithub()}>
        <GithubMark /> Open from GitHub…
      </button>
    </div>
  )
}
