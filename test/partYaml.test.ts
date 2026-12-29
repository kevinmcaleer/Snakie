import { describe, it, expect } from 'vitest'
import {
  libraryFromYaml,
  libraryToYaml,
  partFromYaml,
  partToYaml
} from '../src/shared/part-yaml'
import { blankPart, normalisePart } from '../src/renderer/src/components/part-editor.util'
import { PART_PIN_SHAPES, groupChain, itemHidden, itemLocked, mirrorX, partHasRear } from '../src/shared/part'
import type { PartItemFlags } from '../src/shared/part'
import type { PartDefinition } from '../src/shared/part'

const RICH: PartDefinition = normalisePart({
  id: 'vl53l0x',
  name: 'VL53L0X ToF',
  description: 'Time-of-flight distance sensor',
  manufacturer: 'STMicroelectronics',
  family: 'Sensor',
  tags: ['i2c', 'distance', 'tof'],
  package: 'SMD',
  pinSpacing: 2.54,
  voltage: '2.8–5V',
  partNumber: 'VL53L0X',
  properties: { range: '2m', interface: 'I²C' },
  version: '1.2.3',
  pcbColor: '#101820',
  aspect: 1.3,
  dimensions: { width: 25, height: 11 },
  polygon: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 }
  ],
  shape: { kind: 'polygon' },
  headers: [
    {
      edge: 'bottom',
      pins: [
        { name: 'VIN', type: 'pwr', number: 1, x: 0.2, y: 0.9 },
        { name: 'GND', type: 'gnd', number: 2, x: 0.4, y: 0.9 },
        { name: 'SCL', type: 'io', gpio: 5, capabilities: ['i2c', 'digital'], number: 3, x: 0.6, y: 0.9, shape: 'header' },
        { name: 'SDA', type: 'io', gpio: 4, capabilities: ['i2c', 'digital'], number: 4, castellated: true, x: 0.8, y: 0.9, shape: 'round' }
      ]
    }
  ],
  mountingHoles: [{ x: 0.1, y: 0.5, diameter: 2 }],
  buttons: [{ label: 'XSHUT', x: 0.8, y: 0.5 }],
  shapes: [
    { kind: 'circle', x: 0.5, y: 0.5, r: 0.1, fill: '#101010', stroke: '#202020', strokeWidth: 2, label: 'U1' },
    {
      kind: 'polygon',
      x: 0.2,
      y: 0.2,
      fill: '#111111',
      stroke: '#222222',
      strokeWidth: 1,
      points: [
        { x: 0.2, y: 0.1 },
        { x: 0.3, y: 0.2 },
        { x: 0.1, y: 0.2 }
      ]
    }
  ],
  labels: [{ text: 'ToF', x: 0.5, y: 0.3, fontSize: 14 }],
  ledLabel: 'LED',
  image: 'image.png',
  imageLayer: { x: 0.1, y: 0.1, w: 0.8, h: 0.8, opacity: 0.9 },
  mesh: 'model.stl',
  meshUnits: 'mm',
  meshRotation: [90, 0, -90],
  electrical: { model: 'consumer', currentDrawA: 0.02, maxCurrentA: 0.05, supplyRange: [2.8, 5] },
  schematic: { aspect: 1, pins: [{ pin: 'SDA', side: 'left', order: 0 }] }
})

