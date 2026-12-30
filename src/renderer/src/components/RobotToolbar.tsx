import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { BuildTool, PrimitiveKind } from './robot-build'
import { CylinderIcon } from './ui-icons'
import type { BuildMode } from './robot-animate'
import { modKeys, redoKeys, withKeys } from '../lib/command-title'
import './RobotToolbar.css'

/**
 * ROBOT TOOLBAR (#335) — a small floating tool cluster (top-centre of the 3-D
 * stage): add a block, set the active builder tool, and undo/redo. Only the
 * active tool owns the canvas pointer (RobotView gates on it).
 */
export interface RobotToolbarProps {
  tool: BuildTool
  onSetTool: (t: BuildTool) => void
  /** Editing needs a saved project file. Without one the tools stay live and
   *  say what is needed ({@link onNeedsFile}) instead of going grey. */
  canEdit: boolean
  /** A tool was pressed that needs the robot saved in a project: say so. */
  onNeedsFile?: (what: string) => void
  /** The pose tool was pressed on a robot with nothing that moves yet. */
  onNeedsJoints?: () => void
  /** Undo or redo was pressed with nothing to step to. */
  onNothingToUndo?: (which: 'undo' | 'redo') => void
  /** Add part ▸ Printed part: bring in an STL / DAE. */
  onAddPrinted?: () => void
  /** Import / Export ▸ Open a robot: another `.urdf` from the computer. */
  onOpenRobot?: () => void
  /** Import / Export ▸ Export URDF. */
  onExportUrdf?: () => void
  /** Import / Export ▸ Send to BetterCAD. */
  onSendToBettercad?: () => void
  /** Add part ▸ From Electronics. */
  onOpenElectronics?: () => void
  /** Posing (the Grab/IK tool) only needs a loaded robot with movable joints —
   *  NOT a saved file — so it gates separately from the editing tools. */
  canPose: boolean
  /** Add a primitive at the workspace origin. */
  onAdd: (kind: PrimitiveKind) => void
  /** Point-to-point measure tool (toggle). */
  measureActive: boolean
  onToggleMeasure: () => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  /** Open the Add Joint dialog (#354) — connect two blocks with a joint. */
  onAddJoint: () => void
  /** Assemble (shape the model) or Animate (pose it). Omitted → Assemble only. */
  mode?: BuildMode
  onSetMode?: (m: BuildMode) => void
  /** The Animate tools. Undo/redo above act on the POSE while animating. */
  animate?: AnimateTools
}

/** What the tool bar shows in Animate: posing is done by dragging the robot, so
 *  these are the few things a drag can't say. */
export interface AnimateTools {
  /** Live mirror: a joint you turn drives its left↔right partner. */
  mirror: boolean
  /** The robot has left↔right joint pairs to mirror. */
  canMirror: boolean
  onToggleMirror: () => void
  /** Mirror was pressed on a robot with no left/right pairs: say what it needs. */
  onExplainMirror: () => void
  /** PIN: the part held still while the rest is posed (its friendly name), or null. */
  pinned: string | null
  /** Pin is waiting for a part to be clicked. */
  pinPicking: boolean
  onTogglePin: () => void
  /** Return every joint to its rest position. */
  onReset: () => void
  /** The Joints panel (exact values) is showing. */
  jointsOpen: boolean
  onToggleJoints: () => void
}

const MEASURE_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
    <rect x="1.5" y="5" width="13" height="6" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M4 5v2.5M6.5 5v3.5M9 5v2.5M11.5 5v3.5" fill="none" stroke="currentColor" strokeWidth="1.1" />
  </svg>
)

// ▦ and ● are in DejaVu Sans so they survive a Linux box with no emoji font;
// the tube glyph (U+2B2D) is not, so it uses an SVG icon instead (#549).
const ADD: Array<{ kind: PrimitiveKind; glyph: ReactNode; label: string }> = [
  { kind: 'box', glyph: '▦', label: 'Box' },
  { kind: 'cylinder', glyph: <CylinderIcon size={15} />, label: 'Tube' },
  { kind: 'sphere', glyph: '●', label: 'Ball' }
]

