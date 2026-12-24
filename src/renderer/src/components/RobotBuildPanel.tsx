import { hiddenCount, setHidden, toggleHidden } from './build-hidden'
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  AssemblyItem,
  JointFull
} from './robot-assembly'
import { BuildChecklist, type StepOverride } from './BuildChecklist'
import type { BuildStepId } from './build-checklist'
import { useWorkspaceLayout } from '../store/layout'
import { normPin } from './robot-pose'
import { boundJoint, servoPinLabel, type BindableServo } from './servo-bind'
import { shouldAutoHide } from './pin-overlay'
import { HierarchyPanel, type RowPick } from './HierarchyPanel'
import { flattenHierarchy, type HierarchyNode, type MassCoverage } from './hierarchy-tree'
import type { ServoJointBinding } from '../../../shared/robot'
import type { NamedPoseLike } from './robot-pose'
import type { PropsContext } from './RobotPropertiesDialog'
import { ContextMenu, type ContextMenuItem, type ContextMenuPosition } from './ContextMenu'
import { usePrompt } from './PromptModal'
import { CollapsiblePanel } from './CollapsiblePanel'
import type { MenuAnchorEvent } from '../hooks/useLongPress'
import './RobotBuildPanel.css'

/**
 * ROBOT BUILD PANEL (#315a) — a floating, transparent, PINNABLE dock on the LEFT
 * of the pose tool (mirrors the breadboard's library dock). It holds the model
 * hierarchy (view-by-default; a pencil per row enters edit), buttons to add
 * box / cylinder / sphere blocks (each sticks to the selected part), the STL
 * import, and — while a primitive is being edited — a numeric size form. All the
 * 3-D interaction (select, push/pull faces) lives in RobotView.
 */
// The app-wide pushpin (canonical across WiringCanvas / BoardGraph): an outline
// when unpinned, filled when pinned. Kept identical so the builder dock matches.
const PinIcon = ({ pinned }: { pinned: boolean }): JSX.Element => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path
      d="M9.5 1.5l5 5-2.2.6-2.5 2.5.4 3.1-1.8-.3-2.6-2.6L2 13.6 1.4 13l3.8-3.8L2.6 6.6l-.3-1.8 3.1.4L7.9 2.7z"
      fill={pinned ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinejoin="round"
    />
  </svg>
)
// The row glyphs (anchor / mesh / cube / pencil / joint types) moved to
// `HierarchyPanel` with the tree itself (#718) — they belong to the rows, and
// both workspaces draw the same ones now.

