import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PART_TIERS, TIER_COPY, libraryTier } from '../src/shared/part-tier'
import { PartCatalog } from '../src/renderer/src/components/PartCatalog'
import { CompletenessDots, PartTierChip } from '../src/renderer/src/components/PartTierChip'
import type { PartLibraryWithParts } from '../src/preload/index.d'

const LIBS = [
  {
    id: 'snakie-standard',
    name: 'Standard',
    parts: [{ id: 'led', name: 'LED', family: 'Output', headers: [{ pins: [{ name: 'A' }] }] }]
  },
  {
    id: 'my-parts',
    name: 'My Parts',
    parts: [{ id: 'buzz', name: 'My buzzer', family: 'Output', headers: [{ pins: [{ name: 'SIG' }] }] }]
  }
] as unknown as PartLibraryWithParts[]

describe('part tiers (#1440)', () => {
  it('decides the tier from where the library came from', () => {
    expect(libraryTier({ id: 'snakie-standard' })).toBe('verified')
    expect(libraryTier({ id: 'someone-lib', source: 'registry' })).toBe('community')
    expect(libraryTier({ id: 'my-parts' })).toBe('local')
    expect(libraryTier({ id: 'my-parts', source: 'local' })).toBe('local')
    expect(libraryTier(null)).toBe('local')
  })

  it('cannot be raised by a field inside the library or part', () => {
    // A library claiming to be verified is still judged by where it is.
    expect(libraryTier({ id: 'evil', verified: true } as never)).toBe('local')
  })

  it('explains every tier in a plain sentence', () => {
    for (const t of PART_TIERS) {
      expect(TIER_COPY[t].label).toBeTruthy()
      expect(TIER_COPY[t].explain).toMatch(/\.$/)
    }
  })

  it('renders a chip and dots', () => {
    const chip = renderToStaticMarkup(<PartTierChip tier="community" />)
    expect(chip).toContain('ptier--community')
    expect(chip).toContain('Community')
    const dots = renderToStaticMarkup(<CompletenessDots done={2} total={5} />)
    expect(dots.match(/<i/g)).toHaveLength(5)
    expect(dots.match(/is-on/g)).toHaveLength(2)
    expect(dots).toContain('2 of 5 details added')
  })

  it('labels catalogue cards, offers every tier filter, and keeps verified parts quiet', () => {
    const out = renderToStaticMarkup(<PartCatalog libraries={LIBS} onClose={() => {}} onAddMany={() => {}} />)
    for (const f of ['All', 'Verified', 'Community', 'Mine']) expect(out).toContain(`>${f}</button>`)
    expect(out).toContain('ptier--verified')
    expect(out).toContain('ptier--local')
    // The user's own part shows its score and the next thing to add …
    expect(out).toContain('pcat__card-next')
    expect(out).toMatch(/1 of \d: add a photo of the front/)
    // … but only once: the verified LED carries no dots.
    expect(out.match(/class="pdots"/g)).toHaveLength(1)
  })
})
