import { showStatus } from '../lib/status-bar'
import { useEffect, useRef, useState } from 'react'
import { RobotView } from './RobotView'
import { SyncControl } from './SyncControl'
import { dirname } from './robot-mesh'
import { blankUrdf } from './robot-assembly'
import { isUrdfPath } from './urdf-target'
import { useWorkspace, announceSaved } from '../store/workspace'
import { useWorkspaceLayout } from '../store/layout'
import { readRobotModel } from '../../../shared/krf'
import { FolderOpenIcon } from './ui-icons'
import { BuildEmptyState } from './BuildEmptyState'
import { BuildPartsShelf, useBuildShelf } from './BuildPartsShelf'
import './RobotDockPanel.css'

/**
 * ROBOT DOCK PANEL (#320) — the mini 3-D Robot view that sits above the
 * instrument dock in the **Robot** workspace. It finds the project's URDF via
 * the KRF `robot.yml` (`robot.urdf`, resolved against the workspace folder). A
 * project with no robot model shows an EMPTY space (no stand-in model), and the
 * Build workspace says how to start one. Isometric, compact chrome. An **expand** button opens the project's `.urdf` full-screen
 * as the Pose tool (#312).
 */
/** What the view shows while the project has no robot model: nothing at all. */
const EMPTY_ROBOT = blankUrdf('my_robot')