export interface RobotBuildPanelProps {
  open: boolean
  pinned: boolean
  onSetOpen: (open: boolean) => void
  onSetPinned: (pinned: boolean) => void
  assembly: AssemblyItem[]
  /**
   * The SHARED hierarchy (#718) — the identical rows the Electronics workspace
   * renders. Replaces this panel's own kinematic chain: a part and its link are
   * one row here, and the board + placed parts that used to exist only in the
   * board browser now appear in Build too.
   */
  hierarchy: HierarchyNode[]
  /** How much of the robot is actually weighed (#719). */
  coverage: MassCoverage
  /** The model's joints, servo bindings and named poses — extra tree branches. */
  joints: JointFull[]
  servos: ServoJointBinding[]
  /** Breadboard servos (placed servo parts) that can be bound to a joint (#). */
  bindableServos: BindableServo[]
  /** Joint names a servo can drive (the bind picker's options). */
  jointOptions: string[]
  /** Bind a servo's GPIO to a joint (`''` unbinds). */
  onBindServo: (pin: string, joint: string) => void
  /** Give a bus servo a different ID (the one it answers to on its bus). */
  onSetBusId?: (partId: string, id: number) => void
  /** Remove a loose URDF link — the duplicate 3-D mesh a servo drop appended when the
   *  servo is already modelled as a joint (`meshLink` on the servo). */
  onRemoveMesh?: (link: string) => void
  poses: NamedPoseLike[]
  /** The SHARED selection key (#718) — survives a workspace switch. */
  selectedKey: string | null
  /** A hierarchy row was clicked: select it + zoom-fit it in THIS workspace. */
  onSelectNode: (node: HierarchyNode) => void
  /** The node whose context dialog is open (highlighted in the tree). */
  active: PropsContext | null
  onEdit: (link: string | null) => void
  onOpenJoint: (child: string, joint: string) => void
  /** Rename a joint (right-click the row it attaches) — cascades servo map + poses. */
  onRenameJoint: (oldName: string, newName: string) => void
  onOpenServo: (pin: string) => void
  /** Bind a servo to the next free pin + open its editor. */
  onNewServo: () => void
  onOpenPose: (name: string) => void
  /** Open the pose editor for a new pose (captures the current joint values). */
  onNewPose: () => void
  /** The current root link, and an action to re-root the model at a link. */
  rootLink: string | null
  onMakeBase: (link: string) => void
  onRename: (link: string, to: string) => void
  /** Give a part from Electronics a new label (the name its row shows). */
  onRenamePart?: (partId: string, label: string) => void
  /** Parts hidden from the 3-D view, by body name, and the way to change them. */
  hidden: ReadonlySet<string>
  onSetHidden: (next: ReadonlySet<string>) => void
  onDelete: (link: string) => void
  /** Delete several parts in one step (multi-select in the tree). */
  onDeleteMany?: (links: string[]) => void
  /** Editing needs a saved project file — add/edit says how to get one. */
  canEdit: boolean
  /** Start adding a joint (the build guide's "Add a joint"). */
  onAddJoint: () => void
  /** Write the poses into motion.py (the build guide's "Make the code"). */
  onMakeCode: () => void
  /** Open a part's menu at a point: a right-click or a held finger on the part
   *  in the 3-D view. A new object each time is a new request. */
  menuRequest?: { x: number; y: number; link: string } | null
}

/** A collapsible branch of the hierarchy tree (disclosure ▸/▾ + label + count). */
function Section({
  id,
  label,
  count,
  collapsed,
  onToggle,
  children
}: {
  id: string
  label: string
  count: number
  collapsed: Record<string, boolean>
  onToggle: (id: string) => void
  children: React.ReactNode
}): JSX.Element {
  const isCollapsed = !!collapsed[id]
  // Soft Shell (#580): the CHAIN / URDF / Poses branches now use the shared
  // CollapsiblePanel primitive, so each owns its own header chevron + count badge
  // and matches every other collapsible panel in the app.
  return (
    <CollapsiblePanel
      title={label}
      open={!isCollapsed}
      onToggle={() => onToggle(id)}
      badge={count}
      className="robotbuild__section"
      bodyClassName="robotbuild__section-body"
    >
      <ul className="robotbuild__parts">{children}</ul>
    </CollapsiblePanel>
  )
}

