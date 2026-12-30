import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { holeDiameterMm, holeOfDiameter, type PartDefinition } from '../src/shared/part'
import {
  basicBoardFile,
  basicModelKind,
  coerceBasicModel,
  hasBasicBoard,
  isBasicBoardFile,
  ownMesh,
  SAVED_BASIC_BOARD,
  wantsBasicBoard
} from '../src/shared/basic-model'
import { partFromYaml } from '../src/shared/part-yaml'
import { boardDae, boardLayers, boardStl, type BoardLayer } from '../src/renderer/src/components/board-model'
import { detectSnapCentres } from '../src/renderer/src/components/robot-holes'
import { attachPartBody } from '../src/renderer/src/components/robot-part-mesh'
import { linkMeshRef, readInertial } from '../src/renderer/src/components/robot-assembly'

/** Adafruit's VL53L4CX breakout, from its published PCB file. */
const VL53: PartDefinition = {
  id: 'vl53l4cx',
  name: 'VL53L4CX',
  family: 'Sensor',
  dimensions: { width: 25.4, height: 17.78 },
  shape: { kind: 'rect', cornerRadiusMm: 2.54 },
  pcbColor: '#1b1b1b',
  mountingHoles: [
    [0.1, 1 / 7],
    [0.9, 1 / 7],
    [0.1, 6 / 7],
    [0.9, 6 / 7]
  ].map(([x, y]) => ({ x, y, ...holeOfDiameter(2.5) })),
  headers: [
    {
      edge: 'bottom',
      pins: ['VIN', 'GND', 'SCL', 'SDA', 'GPIO', 'XSHUT'].map((name, i) => ({
        name,
        type: 'io' as const,
        shape: 'header' as const,
        x: 0.25 + i * 0.1,
        y: 0.9
      }))
    }
  ],
  connectors: [
    { kind: 'qwiic', x: 0.1, y: 0.5, rotation: 90, pins: [] },
    { kind: 'qwiic', x: 0.9, y: 0.5, rotation: 270, pins: [] }
  ]
}

const layer = (ls: BoardLayer[], name: string): BoardLayer => {
  const l = ls.find((x) => x.name === name)
  if (!l) throw new Error(`no ${name} layer`)
  return l
}

function bounds(l: BoardLayer): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  l.positions.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3], v)
    max[i % 3] = Math.max(max[i % 3], v)
  })
  return { min, max }
}

/** Signed volume: right only when the surface is closed and faces outwards. */
function volume(ls: BoardLayer[]): number {
  let v = 0
  for (const { positions: p } of ls)
    for (let i = 0; i < p.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.slice(i, i + 9)
      v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
    }
  return v / 6
}

describe('the basic 3-D board', () => {
  it('is the drawn size, a standard thickness, centred with its underside on zero', () => {
    const b = bounds(layer(boardLayers(VL53), 'board'))
    ;[-12.7, -8.89, 0].forEach((v, i) => expect(b.min[i]).toBeCloseTo(v, 3))
    ;[12.7, 8.89, 1.6].forEach((v, i) => expect(b.max[i]).toBeCloseTo(v, 3))
  })

  it('is a closed solid with rounded corners and the holes cut out', () => {
    const solid = (25.4 * 17.78 - (4 - Math.PI) * 2.54 ** 2 - 4 * Math.PI * 1.25 ** 2) * 1.6
    const v = volume([layer(boardLayers(VL53), 'board')])
    expect(Math.abs(v - solid) / solid).toBeLessThan(0.005)
    // With a photo the top face moves to its own layer: together, still closed.
    const both = boardLayers(VL53, { photo: true })
    expect(volume([layer(both, 'board'), layer(both, 'photo')])).toBeCloseTo(v, 3)
  })

  it('gives Build the four mounting holes to snap to, and not the pins', () => {
    for (const name of ['board', 'photo']) {
      const l = layer(boardLayers(VL53, { photo: name === 'photo' }), name)
      const holes = detectSnapCentres(l.positions, null, {
        point: [0, 0, 1.6],
        normal: [0, 0, 1]
      }).filter((c) => c.kind === 'hole')
      expect(holes).toHaveLength(4)
      for (const h of holes) {
        expect(h.radius).toBeCloseTo(1.25, 3)
        // 2.54 mm in from each edge, as on Adafruit's board.
        expect(Math.abs(h.p[0])).toBeCloseTo(10.16, 3)
        expect(Math.abs(h.p[1])).toBeCloseTo(6.35, 3)
      }
    }
  })

  it('puts pins and sockets where the drawing has them', () => {
    const ls = boardLayers(VL53)
    const pads = bounds(layer(ls, 'pin holes'))
    expect(pads.min[0]).toBeCloseTo(-0.25 * 25.4 - 0.5, 2)
    expect(pads.max[1]).toBeCloseTo(-0.4 * 17.78 + 0.5, 1) // the bottom of the drawing is −y
    const q = bounds(layer(ls, 'qwiic'))
    expect(q.max[2]).toBeCloseTo(1.6 + 2.9, 3)
    expect(q.max[1] - q.min[1]).toBeCloseTo(6, 3) // turned to stand on end
  })

  it('lays the photo the right way up across the top', () => {
    const l = layer(boardLayers(VL53, { photo: true }), 'photo')
    for (let i = 0; i < l.positions.length / 3; i++) {
      expect(l.uvs![i * 2]).toBeCloseTo(l.positions[i * 3] / 25.4 + 0.5, 6)
      expect(l.uvs![i * 2 + 1]).toBeCloseTo(l.positions[i * 3 + 1] / 17.78 + 0.5, 6)
    }
  })

  it('shows a hole at the size it is drawn', () => {
    expect(holeDiameterMm(holeOfDiameter(3.2))).toBe(3.2)
    expect(holeDiameterMm({ diameter: 1.25 })).toBe(2.5)
  })

  it('hangs parts on the back below the board', () => {
    const ls = boardLayers({ ...VL53, connectors: [{ ...VL53.connectors![0], side: 'rear' }] })
    const q = bounds(layer(ls, 'qwiic'))
    expect(q.min[2]).toBeCloseTo(-2.9)
    expect(q.max[2]).toBeCloseTo(0)
  })

  it('copes with a drawn outline and a hole that runs off the edge', () => {
    const ls = boardLayers({
      ...VL53,
      shape: { kind: 'polygon' },
      polygon: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0.5, y: 1 },
        { x: 0, y: 0 }
      ],
      mountingHoles: [{ x: 0, y: 0, diameter: 3 }]
    })
    expect(volume([layer(ls, 'board')])).toBeCloseTo((25.4 * 17.78 * 1.6) / 2, 2)
  })

  it('writes finite numbers and stays small', () => {
    const dae = boardDae(VL53, 'data:image/jpeg;base64,AAAA')
    expect(dae).not.toMatch(/NaN|Infinity|undefined/)
    expect(dae).toContain('<unit name="millimeter" meter="0.001"/><up_axis>Z_UP</up_axis>')
    expect(dae).toContain('<init_from>data:image/jpeg;base64,AAAA</init_from>')
    expect(dae.length).toBeLessThan(150_000)
  })
})

