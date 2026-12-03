import { describe, expect, it, vi } from 'vitest'
import {
  anthropicModelsFrom,
  geminiModelsFrom,
  isGrokChatModel,
  isOpenAiChatModel,
  mergeModelLists,
  modelsFor,
  openAiModelsFrom,
  pickModel,
  prettyModelLabel
} from '../src/main/llm/providers/models'
import {
  ANTHROPIC_INFO,
  completionRequestExtras,
  usesServerFallback
} from '../src/main/llm/providers/anthropicInfo'
import { GEMINI_INFO } from '../src/main/llm/providers/gemini'
import {
  isOpenAiReasoningModel,
  openaiProvider
} from '../src/main/llm/providers/openaiCompatible'
import { anthropicStopReason } from '../src/renderer/src/web/web-anthropic'
import type { Provider } from '../src/main/llm/providers/types'

describe('current models', () => {
  it('offers the current Claude models, Sonnet by default, Haiku for autocomplete', () => {
    expect(ANTHROPIC_INFO.models.map((m) => m.id)).toEqual([
      'claude-fable-5-2',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5'
    ])
    expect(ANTHROPIC_INFO.defaultModel).toBe('claude-sonnet-5-5')
    expect(ANTHROPIC_INFO.defaultCompletionModel).toBe('claude-haiku-5-5')
  })

  it('has no retired OpenAI or Gemini models as defaults', () => {
    for (const info of [openaiProvider.info, GEMINI_INFO]) {
      const ids = info.models.map((m) => m.id)
      expect(ids).toContain(info.defaultModel)
      expect(ids).toContain(info.defaultCompletionModel)
      expect(ids.join(' ')).not.toMatch(/gpt-4o|o4-mini|gemini-2\.0|gemini-1\.5/)
    }
  })
})

describe('Claude request shape per model', () => {
  it('asks for a fallback only on models that take one', () => {
    expect(usesServerFallback('claude-sonnet-5-5')).toBe(true)
    expect(usesServerFallback('claude-fable-5-2')).toBe(true)
    expect(usesServerFallback('claude-haiku-5-5')).toBe(false)
    expect(usesServerFallback('claude-sonnet-4-6')).toBe(false)
  })

  it('keeps autocomplete from spending its tokens on thinking', () => {
    expect(completionRequestExtras('claude-haiku-5-5')).toEqual({
      max_tokens: 64,
      thinking: { type: 'disabled' }
    })
    expect(completionRequestExtras('claude-sonnet-5-5').thinking).toEqual({ type: 'between_tools' })
    // Thinking can't be switched off on Opus 5.5 / Fable: low effort, more room.
    expect(completionRequestExtras('claude-opus-5-5')).toEqual({
      max_tokens: 1024,
      output_config: { effort: 'low' }
    })
    expect(completionRequestExtras('claude-fable-5-2').output_config).toEqual({ effort: 'low' })
    expect(completionRequestExtras('claude-haiku-4-5')).toEqual({ max_tokens: 64 })
  })

  it('reads a refusal out of the event stream', () => {
    const line = (o: unknown): string => `data: ${JSON.stringify(o)}`
    expect(
      anthropicStopReason([line({ type: 'message_delta', delta: { stop_reason: 'refusal' } })])
    ).toBe('refusal')
    expect(anthropicStopReason([line({ type: 'content_block_delta', delta: {} })])).toBeNull()
  })
})

describe('live model lists', () => {
  const curated = [
    { id: 'a', label: 'Model A' },
    { id: 'b', label: 'Model B' }
  ]

  it('keeps our order and names, drops what the account lacks, adds the rest', () => {
    const live = [
      { id: 'c', label: 'c' },
      { id: 'b', label: 'b raw' }
    ]
    expect(mergeModelLists(curated, live)).toEqual([
      { id: 'b', label: 'Model B' },
      { id: 'c', label: 'c' }
    ])
    expect(mergeModelLists(curated, [])).toBe(curated)
  })

  it('falls back from a retired saved model to the default', () => {
    expect(pickModel('b', curated, 'a')).toBe('b')
    expect(pickModel('gone', curated, 'a')).toBe('a')
    expect(pickModel('gone', curated, 'also-gone')).toBe('a')
    expect(pickModel(undefined, [], 'a')).toBe('a')
  })

  it('uses the hand-picked list without a key or when the provider fails', async () => {
    const base = { info: { ...ANTHROPIC_INFO }, streamChat: vi.fn(), complete: vi.fn() }
    const failing: Provider = { ...base, listModels: vi.fn().mockRejectedValue(new Error('x')) }
    expect(await modelsFor(failing, null)).toBe(ANTHROPIC_INFO.models)
    expect(await modelsFor(failing, 'key')).toBe(ANTHROPIC_INFO.models)
    const ok: Provider = {
      ...base,
      listModels: vi.fn().mockResolvedValue([
        { id: 'claude-sonnet-6', label: 'Claude Sonnet 6' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }
      ])
    }
    expect((await modelsFor(ok, 'key')).map((m) => m.id)).toEqual([
      'claude-sonnet-5-5',
      'claude-sonnet-6'
    ])
  })

  it('reads Anthropic, OpenAI and Gemini model lists', () => {
    expect(
      anthropicModelsFrom({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }] })
    ).toEqual([{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }])

    const openai = openAiModelsFrom(
      {
        data: [
          { id: 'gpt-6-luna', created: 2 },
          { id: 'gpt-6.2-sol', created: 3 },
          { id: 'gpt-6.2-sol-2026-11-01', created: 3 },
          { id: 'text-embedding-3-large', created: 1 },
          { id: 'gpt-realtime', created: 4 }
        ]
      },
      isOpenAiChatModel
    )
    expect(openai).toEqual([
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna' }
    ])

    expect(
      geminiModelsFrom({
        models: [
          {
            name: 'models/gemini-4-neon',
            displayName: 'Gemini 4 Neon',
            supportedGenerationMethods: ['generateContent']
          },
          { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] }
        ]
      })
    ).toEqual([{ id: 'gemini-4-neon', label: 'Gemini 4 Neon' }])
  })

  it('names and sorts models sensibly', () => {
    expect(prettyModelLabel('grok-4.7')).toBe('Grok 4.7')
    expect(isGrokChatModel('grok-imagine-image')).toBe(false)
    expect(isOpenAiReasoningModel('gpt-6.2-sol')).toBe(true)
    expect(isOpenAiReasoningModel('gpt-4o')).toBe(false)
    expect(isOpenAiReasoningModel('o3')).toBe(true)
  })
})