export function RobotBuildPanel(props: RobotBuildPanelProps): JSX.Element {
  const {
    open,
    pinned,
    onSetOpen,
    onSetPinned,
    assembly,
    hierarchy,
    coverage,
    joints,
    servos,
    poses,
    selectedKey,
    onSelectNode,
    active,
    onEdit,
    onOpenJoint,
    onRenameJoint,
    onOpenServo,
    onNewServo,
    bindableServos,
    jointOptions,
    onBindServo,
    onSetBusId,
    onRemoveMesh,
    onOpenPose,
    onNewPose,
    rootLink,
    onMakeBase,
    onRename,
    onRenamePart,
    hidden,
    onSetHidden,
    onDelete,
    onDeleteMany,
    canEdit,
    onAddJoint,
    onMakeCode,
    menuRequest
  } = props
  const { switchWorkspace } = useWorkspaceLayout()
  const dockRef = useRef<HTMLElement | null>(null)
  const prompt = usePrompt()
  // Which tree branches are collapsed (all expanded by default).
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const toggle = (id: string): void => setCollapsed((c) => ({ ...c, [id]: !c[id] }))
  const expand = (id: string): void => setCollapsed((c) => ({ ...c, [id]: false }))
  // The build guide's "show me": the ONE control to use next wears the focus
  // ring until it is used (or the step it belongs to is done).
  const [ring, setRing] = useState<{ kind: 'bind'; id: string } | { kind: 'pose' } | null>(null)
  const servoKey = servos.map((b) => `${b.pin}:${b.joint}`).join(',')
  useEffect(() => setRing(null), [servoKey, poses.length])
  useEffect(() => {
    if (!ring) return
    const el = dockRef.current?.querySelector<HTMLElement>('.is-ringed')
    el?.scrollIntoView({ block: 'nearest' })
    el?.focus({ preventScroll: true })
  }, [ring])
  // Right-click menu (Fusion-style): rename / make base / delete a part — plus
  // this row's JOINT, since #720 stopped giving joints rows of their own. The
  // menu is keyed on the NODE, not just the link, so it can offer both.
  const [menu, setMenu] = useState<{ pos: ContextMenuPosition; node: HierarchyNode } | null>(null)
  const openMenu = (e: MenuAnchorEvent, node: HierarchyNode): void => {
    if (!canEdit) return
    e.preventDefault()
    e.stopPropagation()
    setMenu({ pos: { x: e.clientX, y: e.clientY }, node })
  }
  useEffect(() => {
    if (!menuRequest || !canEdit) return
    const node = flattenHierarchy(hierarchy).find((n) => n.link === menuRequest.link)
    if (node) setMenu({ pos: { x: menuRequest.x, y: menuRequest.y }, node })
    // Only a new request opens it; the tree changing under an open menu must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuRequest])
  // Several rows selected at once (Ctrl/Cmd-click, Shift-click), to delete
  // together. Holds row keys; empty means the one shared selection applies.
  const [multi, setMulti] = useState<ReadonlySet<string>>(new Set())
  const flat = flattenHierarchy(hierarchy)
  useEffect(() => {
    // A row that has gone can't stay selected.
    setMulti((was) => {
      if (was.size === 0) return was
      const here = new Set(flattenHierarchy(hierarchy).map((n) => n.key))
      const next = [...was].filter((k) => here.has(k))
      return next.length === was.size ? was : new Set(next)
    })
  }, [hierarchy])
  const selectRow = (node: HierarchyNode, how: RowPick = 'only'): void => {
    if (how === 'only' || !canEdit) {
      if (multi.size > 0) setMulti(new Set())
      onSelectNode(node)
      return
    }
    const next = new Set(multi)
    // The row already selected the ordinary way joins the group.
    if (next.size === 0 && selectedKey) next.add(selectedKey)
    if (how === 'range') {
      const a = flat.findIndex((n) => n.key === selectedKey)
      const b = flat.findIndex((n) => n.key === node.key)
      if (a >= 0 && b >= 0) {
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(flat[i].key)
      } else next.add(node.key)
    } else if (next.has(node.key)) next.delete(node.key)
    else next.add(node.key)
    setMulti(next)
  }
  /** The bodies of the rows a delete applies to: the group when `node` is in
   *  it, else just `node`. */
  const linksFor = (node: HierarchyNode): string[] => {
    const rows = multi.size > 1 && multi.has(node.key) ? flat.filter((n) => multi.has(n.key)) : [node]
    return rows.map((n) => n.link).filter((l): l is string => !!l)
  }
  const deleteRows = (node: HierarchyNode): void => {
    const links = linksFor(node)
    if (links.length === 0) return
    if (links.length === 1 || !onDeleteMany) onDelete(links[0])
    else onDeleteMany(links)
    setMulti(new Set())
  }
  // What renaming a row in place changes: a part from Electronics shows its
  // label, so that is what is edited; a body made in Build shows its own name.
  // The board's row shows the board's name, which is not the project's to change.
  const renameText = (node: HierarchyNode): string | null => {
    if (!canEdit) return null
    if (node.kind === 'part') return onRenamePart ? node.label : null
    if (node.kind === 'link') return node.link
    return null
  }
  const renameRow = (node: HierarchyNode, to: string): void => {
    if (node.kind === 'part' && node.partId) onRenamePart?.(node.partId, to)
    else if (node.link) onRename(node.link, to)
  }
  const [renameRequest, setRenameRequest] = useState<{ key: string } | null>(null)
  const hiddenTotal = hiddenCount(hidden, hierarchy)
  const menuItems = (node: HierarchyNode): ContextMenuItem[] => {
    const link = node.link
    const group = linksFor(node)
    if (group.length > 1) {
      return [
        {
          key: 'delete-many',
          label: `Delete ${group.length} parts`,
          danger: true,
          onSelect: () => deleteRows(node)
        },
        ((): ContextMenuItem => {
          const hide = group.some((l) => !hidden.has(l))
          return {
            key: 'hide-many',
            label: `${hide ? 'Hide' : 'Show'} ${group.length} parts`,
            onSelect: () => onSetHidden(setHidden(hidden, group, hide))
          }
        })(),
        { key: 'unselect', label: 'Unselect all', onSelect: () => setMulti(new Set()) }
      ]
    }
    const isBase = link === rootLink
    const items: ContextMenuItem[] = []
    if (link) {
      items.push(
        {
          key: 'rename',
          label: 'Rename…',
          onSelect: () => {
            // In place, as a double-click on the name does. The board's row has
            // no name of its own, so its 3-D body's name is asked for instead.
            if (renameText(node) !== null) return setRenameRequest({ key: node.key })
            void (async () => {
              const to = await prompt('Rename part', link)
              if (to && to.trim() && to.trim() !== link) onRename(link, to.trim())
            })()
          }
        },
        // Nothing here is greyed out. The base has no "Make base" to offer, and
        // its Delete stays live: the view says what to do first (pick a new base).
        ...(isBase ? [] : [{ key: 'base', label: 'Make base', onSelect: () => onMakeBase(link) }]),
        {
          key: 'delete',
          label: 'Delete',
          danger: true,
          onSelect: () => onDelete(link)
        }
      )
    }
    // Hide and show: what the row's eye does, for touch (no Shift there) and
    // for anyone who looks in the menu first.
    if (link) {
      const isHidden = hidden.has(link)
      items.push({
        key: 'hide',
        label: isHidden ? 'Show' : 'Hide',
        onSelect: () => onSetHidden(toggleHidden(hidden, node, false))
      })
      if (node.children.length > 0) {
        items.push({
          key: 'hide-beneath',
          label: isHidden ? 'Show with everything beneath' : 'Hide with everything beneath',
          onSelect: () => onSetHidden(toggleHidden(hidden, node, true))
        })
      }
      if (hiddenTotal > 0) {
        items.push({ key: 'show-all', label: 'Show all parts', onSelect: () => onSetHidden(new Set()) })
      }
    }
    // The joint that attaches this row. Its editor (opened here or by the row's
    // joint icon) is where its type, axis, limits and DELETE live.
    const j = node.joint
    if (j?.loose) {
      items.push({ key: 'join', label: 'Join to another part…', onSelect: onAddJoint })
    } else if (j) {
      items.push(
        {
          key: 'joint-edit',
          label: `Edit joint “${j.name}”…`,
          onSelect: () => onOpenJoint(j.child, j.name)
        },
        {
          key: 'joint-rename',
          label: 'Rename joint…',
          onSelect: () => {
            void (async () => {
              const to = await prompt('Rename joint', j.name)
              if (to && to.trim() && to.trim() !== j.name) onRenameJoint(j.name, to.trim())
            })()
          }
        }
      )
    }
    return items
  }

  // Which hierarchy row has its properties dialog open — the row highlight. The
  // dialog talks in links / joint names; the tree talks in row keys, so map once.
  // A JOINT has no row of its own since #720: the row it attaches highlights
  // instead (and its joint icon lights up), so opening a joint still shows you
  // where in the tree you are.
  const activeKey = useMemo(() => {
    const rows = flattenHierarchy(hierarchy)
    if (active?.kind === 'joint') return rows.find((n) => n.joint?.name === active.joint)?.key ?? null
    const link = active?.kind === 'link' ? active.link : null
    if (!link) return null
    return rows.find((n) => n.link === link)?.key ?? null
  }, [active, hierarchy])
  const activeLink =
    active?.kind === 'link' ? active.link : active?.kind === 'joint' ? active.child : null
  // Servo bindings NOT backed by a breadboard servo part (manual / legacy), so they
  // aren't shown twice in the Servos section.
  const bindablePins = new Set(bindableServos.filter((s) => s.pin).map((s) => normPin(s.pin as string)))
  const orphanBindings = servos.filter((b) => !bindablePins.has(normPin(b.pin)))

  // The build guide's "Connect servos": ring the first wired servo that has no
  // joint yet; with none wired, wiring is the real next step (Electronics); with
  // no servo at all, bind one by hand.
  const firstUnbound = bindableServos.find((s) => s.pin && !boundJoint(servos, s.pin))
  const hasUnwired = bindableServos.some((s) => s.pin == null)
  const connectServos = (): void => {
    if (firstUnbound) {
      expand('servos')
      setRing({ kind: 'bind', id: firstUnbound.id })
    } else if (hasUnwired) {
      switchWorkspace('board')
    } else {
      onNewServo()
    }
  }
  const guideOverrides: Partial<Record<BuildStepId, StepOverride>> = {
    bind:
      ring?.kind === 'bind'
        ? { hint: 'Pick a joint for each servo in Servos above. Start with the one that is lit.' }
        : !firstUnbound && hasUnwired
          ? {
              hint: 'Wire each servo’s signal pin to the board in Electronics, then pick its joint here.',
              action: 'Wire the servos'
            }
          : !firstUnbound
            ? { hint: 'Choose a pin and the joint it moves.', action: 'Bind a servo' }
            : undefined,
    poses:
      ring?.kind === 'pose'
        ? {
            hint: 'Move the joints until your robot looks right, then press New pose above and give it a name.'
          }
        : undefined
  }

  const partMenu = menu && (
    <ContextMenu position={menu.pos} items={menuItems(menu.node)} onClose={() => setMenu(null)} />
  )
  if (!open) {
    return (
      <>
        <button
          type="button"
          className="robotbuild__tab"
          title="Build — add + edit blocks"
          onClick={() => {
            onSetOpen(true)
            requestAnimationFrame(() => dockRef.current?.focus())
          }}
        >
          Build
        </button>
        {/* A part's menu can be asked for from the 3-D view with the panel shut. */}
        {partMenu}
      </>
    )
  }

  return (
    <aside
      className={`robotbuild__dock${pinned ? '' : ' robotbuild__dock--overlay'}`}
      ref={dockRef}
      tabIndex={-1}
      aria-label="Build panel"
      onBlur={(e) => {
        // Don't auto-hide when focus moves to the tool toolbar (part of the
        // builder, but a separate DOM subtree over the stage).
        const rt = e.relatedTarget as Element | null
        if (rt && typeof rt.closest === 'function' && rt.closest('.robottool')) return
        if (shouldAutoHide(pinned, dockRef.current, e.relatedTarget)) onSetOpen(false)
      }}
    >
      <div className="robotbuild__head">
        <button
          type="button"
          className={`robotbuild__pin${pinned ? ' is-pinned' : ''}`}
          onClick={() => onSetPinned(!pinned)}
          title={pinned ? 'Unpin — hide when it loses focus' : 'Pin the panel open'}
          aria-label={pinned ? 'Unpin the build panel' : 'Pin the build panel open'}
        >
          <PinIcon pinned={pinned} />
        </button>
        <span className="robotbuild__title">Build</span>
        <button
          type="button"
          className="robotbuild__collapse"
          onClick={() => onSetOpen(false)}
          title="Hide"
          aria-label="Hide the build panel"
        >
          ‹
        </button>
      </div>

      {!canEdit && (
        <p className="robotbuild__hint">Start or open a robot to build here.</p>
      )}

      <div className="robotbuild__tree">
        {/* The ONE hierarchy (#718) — the same component and the same rows the
            Electronics browser shows. Everything below (Servos, Poses) stays a
            Build-only branch. */}
        <HierarchyPanel
          nodes={hierarchy}
          workspace="build"
          selectedKey={multi.size > 0 ? null : selectedKey}
          alsoSelected={multi}
          onSelect={selectRow}
          onDeleteKey={canEdit ? deleteRows : undefined}
          onRename={renameRow}
          renameText={renameText}
          renameRequest={renameRequest}
          open={!collapsed.chain}
          onToggleOpen={() => toggle('chain')}
          activeKey={activeKey}
          activeJoint={active?.kind === 'joint' ? active.joint : null}
          onEdit={(node) => {
            if (node.link) onEdit(node.link === activeLink ? null : node.link)
          }}
          // The joint icon opens the joint editor — the one thing the deleted
          // joint row's own pencil did (#720). A part that isn't joined to
          // anything has no joint worth editing: it starts the Join tool.
          onEditJoint={(_node, joint) => (joint.loose ? onAddJoint() : onOpenJoint(joint.child, joint.name))}
          onContextMenu={(e, node) => {
            if (node.link) openMenu(e, node)
          }}
          hidden={hidden}
          onToggleHidden={(node, withBeneath) => onSetHidden(toggleHidden(hidden, node, withBeneath))}
          coverage={coverage}
          emptyHint="Add a block or import an STL to start building."
        />
        {hiddenTotal > 0 && (
          <p className="robotbuild__hiddenline">
            {hiddenTotal} hidden{' '}
            <button type="button" className="robotbuild__show-link" onClick={() => onSetHidden(new Set())}>
              Show all
            </button>
          </p>
        )}
        {rootLink === null && assembly.length > 1 && (
          <p className="robotbuild__hint">
            Several parts, no base yet — right-click (or press and hold) a part ▸ <b>Make base</b> to start the chain.
          </p>
        )}

        {canEdit && (bindableServos.length > 0 || servos.length > 0 || joints.some((j) => j.type !== 'fixed')) && (
          <Section
            id="servos"
            label="Servos"
            count={bindableServos.length + orphanBindings.length}
            collapsed={collapsed}
            onToggle={toggle}
          >
            {/* Breadboard servos (#): the placed servo parts, each with a picker to
                bind its signal GPIO to a URDF joint — mirrors the Board View. */}
            {bindableServos.map((s) => {
              const cur = s.pin ? boundJoint(servos, s.pin) : null
              const on = active?.kind === 'servo' && !!s.pin && normPin(active.pin) === normPin(s.pin)
              return (
                <li className={`robotbuild__part${on ? ' is-sel' : ''}`} key={s.id}>
                  <div className="robotbuild__servo">
                    {s.pin && cur ? (
                      <button
                        type="button"
                        className="robotbuild__servo-name robotbuild__servo-name--link"
                        title={`${s.label}: click to calibrate ${servoPinLabel(s.pin)}`}
                        onClick={() => onOpenServo(s.pin as string)}
                      >
                        {s.label}
                      </button>
                    ) : (
                      <span className="robotbuild__servo-name" title={s.label}>
                        {s.label}
                      </span>
                    )}
                    {s.pin == null ? (
                      <button
                        type="button"
                        className="robotbuild__servo-pin robotbuild__servo-pin--unwired"
                        title="Wire this servo's signal pin to the board in Electronics"
                        onClick={() => switchWorkspace('board')}
                      >
                        Wire it
                      </button>
                    ) : (
                      <>
                        {s.busId != null ? (
                          <label
                            className="robotbuild__servo-pin robotbuild__servo-bus"
                            title="The ID this servo answers to on its bus. New servos are all ID 1: give each its own with set_id()."
                          >
                            ID
                            <input
                              type="number"
                              min={1}
                              max={253}
                              value={s.busId}
                              aria-label={`Bus ID of ${s.label}`}
                              onChange={(e) => {
                                const id = Math.round(Number(e.target.value))
                                if (id >= 1 && id <= 253) onSetBusId?.(s.id, id)
                              }}
                            />
                          </label>
                        ) : (
                          <span className="robotbuild__servo-pin">GP{s.pin}</span>
                        )}
                        <select
                          className={`robotbuild__servo-joint${
                            ring?.kind === 'bind' && ring.id === s.id ? ' is-ringed' : ''
                          }`}
                          value={cur ?? ''}
                          aria-label={`Joint driven by ${servoPinLabel(s.pin)}`}
                          onChange={(e) => {
                            setRing(null)
                            onBindServo(s.pin as string, e.target.value)
                          }}
                        >
                          <option value="">Pick a joint</option>
                          {jointOptions.map((j) => (
                            <option key={j} value={j}>
                              {j}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                  {/* "Already in my model" (#): the drop appended a loose 3-D copy of
                      this servo, but it's already a joint — remove the duplicate and
                      bind its pin to the existing joint (the picker above). */}
                  {s.meshLink && onRemoveMesh && (
                    <button
                      type="button"
                      className="robotbuild__servo-dupmesh"
                      title={`Already a joint in your model? Dropping this servo also added a loose 3-D copy ("${s.meshLink}"). Remove that copy — then bind GP${s.pin ?? '?'} to the joint above.`}
                      onClick={() => onRemoveMesh(s.meshLink as string)}
                    >
                      ⌦ remove duplicate 3-D copy
                    </button>
                  )}
                </li>
              )
            })}
            {/* Bindings NOT from a breadboard servo (manual / legacy) — open to calibrate. */}
            {orphanBindings.map((b) => {
              const on = active?.kind === 'servo' && normPin(active.pin) === normPin(b.pin)
              return (
                <li className="robotbuild__part" key={b.pin}>
                  <button
                    type="button"
                    className={`robotbuild__node${on ? ' is-on' : ''}`}
                    title={`Edit servo ${servoPinLabel(b.pin)}`}
                    onClick={() => onOpenServo(b.pin)}
                  >
                    <span className="robotbuild__part-label">{servoPinLabel(b.pin)}</span>
                    <span className="robotbuild__part-geo">→ {b.joint || '—'}</span>
                  </button>
                </li>
              )
            })}
            <li className="robotbuild__part">
              <button
                type="button"
                className="robotbuild__node robotbuild__newpose"
                onClick={onNewServo}
                title="Bind a servo pin to a joint by hand"
              >
                ＋ Bind a servo by hand
              </button>
            </li>
          </Section>
        )}

        {canEdit && (
          <Section id="poses" label="Poses" count={poses.length} collapsed={collapsed} onToggle={toggle}>
            <li className="robotbuild__part">
              <button
                type="button"
                className={`robotbuild__node robotbuild__newpose${ring?.kind === 'pose' ? ' is-ringed' : ''}`}
                onClick={() => {
                  setRing(null)
                  onNewPose()
                }}
                title="Save the current joint positions as a new pose"
              >
                ＋ New pose
              </button>
            </li>
            {poses.map((p) => {
              const on = active?.kind === 'pose' && active.name === p.name
              return (
                <li className="robotbuild__part" key={p.name}>
                  <button
                    type="button"
                    className={`robotbuild__node${on ? ' is-on' : ''}`}
                    title={`Edit pose ${p.name}`}
                    onClick={() => onOpenPose(p.name)}
                  >
                    <span className="robotbuild__part-label">{p.name}</span>
                  </button>
                </li>
              )
            })}
          </Section>
        )}
      </div>

      {/* The mass summary (#555/#567), now honest about coverage (#719): the
          total is the sum of the WEIGHED parts, so it's a lower bound whenever
          the hierarchy's coverage line above says less than "all". Same numbers,
          one source — the old footer counted URDF links while the tree counted
          parts, and the two could disagree. */}
      {coverage.knownG > 0 && (
        <div
          className={`robotbuild__masstotal-bar${coverage.complete ? '' : ' is-partial'}`}
          title={
            coverage.complete
              ? 'Sum of every part’s mass — every part is weighed.'
              : `Only ${coverage.known} of ${coverage.total} parts are weighed, so this is a LOWER BOUND — the rest are left out, not guessed. Set a part's mass in its Properties.`
          }
        >
          <span>Total mass</span>
          <span className="robotbuild__masstotal-g">
            {Math.round(coverage.knownG)} g{coverage.complete ? '' : '+'}
          </span>
        </div>
      )}

      {/* The robot build checklist (#436) lives with the robot it guides
          (#1559): it used to open the Learn panel, where it isn't a course. */}
      <BuildChecklist
        onAddJoint={onAddJoint}
        onConnectServos={connectServos}
        onSavePose={() => {
          expand('poses')
          setRing({ kind: 'pose' })
        }}
        onMakeCode={onMakeCode}
        overrides={guideOverrides}
      />
      {partMenu}
    </aside>
  )
}

export default RobotBuildPanel
