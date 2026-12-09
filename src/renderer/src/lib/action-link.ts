/**
 * ACTION LINKS (#1392, epic #1389) — links in Snakie's own markdown that DO
 * something inside Snakie instead of opening a web page.
 * =============================================================================
 *
 * The Welcome tab and the lessons are written as markdown so they can change
 * without a code change. Their buttons are ordinary markdown links with a
 * `snakie:` address:
 *
 *   [Run the blink program](snakie:run-starter "button")
 *   [Connect a board](snakie:connect)
 *   [Use the virtual board](snakie:virtual-board)
 *   [Fade the LED](snakie:open-example/fade)
 *   [Start the Getting started lesson](snakie:learn/beginner)
 *   [Open the instrument catalogue](snakie:instruments)
 *   [Open Settings](snakie:command/tools.settings)
 *
 * A title of exactly `"button"` draws the link as the green button; any other
 * action link is a green text link with a chevron (green = something you can
 * press). The title is only a style hint and is never shown.
 *
 * ONE LIST OF ACTIONS. `snakie:command/<id>` names an application-menu command
 * (`shared/menu-commands.ts`), the same ids the menu and keyboard shortcuts
 * run, so a link and a menu item cannot drift apart. Only the commands in
 * {@link LINKABLE_COMMANDS} can be linked: ones that open or show something.
 * Nothing that saves, closes, stops, resets or sends code to a board.
 *
 * TRUST. Snakie's own markdown (Welcome, the bundled courses) is `'bundled'`.
 * Markdown that arrived from somewhere else (a course from a class link, a
 * teacher's course) is `'remote'` and gets a shorter allow-list
 * ({@link REMOTE_KINDS}, {@link REMOTE_COMMANDS}): it can open things, but it
 * cannot run code or change a setting.
 *
 * Every address is checked here. Anything else (an unknown action, a typo, a
 * command off the list, `javascript:`) parses to `null` and the renderer shows
 * the link's words as plain text, so content can never reach a command this
 * module doesn't name.
 *
 * Pure and DOM-free, in the style of `course-link.ts`: the contract is unit
 * tested (test/actionLink.test.ts) and the caller does the doing.
 */

import { WORKSPACE_IDS, type WorkspaceId } from '../../../shared/workspaces'
import {
  DENSITY_IDS,
  densityMenuCommand,
  workspaceMenuCommand,
  type RendererMenuCommand
} from '../../../shared/menu-commands'
import { EXAMPLE_IDS } from '../examples'

/** Side panels an action link may open. */
export const ACTION_VIEWS = ['files', 'packages', 'learn', 'help'] as const
export type ActionView = (typeof ACTION_VIEWS)[number]

/**
 * Menu commands a link may run: ones that open or show something. Run, Stop,
 * Save, Close, Disconnect, Reset and Sync are left out on purpose.
 */
export const LINKABLE_COMMANDS: readonly RendererMenuCommand[] = [
  'file.new',
  'device.connect',
  'device.useVirtual',
  'tools.flasher',
  'tools.aboutFirmware',
  'tools.boardFinder',
  'tools.partsCatalog',
  'tools.spriteEditor',
  'tools.find',
  'tools.settings',
  'help.shortcuts',
  'help.snakieHelp',
  'help.whatsNew',
  'help.welcome',
  'help.chooseRole',
  ...WORKSPACE_IDS.map(workspaceMenuCommand),
  ...DENSITY_IDS.map(densityMenuCommand)
]

/** Of those, the ones remote markdown may run: no setting changes. */
export const REMOTE_COMMANDS: readonly RendererMenuCommand[] = LINKABLE_COMMANDS.filter(
  (c) => !c.startsWith('view.density.')
)

