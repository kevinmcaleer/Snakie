import { useEffect, useRef, useState } from 'react'
import { CollapsiblePanel } from './CollapsiblePanel'
import {
  countComponents,
  coverageLabel,
  type HierarchyJoint,
  type HierarchyNode,
  type HierarchyWorkspace,
  type MassCoverage
} from './hierarchy-tree'
import type { JointType } from './robot-assembly'
import { useLongPress, type MenuAnchorEvent } from '../hooks/useLongPress'
import './HierarchyPanel.css'

/**
 * THE SHARED HIERARCHY PANEL (#718, epic #720) — the ONE component tree, mounted
 * in the Electronics workspace (inside the board browser, in BOTH board hosts)
 * and in the Build workspace (the build dock's Components branch).
 *
 * It replaces two trees that described the same robot differently: the board
 * browser's parts list and the build dock's kinematic chain. Rows come from the
 * pure {@link unifiedTree}; this file is only presentation, so what the two
 * workspaces show can't drift apart — they render the same nodes with the same
 * component.
 *
 * The one thing that DOES differ is what's live: rows that exist only in Build
 * (structural links) render **dimmed and inert** in Electronics rather than
 * being hidden, so the shape of the tree is identical wherever you are (the
 * epic's decision — hiding them made the two trees look different again).
 *
 * JOINTS ARE NOT ROWS (#720). They were, and a robot of any size then read as a
 * list twice as long as its part count, half of it structural noise. A jointed
 * row now carries a JOINT ICON instead — shaped by the joint's type, so the type
 * label the joint row spelled out is now the glyph itself. Everything the joint
 * row could do is still reachable, on the row it attaches:
 *   · **edit** — click the icon (it's a button wherever `onEditJoint` is given);
 *   · **rename / delete** — right-click the row, or the joint editor the icon
 *     opens (rename and delete both live in there);
 *   · **type**  — the glyph, its tooltip, and the row's own tooltip;
 *   · **select** — the joint had no body to select or zoom to; the row it
 *     attaches does, and that row is the selection now.
 * A body has at most one parent joint, so the icon is never ambiguous; joints
 * where a row is the PARENT belong to the rows nested beneath it, each carrying
 * its own icon. A row with no joint (the base, a loose import, a part with no
 * 3-D body) shows no icon — the column stays, so the labels still line up.
 *
 * Mass is NOT shown per row (it was, briefly). A weight on every line is noise
 * in a structure view, and the number that actually matters — how much of the
 * model is weighed at all — is the coverage line under the tree. The grams stay
 * in each row's tooltip, so the detail is a hover away rather than always on.
 * Formerly (#719): grams when a body is weighed, a "?"
 * when it isn't. Never a substituted default — an unknown mass must LOOK
 * unknown, because the CoM silently leaves it out.
 */

// A pencil enters a row's editor (Build). Matches the build dock's own glyph.
const PENCIL = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <path d="M11.5 1.5l3 3L5 14l-3.5.5L2 11z" fill="none" stroke="currentColor" strokeWidth="1.4" />
  </svg>
)
// An anchor marks the base link (Fusion-style) — the part everything hangs off.
const ANCHOR = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
    <circle cx="8" cy="3" r="1.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path
      d="M8 4.8V14M4 8H2.4c0 3 2.4 4.8 5.6 4.8S13.6 11 13.6 8H12M4.8 10.2L8 13l3.2-2.8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)
const MESH_ICON = (
  <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
    <path d="M8 2.2l5.6 9.6H2.4z M8 2.2v9.6 M4.9 8.6h6.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
)
const CUBE_ICON = (
  <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
    <path
      d="M8 2.3l5.4 3.1v5.2L8 13.7 2.6 10.6V5.4z M2.6 5.4L8 8.5l5.4-3.1 M8 8.5v5.2"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
  </svg>
)
// A chip marks a row with NO 3-D body yet (the Sync dialog's "Add to Build").
const GHOST_ICON = (
  <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
    <path
      d="M8 2.3l5.4 3.1v5.2L8 13.7 2.6 10.6V5.4z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeDasharray="2 1.6"
      strokeLinejoin="round"
    />
  </svg>
)

