/**
 * ASK AI IN THE BROWSER: BRING YOUR OWN KEY (#1407)
 * =============================================================================
 *
 * The desktop app runs every AI call in its main process, with the key in the
 * OS keychain. The browser has no main process, so here the page itself calls
 * the provider, with the person's own key, straight from their browser. There
 * is no Snakie server in between (no proxy, so Snakie never sees the code, the
 * question or the key).
 *
 * Only providers whose APIs answer a web page (CORS) are offered: Anthropic,
 * OpenAI and Google Gemini. GitHub Copilot's sign-in and Grok stay in the
 * desktop app.
 *
 * The key is kept for this tab's session (sessionStorage) unless the person
 * chooses to save it on this device (localStorage), which the setup warns
 * about on shared computers such as school Chromebooks. Either way it is
 * readable by the page, which is why the setup also suggests a key with a
 * spending limit.
 *
 * Claude is called with `fetch` (web-anthropic.ts): the Anthropic SDK can't go
 * in a web bundle. OpenAI and Gemini reuse the desktop's fetch-based
 * providers. They load on first use.
 */
import type {
  LlmCompleteRequest,
  LlmKeyStatus,
  LlmModelInfo,
  LlmProviderInfo,
  LlmSendRequest,
  LlmStreamEvent
} from '../../../main/llm/types'
import type { Provider } from '../../../main/llm/providers/types'
import { modelsFor } from '../../../main/llm/providers/models'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const DEFAULT_ID = 'anthropic'

/** Providers whose APIs a web page may call. */
export const WEB_AI_PROVIDER_IDS = ['anthropic', 'openai', 'gemini'] as const

/** The origins those providers answer on are in the web CSP: see
 *  `WEB_AI_ORIGINS` in web-hosts.ts. */

/** Where a provider's key is kept, in either storage. */
export function webKeyName(providerId: string): string {
  return `snakie.ai.key.${providerId}`
}

const MAX_COMPLETION_PREFIX = 4000
const MAX_COMPLETION_SUFFIX = 1000

/** A failed fetch in the browser says only "Failed to fetch". Say what it
 *  most likely means. (pure) */
export function explainWebAiError(err: unknown, label: string): Error {
  const msg = err instanceof Error ? err.message : String(err)
  if (/failed to fetch|networkerror|load failed|connection error/i.test(msg)) {
    return new Error(
      `Couldn’t reach ${label}. A school or work network may block AI sites: try another network, or the Snakie desktop app.`
    )
  }
  if (/\b401\b|invalid.?api.?key|authentication|API key not valid/i.test(msg)) {
    return new Error(`${label} didn’t accept the key. Check it in Settings, AI.`)
  }
  return err instanceof Error ? err : new Error(msg)
}

let loaded: Promise<Provider[]> | null = null

function loadProviders(): Promise<Provider[]> {
  loaded ??= loadProviderModules()
  return loaded
}

async function loadProviderModules(): Promise<Provider[]> {
  const [{ webAnthropicProvider }, { openaiProvider }, { geminiProvider }] = await Promise.all([
    import('./web-anthropic'),
    import('../../../main/llm/providers/openaiCompatible'),
    import('../../../main/llm/providers/gemini')
  ])
  return [webAnthropicProvider, openaiProvider, geminiProvider]
}

export interface WebLlmDeps {
  session: Store | null
  local: Store | null
  providers?: () => Promise<Provider[]>
}

/** The `window.api.llm` namespace for the browser build. */
export function createWebLlmApi(deps: WebLlmDeps): Record<string, unknown> {
  const listeners = new Set<(e: LlmStreamEvent) => void>()
  const push = (e: LlmStreamEvent): void => {
    for (const l of listeners) l(e)
  }
  const load = deps.providers ?? loadProviders
  let counter = 0

  const read = (s: Store | null, id: string): string | null => {
    try {
      return s?.getItem(webKeyName(id))?.trim() || null
    } catch {
      return null
    }
  }
  const keyFor = (id: string): string | null => read(deps.session, id) ?? read(deps.local, id)

  const find = async (id: string): Promise<Provider> => {
    const p = (await load()).find((x) => x.info.id === (id || DEFAULT_ID))
    if (!p) {
      throw new Error(
        'That AI provider works in the Snakie desktop app. In the browser, pick Anthropic, OpenAI or Gemini.'
      )
    }
    return p
  }

  return {
    listProviders: async (): Promise<LlmProviderInfo[]> => (await load()).map((p) => p.info),

    listModels: async (providerId: string): Promise<LlmModelInfo[]> => {
      const p = (await load()).find((x) => x.info.id === (providerId || DEFAULT_ID))
      if (!p) return []
      return modelsFor(p, keyFor(p.info.id))
    },

    getKeyStatus: async (providerId: string): Promise<LlmKeyStatus> => {
      const id = providerId || DEFAULT_ID
      return {
        hasKey: keyFor(id) !== null,
        secure: false,
        browser: true,
        remembered: read(deps.local, id) !== null
      }
    },

    setKey: async (providerId: string, key: string, remember = false): Promise<void> => {
      const id = providerId || DEFAULT_ID
      const trimmed = key.trim()
      for (const s of [deps.session, deps.local]) {
        try {
          s?.removeItem(webKeyName(id))
        } catch {
          /* nothing stored there */
        }
      }
      if (!trimmed) return
      const target = remember ? deps.local : deps.session
      try {
        target?.setItem(webKeyName(id), trimmed)
      } catch {
        throw new Error('This browser won’t store the key (private window?).')
      }
    },

    sendMessage: async (req: LlmSendRequest): Promise<string> => {
      const provider = await find(req.providerId)
      const apiKey = keyFor(provider.info.id)
      if (!apiKey) {
        throw new Error(`No API key set for ${provider.info.label}. Add your key in Settings, AI.`)
      }
      const requestId = `web-${++counter}`
      const emit = (event: LlmStreamEvent): void => {
        if (!req.silent) push(event)
      }
      emit({ type: 'start', requestId })
      try {
        const full = await provider.streamChat({
          apiKey,
          model: req.model || provider.info.defaultModel,
          effort: req.effort,
          speed: req.speed,
          messages: req.messages,
          context: { activeFile: req.activeFile, consoleOutput: req.consoleOutput },
          onDelta: (text) => emit({ type: 'delta', requestId, text })
        })
        emit({ type: 'done', requestId })
        return full
      } catch (err) {
        const e = explainWebAiError(err, provider.info.label)
        emit({ type: 'error', requestId, message: e.message })
        throw e
      }
    },

    complete: async (req: LlmCompleteRequest): Promise<string> => {
      const provider = await find(req.providerId)
      const apiKey = keyFor(provider.info.id)
      if (!apiKey) return ''
      return provider.complete({
        apiKey,
        model: req.model || provider.info.defaultCompletionModel || provider.info.defaultModel,
        prefix: (req.prefix ?? '').slice(-MAX_COMPLETION_PREFIX),
        suffix: (req.suffix ?? '').slice(0, MAX_COMPLETION_SUFFIX),
        language: req.language || 'python'
      })
    },

    copilotDeviceStart: async (): Promise<never> => {
      throw new Error('GitHub Copilot sign-in works in the Snakie desktop app.')
    },
    copilotDevicePoll: async (): Promise<never> => {
      throw new Error('GitHub Copilot sign-in works in the Snakie desktop app.')
    },

    onStream: (cb: (e: LlmStreamEvent) => void): (() => void) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    }
  }
}
