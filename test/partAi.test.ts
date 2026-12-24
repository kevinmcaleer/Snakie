import { describe, expect, it } from 'vitest'
import { draftSummary, MAX_DRAFT_PINS, parsePartDraft, partDraftPrompt } from '../src/shared/part-ai'
import {
  anthropicContent,
  geminiParts,
  imageFromDataUrl,
  openAiContent
} from '../src/main/llm/providers/images'

describe('the draft prompt', () => {
  it('asks for JSON, fractions of the photo, and no invented pins', () => {
    const p = partDraftPrompt()
    expect(p).toMatch(/ONE JSON object/)
    expect(p).toMatch(/fraction of the WHOLE photo/)
    expect(p).toMatch(/Do not invent/)
  })
  it('passes on the name the author typed', () => {
    expect(partDraftPrompt({ name: ' VL53L0X ' })).toContain('"VL53L0X"')
    expect(partDraftPrompt({ name: '  ' })).not.toContain('The author calls it')
  })
})

describe('reading the draft', () => {
  const good = {
    name: 'VL53L0X distance sensor',
    description: 'Measures distance with a laser.',
    manufacturer: 'Adafruit',
    widthMm: 25.4,
    heightMm: 17.78,
    pinLook: 'header',
    pins: [
      { name: 'VIN', x: 0.25, y: 0.74 },
      { name: 'GND', x: 0.35, y: 0.74 }
    ],
    sockets: [{ kind: 'qwiic', x: 0.1, y: 0.5 }]
  }
  it('reads a clean reply', () => {
    const d = parsePartDraft(JSON.stringify(good))
    expect(d?.name).toBe('VL53L0X distance sensor')
    expect(d?.pins).toHaveLength(2)
    expect(d?.sockets).toEqual([{ kind: 'qwiic', x: 0.1, y: 0.5 }])
    expect(d?.pinLook).toBe('header')
    expect(d?.heightMm).toBe(17.8)
  })
  it('reads a reply wrapped in a fence and prose', () => {
    const d = parsePartDraft('Here you go:\n```json\n' + JSON.stringify(good) + '\n```\nHope that helps {x}.')
    expect(d?.pins.map((p) => p.name)).toEqual(['VIN', 'GND'])
  })
  it('drops pins it cannot place, pins off the photo and doubles', () => {
    const d = parsePartDraft(
      JSON.stringify({
        pins: [
          { name: 'A', x: 0.2, y: 0.2 },
          { name: 'A again', x: 0.201, y: 0.2 },
          { name: 'off', x: 1.4, y: 0.2 },
          { name: 'no y', x: 0.3 },
          { name: '', x: 0.5, y: 0.5 },
          'nonsense'
        ]
      })
    )
    expect(d?.pins).toEqual([{ name: 'A', x: 0.2, y: 0.2 }])
  })
  it('drops socket kinds Snakie does not know and wild sizes', () => {
    const d = parsePartDraft(
      JSON.stringify({ name: 'X', widthMm: 9000, pinLook: 'hexagon', sockets: [{ kind: 'usb-c', x: 0.5, y: 0.5 }] })
    )
    expect(d).toEqual({ name: 'X', description: undefined, manufacturer: undefined, widthMm: undefined, heightMm: undefined, pinLook: undefined, pins: [], sockets: [] })
  })
  it('caps a runaway list', () => {
    const pins = Array.from({ length: 300 }, (_, i) => ({ name: `P${i}`, x: (i % 20) / 20, y: Math.floor(i / 20) / 20 }))
    expect(parsePartDraft(JSON.stringify({ pins }))?.pins.length).toBe(MAX_DRAFT_PINS)
  })
  it('has no draft for prose, broken JSON or an empty object', () => {
    expect(parsePartDraft('I cannot see a board in this photo.')).toBeNull()
    expect(parsePartDraft('{ "pins": [ ')).toBeNull()
    expect(parsePartDraft('{}')).toBeNull()
    expect(parsePartDraft('[1,2]')).toBeNull()
  })
  it('says what it found in one line', () => {
    expect(draftSummary(parsePartDraft(JSON.stringify(good))!)).toBe(
      'AI drafted 2 pins, 1 socket, a name and a description. Check each step against your board.'
    )
  })
})

describe('pictures on an AI request', () => {
  const img = { mediaType: 'image/jpeg', data: 'QUJD' }
  const turn = { role: 'user' as const, content: 'What is this?', images: [img] }
  it('splits a data URL', () => {
    expect(imageFromDataUrl('data:image/jpeg;base64,QUJD')).toEqual(img)
    expect(imageFromDataUrl('https://example.com/a.jpg')).toBeNull()
    expect(imageFromDataUrl('data:text/html;base64,QUJD')).toBeNull()
  })
  it('leaves a turn without pictures as plain text', () => {
    const plain = { role: 'user' as const, content: 'hi' }
    expect(anthropicContent(plain)).toBe('hi')
    expect(openAiContent(plain)).toBe('hi')
    expect(geminiParts(plain)).toEqual([{ text: 'hi' }])
  })
  it('shapes the picture for each provider', () => {
    expect(anthropicContent(turn)).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
      { type: 'text', text: 'What is this?' }
    ])
    expect(openAiContent(turn)).toEqual([
      { type: 'text', text: 'What is this?' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }
    ])
    expect(geminiParts(turn)).toEqual([{ inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } }, { text: 'What is this?' }])
  })
  it('never sends pictures on an assistant turn', () => {
    expect(anthropicContent({ role: 'assistant', content: 'ok', images: [img] })).toBe('ok')
  })
})
