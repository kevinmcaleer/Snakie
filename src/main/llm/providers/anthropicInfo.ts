/**
 * Anthropic's models and settings, apart from the SDK (#1407), so the browser
 * build can list Claude and call it with `fetch` without bundling the SDK
 * (whose Node-only tool helpers a web bundle can't take).
 *
 * The request-shaping helpers below are shared by the desktop (SDK) and
 * browser (`fetch`) providers so both send the same body for a given model.
 */
import type { ProviderInfo } from './types'

/** Default Claude model: fast, capable, and a sensible price for everyday help. */
export const DEFAULT_MODEL = 'claude-sonnet-5-5'

/** Default fast model for inline autocomplete (issue #82). */
export const DEFAULT_COMPLETION_MODEL = 'claude-haiku-5-5'

export const ANTHROPIC_INFO: ProviderInfo = {
  id: 'anthropic',
  label: 'Anthropic Claude',
  // Hand-picked current models. With a key set, the list is refreshed from
  // Anthropic's models endpoint (see models.ts), so newer ones appear too.
  models: [
    { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }
  ],
  defaultModel: DEFAULT_MODEL,
  defaultCompletionModel: DEFAULT_COMPLETION_MODEL,
  efforts: ['low', 'medium', 'high'],
  keyHint: 'Anthropic API key (sk-ant-…)',
  keyUrl: 'https://console.anthropic.com/settings/keys'
}

/** Upper bound on streamed chat output (thinking is on by default on current models). */
export const CHAT_MAX_TOKENS = 16000

/**
 * Beta that lets the API answer on another model when the chosen one declines
 * (a `refusal`), instead of returning nothing. Sent only for models that take it.
 */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

const FALLBACK_MODELS = new Set([
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5'
])

/** Whether to ask for a server-side fallback when this model declines. (pure) */
export function usesServerFallback(model: string): boolean {
  return FALLBACK_MODELS.has(model)
}

/** Models whose thinking can't be switched off (only turned down with effort). */
function thinkingAlwaysOn(model: string): boolean {
  return /^claude-(fable|mythos)-/.test(model) || model === 'claude-opus-5-5'
}

/**
 * Extra body fields for a tiny inline completion: thinking off where the model
 * allows it (it would eat the small token budget and return nothing), low
 * effort where it can't be off, and a token cap to match. (pure)
 */
export function completionRequestExtras(model: string): {
  max_tokens: number
  thinking?: { type: 'disabled' | 'between_tools' }
  output_config?: { effort: 'low' }
} {
  if (thinkingAlwaysOn(model)) return { max_tokens: 1024, output_config: { effort: 'low' } }
  if (model === 'claude-sonnet-5-5') return { max_tokens: 64, thinking: { type: 'between_tools' } }
  if (/^claude-(haiku-5|opus-5$|sonnet-5$)/.test(model)) {
    return { max_tokens: 64, thinking: { type: 'disabled' } }
  }
  return { max_tokens: 64 }
}

/** What to say when every model asked declined. */
export const REFUSAL_MESSAGE =
  'Claude declined to answer that one. Try asking it a different way.'