const ICONS: Record<BuildTool, JSX.Element> = {
  select: (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path d="M3 2l9 4.5-3.8 1 1.9 4.2-1.6.7-1.9-4.2L3 11z" fill="currentColor" />
    </svg>
  ),
  pushpull: (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <rect x="2" y="4" width="7" height="8" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10 8h4M12 6l2 2-2 2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  ),
  move: (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M8 1v14M1 8h14M8 1L6 3M8 1l2 2M8 15l-2-2M8 15l2-2M1 8l2-2M1 8l2 2M15 8l-2-2M15 8l-2 2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  ),
  joint: (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="4" cy="8" r="2.2" fill="currentColor" />
      <circle cx="12" cy="8" r="2.2" fill="currentColor" />
      <path d="M6 8h4" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  ),
  // A little jointed arm with a grabbable end — grab it and the chain follows.
  ik: (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path d="M3 13L7 8l4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="3" cy="13" r="1.5" fill="currentColor" />
      <circle cx="7" cy="8" r="1.3" fill="currentColor" />
      <circle cx="11.5" cy="4" r="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  )
}

const TOOLS: Array<{ id: BuildTool; name: string; label: string; pose?: boolean }> = [
  { id: 'select', name: 'Select', label: 'Select a part' },
  { id: 'pushpull', name: 'Resize', label: 'Resize a simple shape by pulling a face' },
  { id: 'move', name: 'Move', label: 'Move a part' },
  { id: 'ik', name: 'Pose', label: 'Drag a part and the joints behind it follow', pose: true }
]

const UNDO_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
    <path d="M6 4L2.5 7 6 10M2.8 7h6.7a3.5 3.5 0 0 1 0 7H7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
const REDO_ICON = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
    <path d="M10 4l3.5 3L10 10M13.2 7H6.5a3.5 3.5 0 0 0 0 7H9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

/** Where a menu opens from its button: just under it, and kept on screen. */
function menuUnder(r: DOMRect): { left: number; top: number } {
  return { left: Math.max(8, Math.min(r.left, window.innerWidth - 268)), top: r.bottom + 4 }
}

/**
 * A menu that drops from the tool row. It is drawn on the page itself, not
 * inside the row: the row sits below the floating tools and the view cube, so a
 * menu inside it is covered by them, and on a phone the row's faded edge would
 * cut it off.
 */
function ToolMenu({
  menuRef,
  label,
  at,
  children
}: {
  menuRef: RefObject<HTMLDivElement>
  label: string
  at: { left: number; top: number }
  children: ReactNode
}): JSX.Element {
  // The menu isn't next to its button in the page, so the keyboard is taken to it.
  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [menuRef])
  return createPortal(
    <div ref={menuRef} className="robottool__menu" role="menu" aria-label={label} style={at}>
      {children}
    </div>,
    document.body
  )
}

