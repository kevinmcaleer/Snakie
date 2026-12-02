import { describe, it, expect } from 'vitest'
import { plainText, searchHelp, type HelpDoc } from '../src/renderer/src/components/help-search'
import {
  HELP_SECTIONS,
  RELATED_LESSONS,
  contentsGroups,
  helpTreeFor,
  type HelpNode
} from '../src/renderer/src/components/help-content'
import { HELP_ARTICLES } from '../src/renderer/src/components/help-articles'
import { loadCourses } from '../src/renderer/src/lib/courses'

/** The Help pages as the panel indexes them (#1512). */
function articleDocs(nodes: HelpNode[], group = ''): HelpDoc[] {
  return nodes.flatMap((n) =>
    n.kind === 'article'
      ? [
          {
            id: n.id,
            kind: 'article' as const,
            title: n.title,
            where: group,
            body: HELP_ARTICLES[n.id] ?? '',
            rank: n.id.startsWith('refactor-') ? -20 : 0
          }
        ]
      : articleDocs(n.children ?? [], n.title)
  )
}

describe('plainText', () => {
  it('drops markdown marks, fences, links and front matter', () => {
    const md =
      '---\nguide: x\n---\n## Title\nSome **bold** and `code` with a [link](http://x).\n```python\nprint(1)\n```'
    expect(plainText(md)).toBe('Title Some bold and code with a link. print(1)')
  })
})

describe('searchHelp', () => {
  const docs = articleDocs(helpTreeFor('micropython'))

  it('finds pages by their body text, not only their title', () => {
    const hits = searchHelp('servo', docs)
    const ids = hits.map((h) => h.doc.id)
    expect(ids).toContain('inst-servo')
    expect(ids).toContain('ref-pwm')
    // The page called Servo ranks first, and explanations beat refactoring tips.
    expect(ids[0]).toBe('inst-servo')
    const firstTip = ids.findIndex((id) => id.startsWith('refactor-'))
    expect(firstTip).toBeGreaterThan(ids.indexOf('ref-pwm'))
    expect(firstTip).toBeGreaterThan(ids.indexOf('inst-poses'))
  })

  it('ranks the obvious page first for common words', () => {
    expect(searchHelp('pwm', docs)[0].doc.id).toBe('ref-pwm')
    expect(searchHelp('firmware', docs)[0].doc.id).toBe('gs-firmware')
    expect(searchHelp('i2c', docs).map((h) => h.doc.id)).toContain('ref-i2c')
  })

  it('needs every word, and returns a snippet around the match', () => {
    const hits = searchHelp('duty cycle', docs)
    expect(hits.length).toBeGreaterThan(0)
    const s = hits[0].snippet!
    expect(s.match.toLowerCase()).toBe('duty')
    expect(searchHelp('servo zzzqqq', docs)).toEqual([])
  })

  it('respects the dialect: a CircuitPython reader is not offered machine pages', () => {
    const cp = articleDocs(helpTreeFor('circuitpython'))
    const ids = searchHelp('pwm', cp).map((h) => h.doc.id)
    expect(ids).not.toContain('ref-pwm')
    expect(ids).toContain('cp-pwmio')
  })

  it('a part in this project wins a tie', () => {
    const part: HelpDoc = {
      id: 'part-x',
      kind: 'part',
      title: 'Servo',
      where: 'Part',
      body: 'A servo.'
    }
    const page: HelpDoc = { id: 'p', kind: 'article', title: 'Servo', where: 'X', body: 'A servo.' }
    expect(searchHelp('servo', [page, part])[0].doc.id).toBe('part-x')
  })

  it('an empty query finds nothing', () => {
    expect(searchHelp('   ', docs)).toEqual([])
  })
})

describe('contents groups (#1511)', () => {
  it('lifts the Reference books to top-level groups', () => {
    const ids = contentsGroups(helpTreeFor('micropython')).map((g) => g.id)
    expect(ids).not.toContain('reference')
    expect(ids).toEqual(
      expect.arrayContaining([
        'getting-started',
        'instruments',
        'ref-python',
        'ref-micropython',
        'ref-pinouts',
        'refactoring'
      ])
    )
  })

  it('group titles are sentence case', () => {
    for (const g of contentsGroups(HELP_SECTIONS)) {
      const rest = g.title.split(' ').slice(1)
      for (const w of rest) {
        // Proper nouns and acronyms keep their capitals.
        if (/^(MicroPython|CircuitPython|Python|[A-Z0-9²]+)$/.test(w)) continue
        expect(w[0], `${g.title}`).toBe(w[0].toLowerCase())
      }
    }
  })
})

describe('docs pages (#1513)', () => {
  it('every linked docs page exists in snakie-docs', async () => {
    const { existsSync } = await import('node:fs')
    const { DOCS_PAGES } = await import('../src/renderer/src/components/help-content')
    const docsRepo = new URL('../../snakie-docs/docs/', import.meta.url)
    if (!existsSync(docsRepo)) return // the docs repo isn't checked out beside this one
    for (const [article, path] of Object.entries(DOCS_PAGES)) {
      expect(
        existsSync(new URL(path.replace(/\/$/, '.md'), docsRepo)),
        `${article} → ${path}`
      ).toBe(true)
    }
  })
})

describe('related lessons (#1514)', () => {
  const courses = loadCourses()
  it('every related lesson exists, by course and title', () => {
    for (const [article, rel] of Object.entries(RELATED_LESSONS)) {
      expect((HELP_ARTICLES[article] ?? '').length, article).toBeGreaterThan(20)
      const course = courses.find((c) => c.id === rel.course)
      expect(course, `${article} → ${rel.course}`).toBeTruthy()
      expect(
        course!.lessons.map((l) => l.title),
        `${article} → ${rel.lesson}`
      ).toContain(rel.lesson)
    }
  })
})