describe('which parts get a board', () => {
  const p = (over: Partial<PartDefinition>): PartDefinition => ({
    id: 'x',
    name: 'Thing',
    headers: [],
    dimensions: { width: 20, height: 20 },
    ...over
  })
  it('guesses from what the part says it is', () => {
    expect(basicModelKind(p({}))).toBe('board')
    expect(basicModelKind(p({ family: 'Power', tags: ['battery', '18650'] }))).toBe('block')
    expect(basicModelKind(p({ family: 'Power', tags: ['battery', 'bms'] }))).toBe('board')
    expect(basicModelKind(p({ family: 'Motor', tags: ['servo'] }))).toBe('block')
    expect(basicModelKind(p({ family: 'Motor', tags: ['motor', 'driver'] }))).toBe('board')
  })
  it('the author has the last word, and a real model always wins', () => {
    expect(hasBasicBoard(p({ basicModel: { kind: 'block' } }))).toBe(false)
    expect(hasBasicBoard(p({ tags: ['battery'], basicModel: { kind: 'board' } }))).toBe(true)
    expect(hasBasicBoard(p({ mesh: 'model.stl' }))).toBe(false)
    expect(hasBasicBoard(p({ dimensions: undefined }))).toBe(false)
  })
  it('a saved generated board is still drawn from the drawing, and is not a model someone made', () => {
    const saved = p({ mesh: SAVED_BASIC_BOARD })
    expect(ownMesh(saved)).toBeUndefined()
    expect(hasBasicBoard(saved)).toBe(true)
    expect(ownMesh(p({ mesh: ' model.stl ' }))).toBe('model.stl')
  })
  it('offers to generate one for a board with no real model, even before it has a size', () => {
    expect(wantsBasicBoard(p({ dimensions: undefined }))).toBe(true)
    expect(wantsBasicBoard(p({ mesh: 'model.stl' }))).toBe(false)
    expect(wantsBasicBoard(p({ basicModel: { kind: 'block' } }))).toBe(false)
  })
  it('stores nothing for settings that match the defaults', () => {
    expect(coerceBasicModel({ thicknessMm: 1.6, photo: true })).toBeUndefined()
    expect(coerceBasicModel({ thicknessMm: 900, kind: 'cake' })).toEqual({ thicknessMm: 5 })
  })
  it('knows its own files', () => {
    expect(isBasicBoardFile(`meshes/${basicBoardFile('my-parts', 'VL53 L4')}`)).toBe(true)
    expect(isBasicBoardFile('meshes/pico.dae')).toBe(false)
  })
})