/** A distinct glyph per joint type: a lock (fixed), a rotation arrow (hinge), a
 *  spoked wheel (continuous) and a slider track (prismatic). */
const JOINT_ICONS: Record<JointType, JSX.Element> = {
  fixed: (
    <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
      <path d="M5 7V5.2a3 3 0 0 1 6 0V7" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="3.6" y="7" width="8.8" height="6" rx="1.1" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  ),
  revolute: (
    <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
      <path d="M12.6 8a4.6 4.6 0 1 1-1.5-3.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M12.7 3.2v2.4h-2.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  ),
  continuous: (
    <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
      <circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="8" cy="8" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M8 2.8v2M8 11.2v2M2.8 8h2M11.2 8h2" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  ),
  prismatic: (
    <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
      <path d="M3 8h10M4.6 5.8v4.4M11.4 5.8v4.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <rect x="6.5" y="5.9" width="3" height="4.2" rx="0.9" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

/** Two link halves with a gap: a part nobody has joined to anything yet. */
const NOT_JOINED_ICON = (
  <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
    <path
      d="M6.2 5H4.8a3 3 0 0 0 0 6h1.4M9.8 5h1.4a3 3 0 0 1 0 6H9.8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
    />
  </svg>
)

/** The glyph for a row's joint. */
const jointIcon = (joint: HierarchyJoint): JSX.Element =>
  joint.loose ? NOT_JOINED_ICON : (JOINT_ICONS[joint.type] ?? JOINT_ICONS.fixed)

/** A warning triangle: a row's wiring warnings (the embed's pin checks). */
export const WARN_ICON = (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 3.2 22.4 21H1.6Z" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M12 9.5v5.2" stroke="#1b1b1b" strokeWidth="2.2" strokeLinecap="round" />
    <circle cx="12" cy="17.9" r="1.3" fill="#1b1b1b" />
  </svg>
)

/** A row's warnings: what its icon's tooltip lists. */
export interface RowWarning {
  message: string
  /** Shorts and joined supplies: drawn red rather than amber. */
  danger: boolean
}

const BIN_ICON = (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path
      d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7m4 4v6m4-6v6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/** An open eye: the part is in view. Click it to hide the part. */
const EYE_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path
      d="M2.2 12S5.8 5.4 12 5.4 21.8 12 21.8 12 18.2 18.6 12 18.6 2.2 12 2.2 12z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="12" r="2.8" fill="none" stroke="currentColor" strokeWidth="1.8" />
  </svg>
)
/** A crossed-out eye: the part is hidden. */
const EYE_OFF_ICON = (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path
      d="M9.9 5.7A9.6 9.6 0 0 1 12 5.4c6.2 0 9.8 6.6 9.8 6.6a17 17 0 0 1-2.4 3.2M6.3 7.3A16.6 16.6 0 0 0 2.2 12s3.6 6.6 9.8 6.6a9.3 9.3 0 0 0 4.4-1.1M9.9 10a2.8 2.8 0 0 0 4 4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M3.5 3.5l17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
)

/** Kid-friendly label for a joint type (matches the joint editor's chips). */
export function jointTypeLabel(type: JointType): string {
  switch (type) {
    case 'fixed':
      return 'Fixed'
    case 'revolute':
      return 'Hinge'
    case 'continuous':
      return 'Wheel'
    case 'prismatic':
      return 'Slider'
    default:
      return type
  }
}

/** Grams for a badge: fine-grained under 10 g, whole grams above (a 0.1 g
 *  wobble on a 300 g battery is noise, on a 2 g header it's the whole number). */
export function formatGrams(g: number): string {
  return g < 10 ? `${Math.round(g * 10) / 10} g` : `${Math.round(g)} g`
}

/** How a row was clicked. */
export type RowPick = 'only' | 'toggle' | 'range'

export interface HierarchyPanelProps {
  /** Rows from {@link unifiedTree} — the same list in both workspaces. */
  nodes: HierarchyNode[]
  /** Where it's mounted. Decides what is INERT, never what exists. */
  workspace: HierarchyWorkspace
  /** The shared selection key (survives a workspace switch). */
  selectedKey: string | null
  /** Click a row: select it + zoom-fit it in the CURRENT workspace. `how` says
   *  whether Ctrl/Cmd (toggle) or Shift (range) was held, for a view that lets
   *  several rows be selected at once. */
  onSelect: (node: HierarchyNode, how?: RowPick) => void
  /** More selected rows, by key, beside `selectedKey` (Build's multi-select). */
  alsoSelected?: ReadonlySet<string>
  /** Delete or Backspace pressed on a row. */
  onDeleteKey?: (node: HierarchyNode) => void
  /**
   * Rename a row in place: double-click its name and it becomes a text box
   * (Enter or clicking away keeps the name, Escape puts the old one back).
   * `renameText` is what the box starts with; a row it returns null for has no
   * name of its own to change. Omit both and names are not editable.
   */
  onRename?: (node: HierarchyNode, to: string) => void
  renameText?: (node: HierarchyNode) => string | null
  /** Start renaming this row, as a double-click would (the row menu's Rename).
   *  A new object each time is a new request. */
  renameRequest?: { key: string } | null
  /** Whether the Components branch is expanded. */
  open: boolean
  onToggleOpen: () => void
  /** The row whose properties dialog is open (highlighted). */
  activeKey?: string | null
  /** Open a row's editor (the pencil). Omit to hide the pencil column. */
  onEdit?: (node: HierarchyNode) => void
  /**
   * Open the editor for the joint that attaches a row (#720) — the joint icon's
   * click. Omit (Electronics does) and the icon is a plain marker: there is no
   * joint editor in that workspace, and a live-looking control that does nothing
   * is worse than a label.
   */
  onEditJoint?: (node: HierarchyNode, joint: HierarchyJoint) => void
  /** The joint whose editor is open — lights up that row's joint icon. */
  activeJoint?: string | null
  /** Right-click — or, on touch, press and hold — a row (rename / make base /
   *  delete). */
  onContextMenu?: (e: MenuAnchorEvent, node: HierarchyNode) => void
  /** Remove a placed component (the board browser's bin). */
  onRemove?: (node: HierarchyNode) => void
  /**
   * Hidden parts, by 3-D body name, and the eye that hides or shows one.
   * `withBeneath` is true when Shift was held: the part AND everything beneath
   * it in the tree. Omit `onToggleHidden` (Electronics does) and rows have no eye.
   */
  hidden?: ReadonlySet<string>
  onToggleHidden?: (node: HierarchyNode, withBeneath: boolean) => void
  /** Mass coverage readout under the tree (#719). Omit to hide it. */
  coverage?: MassCoverage | null
  /** Shown in place of the tree when there is nothing yet. */
  emptyHint?: string
  /** Warnings by row key: a warning icon on the row, its messages in the tooltip. */
  warnings?: Record<string, RowWarning[]>
}

export function HierarchyPanel({
  nodes,
  workspace,
  selectedKey,
  onSelect,
  alsoSelected,
  onDeleteKey,
  onRename,
  renameText,
  renameRequest,
  open,
  onToggleOpen,
  activeKey,
  onEdit,
  onEditJoint,
  activeJoint,
  onContextMenu,
  onRemove,
  hidden,
  onToggleHidden,
  coverage,
  emptyHint,
  warnings
}: HierarchyPanelProps): JSX.Element {
  const label = coverage ? coverageLabel(coverage) : null
  // The row being renamed in place, by key.
  const [renaming, setRenaming] = useState<string | null>(null)
  useEffect(() => {
    if (renameRequest) setRenaming(renameRequest.key)
  }, [renameRequest])
  return (
    <div className={`uhier uhier--${workspace}`}>
      <CollapsiblePanel
        title="Components"
        open={open}
        onToggle={onToggleOpen}
        badge={countComponents(nodes)}
        className="uhier__section"
        bodyClassName="uhier__section-body"
      >
        {nodes.length === 0 ? (
          <p className="uhier__empty">{emptyHint ?? 'Nothing here yet.'}</p>
        ) : (
          <HierarchyRows
            nodes={nodes}
            depth={0}
            workspace={workspace}
            selectedKey={selectedKey}
            activeKey={activeKey}
            activeJoint={activeJoint}
            onSelect={onSelect}
            alsoSelected={alsoSelected}
            onDeleteKey={onDeleteKey}
            onRename={onRename}
            renameText={renameText}
            renaming={renaming}
            setRenaming={setRenaming}
            onEdit={onEdit}
            onEditJoint={onEditJoint}
            onContextMenu={onContextMenu}
            onRemove={onRemove}
            hidden={hidden}
            onToggleHidden={onToggleHidden}
            warnings={warnings}
          />
        )}
      </CollapsiblePanel>
      {label && (
        <p
          className={`uhier__coverage${coverage && !coverage.complete ? ' is-partial' : ''}`}
          title={
            coverage && !coverage.complete
              ? 'The centre of mass is computed from the weighed parts only — the rest are left out, not guessed.'
              : 'Every part has a known mass.'
          }
        >
          {label}
        </p>
      )}
    </div>
  )
}

interface RowContext {
  workspace: HierarchyWorkspace
  selectedKey: string | null
  activeKey?: string | null
  activeJoint?: string | null
  onSelect: (node: HierarchyNode, how?: RowPick) => void
  alsoSelected?: ReadonlySet<string>
  onDeleteKey?: (node: HierarchyNode) => void
  onRename?: (node: HierarchyNode, to: string) => void
  renameText?: (node: HierarchyNode) => string | null
  renaming?: string | null
  setRenaming?: (key: string | null) => void
  onEdit?: (node: HierarchyNode) => void
  onEditJoint?: (node: HierarchyNode, joint: HierarchyJoint) => void
  onContextMenu?: (e: MenuAnchorEvent, node: HierarchyNode) => void
  onRemove?: (node: HierarchyNode) => void
  hidden?: ReadonlySet<string>
  onToggleHidden?: (node: HierarchyNode, withBeneath: boolean) => void
  warnings?: Record<string, RowWarning[]>
}

/** A row's name as a text box, for renaming it where it sits. Enter or leaving
 *  the box keeps the new name; Escape puts the old one back. */
function RenameBox({
  label,
  start,
  onDone
}: {
  label: string
  start: string
  onDone: (to: string | null) => void
}): JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const finish = (to: string | null): void => {
    if (done.current) return
    done.current = true
    onDone(to)
  }
  return (
    <input
      ref={ref}
      type="text"
      className="uhier__rename"
      defaultValue={start}
      aria-label={`Rename ${label}`}
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // Keys typed here are the name, not shortcuts for the row or the view.
        e.stopPropagation()
        if (e.key === 'Enter') finish(e.currentTarget.value)
        else if (e.key === 'Escape') finish(null)
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  )
}

/** One level of the tree — recursive, so a docked part / a jointed child renders
 *  indented beneath its parent with a guide line. */
function HierarchyRows({
  nodes,
  depth,
  ...ctx
}: RowContext & { nodes: HierarchyNode[]; depth: number }): JSX.Element {
  return (
    <ul className={`uhier__list${depth > 0 ? ' uhier__list--nested' : ''}`}>
      {nodes.map((node) => (
        <li key={node.key} className="uhier__item">
          <Row node={node} {...ctx} />
          {node.children.length > 0 && <HierarchyRows nodes={node.children} depth={depth + 1} {...ctx} />}
        </li>
      ))}
    </ul>
  )
}

/** How a row's connections read in prose — the answer to "several joints?": a
 *  body has ONE parent joint, and any number of bodies hanging off it. Both ends
 *  are stated, so a row that fans out doesn't look like a leaf. */
function jointSummary(node: HierarchyNode): string[] {
  const out: string[] = []
  if (node.joint) out.push(`jointed to ${node.joint.parent} (${jointTypeLabel(node.joint.type)})`)
  if (node.jointedChildren > 0) {
    out.push(`${node.jointedChildren} part${node.jointedChildren === 1 ? '' : 's'} joined to it`)
  }
  return out
}

/** The row's title text — says what it is, what it weighs and what a click does. */
function rowTitle(node: HierarchyNode, inert: boolean): string {
  const body =
    node.link === null
      ? 'no 3-D body yet — use Sync to add one'
      : `3-D body: ${node.link}`
  const mass = node.massG == null ? 'mass unknown' : `${formatGrams(node.massG)} (${node.massSource})`
  const what = [node.label, body, ...jointSummary(node), mass].join(' · ')
  return inert ? `${what} — lives in the Build workspace` : `${what} — click to select and zoom to it`
}

/** The joint icon's own tooltip — everything the deleted joint ROW said, plus
 *  what the icon does when it is a control rather than a marker. */
function jointTitle(joint: HierarchyJoint, editable: boolean): string {
  if (joint.loose) {
    return editable
      ? 'Not joined to anything yet. Click to join it to another part'
      : 'Not joined to anything yet. Join it in the Build workspace'
  }
  const what = `Joint “${joint.name}” · ${jointTypeLabel(joint.type)} · ${joint.parent} → ${joint.child}`
  return editable ? `${what} — click to edit, right-click to rename` : `${what} — edit it in the Build workspace`
}

function Row({
  node,
  workspace,
  selectedKey,
  activeKey,
  activeJoint,
  onSelect,
  alsoSelected,
  onDeleteKey,
  onRename,
  renameText,
  renaming,
  setRenaming,
  onEdit,
  onEditJoint,
  onContextMenu,
  onRemove,
  hidden,
  onToggleHidden,
  warnings
}: RowContext & { node: HierarchyNode }): JSX.Element {
  const isHidden = !!node.link && !!hidden?.has(node.link)
  const beneath = node.children.length > 0
  const warns = warnings?.[node.key] ?? []
  // The epic's decision: Build-only rows are DIMMED AND INERT in Electronics —
  // present (so the tree reads identically) but not clickable there, because
  // there is nothing in the board view to select or zoom to.
  const inert = node.buildOnly && workspace === 'electronics'
  const isSelected = selectedKey === node.key || !!alsoSelected?.has(node.key)
  const isActive = activeKey != null && activeKey === node.key
  const glyph = node.link === null ? GHOST_ICON : node.geometry === 'mesh' ? MESH_ICON : CUBE_ICON
  const glyphTitle =
    node.link === null
      ? 'No 3-D body yet'
      : node.geometry === 'mesh'
        ? 'Mesh body'
        : 'Stand-in / primitive body'
  // Nothing to edit on a row with no 3-D body — its properties (size, mass,
  // joint) all live on the body it hasn't got yet. A live-looking pencil that
  // does nothing is worse than no pencil.
  const noBody = node.link === null
  // The joint that attaches this row (#720). A control where there's an editor
  // to open, a marker otherwise — and always the same fixed-width column, so a
  // jointless row doesn't shunt its label out of line with its neighbours'.
  const joint = node.joint
  const jointEditable = !!joint && !!onEditJoint && !inert
  const jointOn = !!joint && activeJoint != null && activeJoint === joint.name
  // The row's menu: right-click with a mouse, press and hold on touch (iOS sends
  // no `contextmenu` for a held finger).
  const menuPress = useLongPress(
    inert || noBody || !onContextMenu ? undefined : (e) => onContextMenu(e, node)
  )
  // The name this row can be given in place, or null when it has none of its own.
  const renameStart = onRename && !inert ? (renameText ? renameText(node) : node.label) : null
  const isRenaming = renaming === node.key && renameStart !== null

  return (
    <div
      className={
        `uhier__row uhier__row--${node.kind}` +
        (isSelected ? ' is-selected' : '') +
        (isActive ? ' is-active' : '') +
        (inert ? ' is-inactive' : '') +
        (node.buildOnly ? ' is-buildonly' : '') +
        (node.loose ? ' is-loose' : '') +
        (isHidden ? ' is-hidden' : '')
      }
      aria-current={isSelected ? 'true' : undefined}
      {...menuPress}
    >
      <span
        className={`uhier__base${node.isBase ? ' is-base' : ''}`}
        title={node.isBase ? 'The base — everything hangs off it' : undefined}
        aria-hidden={node.isBase ? undefined : true}
      >
        {node.isBase ? ANCHOR : null}
      </span>
      <span className="uhier__glyph" title={glyphTitle} aria-hidden="true">
        {glyph}
      </span>
      {joint == null ? (
        <span className="uhier__joint uhier__joint--none" aria-hidden="true" />
      ) : jointEditable ? (
        <button
          type="button"
          className={`uhier__joint${jointOn ? ' is-on' : ''}`}
          onClick={() => onEditJoint?.(node, joint)}
          title={jointTitle(joint, true)}
          aria-label={joint.loose ? `Join ${node.label} to another part` : `Edit joint ${joint.name}`}
        >
          {jointIcon(joint)}
        </button>
      ) : (
        <span className="uhier__joint" title={jointTitle(joint, false)}>
          {jointIcon(joint)}
        </span>
      )}
      {onEdit && (
        <button
          type="button"
          className={`uhier__edit${isActive ? ' is-on' : ''}`}
          disabled={inert || noBody}
          onClick={() => onEdit(node)}
          title={
            noBody
              ? 'No 3-D body yet — add one with Sync, then it has properties'
              : isActive
                ? 'Close properties'
                : 'Edit properties'
          }
          aria-label={`Edit ${node.label}`}
        >
          {PENCIL}
        </button>
      )}
      {isRenaming ? (
        <RenameBox
          label={node.label}
          start={renameStart ?? node.label}
          onDone={(to) => {
            setRenaming?.(null)
            const name = to?.trim()
            if (name && name !== renameStart) onRename?.(node, name)
          }}
        />
      ) : (
      <button
        type="button"
        className="uhier__name"
        disabled={inert}
        aria-disabled={inert || undefined}
        onClick={(e) =>
          onSelect(node, e.shiftKey ? 'range' : e.metaKey || e.ctrlKey ? 'toggle' : 'only')
        }
        onKeyDown={
          onDeleteKey
            ? (e) => {
                if (e.key !== 'Delete' && e.key !== 'Backspace') return
                e.preventDefault()
                onDeleteKey(node)
              }
            : undefined
        }
        onDoubleClick={
          renameStart !== null
            ? (e) => {
                e.preventDefault()
                setRenaming?.(node.key)
              }
            : undefined
        }
        title={renameStart !== null ? `${rowTitle(node, inert)}, double-click to rename` : rowTitle(node, inert)}
      >
        <span className="uhier__label">{node.label}</span>
      </button>
      )}
      {node.loose && (
        <span className="uhier__loose" title="Not connected to the base — open it and pick a parent">
          ⚠
        </span>
      )}
      {warns.length > 0 && (
        <span
          className={`uhier__warn${warns.some((w) => w.danger) ? ' is-danger' : ''}`}
          title={warns.map((w) => w.message).join('\n')}
          role="img"
          aria-label={`${warns.length} warning${warns.length === 1 ? '' : 's'}: ${warns.map((w) => w.message).join(' ')}`}
        >
          {WARN_ICON}
        </span>
      )}
      {node.kind === 'board' && <span className="uhier__tag">MCU</span>}
      {onToggleHidden && node.link && !inert && (
        <button
          type="button"
          className={`uhier__eye${isHidden ? ' is-off' : ''}`}
          onClick={(e) => onToggleHidden(node, e.shiftKey)}
          aria-pressed={isHidden}
          aria-label={`${isHidden ? 'Show' : 'Hide'} ${node.label}`}
          title={
            (isHidden ? `Show ${node.label}` : `Hide ${node.label}`) +
            (beneath ? `. Shift+click ${isHidden ? 'shows' : 'hides'} everything beneath it too` : '')
          }
        >
          {isHidden ? EYE_OFF_ICON : EYE_ICON}
        </button>
      )}
      {onRemove && node.kind === 'part' && (
        <button
          type="button"
          className="uhier__del"
          onClick={() => onRemove(node)}
          title={`Remove ${node.label}`}
          aria-label={`Remove ${node.label}`}
        >
          {BIN_ICON}
        </button>
      )}
    </div>
  )
}


export default HierarchyPanel
