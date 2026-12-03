/**
 * Live model lists.
 *
 * Each provider ships a short, hand-picked list of its current models (the
 * `models` in its info). Those go stale: new models arrive every few months
 * and old ones are switched off. So once a key is set, Snakie also asks the
 * provider which models that key can use (`GET /models`) and merges the two:
 * the hand-picked ones the account has, in our order and with our names, then
 * anything newer the account offers. If the request fails (no key, offline, a
 * school network), the hand-picked list is used as it is.
 *
 * Pure helpers and plain `fetch` only, so the browser build shares them.
 */
import type { LlmModelInfo } from '../types'
import type { Provider } from './types'

/** How long to wait for a model list before using the hand-picked one. */
const LIST_TIMEOUT_MS = 8000

/**
 * The models to offer for a provider: the live list merged with the
 * hand-picked one when a key is set and the provider answers, else the
 * hand-picked list. Never throws.
 */
export async function modelsFor(provider: Provider, apiKey: string | null): Promise<LlmModelInfo[]> {
  const curated = provider.info.models
  if (!apiKey || !provider.listModels) return curated
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), LIST_TIMEOUT_MS)
  try {
    return mergeModelLists(curated, await provider.listModels(apiKey, ctrl.signal))
  } catch {
    return curated
  } finally {
    clearTimeout(timer)
  }
}

/** Curated models the account has, first, then the rest of the live list. (pure) */
export function mergeModelLists(curated: LlmModelInfo[], live: LlmModelInfo[]): LlmModelInfo[] {
  if (live.length === 0) return curated
  const liveIds = new Set(live.map((m) => m.id))
  const curatedIds = new Set(curated.map((m) => m.id))
  const seen = new Set<string>()
  const out: LlmModelInfo[] = []
  for (const m of [...curated.filter((c) => liveIds.has(c.id)), ...live]) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    out.push(curatedIds.has(m.id) ? (curated.find((c) => c.id === m.id) ?? m) : m)
  }
  return out
}

/**
 * The model to use: the stored choice while the list still offers it, else the
 * provider's default, else the first model. Keeps a stale saved choice (a
 * model that was switched off) from sending requests that can only fail. (pure)
 */
export function pickModel(
  stored: string | undefined,
  models: LlmModelInfo[],
  fallback: string
): string {
  if (models.length === 0) return stored || fallback
  if (stored && models.some((m) => m.id === stored)) return stored
  if (models.some((m) => m.id === fallback)) return fallback
  return models[0].id
}

// ── Anthropic ───────────────────────────────────────────────────────────────

interface AnthropicModelRow {
  id?: string
  display_name?: string
  type?: string
}

/** Rows from `GET /v1/models` → selectable models (newest first, as sent). (pure) */
export function anthropicModelsFrom(json: unknown): LlmModelInfo[] {
  const rows = (json as { data?: AnthropicModelRow[] })?.data ?? []
  return rows
    .filter((r): r is AnthropicModelRow & { id: string } => typeof r.id === 'string' && r.id.startsWith('claude-'))
    .map((r) => ({ id: r.id, label: r.display_name?.trim() || r.id }))
}

// ── OpenAI-compatible ───────────────────────────────────────────────────────

interface OpenAiModelRow {
  id?: string
  created?: number
}

/** Not chat models, or dated snapshots of ones already listed. */
const OPENAI_SKIP =
  /(audio|realtime|tts|transcribe|whisper|image|dall-e|embedding|moderation|search|instruct|babbage|davinci|computer-use|codex|-\d{4}-\d{2}-\d{2}$|-\d{4}$)/i

/** OpenAI chat models only. (pure) */
export function isOpenAiChatModel(id: string): boolean {
  return /^(gpt-|o\d|chatgpt-)/i.test(id) && !OPENAI_SKIP.test(id)
}

/** Grok text models only. (pure) */
export function isGrokChatModel(id: string): boolean {
  return /^grok-/i.test(id) && !/(image|vision|imagine|video|embed)/i.test(id)
}

/** `gpt-6.2-sol` → `GPT-6.2 Sol`, `grok-4-fast` → `Grok 4 Fast`. (pure) */
export function prettyModelLabel(id: string): string {
  const parts = id.split('-')
  const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s)
  if (parts[0].toLowerCase() === 'gpt' && parts.length > 1) {
    return [`GPT-${parts[1]}`, ...parts.slice(2).map(cap)].join(' ')
  }
  return parts.map(cap).join(' ')
}

/** Rows from an OpenAI-style `GET /models` → selectable models, newest first. (pure) */
export function openAiModelsFrom(json: unknown, keep: (id: string) => boolean): LlmModelInfo[] {
  const rows = (json as { data?: OpenAiModelRow[] })?.data ?? []
  return rows
    .filter((r): r is OpenAiModelRow & { id: string } => typeof r.id === 'string' && keep(r.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((r) => ({ id: r.id, label: prettyModelLabel(r.id) }))
}

// ── Gemini ──────────────────────────────────────────────────────────────────

interface GeminiModelRow {
  name?: string
  displayName?: string
  supportedGenerationMethods?: string[]
}

const GEMINI_SKIP = /(tts|image|embedding|live|audio|robotics|computer-use|aqa|native)/i

/** Rows from Gemini's `GET /v1beta/models` → text models it can stream. (pure) */
export function geminiModelsFrom(json: unknown): LlmModelInfo[] {
  const rows = (json as { models?: GeminiModelRow[] })?.models ?? []
  return rows
    .map((r) => ({ ...r, id: (r.name ?? '').replace(/^models\//, '') }))
    .filter(
      (r) =>
        r.id.startsWith('gemini-') &&
        !GEMINI_SKIP.test(r.id) &&
        (r.supportedGenerationMethods ?? []).includes('generateContent')
    )
    .map((r) => ({ id: r.id, label: r.displayName?.trim() || prettyModelLabel(r.id) }))
}
