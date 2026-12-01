/**
 * ACTION LINKS (#1392, epic #1389) — links in Snakie's own markdown that DO
 * something inside Snakie instead of opening a web page.
 * =============================================================================
 *
 * The Welcome tab (and, later, lessons) is written as markdown so it can change
 * without a code change. Its buttons are ordinary markdown links with a
 * `snakie:` address:
 *
 *   [Run the blink program](snakie:run-starter "button")
 *   [Connect a board](snakie:connect)
 *   [Start the Getting started lesson](snakie:learn/beginner)
 *
 * A title of exactly `"button"` draws the link as the green button; any other
 * action link is a green text link with a chevron (green = something you can
 * press). The title is only a style hint and is never shown.
 *
 * Every address is checked against a fixed list here. Anything else (an
 * unknown action, a typo, `javascript:`) parses to `null` and the renderer
 * shows the link's words as plain text, so content can never reach a command
 * this module doesn't name.
 *
 * Pure and DOM-free, in the style of `course-link.ts`: the contract is unit
 * tested (test/actionLink.test.ts) and the caller does the doing.
 */

import { WORKSPACE_IDS, type WorkspaceId } from '../../../shared/workspaces'

/** Side panels an action link may open. */
export const ACTION_VIEWS = ['files', 'packages', 'learn', 'help'] as const
export type ActionView = (typeof ACTION_VIEWS)[number]

export type SnakieAction =
  /** Bring the starter program (main.py) to the front and run it. */
  | { kind: 'run-starter' }
  /** Bring the starter program to the front, without running it. */
  | { kind: 'open-starter' }
  /** Start the same Connect flow as the console's Connect button. */
  | { kind: 'connect' }
  /** Open the Learn panel, optionally at a course (and 0-based lesson). */
  | { kind: 'learn'; courseId: string | null; lessonIndex: number | null }
  /** Switch to a workspace (Blocks, Code, Electronics, Build). */
  | { kind: 'workspace'; workspace: WorkspaceId }
  /** Open a side panel. */
  | { kind: 'view'; view: ActionView }

export const ACTION_SCHEME = 'snakie:'

/** An id segment: lower-case letters, digits and single dashes. */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Parse an `href` into an action, or `null` when it isn't one Snakie knows.
 * Forgiving about case and a trailing slash, strict about everything else.
 */
export function parseActionLink(href: string | null | undefined): SnakieAction | null {
  if (!href) return null
  const raw = href.trim()
  if (raw.slice(0, ACTION_SCHEME.length).toLowerCase() !== ACTION_SCHEME) return null
  let rest: string
  try {
    rest = decodeURIComponent(raw.slice(ACTION_SCHEME.length))
  } catch {
    return null
  }
  const parts = rest.toLowerCase().replace(/^\/+|\/+$/g, '').split('/')
  const [head, ...tail] = parts

  switch (head) {
    case 'run-starter':
      return tail.length === 0 ? { kind: 'run-starter' } : null
    case 'open-starter':
      return tail.length === 0 ? { kind: 'open-starter' } : null
    case 'connect':
      return tail.length === 0 ? { kind: 'connect' } : null
    case 'learn': {
      if (tail.length === 0) return { kind: 'learn', courseId: null, lessonIndex: null }
      const [course, lesson, ...extra] = tail
      if (extra.length || !ID.test(course)) return null
      if (lesson === undefined) return { kind: 'learn', courseId: course, lessonIndex: null }
      const n = /^\d+$/.test(lesson) ? Number(lesson) : 0
      // 1-based in the link, like course links; a bad number falls back to the
      // course's start rather than a guessed lesson.
      return { kind: 'learn', courseId: course, lessonIndex: n >= 1 ? n - 1 : null }
    }
    case 'workspace': {
      const id = tail[0]
      if (tail.length !== 1 || !(WORKSPACE_IDS as readonly string[]).includes(id)) return null
      return { kind: 'workspace', workspace: id as WorkspaceId }
    }
    case 'view': {
      const id = tail[0]
      if (tail.length !== 1 || !(ACTION_VIEWS as readonly string[]).includes(id)) return null
      return { kind: 'view', view: id as ActionView }
    }
    default:
      return null
  }
}

/** Is this `href` an action-link address at all (known or not)? */
export function isActionHref(href: string | null | undefined): boolean {
  return !!href && href.trim().slice(0, ACTION_SCHEME.length).toLowerCase() === ACTION_SCHEME
}

/** A short word for the kind of action, used to pick its icon. */
export function actionIcon(action: SnakieAction): string {
  switch (action.kind) {
    case 'run-starter':
      return 'run'
    case 'open-starter':
      return 'code'
    case 'connect':
      return 'connect'
    case 'learn':
      return 'learn'
    case 'workspace':
      return action.workspace === 'board' ? 'wire' : action.workspace === 'robot' ? 'robot' : 'code'
    case 'view':
      return action.view === 'packages' ? 'library' : action.view
  }
}