export function RobotDockPanel({
  embedded = false,
  full = false,
  onPopOut
}: {
  embedded?: boolean
  full?: boolean
  /** When set (MiniViewer 3-D mode), the pop-out button switches to the Build
   *  workspace instead of opening the URDF full-screen in focus mode. */
  onPopOut?: () => void
}): JSX.Element {
  const { currentFolder, openFile, openFolderPath } = useWorkspace()
  const { setFocus, switchWorkspace } = useWorkspaceLayout()
  // The parts shelf (Build workspace only): the project's parts, waiting to be placed.
  const shelf = useBuildShelf(full ? currentFolder : null)
  // `null` = not resolved yet. Starting undetermined means a project that HAS a
  // linked model never flashes an empty space first — we show a brief loading
  // state, then the real model. The empty robot is only used once the async
  // resolve confirms there's no project model.
  const [urdf, setUrdf] = useState<string | null>(null)
  // The URDF's folder, so RobotView resolves the robot's meshes (#319). Empty
  // when there is no project robot (nothing to resolve).
  const [base, setBase] = useState<string>('')
  // The project URDF's path, so the expand button can open it full-screen.
  const [urdfPath, setUrdfPath] = useState<string | null>(null)
  // Bumped after we create/link a robot, to re-resolve the project URDF.
  const [reloadNonce, setReloadNonce] = useState(0)
  // Bumped when another window rewrites the .urdf on disk (#716).
  const [urdfNonce, setUrdfNonce] = useState(0)

  // Show a transient message in the status bar so linking/creating a robot —
  // otherwise invisible — is clear to the user. The scheduling lives in
  // `showStatus` since #952; the slot is sticky, and three copies of that dance
  // is how three of them end up disagreeing about how long a message lives.
  const notify = (text: string): void => showStatus(text, { priority: 4, clearAfterMs: 4000 })
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const robot = await window.api.robot.load(currentFolder ?? undefined)
        const rel = readRobotModel(robot)?.urdf
        if (rel && currentFolder) {
          const path = `${currentFolder.replace(/[/\\]$/, '')}/${rel.replace(/^[/\\]/, '')}`
          const content = await window.api.fs.readFile(path)
          if (live && content.trim()) {
            setUrdf(content)
            setBase(dirname(path))
            setUrdfPath(path)
            return
          }
        }
      } catch {
        // No project URDF (or unreadable) — fall through to the empty space.
      }
      if (live) {
        setUrdf(EMPTY_ROBOT)
        setBase('')
        setUrdfPath(null)
      }
    })()
    return () => {
      live = false
    }
  }, [currentFolder, reloadNonce, urdfNonce])

  // "+ Printed part" pressed before the project had a robot file: once the new
  // file has loaded into the view, carry on with the import it was waiting for.
  const pendingImportRef = useRef(false)
  useEffect(() => {
    if (!urdfPath || !pendingImportRef.current) return
    pendingImportRef.current = false
    const t = window.setTimeout(
      () => window.dispatchEvent(new CustomEvent('snakie:build-import-mesh')),
      250
    )
    return () => window.clearTimeout(t)
  }, [urdfPath])

  // Re-read the URDF when ANY window's placement bridge rewrites it on disk
  // (#716) — without this, a part added in Electronics reached an open Build
  // view only after a remount / workspace switch.
  useEffect(() => window.api.robot.onUrdfChanged(() => setUrdfNonce((n) => n + 1)), [])

  // Pop the robot out full-screen (the Pose tool + assembly): a saved project
  // URDF opens as its file; with no project robot there is nothing to open, so
  // it offers to start one. Stay in Robot
  // mode and enter transient FOCUS — hides the board, instruments + console so
  // the URDF fills the editor, restored when you switch modes or reopen a panel.
  const popOut = (): void => {
    if (!urdfPath) {
      void newRobot()
      return
    }
    void openFile('local', urdfPath)
    setFocus(true)
  }

  const nameOf = (p: string): string =>
    p
      .replace(/[/\\]+$/, '')
      .split(/[/\\]/)
      .pop() ?? p
  // Forward slashes, no trailing slash, and a lower-cased Windows drive letter (the
  // file dialog can return `C:\…` while the remembered folder is `c:\…`, which would
  // otherwise defeat the prefix test and silently skip linking).
  const normSlash = (p: string): string =>
    p
      .replace(/\\/g, '/')
      .replace(/\/$/, '')
      .replace(/^([a-zA-Z]):/, (_m, d) => `${d.toLowerCase()}:`)
  // The path of `p` relative to project folder `dir`, or null when it's outside it.
  const relInside = (p: string, dir: string): string | null => {
    const np = normSlash(p)
    const nd = normSlash(dir)
    return np !== nd && np.startsWith(nd + '/') ? np.slice(nd.length + 1) : null
  }

  // Link a URDF (path RELATIVE to the project folder) as THE project robot in
  // robot.yml — preserving any existing wiring/poses — then refresh the tree + dock.
  //
  // Only a `.urdf` may be linked (#782). Everything downstream treats this value
  // as "the robot document": the placement bridge appends part bodies to it, the
  // sync reconcile rewrites it. Linking a `.py` here would aim all of that at the
  // user's program, so it is refused at the source as well as at each write.
  const linkRobot = async (dir: string, rel: string): Promise<void> => {
    if (!isUrdfPath(rel)) throw new Error(`"${nameOf(rel)}" isn't a .urdf — it can't be the robot`)
    const def = await window.api.robot.load(dir)
    def.robot = { ...(def.robot ?? {}), version: 1, urdf: rel }
    await window.api.robot.save(dir, def)
    announceSaved('local', `${dir}/robot.yml`, '') // refresh the Files list (#491)
    setReloadNonce((n) => n + 1) // re-resolve so the dock tracks the linked robot
  }

  // Open an existing robot model (.urdf) full-screen AND, when it lives inside the
  // open project folder, LINK it as the project robot (robot.yml `urdf`). Picking a
  // file outside the project just opens it (there's no folder to link it into).
  const openRobot = async (): Promise<void> => {
    const path = await window.api.fs.openFileDialog({
      filters: [
        { name: 'Robot model', extensions: ['urdf', 'xacro'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (!path) return
    const name = nameOf(path)
    const dir = currentFolder ? currentFolder.replace(/[/\\]$/, '') : null
    // Resolve the picked file to a path RELATIVE to the project folder:
    //  - desktop: an absolute path inside the folder → strip the prefix (relInside)
    //  - web: `openFileDialog` returns just a FILENAME (a loose File System Access
    //    pick, with no folder relationship). If a file of that name exists in the
    //    open project, link it project-relative — that's the robot the user means.
    let rel = dir ? relInside(path, dir) : null
    if (!rel && dir && !/[/\\]/.test(path)) {
      try {
        await window.api.fs.readFile(`${dir}/${path}`) // a project file with this name?
        rel = path
      } catch {
        rel = null // not in the project — treat as an outside pick below
      }
    }
    // Compare against the RESOLVED link so "already linked" is correct on both
    // platforms (urdfPath is `<folder>/<rel>`).
    const wouldBe = dir && rel ? normSlash(`${dir}/${rel}`) : null
    const already = !!urdfPath && wouldBe != null && wouldBe === normSlash(urdfPath)
    if (already) {
      notify(`"${name}" is already this project's robot`)
    } else if (dir && rel) {
      // Confirm only when this REPLACES a different linked robot.
      const ok =
        !urdfPath ||
        window.confirm(
          `Link "${name}" as this project's robot?\n\n` +
            `This replaces the current robot (${nameOf(urdfPath)}). The old file stays on disk.`
        )
      if (ok) {
        try {
          await linkRobot(dir, rel)
          notify(`Linked "${name}" — now this project's robot`)
        } catch (err) {
          // Say WHY — a silent "couldn't link it" is how a wrong link survives
          // long enough to be written to (#782).
          notify(`Opened "${name}" — ${err instanceof Error ? err.message : "couldn't link it"}`)
        }
      } else {
        notify(`Opened "${name}" (not linked)`)
      }
    } else {
      // Outside the open project folder (or no folder) → can't link, just view it.
      notify(`Opened "${name}" — it's outside the project, so it wasn't linked`)
    }
    // Open in the editor (this mounts the full Robot View) WITHOUT entering focus
    // mode, so the mini 3-D dock stays on screen and updates to the linked robot.
    // Use "⤢ Pop out" for the full-screen pose tool.
    await openFile('local', path)
  }

  // Create a new blank robot as a REAL FILE in the selected project folder, and
  // LINK it in robot.yml (`robot.urdf`) so it's the one project robot — reopening
  // always uses this file, and STL import + poses persist alongside it. With no
  // folder open we ask for one first (a robot needs a home on disk).
  const newRobot = async (): Promise<void> => {
    // A project robot is already linked → confirm before replacing the link.
    if (
      urdfPath &&
      !window.confirm(
        `This project already has a robot linked (${nameOf(urdfPath)}).\n\n` +
          `Create a new blank robot and make it the project robot instead? The current ` +
          `robot file stays on disk — reopen it any time with "Open…".`
      )
    ) {
      return
    }
    let folder = currentFolder
    if (!folder) {
      folder = await window.api.fs.openFolderDialog()
      if (!folder) return // cancelled — nowhere to store the robot
      openFolderPath(folder)
    }
    const dir = folder.replace(/[/\\]$/, '')
    let name = 'robot.urdf'
    for (let n = 2; n < 1000; n++) {
      try {
        await window.api.fs.readFile(`${dir}/${name}`)
        name = `robot-${n}.urdf` // taken → try the next
      } catch {
        break // free
      }
    }
    const path = `${dir}/${name}`
    const content = blankUrdf('my_robot')
    try {
      await window.api.fs.writeFile(path, content)
      // Refresh the local file tree so the new .urdf + robot.yml appear (#491).
      announceSaved('local', path, content)
      try {
        await linkRobot(dir, name) // preserve any wiring; this IS the robot now
        notify(`Created "${name}" — now this project's robot`)
      } catch {
        notify(`Created "${name}" (couldn't link it to the project)`)
      }
      // Open in the editor (mounts the full Robot View) WITHOUT focus mode, so the
      // mini 3-D dock stays visible and updates. Use "⤢ Pop out" for full-screen.
      await openFile('local', path)
    } catch {
      notify('Couldn’t create the new robot file')
    }
  }

  // No project robot yet (the space is empty) → nudge toward "New robot".
  const hasProjectRobot = urdfPath !== null
  // Parts waiting on the shelf: with any, the space itself says "drag one in"
  // and the start card (which is about having nothing at all) steps aside.
  const shelfWaiting = shelf.items.filter((i) => !i.placed).length

  /** "+ Printed part" on the shelf: the Build view's own STL / DAE import. A
   *  project with no robot file yet gets an empty one first, since the import
   *  copies the shape beside it; the printed part then becomes the base. */
  const addPrintedPart = async (): Promise<void> => {
    if (!urdfPath && currentFolder) {
      const dir = currentFolder.replace(/[/\\]$/, '')
      const name = 'robot.urdf'
      const path = `${dir}/${name}`
      try {
        const exists = await window.api.fs.readFile(path).then(
          () => true,
          () => false
        )
        if (!exists) {
          const content = blankUrdf('my_robot')
          await window.api.fs.writeFile(path, content)
          announceSaved('local', path, content)
        }
        await linkRobot(dir, name)
        pendingImportRef.current = true
        setReloadNonce((n) => n + 1)
      } catch {
        notify('Couldn’t start a robot file for the printed part')
      }
      return
    }
    window.dispatchEvent(new CustomEvent('snakie:build-import-mesh'))
  }

  return (
    <div className={`robotdock${full ? ' robotdock--full' : ''}`}>
      {/* `full` (Build workspace): the URDF/pose editor fills the whole main area
          — the non-compact RobotView (joint sidebar, poses, stability) and no dock
          action row. Otherwise the compact mini viewer for the MiniViewer card. */}
      {urdf === null ? (
        <div className="robotdock__loading">Loading 3D…</div>
      ) : (
        /* `urdfPath` is where an edit to this document is written (#782). It is
           null when the project has no robot yet — there is no file — and the
           builder then refuses edits rather than writing the model into whatever
           the editor happens to have open. */
        <RobotView
          urdfContent={urdf}
          urdfPath={urdfPath}
          basePath={base}
          compact={!full}
          homeOnMount={full}
          shelf={
            full && currentFolder ? (
              <BuildPartsShelf
                shelf={shelf}
                onAddPrinted={() => void addPrintedPart()}
                onOpenElectronics={() => switchWorkspace('board')}
              />
            ) : undefined
          }
          onDropPart={full ? (id, at, onto) => shelf.place(id, at, onto) : undefined}
        />
      )}
      {/* No project robot yet in the Build workspace: the space is empty and full
          mode has no New/Open row, so say how to start one, including designing
          it in BetterCAD. */}
      {full && urdf !== null && !hasProjectRobot && shelfWaiting > 0 && (
        <div className="robotdock__firstpart">
          <p className="robotdock__firstpart-title">Drag your first part here</p>
          <p className="robotdock__firstpart-msg">
            It becomes the base, the part everything else joins on to. The board is a good one
            to start with, and you can make another part the base at any time.
          </p>
        </div>
      )}
      {full && urdf !== null && !hasProjectRobot && shelfWaiting === 0 && (
        <BuildEmptyState onNewRobot={() => void newRobot()} onOpenRobot={() => void openRobot()} />
      )}
      {/* Electronics ⇄ Build reconcile (#717) — Build-workspace mount. Bottom
          right: the hierarchy panel docks left, the pop-out button sits top. */}
      {full && (
        <div className="esync__float esync__float--right">
          <SyncControl folder={currentFolder} />
        </div>
      )}
      {/* Embedded in the MiniViewer (#595) 3-D mode: a single pop-out button that
          switches to the Build workspace (mirrors the mini-board → Electronics). */}
      {embedded && onPopOut && (
        <button
          type="button"
          className="robotdock__popout"
          title="Open the Build workspace"
          aria-label="Open the Build workspace"
          onClick={onPopOut}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M14 4h6v6M20 4l-8 8M10 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}
      {/* Full-screen in Build: the full pose tool is the single control, so hide
          this row. */}
      {!embedded && !full && (
        <div className="robotdock__actions">
          <button
            type="button"
            className={`robotdock__btn${hasProjectRobot ? '' : ' robotdock__btn--cta'}`}
            title="Create a new blank robot (.urdf) and open it in the pose tool"
            onClick={() => void newRobot()}
          >
            ＋ New robot
          </button>
          <button
            type="button"
            className="robotdock__btn"
            title="Open an existing robot (.urdf) full-screen"
            onClick={() => void openRobot()}
          >
            <FolderOpenIcon size={13} /> Open…
          </button>
          <button
            type="button"
            className="robotdock__btn"
            title="Pop out full-screen (pose tool + assembly)"
            onClick={popOut}
          >
            ⤢ Pop out
          </button>
        </div>
      )}
    </div>
  )
}

export default RobotDockPanel
