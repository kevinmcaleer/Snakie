import { describe, expect, it, vi } from 'vitest'
import type { PartDefinition } from '../src/shared/part'
import {
  WEB_MY_PARTS_ID,
  createMyPartsStore,
  type MyPartsBackend
} from '../src/renderer/src/web/web-my-parts'

const part = (name: string, extra: Partial<PartDefinition> = {}): PartDefinition =>
  ({ id: '', name, headers: [], ...extra }) as PartDefinition

function memoryBackend(): MyPartsBackend & { rows: Map<string, PartDefinition> } {
  const rows = new Map<string, PartDefinition>()
  return {
    rows,
    all: async () => [...rows.values()],
    put: async (id, p) => void rows.set(id, p),
    remove: async (id) => void rows.delete(id)
  }
}

describe('My Parts in the browser (#652)', () => {
  it('saves a part and lists it as the My Parts library', async () => {
    const backend = memoryBackend()
    const changed = vi.fn()
    const store = createMyPartsStore(backend, changed)
    expect(await store.library()).toBeNull()

    const res = await store.save(part('VL53L0X', { imageData: 'data:image/png;base64,AA' }))
    expect(res).toEqual({ ok: true, id: 'vl53l0x', libraryId: WEB_MY_PARTS_ID })
    expect(changed).toHaveBeenCalledTimes(1)

    const lib = await store.library()
    expect(lib?.id).toBe('my-parts')
    expect(lib?.source).toBe('local')
    expect(lib?.parts.map((p) => p.id)).toEqual(['vl53l0x'])
    // The photo rides along, so the part still has its picture next visit.
    expect(backend.rows.get('vl53l0x')?.imageData).toBe('data:image/png;base64,AA')
  })

  it('finds the parts again on the next visit', async () => {
    const backend = memoryBackend()
    await createMyPartsStore(backend, () => undefined).save(part('Servo'))
    const next = createMyPartsStore(backend, () => undefined)
    expect((await next.library())?.parts.map((p) => p.name)).toEqual(['Servo'])
  })

  it('saving the same id again replaces the part', async () => {
    const store = createMyPartsStore(memoryBackend(), () => undefined)
    await store.save(part('Servo', { description: 'one' }))
    await store.save(part('Servo', { description: 'two' }))
    const lib = await store.library()
    expect(lib?.parts).toHaveLength(1)
    expect(lib?.parts[0].description).toBe('two')
  })

  it('asks for a name rather than saving a nameless part', async () => {
    const store = createMyPartsStore(memoryBackend(), () => undefined)
    const res = await store.save(part(''))
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/name/i)
  })

  it('keeps the part for the visit when the browser refuses storage', async () => {
    const backend: MyPartsBackend = {
      all: async () => {
        throw new Error('blocked')
      },
      put: async () => {
        throw new Error('blocked')
      },
      remove: async () => undefined
    }
    const store = createMyPartsStore(backend, () => undefined)
    const res = await store.save(part('Servo'))
    expect(res.ok).toBe(true)
    expect(res.note).toMatch(/until you close this tab/)
    expect((await store.library())?.parts).toHaveLength(1)
  })

  it('deletes a part', async () => {
    const backend = memoryBackend()
    const store = createMyPartsStore(backend, () => undefined)
    await store.save(part('Servo'))
    expect((await store.remove('servo')).ok).toBe(true)
    expect(await store.library()).toBeNull()
    expect(backend.rows.size).toBe(0)
  })
})
