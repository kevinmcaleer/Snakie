import type { PaletteCommand } from './command-palette'
import type { AiAccess } from './ai-access'

/**
 * ASK AI: THE WAYS IN (#1408, epic #1407)
 * =============================================================================
 *
 * There is no AI button any more. AI opens when someone asks: from the command
 * palette, with Ctrl/Cmd+I, or (#1409) from an error. Each way in raises
 * {@link ASK_AI_EVENT}; the shell opens the Ask AI panel and the panel attaches
 * what was asked about.
 *
 * What the palette lists depends on {@link AiAccess}:
 *   on       Ask AI about this file / the console output, AI settings, Turn
 *            off AI help.
 *   setting  The same Ask AI rows, each explaining that AI help is off and
 *            offering Turn on AI help (never greyed out).
 *   web      The same rows, explaining that AI is in the desktop app, with
 *            Get the desktop app as the next step.
 *   class    No AI command at all. One row says AI help is off for this
 *            course, so a pupil who searches "ai" isn't left wondering.
 *
 * Pure: the shell hands in what each command does.
 */

/** Raised on `window` to open Ask AI with something attached. */
export const ASK_AI_EVENT = 'snakie:ask-ai'

/** What Ask AI was opened about. */
export type AskAiAbout = 'file' | 'console' | 'error'

export interface AskAiDetail {
  about: AskAiAbout
}

/** Ask AI about the current file or the console output. */
export function askAi(about: AskAiAbout = 'file'): void {
  window.dispatchEvent(new CustomEvent<AskAiDetail>(ASK_AI_EVENT, { detail: { about } }))
}

/** Ask AI about the last error: only the error and the lines above it are
 *  sent (the panel reads them from the error store). */
export function askAiAboutError(): void {
  askAi('error')
}

/** Where the desktop app is downloaded from. */
export const DESKTOP_DOWNLOAD_URL = 'https://snakie.org/#install'

/**
 * Is this keydown Ctrl/Cmd+I (Ask AI)? Shift and Alt are left alone, so
 * Ctrl+Shift+I still opens the developer tools in the desktop app.
 */
export function isAskAiShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  mac: boolean
): boolean {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  return mod && !e.shiftKey && !e.altKey && (e.key === 'i' || e.key === 'I')
}

/** The Ask AI key, as this platform prints it. */
export function askAiKeys(mac: boolean): string {
  return mac ? '⌘I' : 'Ctrl+I'
}

export interface AiPaletteDeps {
  access: AiAccess
  mac: boolean
  /** The file Ask AI would attach, if any (for the hint). */
  fileName?: string | null
  ask: (about: AskAiAbout) => void
  openSettings: () => void
  setAiHelp: (on: boolean) => void
  openDesktopDownload: () => void
}

const WHY_WEB =
  'AI is in the Snakie desktop app. In the browser, Snakie doesn’t send your code to an AI service.'
const WHY_SETTING = 'AI help is switched off in Settings.'

/** The palette's AI rows for `deps.access`. */
export function aiPaletteCommands(d: AiPaletteDeps): PaletteCommand[] {
  if (d.access === 'class') {
    return [
      {
        id: 'ai.offForClass',
        title: 'AI help is off in this course',
        category: 'AI',
        keywords: ['ai', 'ask ai', 'chat', 'assistant', 'claude', 'gemini', 'copilot'],
        searchOnly: true,
        guidance: {
          reason:
            'Your teacher switched AI help off for this class. Snakie can still explain errors in plain words, and the lesson’s help is in the Help panel.',
          next: ['help.explainError', 'panel.help']
        },
        run: () => {}
      }
    ]
  }

  const guidance =
    d.access === 'web'
      ? { reason: WHY_WEB, next: ['ai.getDesktop', 'help.explainError'] }
      : d.access === 'setting'
        ? { reason: WHY_SETTING, next: ['ai.turnOn'] }
        : null
  const keys = d.access === 'web' ? undefined : askAiKeys(d.mac)
  const common = { category: 'AI', guidance }

  const rows: PaletteCommand[] = [
    {
      ...common,
      id: 'ai.askFile',
      title: 'Ask AI about this file',
      hint: d.fileName ? `Opens Ask AI with ${d.fileName} attached` : 'Opens Ask AI',
      keys,
      keywords: ['ai', 'chat', 'assistant', 'help', 'claude', 'gemini', 'copilot'],
      run: () => d.ask('file')
    },
    {
      ...common,
      id: 'ai.askConsole',
      title: 'Ask AI about the console output',
      hint: 'Everything printed since the last Run',
      keywords: ['ai', 'chat', 'send console', 'output', 'error'],
      run: () => d.ask('console')
    }
  ]

  if (d.access === 'web') {
    rows.push({
      id: 'ai.getDesktop',
      title: 'Get the Snakie desktop app',
      category: 'AI',
      hint: 'For Windows, macOS, Linux and Raspberry Pi',
      keywords: ['download', 'install', 'desktop', 'ai'],
      searchOnly: true,
      run: d.openDesktopDownload
    })
    return rows
  }

  rows.push({
    id: 'ai.settings',
    title: 'AI settings',
    category: 'AI',
    hint: 'Provider, model and keys',
    keywords: ['ai', 'chat', 'api key', 'provider', 'model', 'copilot'],
    run: d.openSettings
  })
  rows.push(
    d.access === 'on'
      ? {
          id: 'ai.turnOff',
          title: 'Turn off AI help',
          category: 'AI',
          hint: 'Ask AI stays out of the way until you switch it back on',
          keywords: ['ai', 'disable'],
          searchOnly: true,
          run: () => d.setAiHelp(false)
        }
      : {
          id: 'ai.turnOn',
          title: 'Turn on AI help',
          category: 'AI',
          hint: 'Uses your own Claude, Gemini or Copilot account',
          keywords: ['ai', 'enable', 'chat'],
          run: () => d.setAiHelp(true)
        }
  )
  return rows
}