describe('partToYaml / partFromYaml round-trip', () => {
  it('round-trips a rich part unchanged through the canonical shape', () => {
    const yaml = partToYaml(RICH)
    const back = partFromYaml(yaml)
    expect(normalisePart(back)).toEqual(RICH)
  })

  it('round-trips the blank starter part', () => {
    const start = normalisePart(blankPart())
    expect(normalisePart(partFromYaml(partToYaml(start)))).toEqual(start)
  })

  it('round-trips the electrical block, and drops a bare/garbage one (#600)', () => {
    // A source (LiPo) with the full spec survives read→write→read.
    const src = normalisePart({
      id: 'lipo', name: 'LiPo', headers: [],
      electrical: { model: 'source', supplyV: 3.7, resistanceOhms: 0.09, maxCurrentA: 5, capacityMah: 1200 }
    })
    const back = normalisePart(partFromYaml(partToYaml(src)))
    expect(back.electrical).toEqual(src.electrical)
    // A bare `passive` block carries no info → dropped (not serialised as noise).
    const bare = { id: 'x', name: 'X', headers: [], electrical: { model: 'passive' as const } }
    expect(partToYaml(bare)).not.toContain('electrical')
    expect(partFromYaml(partToYaml(bare)).electrical).toBeUndefined()
    // A negative resistance is garbage → dropped, model still kept.
    const bad = partFromYaml('id: r\nname: R\nelectrical:\n  model: resistor\n  resistanceOhms: -5\n')
    expect(bad.electrical).toEqual({ model: 'resistor' })
  })

  it('never serialises the runtime imageData blob', () => {
    const withBlob = { ...RICH, imageData: 'data:image/png;base64,AAAA' }
    const yaml = partToYaml(withBlob)
    expect(yaml).not.toContain('imageData')
    expect(yaml).not.toContain('base64')
    // The relative filename IS kept.
    expect(yaml).toContain('image: image.png')
  })

  it('round-trips the linked mesh filename + declared units/scale (#406)', () => {
    // meshUnits (in RICH) round-trips as part of the rich part above; check meshScale
    // + a bare mesh here.
    const withScale = normalisePart({ id: 'm', name: 'M', headers: [], mesh: 'model.stl', meshScale: 0.01 })
    const yaml = partToYaml(withScale)
    expect(yaml).toContain('mesh: model.stl')
    expect(yaml).toContain('meshScale: 0.01')
    const back = normalisePart(partFromYaml(yaml))
    expect(back.mesh).toBe('model.stl')
    expect(back.meshScale).toBe(0.01)
    expect(back.meshUnits).toBeUndefined()
    // An unknown meshUnits value is dropped (tolerant parse).
    expect(normalisePart(partFromYaml('id: m\nname: M\nmesh: x.stl\nmeshUnits: furlongs\n')).meshUnits).toBeUndefined()
  })

  /**
   * THE ROUND-TRIP THAT MATTERS (#741).
   *
   * A part's fields pass through three rebuild-from-scratch sinks — `normalisePart`,
   * `partToYaml`, `partFromYaml` — and a field missing from ANY of them is dropped
   * with no error, no type failure and no test failure. That has happened to
   * `suggests`, to the electrical block and to `rear.imageData`, and each time a
   * person noticed rather than the build. `meshRotation` is a correction the user
   * dialled in by hand: losing it silently is the same class of bug, and the whole
   * feature is worthless without this holding.
   */
  describe('the mesh orientation (#741)', () => {
    const rotated = (r: unknown): PartDefinition =>
      normalisePart({
        id: 'rot',
        name: 'Rot',
        headers: [],
        mesh: 'model.stl',
        meshRotation: r as [number, number, number]
      })

    it('survives normalise → serialise → parse → normalise unchanged', () => {
      for (const r of [[90, 0, 0], [0, -90, 0], [0, 0, 180], [90, 0, -90], [22.5, -33.75, 175]]) {
        const before = rotated(r)
        expect(before.meshRotation, `normalisePart dropped ${r}`).toEqual(r)
        const yaml = partToYaml(before)
        expect(yaml, `partToYaml dropped ${r}`).toContain('meshRotation')
        const after = normalisePart(partFromYaml(yaml))
        expect(after.meshRotation, `the round-trip changed ${r}`).toEqual(r)
        // And the WHOLE part, not just the field — a rebuild that keeps the
        // rotation but loses its neighbour is no better.
        expect(after).toEqual(before)
      }
    })

    it('survives a SECOND round-trip — a save, a reload and a save again', () => {
      const once = normalisePart(partFromYaml(partToYaml(rotated([90, 0, -90]))))
      const twice = normalisePart(partFromYaml(partToYaml(once)))
      expect(twice).toEqual(once)
    })

    it('writes nothing at all for the identity (absent IS the identity)', () => {
      expect(rotated([0, 0, 0]).meshRotation).toBeUndefined()
      expect(partToYaml(rotated([0, 0, 0]))).not.toContain('meshRotation')
      expect(partToYaml(rotated([360, -360, 720]))).not.toContain('meshRotation')
    })

    it('normalises what a hand-edited file says', () => {
      const back = partFromYaml('id: r\nname: R\nmesh: m.stl\nmeshRotation: [270, 0, 450]\n')
      expect(back.meshRotation).toEqual([-90, 0, 90])
    })

    it('ignores a malformed rotation rather than poisoning the maths downstream', () => {
      for (const bad of ['[90, 0]', '[90, 0, 0, 0]', '90', '[90, sideways, 0]', 'true']) {
        const yml = `id: r\nname: R\nmesh: m.stl\nmeshRotation: ${bad}\n`
        expect(partFromYaml(yml).meshRotation, bad).toBeUndefined()
      }
    })

    it('a part authored before the field existed still loads (no migration)', () => {
      const old = partFromYaml('id: r\nname: R\nmesh: m.stl\nmeshUnits: mm\n')
      expect(old.mesh).toBe('m.stl')
      expect(old.meshRotation).toBeUndefined()
    })
  })

  /**
   * THE SAME ROUND-TRIP, FOR THE POSITION (#788).
   *
   * `meshOffset` joins the same three rebuild-from-scratch sinks, and the same
   * failure mode is waiting: add the field to `PartDefinition`, forget one of
   * them, and the user's careful snap is gone the next time they open the part —
   * silently, and only they will notice. This has cost the repo `suggests`, the
   * electrical block and `rear.imageData` already.
   */
  describe('the mesh position (#788)', () => {
    const moved = (o: unknown): PartDefinition =>
      normalisePart({
        id: 'off',
        name: 'Off',
        headers: [],
        mesh: 'model.stl',
        meshOffset: o as [number, number, number]
      })

    it('survives normalise → serialise → parse → normalise unchanged', () => {
      for (const o of [[1, 0, 0], [0, -24.25, 0], [-13.25, -24.25, 0], [0.125, -0.5, 17.375], [980, -1020, 4]]) {
        const before = moved(o)
        expect(before.meshOffset, `normalisePart dropped ${o}`).toEqual(o)
        const yaml = partToYaml(before)
        expect(yaml, `partToYaml dropped ${o}`).toContain('meshOffset')
        const after = normalisePart(partFromYaml(yaml))
        expect(after.meshOffset, `the round-trip changed ${o}`).toEqual(o)
        // The WHOLE part, not just the field.
        expect(after).toEqual(before)
      }
    })

    it('survives a SECOND round-trip — a save, a reload and a save again', () => {
      const once = normalisePart(partFromYaml(partToYaml(moved([-13.25, -24.25, 0]))))
      const twice = normalisePart(partFromYaml(partToYaml(once)))
      expect(twice).toEqual(once)
    })

    it('travels alongside a rotation without either disturbing the other', () => {
      // The two corrections are independent fields with one composition order
      // between them; a writer that dropped one while keeping the other would
      // leave a part half-corrected, which is worse than uncorrected.
      const both = normalisePart({
        id: 'both',
        name: 'Both',
        headers: [],
        mesh: 'model.stl',
        meshRotation: [0, 0, 90],
        meshOffset: [-13.25, -24.25, 0]
      })
      const after = normalisePart(partFromYaml(partToYaml(both)))
      expect(after.meshRotation).toEqual([0, 0, 90])
      expect(after.meshOffset).toEqual([-13.25, -24.25, 0])
      expect(after).toEqual(both)
    })

    it('writes nothing at all for zero (absent IS "don’t move it")', () => {
      expect(moved([0, 0, 0]).meshOffset).toBeUndefined()
      expect(partToYaml(moved([0, 0, 0]))).not.toContain('meshOffset')
    })

    it('ignores a malformed offset rather than poisoning the placement', () => {
      for (const bad of ['[1, 2]', '[1, 2, 3, 4]', '5', '[1, over-there, 3]', 'true']) {
        const yml = `id: o\nname: O\nmesh: m.stl\nmeshOffset: ${bad}\n`
        expect(partFromYaml(yml).meshOffset, bad).toBeUndefined()
      }
    })

    it('is NOT confused with com_xyz — both are mm vec3s on the same part', () => {
      const p = normalisePart({
        id: 'o',
        name: 'O',
        headers: [],
        mesh: 'm.stl',
        meshOffset: [1, 2, 3],
        com_xyz: [4, 5, 6]
      })
      const after = normalisePart(partFromYaml(partToYaml(p)))
      expect(after.meshOffset).toEqual([1, 2, 3])
      expect(after.com_xyz).toEqual([4, 5, 6])
    })

    it('a part authored before the field existed still loads (no migration)', () => {
      const old = partFromYaml('id: o\nname: O\nmesh: m.stl\nmeshRotation: [0, 0, 90]\n')
      expect(old.mesh).toBe('m.stl')
      expect(old.meshOffset).toBeUndefined()
    })
  })

  it('never serialises the inlined helpText; keeps the help filename', () => {
    const withHelp = { ...RICH, help: 'help.md', helpText: '# Rich\n\nUsage notes.' }
    const yaml = partToYaml(withHelp)
    expect(yaml).not.toContain('helpText')
    expect(yaml).not.toContain('Usage notes')
    // The relative filename IS kept.
    expect(yaml).toContain('help: help.md')
  })

  it('round-trips the help filename through normalise + YAML (helpText dropped)', () => {
    const part = normalisePart({
      id: 'helped',
      name: 'Helped Part',
      help: 'help.md',
      helpText: '# runtime only',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io' }] }]
    })
    // normalise strips the runtime-only helpText but keeps the filename.
    expect(part.help).toBe('help.md')
    expect(part.helpText).toBeUndefined()
    const back = partFromYaml(partToYaml(part))
    expect(back.help).toBe('help.md')
    expect(normalisePart(back)).toEqual(part)
  })

  it('tolerates a sparse hand-edited file', () => {
    const part = partFromYaml('id: thing\nheaders:\n  - edge: left\n    pins:\n      - name: A0\n        type: io\n')
    expect(part.id).toBe('thing')
    expect(part.name).toBe('thing')
    expect(part.headers[0].pins[0].name).toBe('A0')
  })

  it('coerces malformed features + schematic (tolerant parse, no crash)', () => {
    const part = partFromYaml(
      [
        'id: x',
        'headers:',
        '  - edge: left',
        '    pins: [{ name: A, type: io }]',
        'features:',
        '  - { label: MCU, kind: banana, x: 0.3, y: 0.3, w: 0.2, h: 0.2 }', // bad kind → chip
        '  - { label: NoCoords }', // missing x/y/w/h → dropped
        '  - null', // null entry → dropped
        'schematic:',
        '  pins:',
        '    - { pin: A, side: weird, order: 0 }', // bad side → left',
        '    - null', // dropped
        ''
      ].join('\n')
    )
    expect(part.features).toHaveLength(1)
    expect(part.features?.[0].kind).toBe('chip')
    expect(part.schematic?.pins).toHaveLength(1)
    expect(part.schematic?.pins[0].side).toBe('left')
  })

  it('round-trips a non-finite imageLayer rotation (dropped both sides)', () => {
    const p = normalisePart({
      id: 'x',
      name: 'X',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'pwr' }] }],
      imageLayer: { x: 0, y: 0, w: 1, h: 1, rotation: NaN }
    })
    expect(p.imageLayer?.rotation).toBeUndefined() // finite-guarded out
    expect(normalisePart(partFromYaml(partToYaml(p)))).toEqual(p)
  })

  it('drops non-io fields like gpio/capabilities on power pins', () => {
    const part = partFromYaml(
      'id: x\nheaders:\n  - edge: left\n    pins:\n      - name: VCC\n        type: pwr\n        gpio: 5\n        capabilities: [adc]\n'
    )
    const pin = part.headers[0].pins[0]
    expect(pin.gpio).toBeUndefined()
    expect(pin.capabilities).toBeUndefined()
  })

  it('round-trips grouped items + a nested groups registry (#629)', () => {
    const part = normalisePart({
      id: 'g',
      name: 'Grouped',
      headers: [
        {
          edge: 'left',
          pins: [
            { name: 'S', type: 'io', number: 1, group: 'trio' },
            { name: 'V', type: 'pwr', number: 2, group: 'trio' },
            { name: 'G', type: 'gnd', number: 3, group: 'trio' }
          ]
        }
      ],
      shapes: [{ kind: 'rect', x: 0.2, y: 0.2, w: 0.2, h: 0.2, group: 'outer' }],
      labels: [{ text: 'hi', x: 0.5, y: 0.5, group: 'outer' }],
      groups: [{ id: 'trio', name: 'Servo header', parent: 'outer' }, { id: 'outer' }]
    })
    expect(part.headers[0].pins.every((p) => p.group === 'trio')).toBe(true)
    expect(part.shapes?.[0].group).toBe('outer')
    expect(part.labels?.[0].group).toBe('outer')
    expect(part.groups).toEqual([{ id: 'trio', name: 'Servo header', parent: 'outer' }, { id: 'outer' }])
    expect(normalisePart(partFromYaml(partToYaml(part)))).toEqual(part)
  })

  it('round-trips a connector body rotation', () => {
    const part = normalisePart({
      id: 'c',
      name: 'C',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io' }] }],
      connectors: [{ kind: 'qwiic', x: 0.5, y: 0.5, rotation: 90, pins: [{ name: 'GND', type: 'gnd' }] }]
    })
    expect(part.connectors?.[0].rotation).toBe(90)
    expect(normalisePart(partFromYaml(partToYaml(part))).connectors?.[0].rotation).toBe(90)
  })

  it('drops an orphan group id nothing references (#629)', () => {
    const part = normalisePart({
      id: 'g',
      name: 'Grouped',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', number: 1 }] }],
      groups: [{ id: 'ghost', name: 'unused' }]
    })
    expect(part.groups).toBeUndefined()
  })
})

