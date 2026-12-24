/**
 * READING A 3MF (Build workspace). The pure half.
 *
 * A 3MF is what slicers and CAD tools save a print plate as: a zip holding an
 * XML model, in which every part on the plate is its own named object. That is
 * better than an STL of the same plate, where the parts can only be told apart
 * by their shape. This reads the objects out as plain triangle soups in
 * millimetres, one per part, so Build can give each its own card.
 *
 * Deliberately small: geometry, names, units, placement. Colours, materials
 * and slicer settings are left behind (an STL could not carry them anyway).
 * No DOM and no three.js, so it runs anywhere and is cheap to test.
 */
import { unzipSync } from 'fflate'

export interface ThreeMfPart {
  /** The object's name in the file, or '' when it has none. */
  name: string
  /** xyz per vertex, three vertices per triangle, in millimetres. */
  positions: Float32Array
}

/** More triangles than this in one file and we stop reading it. */
const MAX_TRIANGLES = 4_000_000

const UNIT_MM: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000
}

/** A 3MF transform: 12 numbers, a 3x3 then a move, for row vectors. */
type Matrix = number[]
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

function matrix(text: string | undefined): Matrix {
  if (!text) return IDENTITY
  const m = text.trim().split(/\s+/).map(Number)
  return m.length === 12 && m.every(Number.isFinite) ? m : IDENTITY
}

/** Apply `inner` first, then `outer`. */
function chain(inner: Matrix, outer: Matrix): Matrix {
  const out = new Array<number>(12)
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        inner[r * 3] * outer[c] +
        inner[r * 3 + 1] * outer[3 + c] +
        inner[r * 3 + 2] * outer[6 + c] +
        (r === 3 ? outer[9 + c] : 0)
    }
  }
  return out
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag)
  return m ? (m[2] ?? m[3]) : undefined
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

interface Component {
  objectId: string
  path?: string
  transform: Matrix
}
interface ModelObject {
  name: string
  vertices: Float32Array
  triangles: Uint32Array
  components: Component[]
}
interface Model {
  unit: number
  objects: Map<string, ModelObject>
  items: Component[]
}

function parseModel(xml: string): Model {
  const head = /<model\b([^>]*)>/.exec(xml)
  const unit = UNIT_MM[attr(head?.[1] ?? '', 'unit') ?? 'millimeter'] ?? 1
  const objects = new Map<string, ModelObject>()
  const objectRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g
  for (let o = objectRe.exec(xml); o; o = objectRe.exec(xml)) {
    const id = attr(o[1], 'id')
    if (!id) continue
    const body = o[2]
    const verts: number[] = []
    const vertexRe = /<vertex\b([^>]*)>/g
    for (let v = vertexRe.exec(body); v; v = vertexRe.exec(body)) {
      verts.push(Number(attr(v[1], 'x')), Number(attr(v[1], 'y')), Number(attr(v[1], 'z')))
    }
    const tris: number[] = []
    const triangleRe = /<triangle\b([^>]*)>/g
    for (let t = triangleRe.exec(body); t; t = triangleRe.exec(body)) {
      tris.push(Number(attr(t[1], 'v1')), Number(attr(t[1], 'v2')), Number(attr(t[1], 'v3')))
    }
    const components: Component[] = []
    const componentRe = /<component\b([^>]*)>/g
    for (let c = componentRe.exec(body); c; c = componentRe.exec(body)) {
      const objectId = attr(c[1], 'objectid')
      if (!objectId) continue
      components.push({
        objectId,
        path: attr(c[1], '[\\w]+:path') ?? attr(c[1], 'path'),
        transform: matrix(attr(c[1], 'transform'))
      })
    }
    objects.set(id, {
      name: unescapeXml(attr(o[1], 'name') ?? '').trim(),
      vertices: Float32Array.from(verts),
      triangles: Uint32Array.from(tris),
      components
    })
  }
  const items: Component[] = []
  const build = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(xml)?.[1] ?? ''
  const itemRe = /<item\b([^>]*)>/g
  for (let i = itemRe.exec(build); i; i = itemRe.exec(build)) {
    const objectId = attr(i[1], 'objectid')
    if (!objectId || attr(i[1], 'printable') === '0') continue
    items.push({
      objectId,
      path: attr(i[1], '[\\w]+:path') ?? attr(i[1], 'path'),
      transform: matrix(attr(i[1], 'transform'))
    })
  }
  return { unit, objects, items }
}

/**
 * The parts in a 3MF file, each as a triangle soup in millimetres. Every item
 * on the plate is a part; a plate holding one assembly gives that assembly's
 * pieces instead. Empty when the file is not a 3MF or holds no shapes. Pure.
 */
