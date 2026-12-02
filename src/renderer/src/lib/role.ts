import { useSyncExternalStore } from 'react'

/**
 * WHO SNAKIE IS SET UP FOR (#1393, epic #1389): student, maker or teacher.
 * =============================================================================
 *
 * A role is optional and only changes DEFAULTS: what the Welcome tab suggests
 * and the starting density (`densityForRole` in store/settings). Every feature
 * stays where it is for everyone; there is no mode to be stuck in.
 *
 * WHERE IT COMES FROM, strongest first:
 *
 *   1. `?role=student|maker|teacher` in the address. A school bookmark or class
 *      link carries it, so a Chromebook guest profile that forgets everything
 *      still opens set up for students, with no question to answer. It works
 *      next to a course link too: `?role=student#/learn/beginner/3`. A link's
 *      role is NOT remembered: a teacher who tries their own class link keeps
 *      their own role on their next plain visit.
 *   2. The choice on the Welcome tab or in Settings, remembered under
 *      {@link ROLE_KEY}.
 *
 * Other features (AI entry, the course builder) read it with {@link getRole} or
 * {@link useRole}; this is the one store.
 */

export const ROLES = ['student', 'maker', 'teacher'] as const
export type Role = (typeof ROLES)[number]

/** Where the role came from: a link, or a choice the user made. */
export type RoleSource = 'link' | 'chosen'

export const ROLE_KEY = 'snakie.role.v1'

/** Words for each role: its name, a short line, and "set up for …". */
export const ROLE_TEXT: Record<Role, { name: string; blurb: string; plural: string }> = {
  student: { name: 'Student', blurb: 'Learning to code', plural: 'students' },
  maker: { name: 'Maker', blurb: 'Building my own projects', plural: 'makers' },
  teacher: { name: 'Teacher', blurb: 'Teaching a class', plural: 'teachers' }
}

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as readonly string[]).includes(v)
}

/**
 * The role a link asks for, or `null`. Reads `?role=` in the query, and, for a
 * link someone wrote by hand, after a `?` inside the hash (`#/learn/x?role=…`).
 * Forgiving about case and spaces. (pure)
 */
export function roleFromLink(search: string | null | undefined, hash?: string | null): Role | null {
  for (const part of [search ?? '', (hash ?? '').split('?')[1] ?? '']) {
    const q = part.startsWith('?') ? part.slice(1) : part
    if (!q) continue
    let v: string | null = null
    try {
      v = new URLSearchParams(q).get('role')
    } catch {
      v = null
    }
    const role = v?.trim().toLowerCase()
    if (isRole(role)) return role
  }
  return null
}

type RoleStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface RoleState {
  role: Role | null
  source: RoleSource | null
}

/** The role to start with: a link wins over what was remembered. (pure) */
export function readRole(
  storage: RoleStorage | null,
  search: string | null | undefined,
  hash?: string | null
): RoleState {
  const linked = roleFromLink(search, hash)
  if (linked) return { role: linked, source: 'link' }
  let stored: string | null = null
  try {
    stored = storage?.getItem(ROLE_KEY) ?? null
  } catch {
    stored = null
  }
  return isRole(stored) ? { role: stored, source: 'chosen' } : { role: null, source: null }
}

/** Remember a choice (or forget it). Unwritable storage is fine: the link,
 *  or the question, covers next time. */
export function writeRole(storage: RoleStorage | null, role: Role | null): void {
  try {
    if (role) storage?.setItem(ROLE_KEY, role)
    else storage?.removeItem(ROLE_KEY)
  } catch {
    /* a guest profile without storage */
  }
}

/** The bookmark a school puts on its Chromebooks. */
export function classLink(base = 'https://app.snakie.org/', role: Role = 'student'): string {
  return `${base.replace(/\/?$/, '/')}?role=${role}`
}

// ── The store ────────────────────────────────────────────────────────────────

function storage(): RoleStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export interface RoleStore extends RoleState {
  /**
   * Has the Welcome tab's role question been put away for this session? It
   * folds to one line once a role is set, and also when the user starts typing
   * or connects a board: by then they are busy, and the question can wait.
   */
  folded: boolean
}

const initial: RoleState =
  typeof window !== 'undefined'
    ? readRole(storage(), window.location.search, window.location.hash)
    : { role: null, source: null }
// A role that is already set is shown as one line from the start.
let state: RoleStore = { ...initial, folded: !!initial.role }
const listeners = new Set<() => void>()

function set(next: Partial<RoleStore>): void {
  const merged = { ...state, ...next }
  if (merged.role === state.role && merged.source === state.source && merged.folded === state.folded) return
  state = merged
  for (const l of listeners) l()
}

export function getRole(): RoleStore {
  return state
}

/** Choose a role (or none). The choice is remembered and beats an old link. */
export function setRole(role: Role | null): void {
  writeRole(storage(), role)
  set({ role, source: role ? 'chosen' : null, folded: !!role })
}

/** Put the role question away for this session (typing, connecting). */
export function foldRoleChoice(): void {
  if (!state.folded) set({ folded: true })
}

/** Bring the full role question back ("Change", or the menu). */
export function unfoldRoleChoice(): void {
  set({ folded: false })
}

/** Raise on `window` to open Welcome at the role question (Help menu). */
export const CHOOSE_ROLE_EVENT = 'snakie:choose-role'

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Hear about role changes outside React (AI access, #1410). */
export const subscribeRole = subscribe

export function useRole(): RoleStore {
  return useSyncExternalStore(subscribe, getRole, getRole)
}
