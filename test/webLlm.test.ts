import { describe, expect, it, vi } from 'vitest'
import { createWebLlmApi, explainWebAiError, webKeyName } from '../src/renderer/src/web/web-llm'
import { webConnectSrc } from '../src/renderer/src/web/web-hosts'
import type { Provider } from '../src/main/llm/providers/types'

function mem(): Storage {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k)
  } as unknown as Storage
}

const fake: Provider = {
  info: { id: 'anthropic', label: 'Anthropic Claude', models: [], defaultModel: 'm' },
  streamChat: vi.fn(async (a) => {
    a.onDelta('hi')
    return `hi ${a.apiKey}`
  }),
  complete: vi.fn(async () => 'x')
}

type Api = {
  setKey: (id: string, key: string, remember?: boolean) => Promise<void>
  getKeyStatus: (id: string) => Promise<{ hasKey: boolean; remembered?: boolean }>
  sendMessage: (r: unknown) => Promise<string>
  onStream: (cb: (e: { type: string }) => void) => () => void
}

describe('Ask AI in the browser, with your own key (#1407)', () => {
  it('keeps the key for this session unless saved on this device', async () => {
    const session = mem()
    const local = mem()
    const api = createWebLlmApi({ session, local, providers: async () => [fake] }) as Api
    await api.setKey('anthropic', ' sk-1 ')
    expect(session.getItem(webKeyName('anthropic'))).toBe('sk-1')
    expect(local.getItem(webKeyName('anthropic'))).toBeNull()
    expect(await api.getKeyStatus('anthropic')).toMatchObject({ hasKey: true, remembered: false })
    await api.setKey('anthropic', 'sk-2', true)
    expect(session.getItem(webKeyName('anthropic'))).toBeNull()
    expect(local.getItem(webKeyName('anthropic'))).toBe('sk-2')
    expect(await api.getKeyStatus('anthropic')).toMatchObject({ hasKey: true, remembered: true })
    await api.setKey('anthropic', '')
    expect(await api.getKeyStatus('anthropic')).toMatchObject({ hasKey: false })
  })

  it('streams through the provider with the stored key', async () => {
    const api = createWebLlmApi({ session: mem(), local: mem(), providers: async () => [fake] }) as Api
    await api.setKey('anthropic', 'sk-9')
    const events: string[] = []
    api.onStream((e) => events.push(e.type))
    expect(await api.sendMessage({ providerId: 'anthropic', messages: [] })).toBe('hi sk-9')
    expect(events).toEqual(['start', 'delta', 'done'])
  })

  it('says which providers work in the browser and what a failed fetch means', async () => {
    const api = createWebLlmApi({ session: mem(), local: mem(), providers: async () => [fake] }) as Api
    await expect(api.sendMessage({ providerId: 'copilot', messages: [] })).rejects.toThrow(
      /desktop app/
    )
    await expect(api.sendMessage({ providerId: 'anthropic', messages: [] })).rejects.toThrow(
      /No API key/
    )
    expect(explainWebAiError(new TypeError('Failed to fetch'), 'OpenAI').message).toMatch(
      /school or work network/
    )
  })

  it('lets the page reach the three providers', () => {
    const csp = webConnectSrc()
    for (const o of [
      'https://api.anthropic.com',
      'https://api.openai.com',
      'https://generativelanguage.googleapis.com'
    ])
      expect(csp).toContain(o)
  })
})

describe('Claude from the browser (#1407)', () => {
  it('reads the text out of the event stream', async () => {
    const { anthropicDeltas, anthropicSystem } = await import(
      '../src/renderer/src/web/web-anthropic'
    )
    expect(
      anthropicDeltas([
        'event: content_block_delta',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}',
        'data: {"type":"ping"}',
        'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"x"}}'
      ])
    ).toEqual(['Hi'])
    expect(() => anthropicDeltas(['data: {"type":"error","error":{"message":"overloaded"}}'])).toThrow(
      /overloaded/
    )
    expect(anthropicSystem({ activeFile: { name: 'main.py', content: 'x' } })).toHaveLength(2)
  })
})
