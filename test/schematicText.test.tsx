import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { partFromYaml } from '../src/shared/part-yaml'
import { PartSchematicView } from '../src/renderer/src/components/PartSchematicView'
import { roomyBoxWidth } from '../src/renderer/src/components/SchematicSymbols'
import { schematicSymbolLayout } from '../src/renderer/src/components/part-editor.util'

const pico = partFromYaml(readFileSync('examples/parts/snakie-standard/pico2w/parts.yml', 'utf-8'))

describe('schematic symbol text', () => {
  it('carries its own light ink, whichever stylesheets have loaded', () => {
    const texts = renderToStaticMarkup(<PartSchematicView part={pico} />).match(/<text[^>]*>/g)!
    expect(texts.length).toBeGreaterThan(20)
    for (const t of texts) expect(t).toMatch(/fill="#[a-f]/)
  })

  it('widens the box so the name clears the pin labels', () => {
    expect(roomyBoxWidth(pico)).toBeGreaterThan(schematicSymbolLayout(pico).box.w)
  })
})
