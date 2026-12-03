import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PartCatalog } from '../src/renderer/src/components/PartCatalog'
import { partHasRear, partHasRearImage } from '../src/shared/part'
import type { PartLibraryWithParts } from '../src/preload/index.d'

/** The full-screen parts catalog (#613) rendered to static HTML — structure only
 *  (SSR runs no effects/interaction). */
const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(node)

const LIBS: PartLibraryWithParts[] = [
  {
    id: 'snakie-standard',
    name: 'Standard',
    parts: [
      { id: 'led', name: 'LED', family: 'Output', partNumber: 'LED-5MM', description: 'A basic 5mm LED.', headers: [] },
      { id: 'bme280', name: 'BME280', family: 'Sensor', partNumber: 'BME280', description: 'Temp/pressure/humidity.', headers: [] }
    ]
  },
  {
    id: 'my-parts',
    name: 'My Parts',
    parts: [{ id: 'sg90', name: 'SG90 Servo', family: 'Motor', description: '9g micro servo.', headers: [] }]
  }
] as unknown as PartLibraryWithParts[]

describe('PartCatalog (#613)', () => {
  it('renders a shelf per category with a card per part', () => {
    const out = html(<PartCatalog libraries={LIBS} onClose={() => {}} onAddMany={() => {}} />)
    // Category shelves (uppercased via CSS; the text is the raw category).
    expect(out).toContain('Output')
    expect(out).toContain('Sensor')
    expect(out).toContain('Motor')
    // A card per part with name + SKU + description.
    expect(out).toContain('LED')
    // The SKU is deliberately NOT on the card any more — it earned no room in a
    // browsing grid. It belongs on the details view, where there's space to say
    // what it is.
    expect(out).not.toContain('LED-5MM')
    expect(out).toContain('A basic 5mm LED.')
    expect(out).toContain('SG90 Servo')
    expect(out).toContain('9g micro servo.')
  })

  it('starts with nothing picked and an Add-to-project button that stays live', () => {
    const out = html(<PartCatalog libraries={LIBS} onClose={() => {}} onAddMany={() => {}} />)
    expect(out).toContain('Nothing picked yet')
    expect(out).toContain('Add to project')
    // Never greyed out: with nothing picked it explains how to pick instead.
    expect(out).not.toMatch(/pcat__add[^>]*disabled/)
    expect(out).toMatch(/pcat__add is-empty/)
    // No picks tray until something is picked.
    expect(out).not.toContain('pcat__tray')
  })

  it('makes the whole card open a preview, with a separate tick to pick it', () => {
    const out = html(<PartCatalog libraries={LIBS} onClose={() => {}} onAddMany={() => {}} />)
    expect(out).toContain('pcat__card')
    expect(out).toContain('aria-label="Preview LED"')
    expect(out).toMatch(/<button[^>]*class="pcat__check"[^>]*aria-pressed="false"[^>]*aria-label="Pick LED"/)
    // No peek until a card is rested on or tapped.
    expect(out).not.toContain('ppk')
  })
})

describe('hover flip (#636)', () => {
  const withRear: PartLibraryWithParts[] = [
    {
      id: 'snakie-standard',
      name: 'Standard',
      parts: [
        {
          id: 'two-sided',
          name: 'Two Sided',
          headers: [],
          imageData: 'data:image/png;base64,FRONT',
          rear: { imageData: 'data:image/png;base64,BACK' }
        },
        {
          id: 'front-only',
          name: 'Front Only',
          headers: [],
          imageData: 'data:image/png;base64,FRONT'
        }
      ] as unknown as PartLibraryWithParts['parts']
    }
  ]

  it('shows the FRONT face at rest', () => {
    const out = html(<PartCatalog libraries={withRear} onClose={() => {}} onAddMany={() => {}} />)
    expect(out).toContain('base64,FRONT')
    expect(out, 'the back is only revealed on hover').not.toContain('base64,BACK')
  })

  it('no longer labels the face — the flip itself is the feedback', () => {
    // The FRONT/BACK badge was removed: it sat on every card with a rear photo,
    // shouting a fact the picture already shows the moment you hover. What it
    // guarded — that only a part with a rear PHOTO gets the flip at all — is
    // still covered by `partHasRearImage` below and by the hover wiring above.
    const out = html(<PartCatalog libraries={withRear} onClose={() => {}} onAddMany={() => {}} />)
    expect(out).not.toContain('pcat__card-face')
    expect(out).not.toMatch(/>FRONT</)
  })
})

describe('partHasRearImage', () => {
  it('is true only when there is a picture of the back', () => {
    // A rear FACE is not a rear PHOTO: flipping to a blank back reads as a
    // broken image, so the catalogue gates on the picture.
    expect(partHasRearImage({ rear: { imageData: 'x' } } as never)).toBe(true)
    expect(partHasRearImage({ rear: { image: 'rear.png' } } as never)).toBe(true)
    expect(partHasRearImage({ rear: {} } as never)).toBe(false)
    expect(partHasRearImage({} as never)).toBe(false)
  })

  it('differs from partHasRear, which counts rear PINS', () => {
    const pinsOnly = { headers: [{ pins: [{ side: 'rear' }] }] } as never
    expect(partHasRear(pinsOnly)).toBe(true)
    expect(partHasRearImage(pinsOnly)).toBe(false)
  })
})
