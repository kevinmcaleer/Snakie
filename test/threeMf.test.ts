import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { readThreeMf, threeMfFileNames } from '../src/renderer/src/components/threemf'
import { findBodies } from '../src/renderer/src/components/stl-bodies'

/** A tetrahedron with one corner at `at`, as 3MF mesh XML. */
function tetra(at: [number, number, number], size = 10): string {
  const [x, y, z] = at
  return (
    `<mesh><vertices>` +
    `<vertex x="${x}" y="${y}" z="${z}"/><vertex x="${x + size}" y="${y}" z="${z}"/>` +
    `<vertex y="${y + size}" x="${x}" z="${z}"/><vertex x="${x}" y="${y}" z="${z + size}"/>` +
    `</vertices><triangles>` +
    `<triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/>` +
    `<triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/>` +
    `</triangles></mesh>`
  )
}

const RELS =
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`

function threeMf(model: string, extra: Record<string, string> = {}): Uint8Array {
  const files: Record<string, Uint8Array> = {
    '_rels/.rels': strToU8(RELS),
    '3D/3dmodel.model': strToU8(model)
  }
  for (const [name, text] of Object.entries(extra)) files[name] = strToU8(text)
  return zipSync(files)
}

function box(part: { positions: Float32Array }): { min: number[]; max: number[] } {
  const b = findBodies(part.positions)
  return { min: b[0].min.map((v) => +v.toFixed(3)), max: b[0].max.map((v) => +v.toFixed(3)) }
}

describe('readThreeMf', () => {
  it('reads each item on the plate as a named part, placed by its transform', () => {
    const parts = readThreeMf(
      threeMf(
        `<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>` +
          `<object id="1" type="model" name="Left &amp; right foot">${tetra([0, 0, 0])}</object>` +
          `<object id="2" type="model" name="body">${tetra([0, 0, 0], 20)}</object>` +
          `</resources><build>` +
          `<item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 50 0"/><item objectid="2"/>` +
          `</build></model>`
      )
    )
    expect(parts.map((p) => p.name)).toEqual(['Left & right foot', 'body'])
    expect(parts[0].positions).toHaveLength(4 * 9)
    expect(box(parts[0])).toEqual({ min: [100, 50, 0], max: [110, 60, 10] })
    expect(box(parts[1])).toEqual({ min: [0, 0, 0], max: [20, 20, 20] })
  })

  it('brings other units to millimetres, the move included', () => {
    const parts = readThreeMf(
      threeMf(
        `<model unit="inch"><resources><object id="7">${tetra([0, 0, 0], 1)}</object></resources>` +
          `<build><item objectid="7" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></build></model>`
      )
    )
    expect(box(parts[0])).toEqual({ min: [50.8, 0, 0], max: [76.2, 25.4, 25.4] })
  })

  it('gives the pieces of a single assembly as separate parts', () => {
    const parts = readThreeMf(
      threeMf(
        `<model><resources>` +
          `<object id="1" name="arm">${tetra([0, 0, 0])}</object>` +
          `<object id="2" name="leg">${tetra([0, 0, 0])}</object>` +
          `<object id="3" name="robot"><components>` +
          `<component objectid="1"/><component objectid="2" transform="1 0 0 0 1 0 0 0 1 0 30 0"/>` +
          `</components></object></resources>` +
          `<build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 5 0 0"/></build></model>`
      )
    )
    expect(parts.map((p) => p.name)).toEqual(['arm', 'leg'])
    expect(box(parts[1])).toEqual({ min: [5, 30, 0], max: [15, 40, 10] })
  })

  it('follows a part kept in its own model file, and names from slicer settings', () => {
    const parts = readThreeMf(
      threeMf(
        `<model xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources>` +
          `<object id="2"><components><component p:path="/3D/Objects/object_1.model" objectid="1"/></components></object>` +
          `<object id="4"><components><component p:path="/3D/Objects/object_2.model" objectid="1"/></components></object>` +
          `</resources><build><item objectid="2"/><item objectid="4" transform="1 0 0 0 1 0 0 0 1 40 0 0"/></build></model>`,
        {
          '3D/Objects/object_1.model': `<model><resources><object id="1">${tetra([0, 0, 0])}</object></resources></model>`,
          '3D/Objects/object_2.model': `<model><resources><object id="1">${tetra([0, 0, 0], 5)}</object></resources></model>`,
          'Metadata/model_settings.config':
            `<config><object id="2"><metadata key="name" value="head.stl"/><part id="1"><metadata key="name" value="x"/></part></object>` +
            `<object id="4"><metadata key="name" value="beak"/></object></config>`
        }
      )
    )
    expect(parts.map((p) => p.name)).toEqual(['head.stl', 'beak'])
    expect(box(parts[1])).toEqual({ min: [40, 0, 0], max: [45, 5, 5] })
  })

  it('is empty for something that is not a 3MF', () => {
    expect(readThreeMf(new Uint8Array([1, 2, 3, 4]))).toEqual([])
    expect(readThreeMf(zipSync({ 'readme.txt': strToU8('hello') }))).toEqual([])
  })
})

describe('threeMfFileNames', () => {
  it('names files for their parts, safely and without clashes', () => {
    expect(
      threeMfFileNames('pico-duck.3mf', [{ name: 'Left foot' }, { name: 'head.stl' }, { name: '' }, { name: 'Left foot' }], new Set(['head.stl']))
    ).toEqual(['Left-foot.stl', 'head-2.stl', 'pico-duck-3.stl', 'Left-foot-2.stl'])
  })
  it('keeps the file name for a single unnamed part', () => {
    expect(threeMfFileNames('Bracket.3MF', [{ name: '' }], new Set())).toEqual(['Bracket.stl'])
  })
})
