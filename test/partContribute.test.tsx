import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  contributeCopy,
  inviteVerb,
  partsThatNeedYou,
  suggestionUrl,
  PARTS_CATALOGUE_REPO,
  rawLink,
  sizeNote
} from '../src/renderer/src/components/part-contribute'
import { HelpFinish } from '../src/renderer/src/components/PartContribute'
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
const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string =>
  renderToStaticMarkup(node)

const SPARSE = {
  id: 'mystery',
  name: 'Mystery board',
  family: 'Sensor',
  description: 'A small sensor.',
  imageData: 'data:image/png;base64,AAAA',
  headers: [
    {
      id: 'h',
      pins: [
        { id: 'p1', name: 'VCC' },
        { id: 'p2', name: 'GND' }
      ]
    }
  ]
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

  it('says in the suggestion which file to drop on it', () => {
    const item = partCompleteness(SPARSE).missing[0]
    const body =
      new URL(suggestionUrl(SPARSE, item, '', 'feather.stl')).searchParams.get('body') ?? ''
    expect(body).toContain('feather.stl')
    expect(body).toContain('Drag it onto this box')
  })

  it('previews a GitHub page link through its raw file', () => {
    expect(
      rawLink('https://github.com/adafruit/Adafruit_CAD_Parts/blob/main/5400 Feather/feather.stl')
    ).toBe(
      'https://raw.githubusercontent.com/adafruit/Adafruit_CAD_Parts/main/5400 Feather/feather.stl'
    )
    expect(rawLink(' https://www.printables.com/model/1 ')).toBe(
      'https://www.printables.com/model/1'
    )
    expect(sizeNote('23', '51')).toBe('23 × 51 mm')
    expect(sizeNote('', '')).toBe('')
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

describe('HelpFinish', () => {
  const finish = (
    open: Parameters<typeof HelpFinish>[0]['open'] = null,
    onEditCopy?: () => void
  ): string =>
    html(
      <HelpFinish
        part={SPARSE}
        score={partCompleteness(SPARSE)}
        open={open}
        onOpen={() => {}}
        onEditCopy={onEditCopy}
      />
    )

  it('lists what is missing, each with its own button', () => {
    const score = partCompleteness(SPARSE)
    const out = finish()
    expect(out).toContain('Help finish this part')
    expect(out).toContain(`${score.done} of ${score.total} details added`)
    expect((out.match(/pcon__row-btn/g) ?? []).length).toBe(score.missing.length)
    expect(out).not.toMatch(/disabled/)
    // Closed rows carry no form.
    expect(out).not.toContain('pcon__form')
  })

  it('says nothing once the part is complete', () => {
    const score = { ...partCompleteness(SPARSE), missing: [] }
    expect(html(<HelpFinish part={SPARSE} score={score} open={null} onOpen={() => {}} />)).toBe('')
  })

  it('opens a 3-D model as a file picker or a link, with one Send, in place', () => {
    const out = finish('model-3d')
    expect(out).toContain('Choose a model file')
    expect(out).toMatch(/accept="\.stl,\.glb/)
    expect(out).toContain('or paste a link')
    expect(out).toContain('Draw one in BetterCAD')
    expect(out).toMatch(/class="pcon__go"[^>]*>Send</)
    // No part editor detour unless the caller offers one (the desktop does).
    expect(out).not.toContain('part editor')
    expect(finish('model-3d', () => {})).toContain('Or finish it in the part editor')
  })

  it('offers to generate a basic board for a board, but not for a battery', () => {
    expect(finish('model-3d')).toMatch(/>Generate</)
    expect(finish('photo-back')).not.toMatch(/>Generate</)
    const battery = { ...SPARSE, name: 'AA battery', family: 'Power', tags: ['battery'] }
    const out = html(
      <HelpFinish part={battery} score={partCompleteness(battery)} open="model-3d" onOpen={() => {}} />
    )
    expect(out).toContain('Choose a model file')
    expect(out).not.toMatch(/>Generate</)
  })

  it('asks for photos, sizes and words in the shape they come in', () => {
    expect(finish('photo-back')).toContain('Choose or take a photo')
    expect(finish('photo-back')).toMatch(/accept="image\/\*"/)
    expect(finish('photo-back')).not.toContain('BetterCAD')
    const help = finish('help')
    expect(help).toContain('<textarea')
    expect(help).not.toContain('type="file"')
  })
})

describe('invitations in place', () => {
  it('the part page shows the ring and the 3-D gap when invitations are on', () => {
    const view = (invites?: boolean): string =>
      html(
        <PartDetailsView
          libraryId="community"
          part={SPARSE}
          selected={false}
          onToggleSelected={() => {}}
          onClose={() => {}}
          invites={invites}
        />
      )
    expect(view(true)).toContain('Help finish this part')
    expect(view(true)).toContain('+ 3-D')
    expect(view()).not.toContain('Help finish this part')
  })

  it('the catalogue has a Needs help filter and a Parts that need you shelf', () => {
    const libs = [
      { id: 'shared', name: 'Shared', source: 'registry', parts: [SPARSE] },
      { id: 'my-parts', name: 'Mine', parts: [{ ...SPARSE, id: 'mine', name: 'Mine' }] }
    ] as unknown as PartLibraryWithParts[]
    const out = html(<PartCatalog libraries={libs} onClose={() => {}} onAddMany={() => {}} />)
    expect(out).toMatch(
      /pcat__tier pcat__tier--help[^"]*"[^>]*aria-pressed="false"[^>]*>Needs help/
    )
    expect(out).toContain('Parts that need you')
    expect(out).toContain('aria-label="More about Mystery board"')
    // Your own parts aren't asked about.
    expect(out).not.toContain('aria-label="More about Mine"')
  })
})
