import { useSyncExternalStore } from 'react'
import { getRole, subscribeRole, type Role } from './role'
import { IS_WEB } from './env'

/**
 * MAY THIS SESSION USE AI? (#1407: AI out of the way, there when asked)
 * =============================================================================
 *
 * AI is never on screen until someone asks for it (Ask AI from the command
 * palette, Ctrl/Cmd+I, or an error). This module decides what happens when they
 * ask. Four answers, strongest first:
 *
 *   'class'    A teacher switched AI off (#1410): the open course says
 *              `ai: off`, or the page was opened from a class link, school
 *              bookmark or course link that carries it (`?ai=off`, or a
 *              course loaded from its link). Every AI entry point is ABSENT.
 *              A link holds it for the rest of the tab's session, so closing
 *              the lesson or editing the address doesn't undo it; only leaving
 *              the link (a new tab or window) does. It is not a lock: a pupil
 *              can open Snakie without the link, and the teacher guide says
 *              so. (A course opened from the gallery, such as a teacher
 *              previewing their own, switches AI off only while it is open.)
 *   'web'      The browser build has no AI in 2.0 (#1411, option A): providers
 *              and keys live in the desktop app's main process, and a Snakie
 *              proxy would make Snakie a data processor for every school. The
 *              commands still show and explain where AI lives.
 *   'setting'  AI help is switched off in Settings. The default for the
 *              student role; makers and teachers start with it on. The
 *              commands still show and offer to switch it on (never greyed
 *              out).
 *   'on'       Go ahead.
 */

export type AiAccess = 'on' | 'setting' | 'web' | 'class'

/** The user's own choice: `'on'`, `'off'`, or nothing (the role decides). */
export const AI_SETTING_KEY = 'snakie.ai.enabled.v1'
/** The class switch, held for this tab only. */
export const AI_CLASS_OFF_KEY = 'snakie.ai.classOff'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

// ── Pure parts ───────────────────────────────────────────────────────────────

/**
 * Does a link switch AI off? Reads `?ai=off` in the query, or after a `?`
 * inside the hash (`#/learn/x?ai=off`), like `?role=`. Forgiving about case;
 * `no`, `false` and `0` mean off too. A link can only switch AI OFF: `?ai=on`
 * does nothing, so a pupil can't hand-edit their way past a teacher. (pure)
 */
export function aiOffFromLink(search: string | null | undefined, hash?: string | null): boolean {
  for (const part of [search ?? '', (hash ?? '').split('?')[1] ?? '']) {
    const q = part.startsWith('?') ? part.slice(1) : part
    if (!q) continue
    let v: string | null = null
    try {
      v = new URLSearchParams(q).get('ai')
    } catch {
      v = null
    }
    if (v && ['off', 'no', 'false', '0'].includes(v.trim().toLowerCase())) return true
  }
  return false
}

/** Is AI help on by default for this role? Off for students (#1410). (pure) */
export function aiDefaultFor(role: Role | null): boolean {
  return role !== 'student'
}

/** The answer, from the facts. (pure) */
export function resolveAiAccess(f: {
  classOff: boolean
  isWeb: boolean
  /** The user's choice, or null for "the role decides". */
  setting: boolean | null
  role: Role | null
}): AiAccess {
  if (f.classOff) return 'class'
  if (f.isWeb) return 'web'
  const on = f.setting ?? aiDefaultFor(f.role)
  return on ? 'on' : 'setting'
}

/** A course's `ai` field as authored (`off`, `false`, `no` …) → off? (pure) */
export function courseAiOff(raw: unknown): boolean {
  if (raw === false) return true
  return ['off', 'no', 'false', '0'].includes(
    String(raw ?? '')
      .trim()
      .toLowerCase()
  )
}

// ── The store ────────────────────────────────────────────────────────────────

function local(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function session(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

function read(s: Store | null, key: string): string | null {
  try {
    return s?.getItem(key) ?? null
  } catch {
    return null
  }
}

function readSetting(): boolean | null {
  const v = read(local(), AI_SETTING_KEY)
  return v === 'on' ? true : v === 'off' ? false : null
}

let classOff =
  read(session(), AI_CLASS_OFF_KEY) === '1' ||
  (typeof window !== 'undefined' && aiOffFromLink(window.location.search, window.location.hash))
let setting = readSetting()
let openCourseOff = false
let cached: AiAccess | null = null
const listeners = new Set<() => void>()

if (classOff) remember()

function remember(): void {
  try {
    session()?.setItem(AI_CLASS_OFF_KEY, '1')
  } catch {
    /* a tab without storage keeps it in memory, which is the same session */
  }
}

function changed(): void {
  cached = null
  for (const l of listeners) l()
}

subscribeRole(changed)

/** What happens when someone asks for AI now. */
export function getAiAccess(): AiAccess {
  if (cached === null) {
    cached = resolveAiAccess({
      classOff: classOff || openCourseOff,
      isWeb: IS_WEB,
      setting,
      role: getRole().role
    })
  }
  return cached
}

/** Is AI usable right now? */
export function aiAllowed(): boolean {
  return getAiAccess() === 'on'
}

/** Is AI switched off by a teacher (so every AI entry point is absent)? */
export function aiClassOff(): boolean {
  return classOff || openCourseOff
}

/** The lessons panel's open course says `ai: off` (or no longer does). */
export function setOpenCourseAiOff(off: boolean): void {
  if (openCourseOff === off) return
  openCourseOff = off
  changed()
}

/** The user's own choice, or the role's default when they haven't made one. */
export function aiSettingOn(): boolean {
  return setting ?? aiDefaultFor(getRole().role)
}

/** Switch AI help on or off in Settings. Remembered on this device. */
export function setAiSetting(on: boolean): void {
  setting = on
  try {
    local()?.setItem(AI_SETTING_KEY, on ? 'on' : 'off')
  } catch {
    /* remembered for this session only */
  }
  changed()
}

/** A course with AI off was opened from its link: AI is off for the rest of
 *  this tab. */
export function switchAiOffForClass(): void {
  if (classOff) return
  classOff = true
  remember()
  changed()
}

export function subscribeAiAccess(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** React: the current answer, re-rendering when it changes. */
export function useAiAccess(): AiAccess {
  return useSyncExternalStore(subscribeAiAccess, getAiAccess, getAiAccess)
}

/** Tests only: start again from storage and the address. */
export function resetAiAccessForTests(): void {
  classOff =
    read(session(), AI_CLASS_OFF_KEY) === '1' ||
    (typeof window !== 'undefined' && aiOffFromLink(window.location.search, window.location.hash))
  setting = readSetting()
  openCourseOff = false
  changed()
}