export function readThreeMf(bytes: Uint8Array): ThreeMfPart[] {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, { filter: (f) => /\.(model|rels|config)$/i.test(f.name) })
  } catch {
    return []
  }
  const byName = new Map<string, Uint8Array>()
  for (const [name, data] of Object.entries(files)) byName.set(name.replace(/^\/+/, '').toLowerCase(), data)
  const text = (name: string): string | null => {
    const hit = byName.get(name.replace(/^\/+/, '').toLowerCase())
    return hit ? new TextDecoder().decode(hit) : null
  }
  // The package says which file is the model; fall back to the usual place.
  const rels = text('_rels/.rels') ?? ''
  let rootName: string | undefined
  const relRe = /<Relationship\b([^>]*)>/g
  for (let r = relRe.exec(rels); r; r = relRe.exec(rels)) {
    if (/3dmodel$/i.test(attr(r[1], 'Type') ?? '')) rootName = attr(r[1], 'Target')
  }
  if (!rootName || !text(rootName)) {
    rootName = [...byName.keys()].filter((n) => n.endsWith('.model')).sort((a, b) => a.length - b.length)[0]
  }
  if (!rootName) return []
  const models = new Map<string, Model | null>()
  const model = (name: string): Model | null => {
    const key = name.replace(/^\/+/, '').toLowerCase()
    if (!models.has(key)) {
      const xml = text(key)
      models.set(key, xml ? parseModel(xml) : null)
    }
    return models.get(key) ?? null
  }
  const root = model(rootName)
  if (!root) return []

  // Slicers that keep names out of the model put them in a settings file.
  const settings = text('Metadata/model_settings.config') ?? ''
  const settingName = (id: string): string => {
    const re = new RegExp(`<object\\b[^>]*\\bid\\s*=\\s*"${id}"[^>]*>([\\s\\S]*?)(?:<part\\b|<\\/object>)`)
    const meta = /<metadata\b[^>]*\bkey\s*=\s*"name"[^>]*>/.exec(re.exec(settings)?.[1] ?? '')
    return meta ? unescapeXml(attr(meta[0], 'value') ?? '').trim() : ''
  }

  let budget = MAX_TRIANGLES
  const gather = (file: string, ref: Component, outer: Matrix, out: number[], depth: number): void => {
    const from = ref.path ?? file
    const m = model(from)
    const object = m?.objects.get(ref.objectId)
    if (!m || !object || depth > 16) return
    const at = chain(ref.transform, outer)
    const v = object.vertices
    const count = v.length / 3
    for (let t = 0; t + 2 < object.triangles.length && budget > 0; t += 3, budget--) {
      for (let c = 0; c < 3; c++) {
        const i = object.triangles[t + c]
        if (i >= count) {
          out.push(0, 0, 0)
          continue
        }
        const x = v[i * 3] * m.unit
        const y = v[i * 3 + 1] * m.unit
        const z = v[i * 3 + 2] * m.unit
        // The move part of a transform is in the file's unit too.
        out.push(
          x * at[0] + y * at[3] + z * at[6] + at[9] * m.unit,
          x * at[1] + y * at[4] + z * at[7] + at[10] * m.unit,
          x * at[2] + y * at[5] + z * at[8] + at[11] * m.unit
        )
      }
    }
    for (const child of object.components) gather(from, child, at, out, depth + 1)
  }
  const nameOf = (file: string, ref: Component): string => {
    const object = model(ref.path ?? file)?.objects.get(ref.objectId)
    return object?.name || (ref.path ? '' : settingName(ref.objectId))
  }

  // What counts as a part: each item on the plate, or, when the plate holds a
  // single assembly, each piece of that assembly.
  let refs: { file: string; ref: Component; outer: Matrix }[] = root.items.map((ref) => ({
    file: rootName as string,
    ref,
    outer: IDENTITY
  }))
  if (refs.length === 0) {
    refs = [...root.objects.keys()].map((objectId) => ({
      file: rootName as string,
      ref: { objectId, transform: IDENTITY },
      outer: IDENTITY
    }))
  }
  if (refs.length === 1) {
    const only = refs[0]
    const from = only.ref.path ?? only.file
    const object = model(from)?.objects.get(only.ref.objectId)
    if (object && object.triangles.length === 0 && object.components.length > 1) {
      refs = object.components.map((ref) => ({ file: from, ref, outer: only.ref.transform }))
    }
  }
  const parts: ThreeMfPart[] = []
  for (const { file, ref, outer } of refs) {
    const soup: number[] = []
    gather(file, ref, outer, soup, 0)
    if (soup.length >= 9) parts.push({ name: nameOf(file, ref), positions: Float32Array.from(soup) })
  }
  return parts
}

/**
 * File names for a 3MF's parts: the part's own name where it has one, else the
 * file's name and a number. Never one already `taken` (lower case). Pure.
 */
export function threeMfFileNames(
  file: string,
  parts: readonly { name: string }[],
  taken: ReadonlySet<string>
): string[] {
  const base = file.replace(/\.3mf$/i, '')
  const used = new Set(taken)
  return parts.map((part, i) => {
    const own = part.name
      .replace(/\.(stl|3mf|step|stp|obj)$/i, '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
    const stem = own || (parts.length > 1 ? `${base}-${i + 1}` : base)
    let name = `${stem}.stl`
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${stem}-${n}.stl`
    used.add(name.toLowerCase())
    return name
  })
}