describe('library.yml round-trip', () => {
  it('round-trips a library manifest', () => {
    const lib = {
      id: 'pimoroni',
      name: 'Pimoroni Parts',
      description: 'Boards & breakouts',
      author: 'Pimoroni',
      homepage: 'https://pimoroni.com',
      version: '2.0.0'
    }
    expect(libraryFromYaml(libraryToYaml(lib))).toEqual(lib)
  })
})

describe('library link (#166) round-trips', () => {
  it('keeps module / url / docs through normalise + YAML', () => {
    const part = normalisePart({
      id: 'tof',
      name: 'ToF',
      headers: [{ edge: 'left', pins: [{ name: 'SDA', type: 'io' }] }],
      library: { module: 'vl53l0x', url: 'github:org/vl53l0x', docs: 'https://example.com/readme' }
    })
    expect(part.library).toEqual({ module: 'vl53l0x', url: 'github:org/vl53l0x', docs: 'https://example.com/readme' })
    const back = partFromYaml(partToYaml(part))
    expect(back.library).toEqual(part.library)
  })

  it('drops a fully-empty library object', () => {
    const part = normalisePart({
      id: 'x',
      name: 'X',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io' }] }],
      library: { module: '   ', url: '', docs: undefined }
    })
    expect(part.library).toBeUndefined()
  })
})

describe('drivers (#184) round-trip', () => {
  it('keeps source / target / label through normalise + YAML', () => {
    const part = normalisePart({
      id: 'tof',
      name: 'ToF',
      headers: [{ edge: 'left', pins: [{ name: 'SDA', type: 'io' }] }],
      drivers: [
        { source: 'vl53l0x.py', target: 'lib/vl53l0x.py', label: 'VL53L0X driver' },
        { source: 'github:org/repo', target: 'lib' }
      ]
    })
    expect(part.drivers).toEqual([
      { source: 'vl53l0x.py', target: 'lib/vl53l0x.py', label: 'VL53L0X driver' },
      { source: 'github:org/repo', target: 'lib' }
    ])
    const back = partFromYaml(partToYaml(part))
    expect(back.drivers).toEqual(part.drivers)
    expect(normalisePart(back)).toEqual(part)
  })

  it('drops driver entries missing source or target', () => {
    const part = normalisePart({
      id: 'x',
      name: 'X',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io' }] }],
      drivers: [
        { source: '  ', target: 'lib/x.py' },
        { source: 'x.py', target: '' },
        { source: 'ok.py', target: 'lib/ok.py' }
      ]
    })
    expect(part.drivers).toEqual([{ source: 'ok.py', target: 'lib/ok.py' }])
  })

  it('drops the drivers key entirely when none are valid', () => {
    const part = normalisePart({
      id: 'x',
      name: 'X',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io' }] }],
      drivers: [{ source: '', target: '' }]
    })
    expect(part.drivers).toBeUndefined()
    expect(partToYaml(part)).not.toContain('drivers')
  })
})

describe('pin rotation + uart capability round-trip', () => {
  it('snaps rotation to 90° and keeps the uart capability through normalise + YAML', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [
        {
          edge: 'top',
          pins: [{ name: 'TX', type: 'io', gpio: 0, capabilities: ['uart', 'pwm'], shape: 'castellated', rotation: 95 }]
        }
      ]
    })
    const pin = part.headers[0].pins[0]
    expect(pin.rotation).toBe(90) // 95 snapped to the nearest 90°
    expect(pin.capabilities).toContain('uart')
    const back = partFromYaml(partToYaml(part)).headers[0].pins[0]
    expect(back.rotation).toBe(90)
    expect(back.capabilities).toContain('uart')
  })

  it('persists rotation on a NON-castellated pin (rotation applies to every pin)', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [
        { edge: 'left', pins: [{ name: 'A', type: 'io', gpio: 0, shape: 'round', rotation: 270 }] }
      ]
    })
    expect(part.headers[0].pins[0].rotation).toBe(270)
    const back = partFromYaml(partToYaml(part)).headers[0].pins[0]
    expect(back.rotation).toBe(270) // survives the YAML round-trip for a round pad too
  })

  it('keeps rotation 0 (a deliberately un-rotated pin is not dropped)', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', gpio: 0, rotation: 0 }] }]
    })
    expect(part.headers[0].pins[0].rotation).toBe(0)
    expect(partFromYaml(partToYaml(part)).headers[0].pins[0].rotation).toBe(0)
  })
})

describe('pin label offset (manual placement) round-trip', () => {
  it('keeps a non-zero labelOffset and drops a zero one', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [
        {
          edge: 'left',
          pins: [
            { name: 'SDA', type: 'io', gpio: 4, labelOffset: { x: 0.2, y: -0.1 } },
            { name: 'SCL', type: 'io', gpio: 5, labelOffset: { x: 0, y: 0 } }
          ]
        }
      ]
    })
    const pins = partFromYaml(partToYaml(part)).headers[0].pins
    expect(pins[0].labelOffset).toEqual({ x: 0.2, y: -0.1 })
    expect(pins[1].labelOffset).toBeUndefined()
  })
})

