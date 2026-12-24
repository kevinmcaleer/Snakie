/**
 * Claude from the browser, with `fetch` (#1407).
 *
 * The desktop app uses the official SDK in its main process. The SDK can't go
 * in the web bundle (its tool helpers import Node modules), and a page needs
 * only two calls, so this speaks the Messages API directly: streaming chat
 * over server-sent events, and a one-shot completion. Same prompts, same
 * cache breakpoints, same effort setting as the desktop provider.
 *
 * `anthropic-dangerous-direct-browser-access` is Anthropic's opt-in for a
 * page calling the API with a key the person typed themselves.
 */
import {
  COMPLETION_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  activeFileBlock,
  buildCompletionUserPrompt,
  consoleBlock,
  sanitizeCompletion
} from '../../../main/llm/providers/context'
import {
  ANTHROPIC_INFO,
  CHAT_MAX_TOKENS,
  DEFAULT_COMPLETION_MODEL,
  FALLBACK_BETA,
  REFUSAL_MESSAGE,
  completionRequestExtras,
  usesServerFallback
} from '../../../main/llm/providers/anthropicInfo'
import { anthropicModelsFrom } from '../../../main/llm/providers/models'
import { anthropicContent } from '../../../main/llm/providers/images'
import type { LlmModelInfo } from '../../../main/llm/types'
import type {
  ChatContext,
  CompleteArgs,
  Provider,
  StreamChatArgs
} from '../../../main/llm/providers/types'

const URL_MESSAGES = 'https://api.anthropic.com/v1/messages'
const URL_MODELS = 'https://api.anthropic.com/v1/models?limit=100'

function headers(apiKey: string, beta?: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
    ...(beta ? { 'anthropic-beta': beta } : {})
  }
}

type TextBlock = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }

/** The system blocks, with a cache breakpoint on each, as the desktop sends. (pure) */
export function anthropicSystem(context: ChatContext): TextBlock[] {
  const blocks: TextBlock[] = [
    { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }
  ]
  const file = activeFileBlock(context.activeFile)
  if (file) blocks.push({ type: 'text', text: file, cache_control: { type: 'ephemeral' } })
  const out = consoleBlock(context.consoleOutput)
  if (out) blocks.push({ type: 'text', text: out, cache_control: { type: 'ephemeral' } })
  return blocks
}

async function failure(res: Response): Promise<Error> {
  let detail = ''
  try {
    const j = (await res.json()) as { error?: { message?: string } }
    detail = j.error?.message ?? ''
  } catch {
    /* no body */
  }
  return new Error(`Anthropic request failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}`)
}

/** The stop reason a chunk of the event stream carries, if any. (pure) */
export function anthropicStopReason(lines: string[]): string | null {
  let reason: string | null = null
  for (const line of lines) {
    const t = line.trim()
    if (!t.startsWith('data:')) continue
    try {
      const ev = JSON.parse(t.slice(5).trim()) as {
        type?: string
        delta?: { stop_reason?: string | null }
      }
      if (ev.type === 'message_delta' && ev.delta?.stop_reason) reason = ev.delta.stop_reason
    } catch {
      /* partial line */
    }
  }
  return reason
}

/** Pull the text deltas out of one chunk of the event stream. (pure) */
export function anthropicDeltas(lines: string[]): string[] {
  const out: string[] = []
  for (const line of lines) {
    const t = line.trim()
    if (!t.startsWith('data:')) continue
    try {
      const ev = JSON.parse(t.slice(5).trim()) as {
        type?: string
        delta?: { type?: string; text?: string }
        error?: { message?: string }
      }
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
        out.push(ev.delta.text)
      }
      if (ev.type === 'error') throw new Error(ev.error?.message ?? 'Anthropic stream error')
    } catch (e) {
      if (e instanceof SyntaxError) continue
      throw e
    }
  }
  return out
}

async function streamChat(args: StreamChatArgs): Promise<string> {
  const { apiKey, model, effort, messages, context, onDelta, signal } = args
  const chosen = model || ANTHROPIC_INFO.defaultModel
  const fallback = usesServerFallback(chosen)
  const body: Record<string, unknown> = {
    model: chosen,
    max_tokens: CHAT_MAX_TOKENS,
    stream: true,
    system: anthropicSystem(context),
    messages: messages.map((m) => ({ role: m.role, content: anthropicContent(m) }))
  }
  if (effort === 'low' || effort === 'medium' || effort === 'high') {
    body.thinking = { type: 'adaptive' }
    body.output_config = { effort }
  }
  if (fallback) body.fallbacks = 'default'
  const res = await fetch(URL_MESSAGES, {
    method: 'POST',
    headers: headers(apiKey, fallback ? FALLBACK_BETA : undefined),
    body: JSON.stringify(body),
    signal
  })
  if (!res.ok || !res.body) throw await failure(res)

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  let stop: string | null = null
  for (;;) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
    const lines = buffer.split(/\r?\n/)
    buffer = done ? '' : (lines.pop() ?? '')
    stop = anthropicStopReason(lines) ?? stop
    for (const text of anthropicDeltas(lines)) {
      full += text
      onDelta(text)
    }
    if (done) break
  }
  if (stop === 'refusal' && !full.trim()) throw new Error(REFUSAL_MESSAGE)
  return full
}

async function complete(args: CompleteArgs): Promise<string> {
  const { apiKey, model, prefix, suffix, language, signal } = args
  const res = await fetch(URL_MESSAGES, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({
      model: model || DEFAULT_COMPLETION_MODEL,
      ...completionRequestExtras(model || DEFAULT_COMPLETION_MODEL),
      system: COMPLETION_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildCompletionUserPrompt({ prefix, suffix, language }) }]
    }),
    signal
  })
  if (!res.ok) throw await failure(res)
  const json = (await res.json()) as { content?: Array<{ type: string; text?: string }> }
  const text = (json.content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
  return sanitizeCompletion(text)
}

async function listModels(apiKey: string, signal?: AbortSignal): Promise<LlmModelInfo[]> {
  const res = await fetch(URL_MODELS, { headers: headers(apiKey), signal })
  if (!res.ok) throw await failure(res)
  return anthropicModelsFrom(await res.json())
}

export const webAnthropicProvider: Provider = {
  info: ANTHROPIC_INFO,
  streamChat,
  complete,
  listModels
}
