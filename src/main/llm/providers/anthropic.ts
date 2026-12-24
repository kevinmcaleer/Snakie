/**
 * Anthropic Claude provider (issue #77).
 *
 * Moved from the old `src/main/llm/client.ts`. Uses the official
 * `@anthropic-ai/sdk` (preferred over hand-rolled fetch). All Anthropic API
 * calls happen HERE, in the main process — the renderer's CSP blocks direct
 * external requests, so the renderer talks to this module over IPC and never
 * sees the API key or the network call.
 *
 * Design choices (see issue #18):
 *  - Default model: `claude-sonnet-5-5`, overridable per request. The model
 *    list is refreshed from Anthropic's models endpoint once a key is set.
 *  - Refusals: on models that support it, a server-side fallback answers on
 *    another model when the chosen one declines; if all decline we say so.
 *  - Streaming: yes — we stream text deltas back so the UI feels responsive.
 *  - Effort: applied via `output_config: { effort }` with adaptive thinking,
 *    when the user selects a level (low/medium/high). Never `budget_tokens`.
 *  - Prompt caching: a `cache_control` breakpoint is placed on the (stable)
 *    system prompt and, when present, on the large active-file and console
 *    context blocks, so repeated turns in a conversation re-use the cached
 *    prefix.
 */
import Anthropic from '@anthropic-ai/sdk'
import {
  COMPLETION_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  activeFileBlock,
  buildCompletionUserPrompt,
  consoleBlock,
  sanitizeCompletion
} from './context'
import type { CompleteArgs, Provider, StreamChatArgs } from './types'
import type { LlmModelInfo } from '../types'
import {
  ANTHROPIC_INFO,
  CHAT_MAX_TOKENS,
  DEFAULT_COMPLETION_MODEL,
  DEFAULT_MODEL,
  FALLBACK_BETA,
  REFUSAL_MESSAGE,
  completionRequestExtras,
  usesServerFallback
} from './anthropicInfo'
import { anthropicModelsFrom } from './models'
import { anthropicContent } from './images'

export { ANTHROPIC_INFO, DEFAULT_COMPLETION_MODEL, DEFAULT_MODEL }

/**
 * Build the system prompt blocks. The base instructions always carry a cache
 * breakpoint; the active-file and console blocks, when present, each carry one
 * too so the whole prefix is reused while those inputs are unchanged.
 */
function buildSystem(context: {
  activeFile?: { name: string; content: string }
  consoleOutput?: string
}): Anthropic.TextBlockParam[] {
  const blocks: Anthropic.TextBlockParam[] = [
    { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }
  ]
  const file = activeFileBlock(context.activeFile)
  if (file) blocks.push({ type: 'text', text: file, cache_control: { type: 'ephemeral' } })
  const console = consoleBlock(context.consoleOutput)
  if (console) blocks.push({ type: 'text', text: console, cache_control: { type: 'ephemeral' } })
  return blocks
}

async function streamChat(args: StreamChatArgs): Promise<string> {
  const { apiKey, model, effort, messages, context, onDelta, signal } = args
  const client = new Anthropic({ apiKey })

  const apiMessages = messages.map((m) => ({
    role: m.role,
    content: anthropicContent(m)
  })) as Anthropic.MessageParam[]

  // Effort is applied via output_config with adaptive thinking — never
  // budget_tokens (see the claude-api skill). Only the supported levels.
  const chosen = model || DEFAULT_MODEL
  const body: Anthropic.MessageStreamParams = {
    model: chosen,
    max_tokens: CHAT_MAX_TOKENS,
    system: buildSystem(context),
    messages: apiMessages
  }
  if (effort === 'low' || effort === 'medium' || effort === 'high') {
    body.thinking = { type: 'adaptive' }
    body.output_config = { effort }
  }

  // Server-side fallback (beta): the installed SDK predates the `fallbacks`
  // field, so it rides along untyped with its beta header.
  const fallback = usesServerFallback(chosen)
  if (fallback) (body as unknown as Record<string, unknown>).fallbacks = 'default'

  let full = ''
  const stream = client.messages.stream(body, {
    signal,
    ...(fallback ? { headers: { 'anthropic-beta': FALLBACK_BETA } } : {})
  })

  stream.on('text', (delta) => {
    full += delta
    onDelta(delta)
  })

  const final = await stream.finalMessage()
  if ((final.stop_reason as string) === 'refusal' && !full.trim()) throw new Error(REFUSAL_MESSAGE)
  return full
}

/**
 * One-shot inline completion (issue #82). A small, non-streaming
 * `messages.create` on the fast model: the FIM prefix/suffix go in the user
 * turn, and a strict system prompt keeps the reply to raw insertion text.
 */
async function complete(args: CompleteArgs): Promise<string> {
  const { apiKey, model, prefix, suffix, language, signal } = args
  const client = new Anthropic({ apiKey })

  const chosen = model || DEFAULT_COMPLETION_MODEL
  const message = await client.messages.create(
    {
      model: chosen,
      // Typed loosely: `between_tools` thinking is newer than the installed SDK.
      ...(completionRequestExtras(chosen) as Pick<
        Anthropic.MessageCreateParamsNonStreaming,
        'max_tokens' | 'output_config'
      >),
      system: COMPLETION_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildCompletionUserPrompt({ prefix, suffix, language }) }]
    },
    { signal }
  )

  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
  return sanitizeCompletion(text)
}

/** The models this key can use, newest first (`GET /v1/models`). */
async function listModels(apiKey: string): Promise<LlmModelInfo[]> {
  const client = new Anthropic({ apiKey })
  const rows: unknown[] = []
  for await (const m of client.models.list({ limit: 100 })) rows.push(m)
  return anthropicModelsFrom({ data: rows })
}

export const anthropicProvider: Provider = {
  info: ANTHROPIC_INFO,
  streamChat,
  complete,
  listModels
}