describe('pin labelHidden round-trip', () => {
  it('keeps an explicit labelHidden: true and omits it otherwise', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [
        {
          edge: 'left',
          pins: [
            { name: 'a1', type: 'other', labelHidden: true },
            { name: 'SDA', type: 'io', gpio: 4 }
          ]
        }
      ]
    })
    const yaml = partToYaml(part)
    expect(yaml).toContain('labelHidden: true')
    const pins = partFromYaml(yaml).headers[0].pins
    expect(pins[0].labelHidden).toBe(true)
    expect(pins[1].labelHidden).toBeUndefined()
  })
})

describe('onboard LEDs round-trip', () => {
  it('keeps single + RGB onboard LEDs through normalise + YAML', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'GP0', type: 'io', gpio: 0 }] }],
      onboardLeds: [
        { kind: 'single', label: 'LED', gpio: 25, color: '#39d353', x: 0.5, y: 0.2 },
        { kind: 'rgb', rgb: { r: 18, g: 19, b: 20 }, x: 0.5, y: 0.6 }
      ]
    })
    const back = partFromYaml(partToYaml(part)).onboardLeds
    expect(back).toEqual([
      { kind: 'single', label: 'LED', gpio: 25, color: '#39d353', x: 0.5, y: 0.2 },
      { kind: 'rgb', rgb: { r: 18, g: 19, b: 20 }, x: 0.5, y: 0.6 }
    ])
  })

  it('keeps an LED\'s real mm size and hand-placed label (they were read-dropped)', () => {
    // The writer passes an LED through whole, so a field the READER doesn't name
    // survives the save and vanishes on the next load. `sizeMm` did exactly that:
    // the bundled LED Bar authors ten 2.5 mm segments and got the legacy fixed
    // on-screen size instead.
    const yaml =
      'id: p\nheaders:\n  - edge: left\n    pins:\n      - name: GP0\n        type: io\n        gpio: 0\n' +
      'onboardLeds:\n  - { kind: single, label: LED, color: "#e4392f", x: 0.2, y: 0.77, sizeMm: 5, ' +
      'labelOffset: { x: 0.02, y: -0.04 }, labelRotation: 270 }\n'
    const led = partFromYaml(yaml).onboardLeds?.[0]
    expect(led).toEqual({
      kind: 'single',
      label: 'LED',
      color: '#e4392f',
      x: 0.2,
      y: 0.77,
      sizeMm: 5,
      labelOffset: { x: 0.02, y: -0.04 },
      labelRotation: 270
    })
    // …and back out again, unchanged.
    expect(partFromYaml(partToYaml(normalisePart(partFromYaml(yaml)))).onboardLeds?.[0]).toEqual(led)
  })

  it('round-trips a NeoPixel with a data + optional power GPIO', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'GP0', type: 'io', gpio: 0 }] }],
      onboardLeds: [
        { kind: 'neopixel', label: 'NeoPixel', gpio: 22, power: 23, x: 0.5, y: 0.5 },
        { kind: 'neopixel', gpio: 16, x: 0.3, y: 0.3 } // no power pin (common case)
      ]
    })
    const back = partFromYaml(partToYaml(part)).onboardLeds
    expect(back).toEqual([
      { kind: 'neopixel', label: 'NeoPixel', gpio: 22, power: 23, x: 0.5, y: 0.5 },
      { kind: 'neopixel', gpio: 16, x: 0.3, y: 0.3 }
    ])
  })

  it('drops onboard LEDs missing a position', () => {
    const yaml =
      'id: p\nheaders:\n  - edge: left\n    pins:\n      - name: GP0\n        type: io\n        gpio: 0\n' +
      'onboardLeds:\n  - { kind: single, gpio: 25 }\n  - { kind: rgb, x: 0.4, y: 0.4, rgb: { r: 1, g: 2, b: 3 } }\n'
    const leds = partFromYaml(yaml).onboardLeds
    expect(leds).toEqual([{ kind: 'rgb', rgb: { r: 1, g: 2, b: 3 }, x: 0.4, y: 0.4 }])
  })
})

describe('connectors round-trip', () => {
  it('keeps a QWIIC connector with full pins (SDA/SCL GP## + i2c bus)', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'GP0', type: 'io', gpio: 0 }] }],
      connectors: [
        {
          kind: 'qwiic',
          label: 'QWIIC',
          x: 0.5,
          y: 0.9,
          pins: [
            { name: 'GND', type: 'gnd' },
            { name: '3V3', type: 'pwr' },
            { name: 'SDA', type: 'io', gpio: 4, capabilities: ['i2c'], signals: { i2c: 'SDA' }, buses: { i2c: 0 } },
            { name: 'SCL', type: 'io', gpio: 5, capabilities: ['i2c'], signals: { i2c: 'SCL' }, buses: { i2c: 0 } }
          ]
        }
      ]
    })
    const back = partFromYaml(partToYaml(part)).connectors
    expect(back).toEqual(part.connectors)
    expect(back?.[0].pins[2]).toMatchObject({ name: 'SDA', gpio: 4, signals: { i2c: 'SDA' }, buses: { i2c: 0 } })
  })

  it('drops connectors missing a position', () => {
    const yaml =
      'id: p\nheaders:\n  - edge: left\n    pins:\n      - name: GP0\n        type: io\n        gpio: 0\n' +
      'connectors:\n  - { kind: qwiic, pins: [] }\n  - { kind: jst, x: 0.2, y: 0.2, pins: [{ name: A, type: io, gpio: 1 }] }\n'
    const conns = partFromYaml(yaml).connectors
    expect(conns).toEqual([{ kind: 'jst', x: 0.2, y: 0.2, pins: [{ name: 'A', type: 'io', gpio: 1 }] }])
  })

  // Grove + DuPont join qwiic/jst. Both whitelist sites (this parser and
  // normalisePart) share coerceConnectorKind, so neither can silently downgrade a
  // new kind to `qwiic` — the trap that ate the battery electrical block.
  it('keeps a Grove port and its variant through YAML and normalisePart', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'GP0', type: 'io', gpio: 0 }] }],
      connectors: [
        {
          kind: 'grove',
          variant: 'i2c',
          x: 0.5,
          y: 0.9,
          pins: [
            { name: 'SCL', type: 'io', gpio: 7, capabilities: ['i2c'], signals: { i2c: 'SCL' }, buses: { i2c: 1 } },
            { name: 'SDA', type: 'io', gpio: 6, capabilities: ['i2c'], signals: { i2c: 'SDA' }, buses: { i2c: 1 } },
            { name: 'VCC', type: 'pwr' },
            { name: 'GND', type: 'gnd' }
          ]
        }
      ]
    })
    expect(part.connectors?.[0]).toMatchObject({ kind: 'grove', variant: 'i2c' })
    const back = partFromYaml(partToYaml(part)).connectors
    expect(back).toEqual(part.connectors)
    // Contact ORDER is the orientation — it must survive the round-trip intact.
    expect(back?.[0].pins.map((p) => p.name)).toEqual(['SCL', 'SDA', 'VCC', 'GND'])
  })

  it('keeps a DuPont/servo header in Signal · V+ · GND order', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'GP0', type: 'io', gpio: 0 }] }],
      connectors: [
        {
          kind: 'dupont',
          x: 0.3,
          y: 0.5,
          pins: [
            { name: 'SIG', type: 'io', gpio: 15, capabilities: ['pwm'] },
            { name: 'V+', type: 'pwr' },
            { name: 'GND', type: 'gnd' }
          ]
        }
      ]
    })
    const back = partFromYaml(partToYaml(part)).connectors
    expect(back).toEqual(part.connectors)
    expect(back?.[0].kind).toBe('dupont')
    expect(back?.[0].pins.map((p) => p.name)).toEqual(['SIG', 'V+', 'GND'])
  })

  it('falls back to qwiic for an unknown kind, and drops an unknown grove variant', () => {
    const yaml =
      'id: p\nheaders:\n  - edge: left\n    pins:\n      - name: GP0\n        type: io\n        gpio: 0\n' +
      'connectors:\n  - { kind: molex, x: 0.1, y: 0.1, pins: [{ name: A, type: io }] }\n' +
      '  - { kind: grove, variant: spi, x: 0.2, y: 0.2, pins: [{ name: B, type: io }] }\n'
    const conns = partFromYaml(yaml).connectors
    expect(conns?.[0].kind).toBe('qwiic')
    expect(conns?.[1]).toMatchObject({ kind: 'grove' })
    expect(conns?.[1].variant).toBeUndefined()
  })

  // Regression: the serialiser rebuilds connectors field-by-field and used to omit
  // labelOffset/labelRotation, so a silk label dragged in the Part Editor was lost
  // on save even though normalisePart preserved it.
  it('keeps a connector silk label placement through YAML', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'GP0', type: 'io', gpio: 0 }] }],
      connectors: [
        {
          kind: 'grove',
          variant: 'uart',
          x: 0.5,
          y: 0.5,
          labelOffset: { x: 0.12, y: -0.08 },
          labelRotation: 270,
          pins: [{ name: 'RX', type: 'io' }]
        }
      ]
    })
    expect(part.connectors?.[0]).toMatchObject({ labelOffset: { x: 0.12, y: -0.08 }, labelRotation: 270 })
    const back = partFromYaml(partToYaml(part)).connectors
    expect(back).toEqual(part.connectors)
  })
})

