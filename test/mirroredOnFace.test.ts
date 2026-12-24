import { describe, expect, it } from 'vitest'
import { mirroredOnFace } from '../src/renderer/src/components/part-editor.util'
import type { PartDefinition } from '../src/shared/part'

const part = {
  id: 'p',
  name: 'P',
  headers: [
    {
      edge: 'left',
      pins: [
        { name: 'A', type: 'io' },
        { name: 'B', type: 'io', side: 'rear' }
      ]
    }
  ]
} as unknown as PartDefinition

describe('mirroredOnFace', () => {
  it('a mounting hole is mirrored only on the back', () => {
    expect(mirroredOnFace(part, { type: 'hole', index: 0 }, 'front')).toBe(false)
    expect(mirroredOnFace(part, { type: 'hole', index: 0 }, 'rear')).toBe(true)
  })
  it('a pin is mirrored when seen from the face it does not belong to', () => {
    expect(mirroredOnFace(part, { type: 'pin', hi: 0, pi: 0 }, 'front')).toBe(false)
    expect(mirroredOnFace(part, { type: 'pin', hi: 0, pi: 0 }, 'rear')).toBe(true)
    expect(mirroredOnFace(part, { type: 'pin', hi: 0, pi: 1 }, 'rear')).toBe(false)
    expect(mirroredOnFace(part, { type: 'pin', hi: 0, pi: 1 }, 'front')).toBe(true)
  })
  it('nothing else is', () => {
    expect(mirroredOnFace(part, { type: 'connector', index: 0 }, 'rear')).toBe(false)
    expect(mirroredOnFace(part, { type: 'pin', hi: 4, pi: 0 }, 'rear')).toBe(false)
    expect(mirroredOnFace(part, null, 'rear')).toBe(false)
  })
})
