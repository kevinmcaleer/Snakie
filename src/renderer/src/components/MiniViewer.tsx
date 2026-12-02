import { lazy, Suspense } from 'react'
import { MiniBoardView } from './MiniBoardView'
import { useWorkspaceLayout } from '../store/layout'
import { useLocalStorage } from '../hooks/useLocalStorage'
import './MiniViewer.css'

const RobotDockPanel = lazy(() => import('./RobotDockPanel').then((m) => ({ default: m.RobotDockPanel })))

/**
 * MINI VIEWER (#595, Soft Shell) — a peek card at the top of the instrument dock
 * in the Code / Electronics workspaces: a **Board / 3D** segmented toggle over
 * the app's REAL mini-board (`MiniBoardView`) and mini-3D (`RobotDockPanel`)
 * renders, plus an expand ⤢ that jumps to the matching full workspace
 * (Board → Electronics, 3D → Build). Only the card chrome is new; the inner
 * renders are the existing live components (handoff §"mini viewer fidelity").
 *
 * The Robot/Build workspace keeps `RobotDockPanel` directly (it IS the 3-D
 * cockpit there); this card is for the workspaces that otherwise show neither.
 */
export function MiniViewer({
  source,
  isPython,
  large = false
}: {
  source: string
  isPython: boolean
  /** The full board viewer (#1404): fit the whole board in a big space. */
  large?: boolean
}): JSX.Element {
  const { switchWorkspace } = useWorkspaceLayout()
  const [mode, setMode] = useLocalStorage<'board' | '3d'>('snakie.miniViewer.mode', 'board')

  const seg = (
    <div className="miniviewer__seg" role="group" aria-label="Mini viewer">
      <button
        type="button"
        className={`miniviewer__seg-btn${mode === 'board' ? ' is-active' : ''}`}
        aria-pressed={mode === 'board'}
        onClick={() => setMode('board')}
      >
        Board
      </button>
      <button
        type="button"
        className={`miniviewer__seg-btn${mode === '3d' ? ' is-active' : ''}`}
        aria-pressed={mode === '3d'}
        onClick={() => setMode('3d')}
      >
        3D
      </button>
    </div>
  )

  // In the big viewer (the console's Board tab and the phone's sheet) the
  // toggle shares the board's own row (picker, Virtual chip, pop-out) so the
  // board gets that height back. In 3D it floats top-left over the scene.
  return (
    <div className={`miniviewer miniviewer--${mode}${large ? ' miniviewer--large' : ''}`}>
      {!large && <div className="miniviewer__head">{seg}</div>}
      {large && mode === '3d' && <div className="miniviewer__head miniviewer__head--float">{seg}</div>}
      <div className="miniviewer__body">
        {/* Each mini viewer's own pop-out button switches to the matching full
            workspace (Board → Electronics, 3D → Build) — no standalone window. */}
        {mode === 'board' ? (
          <MiniBoardView
            source={source}
            isPython={isPython}
            fitBoth={large}
            lead={large ? seg : undefined}
            onPopOut={() => switchWorkspace('board')}
          />
        ) : (
          <Suspense fallback={<div className="miniviewer__loading">Loading 3D…</div>}>
            <RobotDockPanel embedded onPopOut={() => switchWorkspace('robot')} />
          </Suspense>
        )}
      </div>
    </div>
  )
}