describe('board stacking (footprint + mounts) round-trip', () => {
  it('keeps a carrier mount and the footprint a board plugs into', () => {
    const carrier = normalisePart({
      id: 'base',
      name: 'Base',
      headers: [{ edge: 'left', pins: [{ name: 'D4', type: 'io', gpio: 6 }] }],
      mounts: [{ id: 'xiao', footprint: 'xiao', x: 0.5, y: 0.3, rotation: 0, label: 'XIAO' }]
    })
    expect(carrier.mounts?.[0]).toMatchObject({ id: 'xiao', footprint: 'xiao', label: 'XIAO' })
    expect(partFromYaml(partToYaml(carrier)).mounts).toEqual(carrier.mounts)

    const board = normalisePart({
      id: 'xiao-rp2350',
      name: 'XIAO',
      footprint: 'xiao',
      headers: [{ edge: 'left', pins: [{ name: 'D4', type: 'io', gpio: 6 }] }]
    })
    expect(partFromYaml(partToYaml(board)).footprint).toBe('xiao')
  })

  it('keeps a pinMap override for a carrier that renames pins', () => {
    const part = normalisePart({
      id: 'base',
      name: 'Base',
      headers: [{ edge: 'left', pins: [{ name: 'I2C_SDA', type: 'io', gpio: 6 }] }],
      mounts: [{ id: 'xiao', footprint: 'xiao', x: 0.5, y: 0.3, pinMap: { D4: 'I2C_SDA' } }]
    })
    expect(partFromYaml(partToYaml(part)).mounts?.[0].pinMap).toEqual({ D4: 'I2C_SDA' })
  })

  it('drops a mount with no id, no footprint or no position', () => {
    const yaml =
      'id: p\nheaders:\n  - edge: left\n    pins:\n      - name: GP0\n        type: io\n        gpio: 0\n' +
      'mounts:\n  - { footprint: xiao, x: 0.5, y: 0.5 }\n' +
      '  - { id: a, x: 0.5, y: 0.5 }\n' +
      '  - { id: b, footprint: xiao }\n' +
      '  - { id: ok, footprint: pico, x: 0.5, y: 0.4 }\n'
    expect(partFromYaml(yaml).mounts).toEqual([{ id: 'ok', footprint: 'pico', x: 0.5, y: 0.4 }])
  })
})

describe('pin signal designations round-trip', () => {
  it('keeps per-capability signals (SDA/SCL, SPI CSn, UART TX, PWM A) through YAML', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [
        {
          edge: 'left',
          pins: [
            { name: 'GP4', type: 'io', gpio: 4, capabilities: ['i2c', 'pwm'], signals: { i2c: 'SDA', pwm: 'A' } },
            { name: 'GP1', type: 'io', gpio: 1, capabilities: ['spi', 'uart'], signals: { spi: 'CSn', uart: 'TX' } }
          ]
        }
      ]
    })
    const back = partFromYaml(partToYaml(part)).headers[0].pins
    expect(back[0].signals).toEqual({ i2c: 'SDA', pwm: 'A' })
    expect(back[1].signals).toEqual({ spi: 'CSn', uart: 'TX' })
  })

  it('keeps per-capability bus / channel numbers (I2C0, SPI1, UART0, ADC2)', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [
        {
          edge: 'left',
          pins: [
            { name: 'GP26', type: 'io', gpio: 26, capabilities: ['i2c', 'adc'], signals: { i2c: 'SDA' }, buses: { i2c: 0, adc: 2 } },
            { name: 'GP15', type: 'io', gpio: 15, capabilities: ['spi', 'uart'], buses: { spi: 1, uart: 0 } }
          ]
        }
      ]
    })
    const back = partFromYaml(partToYaml(part)).headers[0].pins
    expect(back[0].buses).toEqual({ i2c: 0, adc: 2 })
    expect(back[0].signals).toEqual({ i2c: 'SDA' })
    expect(back[1].buses).toEqual({ spi: 1, uart: 0 })
  })

  it('coerces case + drops signals on non-io pins and empty maps', () => {
    // Case-insensitive read (spi CSn is mixed-case canonical); junk dropped.
    const yaml =
      'id: p\nheaders:\n  - edge: left\n    pins:\n' +
      '      - name: GP2\n        type: io\n        gpio: 2\n        capabilities: [i2c, spi]\n' +
      '        signals: { i2c: sda, spi: csn, bogus: x }\n' +
      '      - name: VCC\n        type: pwr\n        signals: { i2c: SDA }\n'
    const pins = partFromYaml(yaml).headers[0].pins
    expect(pins[0].signals).toEqual({ i2c: 'SDA', spi: 'CSn' })
    expect(pins[1].signals).toBeUndefined() // non-io pins carry no signals
  })
})

describe('component z-order + layer visibility round-trip', () => {
  it('round-trips component z and persisted layer visibility', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', gpio: 0 }] }],
      shapes: [{ kind: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, z: 3 }],
      labels: [{ text: 'U1', x: 0.5, y: 0.5, z: 1 }],
      layerVisibility: { pcb: false, image: false, pins: true }
    })
    expect(part.shapes?.[0].z).toBe(3)
    expect(part.labels?.[0].z).toBe(1)
    expect(part.layerVisibility).toEqual({ pcb: false, image: false, pins: true })
    expect(normalisePart(partFromYaml(partToYaml(part)))).toEqual(part)
  })
})

