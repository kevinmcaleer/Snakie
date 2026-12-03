import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  contributeCopy,
  inviteVerb,
  partsThatNeedYou,
  suggestionUrl,
  PARTS_CATALOGUE_REPO
} from '../src/renderer/src/components/part-contribute'
import { ContributeSheet, HelpFinish } from '../src/renderer/src/components/PartContribute'
import { PartCatalog } from '../src/renderer/src/components/PartCatalog'
import { PartDetailsView } from '../src/renderer/src/components/PartDetailsView'
import { partCompleteness } from '../src/shared/part-completeness'
import type { PartDefinition } from '../src/shared/part'
import type { PartLibraryWithParts } from '../src/preload/index.d'

/**
 * Inviting people to finish a part (#1436, mockups 3A–3C): what is asked for,
 * where a suggestion goes, which parts make the "Parts that need you" shelf, and
 * that the part page and catalogue offer them. Static HTML: structure only.
 */
const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(node)

const SPARSE = {
  id: 'mystery',
  name: 'Mystery board',
  family: 'Sensor',
  description: 'A small sensor.',
  imageData: 'data:image/png;base64,AAAA',
  headers: [{ id: 'h', pins: [{ id: 'p1', name: 'VCC' }, { id: 'p2', name: 'GND' }] }]
} as unknown as PartDefinition

describe('part-contribute', () => {
  it('has words and a reason for every completeness item', () => {
    for (const item of partCompleteness(SPARSE).items) {
      const copy = contributeCopy(item.id)
      expect(copy.why.length).toBeGreaterThan(10)
      expect(copy.suggestLabel.length).toBeGreaterThan(3)
      expect(['file', 'text']).toContain(copy.kind)
    }
    expect(contributeCopy('model-3d').kind).toBe('file')
    expect(inviteVerb('model-3d')).toBe('Add')
    expect(inviteVerb('help')).toBe('Write')
  })

  it('builds a prefilled suggestion on the parts catalogue', () => {
    const item = partCompleteness(SPARSE).missing[0]
    const url = new URL(suggestionUrl(SPARSE, item, 'x'.repeat(3000)))
    expect(url.href.startsWith(`https://github.com/${PARTS_CATALOGUE_REPO}/issues/new`)).toBe(true)
    expect(url.searchParams.get('title')).toContain('Mystery board')
    const body = url.searchParams.get('body') ?? ''
    expect(body).toContain('mystery')
    // A long note is clipped so the link stays openable.
    expect(body.length).toBeLessThan(2500)
  })

  it('picks shared parts with useful gaps, never your own or complete ones', () => {
    const items = [
      { part: SPARSE, own: false },
      { part: { ...SPARSE, id: 'mine', name: 'Mine' } as PartDefinition, own: true }
    ]
    const out = partsThatNeedYou(items, (i) => i.own)
    expect(out.map((o) => o.item.part.id)).toEqual(['mystery'])
    expect(out[0].missing.some((m) => m.id === 'model-3d')).toBe(true)
  })
})

describe('HelpFinish + ContributeSheet', () => {
  it('lists what is missing, each with its own button', () => {
    const score = partCompleteness(SPARSE)
    const out = html(<HelpFinish score={score} onInvite={() => {}} />)
    expect(out).toContain('Help finish this part')
    expect(out).toContain(`${score.done} of ${score.total} details added`)
    expect((out.match(/pcon__row-btn/g) ?? []).length).toBe(score.missing.length)
    expect(out).not.toMatch(/disabled/)
  })

  it('says nothing once the part is complete', () => {
    const score = { ...partCompleteness(SPARSE), missing: [] }
    expect(html(<HelpFinish score={score} onInvite={() => {}} />)).toBe('')
  })

  it('offers BetterCAD only for a 3-D model', () => {
    const missing = partCompleteness(SPARSE).missing
    const model = missing.find((m) => m.id === 'model-3d')!
    const other = missing.find((m) => m.id !== 'model-3d')!
    const sheet = (item: typeof model): string =>
      html(<ContributeSheet part={SPARSE} item={item} onClose={() => {}} onEditCopy={() => {}} />)
    expect(sheet(model)).toContain('Model it in BetterCAD')
    expect(sheet(model)).toContain('I have a file')
    expect(sheet(other)).not.toContain('BetterCAD')
    expect(sheet(model)).toContain('Not now')
  })
})

describe('invitations in place', () => {
  it('the part page shows the ring and the 3-D gap when invitations are on', () => {
    const view = (onInvite?: () => void): string =>
      html(
        <PartDetailsView
          libraryId="community"
          part={SPARSE}
          selected={false}
          onToggleSelected={() => {}}
          onClose={() => {}}
          onInvite={onInvite}
        />
      )
    expect(view(() => {})).toContain('Help finish this part')
    expect(view(() => {})).toContain('+ 3-D')
    expect(view()).not.toContain('Help finish this part')
  })

  it('the catalogue has a Needs help filter and a Parts that need you shelf', () => {
    const libs = [
      { id: 'shared', name: 'Shared', source: 'registry', parts: [SPARSE] },
      { id: 'my-parts', name: 'Mine', parts: [{ ...SPARSE, id: 'mine', name: 'Mine' }] }
    ] as unknown as PartLibraryWithParts[]
    const out = html(<PartCatalog libraries={libs} onClose={() => {}} onAddMany={() => {}} />)
    expect(out).toMatch(/pcat__tier pcat__tier--help[^"]*"[^>]*aria-pressed="false"[^>]*>Needs help/)
    expect(out).toContain('Parts that need you')
    expect(out).toContain('aria-label="More about Mystery board"')
    // Your own parts aren't asked about.
    expect(out).not.toContain('aria-label="More about Mine"')
  })
})
