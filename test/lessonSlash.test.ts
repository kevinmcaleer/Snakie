import { describe, expect, it } from 'vitest'
import { flowBlocks, insertAtSplit, matchSlash, slashQuery, splitAtMark } from '../src/renderer/src/lib/lesson-slash'
import { blocksToMarkdown, markdownToBlocks } from '../src/shared/course-doc'

describe('lesson / menu', () => {
  it('reads a / line', () => {
    expect(slashQuery('/')).toBe('')
    expect(slashQuery('/qu')).toBe('qu')
    expect(slashQuery('/new step')).toBe('new step')
    expect(slashQuery('a/b')).toBeNull()
    expect(slashQuery('text')).toBeNull()
    expect(slashQuery('/' + 'x'.repeat(30))).toBeNull()
  })

  it('finds the block for each command', () => {
    expect(matchSlash('code')[0].kind).toBe('code')
    expect(matchSlash('quiz')[0].kind).toBe('quiz')
    expect(matchSlash('note')[0].kind).toBe('teacher')
    expect(matchSlash('challenge')[0].kind).toBe('challenge')
    expect(matchSlash('step')[0].kind).toBe('step')
    expect(matchSlash('qu').map((i) => i.kind)).toEqual(['quiz'])
    expect(matchSlash('').length).toBeGreaterThan(5)
    expect(matchSlash('zzz')).toEqual([])
  })

  it('leaves a place to type after every card, without changing the file', () => {
    const md = '## One\n\nHello\n\n```python\nprint(1)\n```\n\n```quiz\n? Q\n* A\n- B\n```\n'
    const flowed = flowBlocks(markdownToBlocks(md))
    expect(flowed.map((b) => b.kind)).toEqual(['step', 'text', 'code', 'text', 'quiz', 'text'])
    expect(blocksToMarkdown(flowed)).toBe(blocksToMarkdown(markdownToBlocks(md)))
    expect(flowBlocks([]).map((b) => b.kind)).toEqual(['text'])
  })

  it('drops an empty line left beside other text', () => {
    const out = flowBlocks([{ kind: 'text', text: 'a' }, { kind: 'text', text: '' }, { kind: 'code', lang: 'python', text: '' }])
    expect(out.map((b) => b.kind)).toEqual(['text', 'code', 'text'])
  })

  it('cuts the text where the / line was and puts the card there', () => {
    const md = 'Before\n\nMARK\n\nAfter'
    const [before, after] = splitAtMark(md, 'MARK')
    expect([before, after]).toEqual(['Before', 'After'])
    const res = insertAtSplit([{ kind: 'step', title: 'S' }, { kind: 'text', text: md }], 1, before, after, { kind: 'code', lang: 'python', text: '' })
    expect(res.blocks.map((b) => b.kind)).toEqual(['step', 'text', 'code', 'text'])
    expect(res.at).toBe(2)
    expect((res.blocks[3] as { text: string }).text).toBe('After')
  })

  it('puts a card at the top of a text block when nothing comes before', () => {
    const res = insertAtSplit([{ kind: 'text', text: '' }], 0, '', '', { kind: 'step', title: 'New step' })
    expect(res.blocks.map((b) => b.kind)).toEqual(['step', 'text'])
    expect(res.at).toBe(0)
  })
})