describe('component rotation round-trip', () => {
  it('snaps shape + label rotation to 90° and survives YAML', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', gpio: 0 }] }],
      shapes: [{ kind: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, rotation: 95 }],
      labels: [{ text: 'U1', x: 0.5, y: 0.5, rotation: 265 }]
    })
    expect(part.shapes?.[0].rotation).toBe(90) // 95 snapped to nearest 90°
    expect(part.labels?.[0].rotation).toBe(270) // 265 snapped to nearest 90°
    const back = partFromYaml(partToYaml(part))
    expect(back.shapes?.[0].rotation).toBe(90)
    expect(back.labels?.[0].rotation).toBe(270)
    expect(normalisePart(back)).toEqual(part)
  })

  it('round-trips a rect corner radius, including an explicit 0 (sharp)', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', gpio: 0 }] }],
      shapes: [
        { kind: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, cornerRadius: 12 },
        { kind: 'rect', x: 0.4, y: 0.1, w: 0.2, h: 0.2, cornerRadius: 0 }
      ]
    })
    expect(part.shapes?.[0].cornerRadius).toBe(12)
    expect(part.shapes?.[1].cornerRadius).toBe(0) // explicit sharp corners survive
    const back = partFromYaml(partToYaml(part))
    expect(back.shapes?.[0].cornerRadius).toBe(12)
    expect(back.shapes?.[1].cornerRadius).toBe(0)
    expect(normalisePart(back)).toEqual(part)
  })

  it('round-trips shape-label + free-label text styling', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', gpio: 0 }] }],
      shapes: [
        {
          kind: 'rect',
          x: 0.1,
          y: 0.1,
          w: 0.3,
          h: 0.2,
          label: 'Motor A',
          labelFontSize: 14,
          labelBold: true,
          labelUnderline: true,
          labelAlign: 'left',
          labelWrap: true,
          labelColor: '#ff8800'
        }
      ],
      labels: [{ text: 'Title', x: 0.5, y: 0.5, italic: true, align: 'right', color: '#00aaff' }]
    })
    const s = part.shapes?.[0]
    expect(s).toMatchObject({ labelFontSize: 14, labelBold: true, labelUnderline: true, labelAlign: 'left', labelWrap: true, labelColor: '#ff8800' })
    expect(s?.labelItalic).toBeUndefined() // unset flags stay absent
    expect(part.labels?.[0]).toMatchObject({ italic: true, align: 'right', color: '#00aaff' })
    expect(part.labels?.[0].bold).toBeUndefined()
    expect(normalisePart(partFromYaml(partToYaml(part)))).toEqual(part)
  })

  it('drops a 0° (and full-turn 360°) rotation rather than persisting it', () => {
    const part = normalisePart({
      id: 'p',
      name: 'P',
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', gpio: 0 }] }],
      shapes: [{ kind: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, rotation: 360 }],
      labels: [{ text: 'U1', x: 0.5, y: 0.5, rotation: 0 }]
    })
    expect(part.shapes?.[0].rotation).toBeUndefined()
    expect(part.labels?.[0].rotation).toBeUndefined()
    const back = partFromYaml(partToYaml(part))
    expect(back.shapes?.[0].rotation).toBeUndefined()
    expect(back.labels?.[0].rotation).toBeUndefined()
  })

  describe('mass_g + com_xyz (#554)', () => {
    const withMass = (extra: Partial<PartDefinition>): PartDefinition =>
      partFromYaml(
        partToYaml(normalisePart({ id: 'm', name: 'M', ...extra } as PartDefinition))
      )

    it('round-trips mass_g in grams', () => {
      expect(withMass({ mass_g: 9 }).mass_g).toBe(9)
      expect(withMass({ mass_g: 8.5 }).mass_g).toBe(8.5)
    })

    it('round-trips com_xyz as a 3-tuple in mm', () => {
      expect(withMass({ com_xyz: [1, -2, 3.5] }).com_xyz).toEqual([1, -2, 3.5])
    })

    it('omits both when absent (no churn on parts without mass)', () => {
      const yaml = partToYaml(normalisePart({ id: 'm', name: 'M' } as PartDefinition))
      expect(yaml).not.toContain('mass_g')
      expect(yaml).not.toContain('com_xyz')
    })

    it('ignores a non-positive or unparseable mass rather than storing it', () => {
      expect(partFromYaml('id: m\nname: M\nmass_g: 0\n').mass_g).toBeUndefined()
      expect(partFromYaml('id: m\nname: M\nmass_g: -5\n').mass_g).toBeUndefined()
      expect(partFromYaml('id: m\nname: M\nmass_g: heavy\n').mass_g).toBeUndefined()
    })

    it('ignores a malformed com_xyz (wrong length or non-numeric)', () => {
      expect(partFromYaml('id: m\nname: M\ncom_xyz: [1, 2]\n').com_xyz).toBeUndefined()
      expect(partFromYaml('id: m\nname: M\ncom_xyz: [1, x, 3]\n').com_xyz).toBeUndefined()
    })
  })

  describe('ground contacts (#569)', () => {
    const withContacts = (contacts: PartDefinition['contacts']): PartDefinition =>
      partFromYaml(partToYaml(normalisePart({ id: 'foot', name: 'Foot', contacts } as PartDefinition)))

    it('round-trips a list of mm contact points', () => {
      expect(withContacts([[0, 0, 0], [4.5, -2, 1]]).contacts).toEqual([[0, 0, 0], [4.5, -2, 1]])
    })

    it('omits contacts when absent (no churn on parts without feet)', () => {
      const yaml = partToYaml(normalisePart({ id: 'm', name: 'M' } as PartDefinition))
      expect(yaml).not.toContain('contacts')
    })

    it('drops malformed points, keeps the valid ones', () => {
      // normalisePart / partFromYaml both filter bad points.
      const back = partFromYaml('id: f\nname: F\ncontacts:\n  - [0, 0, 0]\n  - [1, 2]\n  - [1, x, 3]\n  - [9, 9, 9]\n')
      expect(back.contacts).toEqual([[0, 0, 0], [9, 9, 9]])
    })

    it('drops an all-malformed list to undefined', () => {
      expect(partFromYaml('id: f\nname: F\ncontacts: [[1, 2], "nope"]\n').contacts).toBeUndefined()
    })
  })
})

