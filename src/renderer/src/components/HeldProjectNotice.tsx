import { useState } from 'react'
import { armProject, dropHeldProject, heldProject } from '../lib/crash-start'
import { showStatus } from '../lib/status-bar'
import { useWorkspace } from '../store/workspace'
import './UpdateNotifier.css'
import './HeldProjectNotice.css'

/**
 * Snakie closed unexpectedly while opening a project, so this time it started
 * without it (lib/crash-start.ts). Say so, and offer the way back in.
 */
export function HeldProjectNotice(): JSX.Element | null {
  const { currentFolder, openFolderPath } = useWorkspace()
  const [folder, setFolder] = useState(heldProject)
  if (!folder || currentFolder) return null
  const name = folder.replace(/[/\\]+$/, '').split(/[/\\]/).pop()

  const openAgain = async (): Promise<void> => {
    // Before the folder is touched, so a second crash is caught the same way.
    armProject(folder)
    const fs = window.api.fs as unknown as {
      openRecent?: (path: string) => Promise<string | null>
    }
    const got = await fs.openRecent?.(folder).catch(() => null)
    setFolder(null)
    if (got) openFolderPath(got)
    else
      showStatus(`Couldn't open ${name}. Choose it from the project menu to try again.`, {
        priority: 3
      })
  }

  return (
    <div className="update-notifier held-project" role="status" aria-live="polite">
      <span className="update-notifier__message">
        Snakie closed unexpectedly while opening {name}, so it started without it. Your files are
        still here.
      </span>
      <div className="held-project__actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => {
            dropHeldProject()
            setFolder(null)
          }}
        >
          Not now
        </button>
        <button type="button" className="btn btn--primary" onClick={() => void openAgain()}>
          Open {name}
        </button>
      </div>
    </div>
  )
}
