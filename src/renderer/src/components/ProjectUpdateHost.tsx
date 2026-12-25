import { useEffect, useRef } from 'react'
import { FILE_SAVED_EVENT, useWorkspace, type OpenFile } from '../store/workspace'
import {
  isReplacingProjectFiles,
  onReloadProject,
  onSettleProject,
  useProjectUpdate
} from '../lib/project-refresh'
import { Overlay } from './GithubProject'
import './ProjectUpdateHost.css'

/** Whether `path` is inside `folder`, with either kind of slash. */
function isInside(folder: string | null, path: string): boolean {
  if (!folder || !path) return false
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')
  return norm(path).startsWith(`${norm(folder)}/`)
}

/**
 * The open tabs' side of {@link ../lib/project-refresh}: saves them before the
 * project's files are replaced and re-reads them after. While that happens it
 * covers the app, so nothing can be edited (and saved) from the old files.
 * Mounted once, by the shell.
 */
export function ProjectUpdateHost(): JSX.Element | null {
  const workspace = useWorkspace()
  const latest = useRef(workspace)
  latest.current = workspace
  const label = useProjectUpdate()

  useEffect(() => {
    // Files that were there before the update: only those can be "removed" by it.
    let present = new Set<string>()
    const tabs = (): OpenFile[] =>
      latest.current.openFiles.filter((f) => f.source === 'local' && !!f.path)
    const exists = (path: string): Promise<boolean> =>
      window.api.fs.stat(path).then(
        () => true,
        () => false
      )

    const offSettle = onSettleProject(async (saveTab) => {
      const { currentFolder, saveFile } = latest.current
      for (const f of tabs()) {
        if (!f.dirty || !isInside(currentFolder, f.path) || !saveTab(f.path)) continue
        try {
          await saveFile(f.id)
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          throw new Error(`Couldn't save ${f.name} first, so nothing was changed: ${why}`)
        }
      }
      const found = new Set<string>()
      for (const f of tabs()) if (await exists(f.path)) found.add(f.path)
      present = found
    })

    const offReload = onReloadProject(async () => {
      const { currentFolder, reloadContent, closeFile } = latest.current
      for (const f of tabs()) {
        if (f.dirty) continue // not saved above, so still the user's
        const text = f.binary ? null : await window.api.fs.readFile(f.path).catch(() => null)
        if (text !== null) {
          if (text !== f.content) reloadContent(f.id, text)
        } else if (present.has(f.path) && !(await exists(f.path))) closeFile(f.id)
      }
      // The file tree lists what is there now.
      if (currentFolder)
        window.dispatchEvent(
          new CustomEvent(FILE_SAVED_EVENT, {
            detail: { source: 'local', path: currentFolder, content: '' }
          })
        )
      // Everything that only reads robot.yml, in this window and the others.
      window.api.robot.notifyChanged()
    })
    return () => {
      offSettle()
      offReload()
    }
  }, [])

  // The cover stops the pointer; this stops shortcuts such as undo in Build.
  useEffect(() => {
    const stop = (e: KeyboardEvent): void => {
      if (!isReplacingProjectFiles()) return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', stop, true)
    return () => window.removeEventListener('keydown', stop, true)
  }, [])

  // Give the focus back to where it was once the cover goes.
  const busy = label !== null
  const focusBefore = useRef<Element | null>(null)
  if (busy && !focusBefore.current) focusBefore.current = document.activeElement
  useEffect(() => {
    if (busy) return
    const el = focusBefore.current
    focusBefore.current = null
    if (el instanceof HTMLElement && el.isConnected) el.focus()
  }, [busy])

  if (!busy) return null
  return (
    <div className="projupdate">
      <Overlay busy label={label} onClose={() => undefined}>
        <p className="projupdate__text" role="status">
          {label}
        </p>
      </Overlay>
    </div>
  )
}