describe('single item hierarchy — group / hidden / locked round-trip', () => {
  // Every item type in the Part Editor's one hierarchy carries the same flags.
  // This is the guard against the whitelist trap: both parts.yml AND normalisePart
  // rebuild items field-by-field, so a flag added to the type but not to those two
  // is silently dropped on save. Covering all seven kinds in one test means a new
  // kind can't quietly opt out.
  const RICH_ITEMS: PartDefinition = normalisePart({
    id: 'p',
    name: 'P',
    groups: [
      { id: 'g1', name: 'Grove I2C', hidden: true },
      { id: 'g2', name: 'inner', parent: 'g1', locked: true }
    ],
    headers: [
      {
        edge: 'left',
        pins: [{ name: 'SCL', type: 'io', gpio: 7, group: 'g1', hidden: true, locked: true, z: 12 }]
      }
    ],
    mountingHoles: [{ x: 0.1, y: 0.1, diameter: 2.5, group: 'g1', hidden: true, locked: true, z: 3 }],
    buttons: [{ label: 'BOOT', x: 0.2, y: 0.2, gpio: 20, group: 'g1', hidden: true, locked: true, z: 4 }],
    onboardLeds: [{ kind: 'single', x: 0.3, y: 0.3, group: 'g1', hidden: true, locked: true, z: 5 }],
    shapes: [{ kind: 'rect', x: 0.4, y: 0.4, w: 0.1, h: 0.1, group: 'g1', hidden: true, locked: true, z: 6 }],
    labels: [{ text: 'U1', x: 0.5, y: 0.5, group: 'g1', hidden: true, locked: true, z: 7 }],
    connectors: [
      {
        kind: 'grove',
        variant: 'i2c',
        x: 0.6,
        y: 0.6,
        group: 'g1',
        hidden: true,
        locked: true,
        z: 8,
        pins: [{ name: 'SCL', type: 'io' }]
      }
    ]
  })

  const item = (p: PartDefinition, kind: string): Record<string, unknown> =>
    ({
      pin: p.headers[0].pins[0],
      hole: p.mountingHoles?.[0],
      button: p.buttons?.[0],
      led: p.onboardLeds?.[0],
      shape: p.shapes?.[0],
      label: p.labels?.[0],
      connector: p.connectors?.[0]
    })[kind] as unknown as Record<string, unknown>

  const KINDS = ['pin', 'hole', 'button', 'led', 'shape', 'label', 'connector']

  it.each(KINDS)('normalisePart keeps group/hidden/locked/z on a %s', (kind) => {
    expect(item(RICH_ITEMS, kind)).toMatchObject({ group: 'g1', hidden: true, locked: true })
  })

  it.each(KINDS)('parts.yml round-trips group/hidden/locked/z on a %s', (kind) => {
    const back = partFromYaml(partToYaml(RICH_ITEMS))
    expect(item(back, kind)).toMatchObject({ group: 'g1', hidden: true, locked: true })
  })

  it('round-trips a group’s own hidden flag', () => {
    const back = partFromYaml(partToYaml(RICH_ITEMS))
    expect(back.groups).toEqual([{ id: 'g1', name: 'Grove I2C', hidden: true }])
  })

  it('round-trips a button’s gpio, and leaves it off a button that has none', () => {
    // The Maker Pi RP2040's GP20/GP21 user buttons are readable pins; BOOT and
    // RESET are not. The blocks' pin dropdowns read this off the part.
    const back = partFromYaml(partToYaml(RICH_ITEMS))
    expect(back.buttons?.[0].gpio).toBe(20)
    const plain = partFromYaml(
      partToYaml(normalisePart({ id: 'p', name: 'P', headers: [], buttons: [{ label: 'BOOT', x: 0.1, y: 0.1 }] }))
    )
    expect(plain.buttons?.[0]).not.toHaveProperty('gpio')
  })

  it('drops a group nothing is in — including one only nested under another', () => {
    // Existing behaviour, asserted here because the flags make it easy to assume
    // an empty group survives: normalisePart keeps only groups still referenced by
    // an item's `group` or by a nested group's `parent`, so ungrouping leaves no
    // orphans behind. `g2` in the fixture has a parent but no members.
    expect(RICH_ITEMS.groups?.map((g) => g.id)).toEqual(['g1'])
  })

  it('round-trips a NESTED group’s own locked flag once it has a member', () => {
    const nested = normalisePart({
      id: 'p',
      name: 'P',
      groups: [
        { id: 'g1', name: 'outer', hidden: true },
        { id: 'g2', name: 'inner', parent: 'g1', locked: true }
      ],
      headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', group: 'g2' }] }]
    })
    expect(partFromYaml(partToYaml(nested)).groups).toEqual([
      { id: 'g1', name: 'outer', hidden: true },
      { id: 'g2', name: 'inner', parent: 'g1', locked: true }
    ])
  })

  it('survives a SECOND round-trip (the canonical-shape invariant)', () => {
    const once = normalisePart(partFromYaml(partToYaml(RICH_ITEMS)))
    expect(normalisePart(partFromYaml(partToYaml(once)))).toEqual(once)
  })
})

describe('itemHidden / itemLocked — the ancestor rule', () => {
  const groups = [
    { id: 'outer', hidden: true },
    { id: 'inner', parent: 'outer' },
    { id: 'locked', locked: true },
    { id: 'plain' }
  ]

  it('an item is hidden by its OWN flag', () => {
    expect(itemHidden(groups, { hidden: true })).toBe(true)
    expect(itemHidden(groups, {})).toBe(false)
  })

  it('an item is hidden by the group it is in', () => {
    expect(itemHidden(groups, { group: 'outer' })).toBe(true)
    expect(itemHidden(groups, { group: 'plain' })).toBe(false)
  })

  it('hiding an OUTER group hides items in a nested one', () => {
    // The reason members keep their own flags untouched: un-hiding the outer
    // group restores exactly what was showing before, rather than everything.
    expect(itemHidden(groups, { group: 'inner' })).toBe(true)
    expect(itemHidden(groups, { group: 'inner', hidden: false })).toBe(true)
  })

  it('locks resolve the same way, and independently of hiding', () => {
    expect(itemLocked(groups, { group: 'locked' })).toBe(true)
    expect(itemHidden(groups, { group: 'locked' })).toBe(false)
    expect(itemLocked(groups, { group: 'outer' })).toBe(false)
    expect(itemLocked(groups, { locked: true })).toBe(true)
  })

  it('survives a dangling parent and a cycle rather than hanging', () => {
    // Only reachable by hand-editing parts.yml, but a cycle here would freeze the
    // editor on every repaint, so it has to terminate.
    const bad = [
      { id: 'a', parent: 'b' },
      { id: 'b', parent: 'a', hidden: true },
      { id: 'orphan', parent: 'nope', locked: true }
    ]
    expect(itemHidden(bad, { group: 'a' })).toBe(true)
    expect(itemLocked(bad, { group: 'orphan' })).toBe(true)
    expect(itemHidden(bad, { group: 'missing' })).toBe(false)
  })

  it('groupChain reports the ancestry innermost first', () => {
    expect(groupChain(groups, 'inner').map((g) => g.id)).toEqual(['inner', 'outer'])
    expect(groupChain(groups, undefined)).toEqual([])
  })
})

describe('board rear (#636)', () => {
  const REAR: PartDefinition = normalisePart({
    id: 'p',
    name: 'P',
    dimensions: { width: 20, height: 40 },
    image: 'front.png',
    rear: { image: 'rear.png', imageLayer: { x: 0, y: 0, w: 1, h: 1, opacity: 0.9 } },
    headers: [
      {
        edge: 'left',
        pins: [
          { name: 'FRONT', type: 'io' },
          { name: 'BACK', type: 'io', side: 'rear' }
        ]
      }
    ],
    connectors: [{ kind: 'grove', variant: 'i2c', x: 0.5, y: 0.9, side: 'rear', pins: [{ name: 'SCL', type: 'io' }] }],
    buttons: [{ label: 'BOOT', x: 0.2, y: 0.2, side: 'rear' }],
    onboardLeds: [{ kind: 'single', x: 0.3, y: 0.3, side: 'rear' }],
    shapes: [{ kind: 'rect', x: 0.4, y: 0.4, w: 0.1, h: 0.1, side: 'rear' }],
    labels: [{ text: 'U1', x: 0.5, y: 0.5, side: 'rear' }],
    mountingHoles: [{ x: 0.1, y: 0.1, diameter: 2 }]
  })

  const KINDS = ['pin', 'connector', 'button', 'led', 'shape', 'label'] as const
  const item = (p: PartDefinition, k: string): PartItemFlags =>
    ({
      pin: p.headers[0].pins[1],
      connector: p.connectors?.[0],
      button: p.buttons?.[0],
      led: p.onboardLeds?.[0],
      shape: p.shapes?.[0],
      label: p.labels?.[0]
    })[k] as PartItemFlags

  it.each(KINDS)('normalisePart keeps side: rear on a %s', (k) => {
    expect(item(REAR, k).side).toBe('rear')
  })

  it.each(KINDS)('parts.yml round-trips side: rear on a %s', (k) => {
    expect(item(partFromYaml(partToYaml(REAR)), k).side).toBe('rear')
  })

  it('leaves a front item alone rather than writing side: front everywhere', () => {
    // Absent means front, so an existing single-sided part gains nothing in its
    // parts.yml and its diff stays clean.
    expect(REAR.headers[0].pins[0].side).toBeUndefined()
    expect(partToYaml(REAR)).not.toContain('side: front')
  })

  it('round-trips the rear artwork, filename and layer', () => {
    const back = partFromYaml(partToYaml(REAR))
    expect(back.rear?.image).toBe('rear.png')
    expect(back.rear?.imageLayer).toEqual({ x: 0, y: 0, w: 1, h: 1, opacity: 0.9 })
  })

  it('never writes the rear’s inlined blob, only its filename', () => {
    const withBlob = { ...REAR, rear: { ...REAR.rear, imageData: 'data:image/png;base64,AAAA' } }
    const yaml = partToYaml(withBlob)
    expect(yaml).toContain('rear.png')
    expect(yaml).not.toContain('base64')
    expect(partFromYaml(yaml).rear?.imageData).toBeUndefined()
  })

  it('survives a second round-trip (the canonical-shape invariant)', () => {
    const once = normalisePart(partFromYaml(partToYaml(REAR)))
    expect(normalisePart(partFromYaml(partToYaml(once)))).toEqual(once)
  })

  it('partHasRear: artwork OR any rear item, and false for a plain part', () => {
    expect(partHasRear(REAR)).toBe(true)
    // Artwork alone is enough — you can add the photo before placing anything.
    expect(partHasRear(normalisePart({ id: 'a', name: 'A', headers: [], rear: { image: 'r.png' } }))).toBe(true)
    // A single rear pin is enough, with no artwork at all.
    expect(
      partHasRear(normalisePart({ id: 'b', name: 'B', headers: [{ edge: 'left', pins: [{ name: 'X', type: 'io', side: 'rear' }] }] }))
    ).toBe(true)
    expect(
      partHasRear(normalisePart({ id: 'c', name: 'C', headers: [{ edge: 'left', pins: [{ name: 'X', type: 'io' }] }] }))
    ).toBe(false)
  })

  it('mirrors x for the rear view — a hole must land where it does in the hand', () => {
    expect(mirrorX(0.1)).toBeCloseTo(0.9)
    expect(mirrorX(0.5)).toBeCloseTo(0.5)
    expect(mirrorX(mirrorX(0.23))).toBeCloseTo(0.23)
  })
})