describe('Pimoroni Mighty FX', () => {
  const part = partFromYaml(
    readFileSync(join(__dirname, '../examples/parts/snakie-standard/mighty-fx/parts.yml'), 'utf8')
  )
  const board = 1.6

  it('stands the USB-C socket up at the left edge, though its shape is see-through', () => {
    const usb = bounds(layer(boardLayers(part), 'component'))
    expect(usb.min[0]).toBeCloseTo(-55.2 / 2)
    expect(usb.max[2]).toBeCloseTo(board + 3.2)
  })

  it('leaves any other see-through shape out', () => {
    const shapes = [{ kind: 'rect' as const, label: 'Outline', fill: 'transparent', x: 0, y: 0, w: 0.2, h: 0.2 }]
    expect(boardLayers({ ...part, shapes }).some((l) => l.name === 'component')).toBe(false)
  })

  it('keeps the low-profile output sockets lower than the JST SH ones', () => {
    const top = (variant: 'sur' | 'sh'): number =>
      bounds(layer(boardLayers({ ...part, connectors: [{ kind: 'jst', variant, x: 0.5, y: 0.5, pins: [] }] }), 'jst')).max[2]
    expect(top('sur')).toBeLessThan(board + 2)
    expect(top('sur')).toBeLessThan(top('sh'))
  })
})

describe('every Standard board with a known size', () => {
  const dir = join(__dirname, '../examples/parts/snakie-standard')
  const parts = readdirSync(dir)
    .filter((id) => existsSync(join(dir, id, 'parts.yml')))
    .map((id) => partFromYaml(readFileSync(join(dir, id, 'parts.yml'), 'utf8')))

  it('gets a 3-D board on the fly, unless it has a model of its own', () => {
    const boards = parts.filter((p) => p.mcu || p.family === 'Microcontroller')
    expect(boards.length).toBeGreaterThan(15)
    for (const p of boards) {
      expect(!!ownMesh(p) || hasBasicBoard(p), p.id).toBe(true)
      if (!ownMesh(p)) expect(boardDae(p), p.id).toContain('<COLLADA')
    }
  })
})

describe('saving a generated board', () => {
  it('is a valid binary STL in millimetres, flat and life size', () => {
    const stl = boardStl(VL53)
    const v = new DataView(stl.buffer)
    const n = v.getUint32(80, true)
    expect(stl.length).toBe(84 + n * 50)
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let t = 0; t < n; t++)
      for (let k = 0; k < 9; k++) {
        const x = v.getFloat32(84 + t * 50 + 12 + k * 4, true)
        lo[k % 3] = Math.min(lo[k % 3], x)
        hi[k % 3] = Math.max(hi[k % 3], x)
      }
    expect(hi[0] - lo[0]).toBeCloseTo(25.4, 1)
    expect(hi[1] - lo[1]).toBeCloseTo(17.78, 1)
    expect(lo[2]).toBeGreaterThan(-0.2)
    expect(hi[2]).toBeGreaterThan(1.6)
  })
})

describe('adding a board to Build', () => {
  afterEach(() => vi.unstubAllGlobals())

  const disk = (failMkdir = false): Map<string, string> => {
    const files = new Map<string, string>()
    vi.stubGlobal('window', {
      api: {
        fs: {
          readFile: async (f: string) => {
            if (!files.has(f)) throw new Error('missing')
            return files.get(f)
          },
          writeFile: async (f: string, t: string) => void files.set(f, t),
          mkdir: async () => {
            if (failMkdir) throw new Error('disk full')
          }
        },
        robot: { notifyUrdfChanged: () => {} }
      }
    })
    return files
  }

  it('writes the board into meshes/ and links it with no scale', async () => {
    const files = disk()
    const res = await attachPartBody('/p', 'robot.urdf', 'my-parts', { ...VL53, mass_g: 2 }, null)
    const urdf = files.get('/p/robot.urdf')!
    expect(res).toEqual({ link: 'VL53L4CX', problem: undefined })
    expect(linkMeshRef(urdf, 'VL53L4CX')).toBe('meshes/my-parts-vl53l4cx-basic-board.dae')
    expect(files.get('/p/meshes/my-parts-vl53l4cx-basic-board.dae')).toContain('<COLLADA')
    expect(urdf).not.toContain('scale=')
    expect(readInertial(urdf, 'VL53L4CX')?.com[2]).toBeCloseTo(0.0008)
  })

  it('draws a saved generated board from the drawing too, not from its plain file', async () => {
    const files = disk()
    const part = { ...VL53, mesh: SAVED_BASIC_BOARD }
    const res = await attachPartBody('/p', 'robot.urdf', 'my-parts', part, null)
    expect(res.problem).toBeUndefined()
    const urdf = files.get('/p/robot.urdf')!
    expect(linkMeshRef(urdf, 'VL53L4CX')).toBe('meshes/my-parts-vl53l4cx-basic-board.dae')
  })

  it('falls back to the block, and says so, when the file cannot be written', async () => {
    const files = disk(true)
    const res = await attachPartBody('/p', 'robot.urdf', 'my-parts', VL53, null)
    expect(files.get('/p/robot.urdf')).toContain('<box')
    expect(res.problem).toContain('disk full')
  })
})
