import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import './GitPanel.css'
import { useWorkspace } from '../store/workspace'
import {
  pathsToStage,
  stageActionLabel,
  stageActionTitle,
  type GitStageScope
} from '../../../shared/git-stage'
import type {
  GitBranchList,
  GitDiff,
  GitFileStatus,
  GitPublishOptions,
  GitStatus
} from '../../../preload/index.d'
import { GitPublishDialog } from './GitPublishDialog'
import { modKeys, withKeys } from '../lib/command-title'
import { discardProjectFile, updateProjectFiles } from '../lib/project-refresh'
import { requestOpenFromGithub } from '../lib/github-project'
import { GithubMark } from './GithubProject'

/**
 * SOURCE CONTROL TAB (issue #15)
 * ==============================
 *
 * A VS Code-style Git panel. The user picks a folder (reusing the native
 * `fs.openFolderDialog`); the main process resolves whether it is a repo and
 * reports status through `window.api.git`. From there the panel shows the
 * branch indicator, ahead/behind counts, staged / changed / untracked file
 * lists with per-file stage / unstage / discard actions, a commit box + button,
 * push/pull, and an inline unified-diff view.
 *
 * Everything degrades gracefully: a non-repo folder shows a clear empty state
 * (not an error) with an **Initialise Repository** button (#783), and every
 * async action surfaces failures inline rather than throwing. Git itself runs
 * in the main process, so this component is purely a thin view over the IPC
 * bridge.
 *
 * A repository with no remote gets **Publish to GitHub** (#795) where Push and
 * Pull would otherwise sit. That swap is the point: without a remote those two
 * buttons cannot do anything at all, so the toolbar was offering two dead
 * controls in exactly the state where one useful one belongs.
 *
 * This panel is desktop-only — `AppShell` never mounts it in the web build,
 * which has no filesystem and no local `git` to run.
 */

/** The word beside each file, the same ones the web panel's "Your changes" uses. */
const KIND_WORD: Record<GitFileStatus['kind'], string> = {
  modified: 'changed',
  added: 'new',
  deleted: 'deleted',
  renamed: 'renamed',
  conflicted: 'conflict',
  untracked: 'new',
  unknown: 'changed'
}

export interface GitPanelProps {
  /**
   * The GitHub card sits above this panel (the project is a copy Snakie made
   * from GitHub). The card already has Get latest and, when there are changes,
   * the green Send changes, so this panel offers neither a second time.
   */
  underGithubCard?: boolean
  /** Shown in place of "start keeping history" when the folder isn't a Git one. */
  whenNotRepo?: ReactNode
}

/** Render a single colorized unified diff, line by line. */
function DiffView({ diff }: { diff: string }): JSX.Element {
  if (!diff.trim()) {
    return <p className="git__empty-note">No differences to show.</p>
  }
  const lines = diff.split(/\r?\n/)
  return (
    <pre className="git__diff" aria-label="File diff">
      {lines.map((line, i) => {
        let cls = 'git__diff-line'
        if (line.startsWith('+') && !line.startsWith('+++')) cls += ' git__diff-line--add'
        else if (line.startsWith('-') && !line.startsWith('---')) cls += ' git__diff-line--del'
        else if (line.startsWith('@@')) cls += ' git__diff-line--hunk'
        else if (
          line.startsWith('diff ') ||
          line.startsWith('index ') ||
          line.startsWith('+++') ||
          line.startsWith('---')
        )
          cls += ' git__diff-line--meta'
        return (
          <div key={i} className={cls}>
            {line || ' '}
          </div>
        )
      })}
    </pre>
  )
}