describe('pad shapes (#636)', () => {
  it('round-trips every shape — including octagonal, which the parser used to eat', () => {
    // The parser and the editor's normaliser kept SEPARATE shape lists and the
    // parser's was missing `octagonal`, so a servo/DuPont pad was silently
    // downgraded on every save→load. They share one list now.
    for (const shape of PART_PIN_SHAPES) {
      const part = normalisePart({
        id: 'p',
        name: 'P',
        headers: [{ edge: 'left', pins: [{ name: 'A', type: 'io', shape }] }]
      })
      expect(part.headers[0].pins[0].shape).toBe(shape)
      expect(partFromYaml(partToYaml(part)).headers[0].pins[0].shape).toBe(shape)
    }
  })

  it('drops an unrecognised shape rather than trusting it', () => {
    expect(partFromYaml('id: p\nheaders:\n  - edge: left\n    pins: [{ name: A, type: io, shape: banana }]\n').headers[0].pins[0].shape).toBeUndefined()
  })
})

describe('suggested modules round-trip (#638)', () => {
  it('survives partToYaml → partFromYaml', () => {
    const part: PartDefinition = {
      id: 'base',
      name: 'Carrier',
      headers: [],
      suggests: [
        { module: 'ssd1306', unlocks: 'the 0.96" OLED' },
        { module: 'pcf8563' }
      ]
    }
    const back = partFromYaml(partToYaml(part))
    expect(back.suggests).toEqual([
      { module: 'ssd1306', unlocks: 'the 0.96" OLED' },
      { module: 'pcf8563' }
    ])
  })

  it('survives normalisePart, which rebuilds field-by-field', () => {
    // The whitelist trap: `normalisePart` and the YAML coercion BOTH rebuild a
    // part key by key, so a new field has to be added to both or it is silently
    // stripped on save. This is the guard for that.
    const out = normalisePart({
      id: 'base',
      name: 'Carrier',
      suggests: [{ module: 'ssd1306', unlocks: 'the OLED' }]
    } as PartDefinition)
    expect(out.suggests).toEqual([{ module: 'ssd1306', unlocks: 'the OLED' }])
  })

  it('drops entries with no module id rather than emitting a broken row', () => {
    const back = partFromYaml('id: x\nname: X\nsuggests:\n  - unlocks: nothing\n  - module: buzzer\n')
    expect(back.suggests).toEqual([{ module: 'buzzer' }])
  })
})

describe('rear photo survives the editor→disk round trip (#636 follow-up)', () => {
  it('normalisePart strips the runtime rear data URL, like it does the front', () => {
    // A freshly-uploaded rear photo has no filename yet, so `rear` normalises
    // away entirely — which is why the EDITOR re-attaches `rear.imageData` to the
    // save payload. Without that re-attach the picture appeared in the editor and
    // vanished on save, which is what "no way to add a rear image" looked like.
    const out = normalisePart({
      id: 'x',
      name: 'X',
      headers: [],
      rear: { imageData: 'data:image/png;base64,AAA' }
    } as PartDefinition)
    expect(out.rear).toBeUndefined()
    // …and the front behaves identically, which is the point.
    const front = normalisePart({
      id: 'x',
      name: 'X',
      headers: [],
      imageData: 'data:image/png;base64,AAA'
    } as PartDefinition)
    expect(front.imageData).toBeUndefined()
  })

  it('still drops an empty rear block', () => {
    const out = normalisePart({ id: 'x', name: 'X', headers: [], rear: {} } as PartDefinition)
    expect(out.rear).toBeUndefined()
  })

  it('keeps a rear referenced by filename or layer, as before', () => {
    expect(
      normalisePart({ id: 'x', name: 'X', headers: [], rear: { image: 'rear.png' } } as PartDefinition).rear
        ?.image
    ).toBe('rear.png')
    expect(
      normalisePart({
        id: 'x',
        name: 'X',
        headers: [],
        rear: { imageLayer: { x: 0, y: 0, w: 1, h: 1 } }
      } as PartDefinition).rear?.imageLayer
    ).toBeTruthy()
  })

  it('does not write the runtime data URL into the YAML', () => {
    // `imageData` is runtime-only for BOTH faces — the file on disk references a
    // filename, or parts.yml would carry a base64 blob.
    const yaml = partToYaml({
      id: 'x',
      name: 'X',
      headers: [],
      rear: { image: 'rear.png', imageData: 'data:image/png;base64,AAA' }
    } as PartDefinition)
    expect(yaml).toContain('rear.png')
    expect(yaml).not.toContain('base64')
  })

  it('keeps a hidden LED, connector or button label', () => {
    const yaml = (hidden: string): string =>
      'id: x\nname: X\nheaders: []\n' +
      `onboardLeds:\n  - { kind: single, gpio: 3, x: 0.1, y: 0.2${hidden} }\n` +
      `buttons:\n  - { label: BOOT, x: 0.3, y: 0.3${hidden} }\n` +
      `connectors:\n  - { kind: jst, x: 0.5, y: 0.5${hidden}, pins: [{ name: GND, type: gnd }] }\n`
    const part = partFromYaml(partToYaml(partFromYaml(yaml(', labelHidden: true'))))
    expect(part.onboardLeds?.[0].labelHidden).toBe(true)
    expect(part.connectors?.[0].labelHidden).toBe(true)
    expect(part.buttons?.[0].labelHidden).toBe(true)
    const shown = partFromYaml(yaml(''))
    expect(shown.buttons?.[0].labelHidden).toBeUndefined()
    expect(shown.onboardLeds?.[0].labelHidden).toBeUndefined()
    expect(shown.connectors?.[0].labelHidden).toBeUndefined()
  })
})