export function RobotToolbar({
  tool,
  onSetTool,
  canEdit,
  canPose,
  onAdd,
  measureActive,
  onToggleMeasure,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAddJoint,
  mode = 'assemble',
  onSetMode,
  animate,
  onNeedsFile,
  onNeedsJoints,
  onNothingToUndo,
  onAddPrinted,
  onOpenElectronics,
  onOpenRobot,
  onExportUrdf,
  onSendToBettercad
}: RobotToolbarProps): JSX.Element {
  // The Add part menu, placed from its button (see ToolMenu).
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null)
  const addBtnRef = useRef<HTMLButtonElement>(null)
  // The Import / Export menu: files in and out of the robot, in one place.
  const [fileMenu, setFileMenu] = useState<{ left: number; top: number } | null>(null)
  const fileBtnRef = useRef<HTMLButtonElement>(null)
  // Whichever of the two is open: only one ever is.
  const openMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu && !fileMenu) return
    const close = (e: Event): void => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return
        // Back to the button the menu came from, if focus was still in it.
        if (openMenuRef.current?.contains(document.activeElement)) (menu ? addBtnRef : fileBtnRef).current?.focus()
      } else if (e.target instanceof Node) {
        const at = e.target
        if ([openMenuRef, addBtnRef, fileBtnRef].some((ref) => ref.current?.contains(at))) return
      }
      setMenu(null)
      setFileMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
      window.removeEventListener('resize', close)
    }
  }, [menu, fileMenu])
  const toggleMenu = (): void => {
    setFileMenu(null)
    if (menu) return setMenu(null)
    const r = addBtnRef.current?.getBoundingClientRect()
    if (r) setMenu(menuUnder(r))
  }
  const toggleFileMenu = (): void => {
    setMenu(null)
    if (fileMenu) return setFileMenu(null)
    const r = fileBtnRef.current?.getBoundingClientRect()
    if (r) setFileMenu(menuUnder(r))
  }
  const pick = (run: () => void): void => {
    setMenu(null)
    setFileMenu(null)
    run()
  }
  /** Editing tools stay pressable without a saved robot: they say what's needed. */
  const edit = (what: string, run: () => void): void => {
    if (canEdit) run()
    else onNeedsFile?.(what)
  }
  const modeSwitch = onSetMode && (
    <>
      <div className="robottool__modes" role="group" aria-label="Build mode">
        <button
          type="button"
          className={`robottool__mode${mode === 'assemble' ? ' is-on' : ''}`}
          aria-pressed={mode === 'assemble'}
          title="Assemble — add blocks and joints, and shape the model"
          onClick={() => onSetMode('assemble')}
        >
          Assemble
        </button>
        <button
          type="button"
          className={`robottool__mode${mode === 'animate' ? ' is-on' : ''}`}
          aria-pressed={mode === 'animate'}
          title={
            canPose
              ? 'Animate — drag the robot to pose it, then build motion from the poses'
              : 'Animate — press to see what this robot needs before it can be posed'
          }
          onClick={() => onSetMode('animate')}
        >
          Animate
        </button>
      </div>
    </>
  )
  if (mode === 'animate' && animate) {
    return (
      <>
      <div className="robottool robottool--animate" role="toolbar" aria-label="Build mode">
        {modeSwitch}
      </div>
      {/* The posing tools float over the top left of the 3-D space. */}
      <div className="robotfloat robotfloat--animate" role="toolbar" aria-label="Animate tools">
        <button
          type="button"
          className={`robottool__text${animate.mirror ? ' is-on' : ''}`}
          aria-pressed={animate.mirror}
          title={
            animate.canMirror
              ? 'Mirror — move one side and the other side matches'
              : 'Mirror needs left and right joints (for example hip_left and hip_right)'
          }
          onClick={animate.canMirror ? animate.onToggleMirror : animate.onExplainMirror}
        >
          Mirror
        </button>
        <button
          type="button"
          className={`robottool__text${animate.pinned || animate.pinPicking ? ' is-on' : ''}`}
          aria-pressed={!!animate.pinned}
          title={
            animate.pinned
              ? `Pinned: ${animate.pinned} stays still while you pose. Press to let go`
              : 'Pin — keep one part (a foot) still, so the body moves when you bend that leg'
          }
          onClick={animate.onTogglePin}
        >
          Pin
        </button>
        <button
          type="button"
          className={`robottool__text${animate.jointsOpen ? ' is-on' : ''}`}
          aria-pressed={animate.jointsOpen}
          title="Joints — exact values for every joint"
          onClick={animate.onToggleJoints}
        >
          Joints
        </button>
        <button
          type="button"
          className="robottool__text"
          title="Rest — put every joint back to its rest position"
          onClick={animate.onReset}
        >
          Rest
        </button>
        <span className="robottool__sep" aria-hidden="true" />
        <button
          type="button"
          className={`robottool__btn${canUndo ? '' : ' is-idle'}`}
          title={withKeys('Undo the last pose change', modKeys('Z'))}
          aria-label="Undo pose change"
          onClick={() => (canUndo ? onUndo() : onNothingToUndo?.('undo'))}
        >
          {UNDO_ICON}
        </button>
        <button
          type="button"
          className={`robottool__btn${canRedo ? '' : ' is-idle'}`}
          title={withKeys('Redo the pose change', redoKeys())}
          aria-label="Redo pose change"
          onClick={() => (canRedo ? onRedo() : onNothingToUndo?.('redo'))}
        >
          {REDO_ICON}
        </button>
      </div>
      </>
    )
  }
  return (
    <>
    <div className="robottool" role="toolbar" aria-label="Build">
      {modeSwitch}
      {modeSwitch && <span className="robottool__sep" aria-hidden="true" />}
      <span className="robottool__addwrap">
        <button
          ref={addBtnRef}
          type="button"
          className={`robottool__text robottool__text--icon${menu ? ' is-on' : ''}`}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          title="Add a part to the robot"
          onClick={toggleMenu}
        >
          <span aria-hidden="true">+</span> Add part <span aria-hidden="true">▾</span>
        </button>
        {menu && (
          <ToolMenu menuRef={openMenuRef} label="Add part" at={menu}>
            {onOpenElectronics && (
              <button type="button" role="menuitem" className="robottool__item" onClick={() => pick(onOpenElectronics)}>
                <span className="robottool__item-name">From Electronics</span>
                <span className="robottool__item-hint">Boards, servos and sensors. They wait on the shelf.</span>
              </button>
            )}
            {onAddPrinted && (
              <button type="button" role="menuitem" className="robottool__item" onClick={() => pick(onAddPrinted)}>
                <span className="robottool__item-name">Printed part</span>
                <span className="robottool__item-hint">An STL, 3MF or DAE file you designed or downloaded.</span>
              </button>
            )}
            <div className="robottool__group" role="group" aria-label="Simple shape">
              <span className="robottool__item-name">Simple shape</span>
              <span className="robottool__item-hint">A stand-in for a part you haven&apos;t drawn yet.</span>
              <span className="robottool__shapes">
                {ADD.map((a) => (
                  <button
                    key={a.kind}
                    type="button"
                    role="menuitem"
                    className="robottool__shape"
                    onClick={() => pick(() => edit('add a shape', () => onAdd(a.kind)))}
                  >
                    <span aria-hidden="true">{a.glyph}</span> {a.label}
                  </button>
                ))}
              </span>
            </div>
          </ToolMenu>
        )}
      </span>
      {(onOpenRobot || onExportUrdf || onSendToBettercad) && (
        <>
          <span className="robottool__sep" aria-hidden="true" />
          <span className="robottool__addwrap">
            <button
              ref={fileBtnRef}
              type="button"
              className={`robottool__text robottool__text--icon${fileMenu ? ' is-on' : ''}`}
              aria-haspopup="menu"
              aria-expanded={!!fileMenu}
              title="Open another robot, or send this one out"
              onClick={toggleFileMenu}
            >
              Import / Export <span aria-hidden="true">▾</span>
            </button>
            {fileMenu && (
              <ToolMenu menuRef={openMenuRef} label="Import and export" at={fileMenu}>
                {onOpenRobot && (
                  <button type="button" role="menuitem" className="robottool__item" onClick={() => pick(onOpenRobot)}>
                    <span className="robottool__item-name">Open a robot…</span>
                    <span className="robottool__item-hint">A robot file (.urdf) from your computer.</span>
                  </button>
                )}
                {onExportUrdf && (
                  <button type="button" role="menuitem" className="robottool__item" onClick={() => pick(onExportUrdf)}>
                    <span className="robottool__item-name">Export URDF</span>
                    <span className="robottool__item-hint">A tidy copy of this robot in the project&apos;s urdf folder.</span>
                  </button>
                )}
                {onSendToBettercad && (
                  <button type="button" role="menuitem" className="robottool__item" onClick={() => pick(onSendToBettercad)}>
                    <span className="robottool__item-name">Send to BetterCAD ↗</span>
                    <span className="robottool__item-hint">Each part as its own component, to design around.</span>
                  </button>
                )}
              </ToolMenu>
            )}
          </span>
        </>
      )}
    </div>
    {/* The tools you work on the robot with float over the top left of the
        3-D space, beside the thing they act on. */}
    <div className="robotfloat" role="toolbar" aria-label="Build tools">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`robottool__text robottool__text--icon${tool === t.id ? ' is-on' : ''}`}
          aria-pressed={tool === t.id}
          title={t.label}
          onClick={() => {
            if (t.pose) {
              if (canPose) onSetTool(t.id)
              else onNeedsJoints?.()
            } else if (t.id === 'select') onSetTool(t.id)
            else edit(t.name.toLowerCase() + ' a part', () => onSetTool(t.id))
          }}
        >
          {ICONS[t.id]}
          <span className="robottool__name">{t.name}</span>
        </button>
      ))}
      <button
        type="button"
        className="robottool__text robottool__text--icon"
        title="Join two parts: pick a point on each, then say how it moves"
        onClick={() => edit('join parts', onAddJoint)}
      >
        {ICONS.joint}
        <span className="robottool__name">Join</span>
      </button>
      <button
        type="button"
        className={`robottool__text robottool__text--icon${measureActive ? ' is-on' : ''}`}
        aria-pressed={measureActive}
        title="Measure the distance between two points"
        onClick={onToggleMeasure}
      >
        {MEASURE_ICON}
        <span className="robottool__name">Measure</span>
      </button>
      <span className="robottool__sep" aria-hidden="true" />
      <button
        type="button"
        className={`robottool__btn${canUndo ? '' : ' is-idle'}`}
        title={withKeys('Undo', modKeys('Z'))}
        aria-label="Undo"
        onClick={() => (canUndo ? onUndo() : onNothingToUndo?.('undo'))}
      >
        {UNDO_ICON}
      </button>
      <button
        type="button"
        className={`robottool__btn${canRedo ? '' : ' is-idle'}`}
        title={withKeys('Redo', redoKeys())}
        aria-label="Redo"
        onClick={() => (canRedo ? onRedo() : onNothingToUndo?.('redo'))}
      >
        {REDO_ICON}
      </button>
    </div>
    </>
  )
}

export default RobotToolbar