export function GitPanel({
  underGithubCard = false,
  whenNotRepo
}: GitPanelProps = {}): JSX.Element {
  // Source control follows the app's shared working folder (chosen in Files /
  // the toolbar). Opening a folder here delegates to the same store action.
  const { currentFolder, openFolder: openWorkspaceFolder } = useWorkspace()
  const [repoPath, setRepoPath] = useState<string | null>(null)
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [branches, setBranches] = useState<GitBranchList | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [openDiff, setOpenDiff] = useState<GitDiff | null>(null)
  const [loading, setLoading] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const messageBox = useRef<HTMLTextAreaElement>(null)

  /** Reload status (and branches) for the open repo. */
  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const st = await window.api.git.status()
      setStatus(st)
      if (st.isRepo) {
        try {
          setBranches(await window.api.git.listBranches())
        } catch {
          setBranches(null)
        }
      } else {
        setBranches(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  // Follow the app's working folder: point the Git service at it and load
  // status whenever it changes. No separate repo picker — Git tracks Files.
  useEffect(() => {
    if (!currentFolder) {
      setRepoPath(null)
      setStatus(null)
      setBranches(null)
      return undefined
    }
    let cancelled = false
    void (async () => {
      setError(null)
      setNotice(null)
      setOpenDiff(null)
      try {
        await window.api.git.openRepo(currentFolder)
        if (cancelled) return
        setRepoPath(currentFolder)
        await refresh()
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [currentFolder, refresh])

  /** Run an action with busy-state + error capture, then refresh status. */
  const run = useCallback(
    async (fn: () => Promise<void>, successNotice?: string): Promise<void> => {
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        await fn()
        if (successNotice) setNotice(successNotice)
        await refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [refresh]
  )

  const showDiff = useCallback(async (file: string, staged: boolean): Promise<void> => {
    setError(null)
    try {
      const d = await window.api.git.diff(file, staged)
      setOpenDiff(d)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  /**
   * Create a repository in the open folder (#783).
   *
   * Confirmed first, because this writes a `.git` folder to the user's disk and
   * is not something to discover by way of a stray click. The result is
   * reported verbatim — what was created, whether a `.gitignore` was written,
   * and how many files are now waiting — and any failure (no git installed, the
   * folder already inside a repo, an unwritable disk) is shown as words rather
   * than swallowed.
   */
  const initRepo = useCallback(async (): Promise<void> => {
    if (!repoPath) return
    const ok = window.confirm(
      `Create a Git repository in:\n\n${repoPath}\n\n` +
        'This adds a .git folder here, plus a starter .gitignore if the folder ' +
        "doesn't already have one. Nothing is committed — you choose what goes " +
        'into the first commit.'
    )
    if (!ok) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await window.api.git.init()
      setNotice(result.warning ? `${result.summary} ${result.warning}` : result.summary)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [repoPath, refresh])

  /**
   * Stage a whole group at once (#794).
   *
   * No confirmation prompt, unlike #783's Initialise button: that one writes a
   * `.git` folder to the user's disk, whereas this only moves files into git's
   * index — reversible from the per-file unstage button right next to it. The
   * brake is the label instead, which carries the count, so "Stage 412
   * untracked" gives pause before the click rather than after it.
   *
   * The result is reported verbatim, and any failure (no git, an unreadable
   * working tree, a mid-batch abort) is shown as a sentence rather than
   * swallowed into a silently-unchanged panel.
   */
  const stageGroup = useCallback(
    async (scope: GitStageScope): Promise<void> => {
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        const result = await window.api.git.stageAll(scope)
        setNotice(result.summary)
        await refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [refresh]
  )

  /**
   * Publish the open repository to GitHub (#795).
   *
   * No `window.confirm` in front of it, unlike #783's Initialise button: the
   * dialog itself IS the confirmation — it names the repository, names the
   * account it will land under, and makes public a deliberate second choice.
   * A second "are you sure?" on top of that would be the kind of prompt people
   * learn to dismiss without reading.
   *
   * The dialog stays open on failure so the name and description the user typed
   * survive to the next attempt; it closes only once the repository exists.
   */
  const publish = useCallback(
    async (options: GitPublishOptions): Promise<void> => {
      const result = await window.api.git.publish(options)
      setPublishOpen(false)
      setError(null)
      setNotice(result.warning ? `${result.summary} ${result.warning}` : result.summary)
      await refresh()
    },
    [refresh]
  )

  const commit = useCallback(async (): Promise<void> => {
    const msg = message.trim()
    // The button is always live (never greyed out): say what comes next instead.
    const nothing =
      !!status && status.staged.length + status.changed.length + status.untracked.length === 0
    if (nothing) {
      setError(null)
      setNotice('There is nothing to commit yet.')
      return
    }
    if (!msg) {
      setError(null)
      setNotice('Say what you changed in the box above, then press Commit.')
      messageBox.current?.focus()
      return
    }
    await run(async () => {
      await window.api.git.commit(msg, true)
      setMessage('')
    }, 'Committed.')
  }, [message, run, status])

  // --- Render: no folder picked -------------------------------------------
  if (!repoPath) {
    return (
      <div className="srcpanel__empty">
        <h3 className="srcpanel__title">Open a project to see its changes</h3>
        <p className="srcpanel__note">
          Source control keeps a history of your project and sends it to GitHub. It uses the Git
          installed on this computer.
        </p>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void openWorkspaceFolder()}
        >
          Open folder…
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => requestOpenFromGithub()}>
          <GithubMark /> Open from GitHub…
        </button>
      </div>
    )
  }

  // --- Render: folder picked but not a git repo ---------------------------
  if (status && !status.isRepo) {
    // A copy downloaded from GitHub without Git: the card above does the work.
    if (whenNotRepo !== undefined) return <>{whenNotRepo}</>
    return (
      <div className="srcpanel__empty">
        <h3 className="srcpanel__title">This project has no history yet</h3>
        <p className="srcpanel__note">
          Start keeping its history on this computer. After that you can commit your changes and
          publish the project to GitHub from here.
        </p>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          title={`Run git init in ${repoPath}`}
          onClick={() => void initRepo()}
        >
          {busy ? 'Starting…' : 'Start keeping history'}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={busy}
          onClick={() => void openWorkspaceFolder()}
        >
          Open a different folder…
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={busy}
          title="Look again for a Git repository in this folder"
          onClick={() => void refresh()}
        >
          Check again
        </button>
        {error && (
          <p className="git__error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="git__notice" role="status">
            {notice}
          </p>
        )}
        <p className="git__where" title={repoPath}>
          {repoPath}
        </p>
      </div>
    )
  }

  const fileRow = (f: GitFileStatus, group: 'staged' | 'changed' | 'untracked'): JSX.Element => {
    const word = KIND_WORD[f.kind]
    const name = f.path.split('/').pop() ?? f.path
    const dir = f.path.slice(0, f.path.length - name.length)
    return (
      <li key={`${group}:${f.path}`} className="git__file">
        <button
          type="button"
          className="git__file-main"
          title={`${f.path}: see what changed`}
          onClick={() => void showDiff(f.path, group === 'staged')}
        >
          <span className="git__file-name">{name}</span>
          {dir && <span className="git__file-dir">{dir}</span>}
          <span className={`git__kind git__kind--${f.kind}`}>{word}</span>
        </button>
        <span className="git__file-actions">
          {group === 'staged' ? (
            <button
              type="button"
              className="git__icon-btn"
              title="Unstage"
              aria-label={`Unstage ${f.path}`}
              disabled={busy}
              onClick={() => void run(() => window.api.git.unstage(f.path))}
            >
              −
            </button>
          ) : (
            <>
              <button
                type="button"
                className="git__icon-btn"
                title="Discard changes"
                aria-label={`Discard changes to ${f.path}`}
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    discardProjectFile(f.path, () => window.api.git.discard(f.path))
                  )
                }
              >
                ⨯
              </button>
              <button
                type="button"
                className="git__icon-btn"
                title="Stage"
                aria-label={`Stage ${f.path}`}
                disabled={busy}
                onClick={() => void run(() => window.api.git.stage(f.path))}
              >
                ＋
              </button>
            </>
          )}
        </span>
      </li>
    )
  }

  const staged = status?.staged ?? []
  const changed = status?.changed ?? []
  const untracked = status?.untracked ?? []
  const hasChanges = staged.length + changed.length + untracked.length > 0
  // No remote at all is the state Publish exists for; anything configured means
  // the repo already lives somewhere and Push is the right button (#795).
  const hasRemote = (status?.remotes.length ?? 0) > 0
  // One green button a view. With changes waiting, Commit is the next step,
  // unless the GitHub card above is already offering its green Send changes.
  const commitIsNext = hasChanges && !underGithubCard

  // How many files each group's bulk-stage button would actually stage. Same
  // helper the main process uses to build the `git add` list (#794), so the
  // number on the button is the number that gets staged — including the fact
  // that conflicted files are held back, which is why this can differ from the
  // group's own count in the header.
  const groups = { changed, untracked }
  const conflictedCount = changed.filter((f) => f.kind === 'conflicted').length
  const stageableChanged = pathsToStage(groups, 'changed').length
  const stageableUntracked = pathsToStage(groups, 'untracked').length

  /** The bulk-stage button for a group header, or nothing when it would be a no-op. */
  const stageAllButton = (scope: GitStageScope, count: number): JSX.Element | null => {
    if (count <= 0) return null
    return (
      <button
        type="button"
        className="git__stage-all"
        disabled={busy}
        title={stageActionTitle(scope, count, scope === 'changed' ? conflictedCount : 0)}
        onClick={() => void stageGroup(scope)}
      >
        {stageActionLabel(scope, count)}
      </button>
    )
  }

  return (
    <div className="git">
      {/* The branch, and getting changes to and from where the project lives */}
      <div className="git__bar">
        <label className="git__bar-label" htmlFor="git-branch-select">
          Branch
        </label>
        {branches && branches.branches.length > 0 ? (
          <select
            id="git-branch-select"
            className="git__branch-select"
            value={branches.current ?? ''}
            disabled={busy}
            title={status?.tracking ? `Follows ${status.tracking}` : 'Not on GitHub yet'}
            onChange={(e) => {
              const next = e.target.value
              if (next && next !== branches.current) {
                void run(
                  () =>
                    updateProjectFiles(`Switching to ${next}…`, () =>
                      window.api.git.checkout(next)
                    ),
                  `Switched to ${next}`
                )
              }
            }}
          >
            {!branches.current && <option value="">(detached)</option>}
            {branches.branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        ) : (
          <span className="git__branch" title={status?.tracking ?? 'No upstream'}>
            {status?.branch ?? 'detached'}
          </span>
        )}
        <button
          type="button"
          className="git__icon-btn"
          title="Check for changes again"
          aria-label="Check for changes again"
          disabled={loading || busy}
          onClick={() => void refresh()}
        >
          ⟳
        </button>
      </div>

      {/* A repo that has just been initialised has an unborn HEAD: the branch
          exists only as a name until the first commit creates it. Say so,
          rather than letting the panel imply a history. (#783) */}
      {status?.isRepo && !status.hasCommits && (
        <p className="git__hint">
          No commits yet. Your first commit creates {status.branch ?? 'the branch'}.
        </p>
      )}

      <div className="git__sync">
        {/* With no remote, Push and Pull have nowhere to go: offer the one
            button that fixes that instead of two that cannot work (#795). */}
        {hasRemote ? (
          <>
            {!underGithubCard && (
              <button
                type="button"
                className="btn btn--sm"
                title="Pull: bring in what changed where this project is kept"
                disabled={busy}
                onClick={() =>
                  void run(
                    () =>
                      updateProjectFiles(
                        'Pulling…',
                        async () => void (await window.api.git.pull())
                      ),
                    'Pulled.'
                  )
                }
              >
                Get latest{status && status.behind > 0 ? ` (${status.behind})` : ''}
              </button>
            )}
            <button
              type="button"
              className="btn btn--sm"
              title="Push: send your commits to where this project is kept"
              disabled={busy}
              onClick={() => void run(async () => void (await window.api.git.push()), 'Pushed.')}
            >
              {status && status.ahead > 0
                ? `Send ${status.ahead} commit${status.ahead === 1 ? '' : 's'}`
                : 'Send commits'}
            </button>
            {underGithubCard && status && status.behind > 0 && (
              <span className="git__sync-note">{status.behind} to get from GitHub</span>
            )}
          </>
        ) : (
          <button
            type="button"
            className={`btn btn--sm${commitIsNext ? '' : ' btn--primary'}`}
            title="Create a repository on GitHub from this folder and push to it"
            disabled={busy}
            onClick={() => setPublishOpen(true)}
          >
            Publish to GitHub…
          </button>
        )}
      </div>

      {/* Commit box */}
      <div className="git__commit">
        <textarea
          ref={messageBox}
          className="git__commit-msg"
          placeholder="What did you change?"
          aria-label="Commit message"
          value={message}
          rows={2}
          disabled={busy}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              void commit()
            }
          }}
        />
        <button
          type="button"
          className={`btn${commitIsNext ? ' btn--primary' : ''}`}
          disabled={busy}
          title={withKeys('Stage all changes and commit', modKeys('Enter'))}
          onClick={() => void commit()}
        >
          Commit
        </button>
      </div>

      {error && (
        <p className="git__error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="git__notice" role="status">
          {notice}
        </p>
      )}

      {/* File lists */}
      <div className="git__lists">
        {staged.length > 0 && (
          <section className="git__group">
            <div className="git__group-head">
              <h3 className="git__group-title">
                Ready to commit <span>{staged.length}</span>
              </h3>
            </div>
            <ul className="git__list">{staged.map((f) => fileRow(f, 'staged'))}</ul>
          </section>
        )}
        {changed.length > 0 && (
          <section className="git__group">
            {/* The bulk-stage button sits INSIDE the group it acts on, so its
                scope is never in doubt — a single panel-level "add changes"
                button next to both lists would read as "stage everything I can
                see", which is a different and much larger promise (#794). */}
            <div className="git__group-head">
              <h3 className="git__group-title">
                Your changes <span>{changed.length}</span>
              </h3>
              {stageAllButton('changed', stageableChanged)}
            </div>
            <ul className="git__list">{changed.map((f) => fileRow(f, 'changed'))}</ul>
          </section>
        )}
        {untracked.length > 0 && (
          <section className="git__group">
            <div className="git__group-head">
              <h3 className="git__group-title">
                New files <span>{untracked.length}</span>
              </h3>
              {stageAllButton('untracked', stageableUntracked)}
            </div>
            <ul className="git__list">{untracked.map((f) => fileRow(f, 'untracked'))}</ul>
          </section>
        )}
        {!hasChanges && !loading && (
          <p className="git__empty-note">No changes yet. Change a file and it shows up here.</p>
        )}
      </div>

      {/* Diff viewer */}
      {openDiff && (
        <section className="git__diff-wrap">
          <div className="git__diff-head">
            <span className="git__diff-title">
              {openDiff.path}
              {openDiff.staged ? ' (staged)' : ''}
            </span>
            <button
              type="button"
              className="git__icon-btn"
              title="Close"
              aria-label="Close what changed"
              onClick={() => setOpenDiff(null)}
            >
              ✕
            </button>
          </div>
          <DiffView diff={openDiff.diff} />
        </section>
      )}

      {publishOpen && (
        <GitPublishDialog
          repoPath={status?.root ?? repoPath}
          onPublish={publish}
          onCancel={() => setPublishOpen(false)}
        />
      )}

      <div className="git__footer">
        <span className="git__repo-path" title={status?.root ?? repoPath}>
          {status?.root ?? repoPath}
        </span>
        <button type="button" className="git__link-btn" onClick={() => void openWorkspaceFolder()}>
          Change folder…
        </button>
      </div>
    </div>
  )
}
