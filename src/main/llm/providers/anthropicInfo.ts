/**
 * Anthropic's models and settings, apart from the SDK (#1407), so the browser
 * build can list Claude and call it with `fetch` without bundling the SDK
 * (whose Node-only tool helpers a web bundle can't take).
 */
import type { ProviderInfo } from './types'

/** Default Claude model. */
export const DEFAULT_MODEL = 'claude-sonnet-4-6'

/** Default fast model for inline autocomplete (issue #82). */
export const DEFAULT_COMPLETION_MODEL = 'claude-haiku-4-5'

export const ANTHROPIC_INFO: ProviderInfo = {
  id: 'anthropic',
  label: 'Anthropic Claude',
  models: [
    { id: 'claude-opus-4-8', label: 'Claude Opus 4.8' },
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' }
  ],
  defaultModel: DEFAULT_MODEL,
  defaultCompletionModel: DEFAULT_COMPLETION_MODEL,
  efforts: ['low', 'medium', 'high'],
  keyHint: 'Anthropic API key (sk-ant-…)',
  keyUrl: 'https://console.anthropic.com/settings/keys'
}

