/**
 * Pictures on a chat turn, in each provider's own shape.
 *
 * A turn may carry images (the part editor sends the board photo so the model
 * can draft the part). Every provider takes them differently, so the mapping
 * lives here, pure and tested, and the providers stay thin.
 */
import type { LlmImage, LlmMessage } from '../types'

/** Split a `data:image/png;base64,...` URL. Null when it is not one. (pure) */
export function imageFromDataUrl(url: string): LlmImage | null {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(url.trim())
  return m ? { mediaType: m[1].toLowerCase(), data: m[2].replace(/\s+/g, '') } : null
}

const pictures = (m: LlmMessage): LlmImage[] => (m.role === 'user' ? (m.images ?? []) : [])

/** Anthropic: a plain string, or image blocks followed by the text. (pure) */
export function anthropicContent(m: LlmMessage): string | Array<Record<string, unknown>> {
  const imgs = pictures(m)
  if (imgs.length === 0) return m.content
  return [
    ...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } })),
    { type: 'text', text: m.content }
  ]
}

/** OpenAI-style chat: a plain string, or text and `image_url` parts. (pure) */
export function openAiContent(m: LlmMessage): string | Array<Record<string, unknown>> {
  const imgs = pictures(m)
  if (imgs.length === 0) return m.content
  return [
    { type: 'text', text: m.content },
    ...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mediaType};base64,${i.data}` } }))
  ]
}

/** Gemini: `inlineData` parts, then the text. (pure) */
export function geminiParts(m: LlmMessage): Array<Record<string, unknown>> {
  return [
    ...pictures(m).map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.data } })),
    { text: m.content }
  ]
}
