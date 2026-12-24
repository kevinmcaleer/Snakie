/**
 * HIDING PARTS IN BUILD. The pure half.
 *
 * A hidden part is only out of the VIEW: it is not drawn and a click passes
 * through it to whatever is behind, which is how you reach a joint point
 * buried inside a robot. Nothing about the robot changes: its joints, mass,
 * poses and exports are the same with a part hidden.
 *
 * Parts are remembered by their 3-D body's name, per robot, on this computer
 * (localStorage), never in the project's files: what one person has hidden is
 * not part of the robot they share.
 */
import type { HierarchyNode } from './hierarchy-tree'

/** The row with this key, wherever it sits in the tree. */
export function findNode(nodes: readonly HierarchyNode[], key: string): HierarchyNode | null {
  for (const n of nodes) {
    if (n.key === key) return n
    const hit = findNode(n.children, key)
    if (hit) return hit
  }
  return null
}

/** The 3-D bodies of a row and of every row beneath it, the row's own first. */
export function linksBeneath(node: HierarchyNode): string[] {
  const out: string[] = []
  const walk = (n: HierarchyNode): void => {
    if (n.link) out.push(n.link)
    n.children.forEach(walk)
  }
  walk(node)
  return out
}

/** Every 3-D body in the tree. */
export function allLinks(nodes: readonly HierarchyNode[]): string[] {
  return nodes.flatMap(linksBeneath)
}

/** `hidden` with these bodies hidden (`hide`) or shown. Returns the same set
 *  when nothing changes, so a caller can skip the work. */
export function setHidden(hidden: ReadonlySet<string>, links: readonly string[], hide: boolean): ReadonlySet<string> {
  if (links.every((l) => hidden.has(l) === hide)) return hidden
  const next = new Set(hidden)
  for (const l of links) {
    if (hide) next.add(l)
    else next.delete(l)
  }
  return next
}

/**
 * What a click on a row's eye does. The row's own body flips; with
 * `withBeneath` (Shift) everything under it follows to the SAME state, so one
 * Shift+click hides a whole arm and the next brings all of it back even if
 * some of it was hidden already.
 */
export function toggleHidden(
  hidden: ReadonlySet<string>,
  node: HierarchyNode,
  withBeneath: boolean
): ReadonlySet<string> {
  if (!node.link) return hidden
  const hide = !hidden.has(node.link)
  return setHidden(hidden, withBeneath ? linksBeneath(node) : [node.link], hide)
}

/** A body's new name carries its hidden state. */
export function renameHidden(hidden: ReadonlySet<string>, from: string, to: string): ReadonlySet<string> {
  if (!hidden.has(from) || from === to) return hidden
  const next = new Set(hidden)
  next.delete(from)
  next.add(to)
  return next
}

/** How many of the tree's bodies are hidden (a name left over from a deleted
 *  part doesn't count). */
export function hiddenCount(hidden: ReadonlySet<string>, nodes: readonly HierarchyNode[]): number {
  if (hidden.size === 0) return 0
  return allLinks(nodes).filter((l) => hidden.has(l)).length
}

const KEY = 'snakie.build.hidden'
/** Robots remembered at most, oldest dropped first. */
const MAX_ROBOTS = 40

type Store = Pick<Storage, 'getItem' | 'setItem'>

function readAll(store: Store | undefined): Record<string, string[]> {
  try {
    const raw = store?.getItem(KEY)
    const v: unknown = raw ? JSON.parse(raw) : null
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string[]>) : {}
  } catch {
    return {}
  }
}

/** The bodies hidden in this robot last time. */
export function loadHidden(store: Store | undefined, robot: string): ReadonlySet<string> {
  const list = readAll(store)[robot]
  return new Set(Array.isArray(list) ? list.filter((l) => typeof l === 'string') : [])
}

/** Remember this robot's hidden bodies (or forget the robot when none are). */
export function saveHidden(store: Store | undefined, robot: string, hidden: ReadonlySet<string>): void {
  if (!store) return
  try {
    const all = readAll(store)
    delete all[robot]
    if (hidden.size > 0) all[robot] = [...hidden]
    const keys = Object.keys(all)
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ROBOTS))) delete all[k]
    store.setItem(KEY, JSON.stringify(all))
  } catch {
    /* storage full or blocked: hiding still works for this visit */
  }
}