export type SnakieAction =
  /** Bring the starter program (main.py) to the front and run it. */
  | { kind: 'run-starter' }
  /** Bring the starter program to the front, without running it. */
  | { kind: 'open-starter' }
  /** Open one of Snakie's bundled examples in a new tab. */
  | { kind: 'open-example'; example: string }
  /** Start the same Connect flow as the console's Connect button. */
  | { kind: 'connect' }
  /** Switch to the virtual board, on purpose (#1400). */
  | { kind: 'virtual-board' }
  /** Open the Learn panel, optionally at a course (and 0-based lesson). */
  | { kind: 'learn'; courseId: string | null; lessonIndex: number | null }
  /** Switch to a workspace (Blocks, Code, Electronics, Build). */
  | { kind: 'workspace'; workspace: WorkspaceId }
  /** Open a side panel. */
  | { kind: 'view'; view: ActionView }
  /** Open the instrument catalogue tab. */
  | { kind: 'instruments' }
  /** Run an application-menu command from {@link LINKABLE_COMMANDS}. */
  | { kind: 'command'; command: RendererMenuCommand }

export type ActionKind = SnakieAction['kind']

/** Where the markdown came from, which decides what its links may do. */
export type ActionTrust = 'bundled' | 'remote'

/** What remote markdown may do: everything but run code. */
export const REMOTE_KINDS: readonly ActionKind[] = [
  'open-starter',
  'open-example',
  'connect',
  'virtual-board',
  'learn',
  'workspace',
  'view',
  'instruments',
  'command'
]

export const ACTION_SCHEME = 'snakie:'

/** An id segment: lower-case letters, digits and single dashes. */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Parse an `href` into an action, or `null` when it isn't one Snakie knows or
 * one this `trust` may not use. Forgiving about case and a trailing slash,
 * strict about everything else.
 */
export function parseActionLink(
  href: string | null | undefined,
  trust: ActionTrust = 'bundled'
): SnakieAction | null {
  const action = parseAny(href)
  if (!action || trust === 'bundled') return action
  if (!REMOTE_KINDS.includes(action.kind)) return null
  if (action.kind === 'command' && !REMOTE_COMMANDS.includes(action.command)) return null
  return action
}

function parseAny(href: string | null | undefined): SnakieAction | null {
  if (!href) return null
  const raw = href.trim()
  if (raw.slice(0, ACTION_SCHEME.length).toLowerCase() !== ACTION_SCHEME) return null
  let rest: string
  try {
    rest = decodeURIComponent(raw.slice(ACTION_SCHEME.length))
  } catch {
    return null
  }
  const trimmed = rest.replace(/^\/+|\/+$/g, '')
  const parts = trimmed.toLowerCase().split('/')
  const [head, ...tail] = parts

  switch (head) {
    case 'run-starter':
      return tail.length === 0 ? { kind: 'run-starter' } : null
    case 'open-starter':
      return tail.length === 0 ? { kind: 'open-starter' } : null
    case 'connect':
      return tail.length === 0 ? { kind: 'connect' } : null
    case 'virtual-board':
      return tail.length === 0 ? { kind: 'virtual-board' } : null
    case 'instruments':
      return tail.length === 0 ? { kind: 'instruments' } : null
    case 'open-example': {
      const id = tail[0]
      if (tail.length !== 1 || !EXAMPLE_IDS.includes(id)) return null
      return { kind: 'open-example', example: id }
    }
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
    case 'command': {
      // Command ids are camelCase (`tools.boardFinder`), so match them without
      // caring about case, then hand back the real id.
      if (tail.length !== 1) return null
      const command = LINKABLE_COMMANDS.find((c) => c.toLowerCase() === tail[0])
      return command ? { kind: 'command', command } : null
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
    case 'open-example':
      return 'code'
    case 'connect':
    case 'virtual-board':
      return 'connect'
    case 'learn':
      return 'learn'
    case 'instruments':
      return 'gauge'
    case 'command':
      return action.command === 'device.connect' || action.command === 'device.useVirtual' ? 'connect' : action.command.startsWith('help.') ? 'help' : 'code'
    case 'workspace':
      return action.workspace === 'board' ? 'wire' : action.workspace === 'robot' ? 'robot' : 'code'
    case 'view':
      return action.view === 'packages' ? 'library' : action.view
  }
}

/** Raise on `window` with a {@link SnakieAction} to have Snakie do it. */
export const ACTION_EVENT = 'snakie:action'

/** Ask Snakie to do an action (the app's action runner listens). */
export function dispatchAction(action: SnakieAction): void {
  window.dispatchEvent(new CustomEvent<SnakieAction>(ACTION_EVENT, { detail: action }))
}
