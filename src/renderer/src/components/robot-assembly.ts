/**
 * ROBOT ASSEMBLY HELPERS (epic #309) — pure text utilities for the pose tool's
 * assembly panel + STL import: reading a URDF's links + the mesh files they use,
 * and appending an imported mesh as a new (loose, unconnected) link. Regex-based
 * (no DOM) so they're cheap to unit-test in a node env.
 */
import type { PrimitiveKind, Vec3 } from './robot-build'
import { isExternalMeshRef, resolveMeshPath } from './robot-mesh'
import { isIdentityRotation, meshRotationRpy, type MeshRotation } from '../../../shared/mesh-rotation'
import { isZeroOffset, meshOffsetXyz, type MeshOffset } from '../../../shared/mesh-offset'

/**
 * The starter URDF for a new robot: a named, EMPTY `<robot>`. There is no
 * placeholder base block — the first part the user adds (a board from
 * Electronics, an imported STL, a simple shape) has no parent, so it becomes the
 * root and therefore the base; everything after it is joined to it. `name` is
 * sanitised to a URDF-safe robot name.
 */
export function blankUrdf(name = 'my_robot'): string {
  const safe = name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'my_robot'
  return (
    `<?xml version="1.0"?>\n` +
    `<!-- New robot: the first part you add becomes the base. -->\n` +
    `<robot name="${safe}">\n` +
    `</robot>\n`
  )
}

/** One link of the model + the visual geometry it uses. */
export interface AssemblyItem {
  link: string
  kind: 'mesh' | 'box' | 'cylinder' | 'sphere' | 'none'
  /** For `kind: 'mesh'`, the mesh filename as written in the URDF. */
  mesh?: string
}

/** The links of a URDF + their visual geometry, in document order. */
export function parseAssembly(urdf: string): AssemblyItem[] {
  const items: AssemblyItem[] = []
  const seen = new Set<string>()
  const openRe = /<link\b([^>]*?)(\/?)>/g
  let m: RegExpExecArray | null
  while ((m = openRe.exec(urdf))) {
    const attrs = m[1]
    const selfClose = m[2] === '/'
    const name = /\bname\s*=\s*"([^"]+)"/.exec(attrs)?.[1]
    if (!name || seen.has(name)) continue
    seen.add(name)
    let body = ''
    if (!selfClose) {
      const end = urdf.indexOf('</link>', openRe.lastIndex)
      body = end >= 0 ? urdf.slice(openRe.lastIndex, end) : ''
    }
    const mesh = /<mesh\b[^>]*\bfilename\s*=\s*"([^"]+)"/i.exec(body)?.[1]
    if (mesh) {
      items.push({ link: name, kind: 'mesh', mesh })
    } else {
      const prim = /<(box|cylinder|sphere)\b/i.exec(body)?.[1]
      items.push({ link: name, kind: (prim?.toLowerCase() as AssemblyItem['kind']) ?? 'none' })
    }
  }
  return items
}

/** The distinct mesh files a URDF references, in first-seen order. */
export function meshFiles(urdf: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const re = /<mesh\b[^>]*\bfilename\s*=\s*"([^"]+)"/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    if (!seen.has(m[1])) {
      seen.add(m[1])
      out.push(m[1])
    }
  }
  return out
}

/** The mesh refs that live OUTSIDE the URDF's folder (#407), each paired with its
 *  resolved absolute path so the caller can copy the file in. In first-seen order. */
export function externalMeshes(urdf: string, baseDir: string): { ref: string; abs: string }[] {
  return meshFiles(urdf)
    .filter((ref) => isExternalMeshRef(ref, baseDir))
    .map((ref) => ({ ref, abs: resolveMeshPath(baseDir, ref) }))
}

/** Rewrite every `<mesh filename="oldRef">` to `newRel` (mirrors addMeshLink's
 *  attribute form). Used after copying an external mesh into the project (#407). */
export function rewriteMeshFilename(urdf: string, oldRef: string, newRel: string): string {
  const re = new RegExp(`(<mesh\\b[^>]*\\bfilename\\s*=\\s*")${escapeRe(oldRef)}(")`, 'gi')
  return urdf.replace(re, `$1${newRel}$2`)
}

/** The root link — one that is never a joint `child` (falls back to the first
 *  link). Used as the parent when attaching an imported mesh. */
export function rootLink(urdf: string): string | undefined {
  const links = parseAssembly(urdf).map((i) => i.link)
  if (links.length === 0) return undefined
  const children = new Set<string>()
  const re = /<child\b[^>]*\blink\s*=\s*"([^"]+)"/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) children.add(m[1])
  return links.find((l) => !children.has(l)) ?? links[0]
}

/** A link name derived from `base`, made XML-safe + unique within the URDF. */
export function uniqueLinkName(urdf: string, base: string): string {
  const existing = new Set(parseAssembly(urdf).map((i) => i.link))
  const safe = base.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'part'
  if (!existing.has(safe)) return safe
  let n = 2
  while (existing.has(`${safe}_${n}`)) n++
  return `${safe}_${n}`
}

/**
 * Append an imported mesh to a URDF as a new link, attached to the current base
 * with a **fixed (but movable) joint** at a **staggered** origin so it doesn't pile
 * onto the base at the origin. The joint gives it its OWN scene-graph identity —
 * urdf-loader collapses ALL rootless links into one node (they'd co-select /
 * "fuse"), so every part except the single base root must be a joint child. The
 * part is freely re-homable (drag it, or re-joint it into the chain). The very
 * first link of an empty URDF becomes the root (no joint). `meshRel` is relative
 * to the URDF folder. Returns the new URDF text + the created link name.
 */
/**
 * The import scale for a mesh (#406): an explicit `meshScale` wins, then declared
 * `meshUnits` (`mm` → 0.001, `m` → 1), then a bounding-box heuristic (a part more
 * than ~3 URDF-metres across was surely authored in millimetres → 0.001), else 1.
 * Mirrors `handleImportStl`'s mm→m guess so a library-dropped mesh loads sane.
 */
export function meshImportScale(
  opts: { meshScale?: number; meshUnits?: 'mm' | 'm' },
  maxDim?: number
): number {
  if (typeof opts.meshScale === 'number' && opts.meshScale > 0) return opts.meshScale
  if (opts.meshUnits === 'mm') return 0.001
  if (opts.meshUnits === 'm') return 1
  if (typeof maxDim === 'number' && maxDim > 3) return 0.001
  return 1
}

/**
 * The `<origin>` line a mesh visual needs to carry the part's stored corrections
 * — its orientation (#741) and its position (#788) — or `''` when there is
 * nothing to correct.
 *
 * It goes on the **visual**, not on the placement joint (Kevin's call on #741):
 * the corrections describe the MESH — "this STL was authored lying on its side,
 * with its origin on a build-plate corner" — so they must stay attached to the
 * mesh. On the joint they would fight the user the moment they re-joint the part
 * in Build, and would be silently lost if the joint were ever rebuilt. Emitting
 * nothing when BOTH are identity keeps every URDF this has ever written
 * byte-identical.
 *
 * ONE ORDER, EVERYWHERE. URDF defines `<origin xyz rpy>` as rotate-by-rpy then
 * translate-by-xyz, both in the link frame — which is exactly the order
 * `mesh-offset.ts` specifies and the two three.js views apply (a `THREE.Group`
 * composes `T · R · S`, so its `position` is applied after its `rotation`). That
 * is why the offset is written out with no compensation term: it is the stored
 * millimetres ÷ 1000 and nothing else. Introduce a compensation here and the
 * editor stage, the catalog turntable and Build would each need the same one.
 */
export function meshVisualOrigin(
  rotation?: MeshRotation | null,
  indent = '      ',
  offset?: MeshOffset | null
): string {
  if (isIdentityRotation(rotation) && isZeroOffset(offset)) return ''
  return `${indent}<origin xyz="${meshOffsetXyz(offset)}" rpy="${meshRotationRpy(rotation)}"/>\n`
}

export function addMeshLink(
  urdf: string,
  opts: {
    meshRel: string
    linkBase: string
    scale?: number
    parent?: string
    /** Joint origin in metres (#716: the mirrored board position). Absent ⇒ the
     *  legacy X-stagger, so imports still land beside the base, not on it. */
    at?: [number, number, number]
    /** The part's stored mesh orientation in degrees (#741) — written as the
     *  VISUAL's origin rpy, so a mesh that was authored on its side stands up.
     *  Absent/identity ⇒ no `<origin>` at all. */
    rotation?: MeshRotation | null
    /** The part's stored mesh position in millimetres (#788) — written as the
     *  VISUAL's origin xyz (÷1000), applied AFTER the rotation, so a mesh whose
     *  origin was a build-plate corner lands where the part says. */
    offset?: MeshOffset | null
    /** A colour for viewers that can't read the model's own (0..1 rgb). A DAE
     *  carries its colours, so Build ignores this for one. */
    rgb?: [number, number, number]
    /** Only parked, not joined to anything yet ({@link LOOSE_NOTE}). */
    loose?: boolean
  }
): { urdf: string; link: string } {
  // Attach under the UI's chosen base if given (it can differ from the doc-first
  // root in a transitional multi-root URDF); else the sole/first root.
  const parent = opts.parent ?? rootLink(urdf)
  const name = uniqueLinkName(urdf, opts.linkBase)
  // A `scale` normalises a mesh authored in different units (e.g. mm → m).
  const s = opts.scale && opts.scale !== 1 ? ` scale="${fmtNum(opts.scale)} ${fmtNum(opts.scale)} ${fmtNum(opts.scale)}"` : ''
  // Stagger each new part along X (by the current link count) so imports land beside
  // the base rather than co-located at (0,0,0) where they'd look fused.
  const origin = opts.at ?? [0.08 * parseAssembly(urdf).length, 0, 0]
  const joint = parent
    ? `  <joint name="${uniqueJointName(urdf, `${name}_joint`)}" type="fixed">\n` +
      (opts.loose ? LOOSE_NOTE : '') +
      `    <parent link="${parent}"/>\n` +
      `    <child link="${name}"/>\n` +
      `    <origin xyz="${fmtVec(origin)}" rpy="0 0 0"/>\n` +
      `  </joint>\n`
    : '' // first link of an empty URDF is the root — no joint
  const block =
    `  <link name="${name}">\n` +
    `    <visual>\n` +
    meshVisualOrigin(opts.rotation, '      ', opts.offset) +
    `      <geometry><mesh filename="${opts.meshRel}"${s}/></geometry>\n` +
    (opts.rgb
      ? `      <material name="${name}_color"><color rgba="${opts.rgb.map(fmtNum).join(' ')} 1"/></material>\n`
      : '') +
    `    </visual>\n` +
    `  </link>\n` +
    joint
  const idx = urdf.lastIndexOf('</robot>')
  const next = idx < 0 ? `${urdf.trimEnd()}\n${block}` : urdf.slice(0, idx) + block + urdf.slice(idx)
  return { urdf: next, link: name }
}

/** The stand-in box's `<visual>`, resting on the link's own origin. */
function boxVisual(
  link: string,
  size: [number, number, number],
  rgb: [number, number, number]
): string {
  return (
    `<visual>\n` +
    `      <origin xyz="0 0 ${fmtNum(size[2] / 2)}" rpy="0 0 0"/>\n` +
    `      <geometry><box size="${fmtVec(size)}"/></geometry>\n` +
    `      <material name="${link}_placeholder"><color rgba="${fmtVec(rgb)} 1"/></material>\n` +
    `    </visual>`
  )
}

/**
 * Append a FOOTPRINT-BOX link (#716, epic #720): the Build-workspace stand-in for
 * a part with no mesh — still most of the standard library (#715). A `<box>`
 * primitive sized from the part's real 2-D dimensions keeps CoM and
 * support-polygon geometry meaningful; the per-visual `<material>` colour keeps
 * the scene recognisable (a desaturated take on the part's PCB colour, so it
 * reads as a stand-in next to a real mesh). The box visual is raised by half its
 * height so the LINK origin sits at the part's base — a link placed at z=0 rests
 * ON the ground plane instead of being buried waist-deep in it.
 *
 * Same joint rules as {@link addMeshLink}: every non-first link gets a fixed
 * joint (rootless links fuse in urdf-loader), `at` places it, else the stagger.
 */
export function addBoxLink(
  urdf: string,
  opts: {
    linkBase: string
    /** Box size in METRES: [x (width), y (depth), z (height)]. */
    size: [number, number, number]
    /** Visual colour, 0..1 rgb. Absent ⇒ a neutral grey. */
    rgb?: [number, number, number]
    parent?: string
    /** Joint origin in metres; absent ⇒ the legacy X-stagger. */
    at?: [number, number, number]
    /** Only parked, not joined to anything yet ({@link LOOSE_NOTE}). */
    loose?: boolean
  }
): { urdf: string; link: string } {
  const parent = opts.parent ?? rootLink(urdf)
  const name = uniqueLinkName(urdf, opts.linkBase)
  const origin = opts.at ?? [0.08 * parseAssembly(urdf).length, 0, 0]
  const joint = parent
    ? `  <joint name="${uniqueJointName(urdf, `${name}_joint`)}" type="fixed">\n` +
      (opts.loose ? LOOSE_NOTE : '') +
      `    <parent link="${parent}"/>\n` +
      `    <child link="${name}"/>\n` +
      `    <origin xyz="${fmtVec(origin)}" rpy="0 0 0"/>\n` +
      `  </joint>\n`
    : ''
  const block =
    `  <link name="${name}">\n` +
    `    ${boxVisual(name, opts.size, opts.rgb ?? [0.55, 0.55, 0.55])}\n` +
    `  </link>\n` +
    joint
  const idx = urdf.lastIndexOf('</robot>')
  const next = idx < 0 ? `${urdf.trimEnd()}\n${block}` : urdf.slice(0, idx) + block + urdf.slice(idx)
  return { urdf: next, link: name }
}

/**
 * The **root** links (never a joint's `<child>`), optionally excluding `base`. A
 * well-formed robot has exactly one root (the base); this enumerates them so the UI
 * can find the base / detect a stray extra root.
 */
export function looseLinks(urdf: string, base?: string | null): string[] {
  const links = parseAssembly(urdf).map((i) => i.link)
  const children = new Set<string>()
  const re = /<child\b[^>]*\blink\s*=\s*"([^"]+)"/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) children.add(m[1])
  return links.filter((l) => !children.has(l) && l !== base)
}

/**
 * The link the hierarchy treats as the BASE — the anchor everything hangs off,
 * marked with the anchor glyph and used as {@link buildChainTree}'s root.
 *
 * The user's `chosen` base wins while it is still a root; a single-tree robot
 * uses its sole root; several roots with no choice honour the conventional
 * `base_link` (the new-robot starter's base), else null — meaning "several loose
 * parts, no base picked yet", which the Build panel prompts about.
 *
 * Lives here beside {@link looseLinks} because BOTH workspaces need it now
 * (#718): the Build view had this rule inline, and the Electronics hierarchy has
 * to agree with it exactly or the two trees would disagree about the base.
 */
export function effectiveBaseLink(urdf: string, chosen?: string | null): string | null {
  const roots = looseLinks(urdf)
  if (chosen && roots.includes(chosen)) return chosen
  if (roots.length === 1) return roots[0]
  return roots.includes('base_link') ? 'base_link' : null
}

/**
 * Rename a link everywhere it's referenced: its `<link name="…">` and every
 * joint's `<parent link="…">` / `<child link="…">`. `to` is sanitised to an
 * XML-safe name, made unique (a collision with another link bumps a suffix); a
 * rename to the same name is a no-op. Returns the new URDF + the final name.
 */
export function renameLink(urdf: string, from: string, to: string): { urdf: string; name: string } {
  const safe = to.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'part'
  if (safe === from) return { urdf, name: from }
  const existing = new Set(parseAssembly(urdf).map((i) => i.link))
  existing.delete(from)
  let name = safe
  let n = 2
  while (existing.has(name)) name = `${safe}_${n++}`
  // URDF link references are case-SENSITIVE — match the link def + its joint refs
  // with the same case so a rename can't rewrite a different-cased link's joints.
  const e = escapeRe(from)
  const out = urdf
    .replace(new RegExp(`(<link\\b[^>]*\\bname\\s*=\\s*")${e}(")`, 'g'), `$1${name}$2`)
    .replace(new RegExp(`(<parent\\b[^>]*\\blink\\s*=\\s*")${e}(")`, 'g'), `$1${name}$2`)
    .replace(new RegExp(`(<child\\b[^>]*\\blink\\s*=\\s*")${e}(")`, 'g'), `$1${name}$2`)
  return { urdf: out, name }
}

// ── Primitive builder (#315a) ────────────────────────────────────────────────

/** A primitive link's geometry, read from / written to the URDF. Sizes in metres:
 *  box `dims=[x,y,z]`, cylinder `[radius,length]`, sphere `[radius]`. */
export interface PrimitiveGeom {
  kind: PrimitiveKind
  dims: number[]
  /** The visual `<origin xyz>` (default [0,0,0]). */
  origin: [number, number, number]
}

/** Compact metre formatter — up to 4 dp, trailing zeros stripped (`0.05`, `0.1`). */
function fmtNum(n: number): string {
  return (Math.round(n * 1e4) / 1e4).toString()
}
function fmtVec(v: readonly number[]): string {
  return v.map(fmtNum).join(' ')
}
function parseVec3(s: string): [number, number, number] {
  const p = s.trim().split(/\s+/).map(Number)
  return [p[0] || 0, p[1] || 0, p[2] || 0]
}
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Matches the `<child>` tag of the joint that holds `link`. Exact, capitals and
 *  all: `Right_Foot` and `right_foot` can be two parts of the same robot. */
const childRef = (link: string): RegExp =>
  new RegExp(`<child\\b[^>]*\\blink\\s*=\\s*"${escapeRe(link)}"`)

/** The `<link name="X"> … </link>` span in the text (byte offsets), or null. */
function linkSpan(
  urdf: string,
  name: string
): { start: number; end: number; bodyStart: number; bodyEnd: number } | null {
  const re = /<link\b([^>]*?)(\/?)>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    const nm = /\bname\s*=\s*"([^"]+)"/.exec(m[1])?.[1]
    if (nm !== name) continue
    const openEnd = re.lastIndex
    if (m[2] === '/') return { start: m.index, end: openEnd, bodyStart: openEnd, bodyEnd: openEnd }
    const close = urdf.indexOf('</link>', openEnd)
    if (close < 0) return null
    return { start: m.index, end: close + 7, bodyStart: openEnd, bodyEnd: close }
  }
  return null
}

/** The `<box|cylinder|sphere .../>` tag for a primitive. */
function primitiveTag(kind: PrimitiveKind, dims: readonly number[]): string {
  if (kind === 'cylinder') return `<cylinder radius="${fmtNum(dims[0])}" length="${fmtNum(dims[1])}"/>`
  if (kind === 'sphere') return `<sphere radius="${fmtNum(dims[0])}"/>`
  return `<box size="${fmtVec(dims)}"/>`
}

/** Sensible kid-friendly starter size (metres) per kind. */
export function defaultPrimitiveDims(kind: PrimitiveKind): number[] {
  if (kind === 'cylinder') return [0.02, 0.06]
  if (kind === 'sphere') return [0.03]
  return [0.04, 0.04, 0.04]
}

/** Ensure a `<material name="X">` DEFINITION exists (a bare ref renders default). */
function ensureMaterial(urdf: string, name: string): string {
  if (new RegExp(`<material\\b[^>]*\\bname\\s*=\\s*"${name}"[^>]*>[\\s\\S]*?</material>`).test(urdf)) {
    return urdf
  }
  const def = `  <material name="${name}"><color rgba="0.62 0.65 0.69 1"/></material>\n`
  const m = /<robot\b[^>]*>/i.exec(urdf)
  return m ? urdf.slice(0, m.index + m[0].length) + '\n' + def + urdf.slice(m.index + m[0].length) : def + urdf
}

/** The first `<visual> … </visual>` sub-span within a link body, or null. Scopes
 *  edits to the VISUAL (never a sibling `<collision>`, which also has geometry). */
function visualSlice(body: string): { start: number; end: number } | null {
  const open = /<visual\b[^>]*>/i.exec(body)
  if (!open) return null
  const close = body.indexOf('</visual>', open.index + open[0].length)
  if (close < 0) return null
  return { start: open.index, end: close + 9 }
}

/** Read a primitive link's geometry + visual origin, or null (mesh/none link). */
export function readPrimitive(urdf: string, link: string): PrimitiveGeom | null {
  const span = linkSpan(urdf, link)
  if (!span) return null
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vs = visualSlice(body)
  if (!vs) return null
  const visual = body.slice(vs.start, vs.end)
  const originM = /<origin\b[^>]*\bxyz\s*=\s*"([^"]+)"/i.exec(visual)
  const origin = originM ? parseVec3(originM[1]) : ([0, 0, 0] as [number, number, number])
  const box = /<box\b[^>]*\bsize\s*=\s*"([^"]+)"/i.exec(visual)
  if (box) return { kind: 'box', dims: parseVec3(box[1]), origin }
  const cyl = /<cylinder\b[^>]*>/i.exec(visual)?.[0]
  if (cyl) {
    const r = Number(/\bradius\s*=\s*"([^"]+)"/i.exec(cyl)?.[1])
    const l = Number(/\blength\s*=\s*"([^"]+)"/i.exec(cyl)?.[1])
    return { kind: 'cylinder', dims: [r || 0, l || 0], origin }
  }
  const sph = /<sphere\b[^>]*\bradius\s*=\s*"([^"]+)"/i.exec(visual)
  if (sph) return { kind: 'sphere', dims: [Number(sph[1]) || 0], origin }
  return null
}

/** Rewrite ONLY the primitive geometry tag inside a link's VISUAL (any kind, any
 *  self-closing or open/close form). */
export function setPrimitiveSize(urdf: string, link: string, dims: readonly number[]): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vs = visualSlice(body)
  if (!vs) return urdf
  const visual = body
    .slice(vs.start, vs.end)
    .replace(/<(box|cylinder|sphere)\b[\s\S]*?(?:\/>|<\/\1>)/i, (_full, kind) =>
      primitiveTag(kind.toLowerCase() as PrimitiveKind, dims)
    )
  const nextBody = body.slice(0, vs.start) + visual + body.slice(vs.end)
  return urdf.slice(0, span.bodyStart) + nextBody + urdf.slice(span.bodyEnd)
}

/** `#rrggbb` (or `#rgb`) → a URDF rgba float string `"r g b 1"` (0–1, ≤4 dp). */
function hexToRgba(hex: string): string {
  const h = hex.replace(/^#/, '')
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const chan = (i: number): number => parseInt(n.slice(i, i + 2), 16) / 255
  return `${fmtNum(chan(0))} ${fmtNum(chan(2))} ${fmtNum(chan(4))} 1`
}
/** A URDF rgba float string → `#rrggbb` (alpha ignored). null if unparseable. */
function rgbaToHex(rgba: string): string | null {
  const p = rgba.trim().split(/\s+/).map(Number)
  if (p.length < 3 || p.slice(0, 3).some((x) => !Number.isFinite(x))) return null
  const b = (x: number): string =>
    Math.round(Math.min(1, Math.max(0, x)) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${b(p[0])}${b(p[1])}${b(p[2])}`
}

/** Colour a link by giving its (first) visual its OWN inline material (#rrggbb).
 *  Scoped to the link like setPrimitiveSize; urdf-loader renders inline `<material>`
 *  colours, so it round-trips in the `.urdf` with no separate metadata layer (#405). */
export function setLinkColor(urdf: string, link: string, hex: string): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vs = visualSlice(body)
  if (!vs) return urdf
  const tag = `<material name="${link}__col"><color rgba="${hexToRgba(hex)}"/></material>`
  const matRe = /<material\b[^>]*\/>|<material\b[^>]*>[\s\S]*?<\/material>/i
  let visual = body.slice(vs.start, vs.end)
  visual = matRe.test(visual)
    ? visual.replace(matRe, tag)
    : visual.replace(/<\/visual>/i, `  ${tag}\n    </visual>`)
  const nextBody = body.slice(0, vs.start) + visual + body.slice(vs.end)
  return urdf.slice(0, span.bodyStart) + nextBody + urdf.slice(span.bodyEnd)
}

/** The text inside a robot-scope `<material name>` definition, or null if there is none.
 *  It must be a real open+close block (not self-closing, `(?<!/)>`), and the capture
 *  stops at that block's OWN `</material>`, so a colourless definition can't grab a
 *  later link's colour. */
function materialDefinition(urdf: string, name: string): string | null {
  return (
    new RegExp(
      `<material\\b[^>]*\\bname\\s*=\\s*"${escapeRe(name)}"[^>]*(?<!/)>([\\s\\S]*?)</material>`,
      'i'
    ).exec(urdf)?.[1] ?? null
  )
}

const RGBA_RE = /<color\b[^>]*\brgba\s*=\s*"([^"]+)"/i

/** The `rgba` text a `<visual>` is coloured with: its inline `<color>`, or the
 *  robot-scope material it references. Null when it has no colour of its own. */
function visualRgba(urdf: string, visual: string): string | null {
  const block = /<material\b[^>]*(?<!\/)>([\s\S]*?)<\/material>/i.exec(visual)
  const inline = block && RGBA_RE.exec(block[1])?.[1]
  if (inline) return inline
  const ref = /<material\b[^>]*\bname\s*=\s*"([^"]+)"/i.exec(visual)?.[1]
  const def = ref ? materialDefinition(urdf, ref) : null
  return (def && RGBA_RE.exec(def)?.[1]) || null
}

/** A link's visual colour as `#rrggbb` — its inline `<color>`, or the robot-scope
 *  `<material name>` it references — or null when it has no visual / no colour. */
export function readLinkColor(urdf: string, link: string): string | null {
  const span = linkSpan(urdf, link)
  if (!span) return null
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vs = visualSlice(body)
  if (!vs) return null
  const rgba = visualRgba(urdf, body.slice(vs.start, vs.end))
  return rgba ? rgbaToHex(rgba) : null
}

/** Whether a visual takes its colour from the URDF: a primitive or an STL. Collada
 *  meshes bring their own materials. */
const takesUrdfColor = (visual: string): boolean =>
  /<(box|cylinder|sphere)\b/i.test(visual) || /\bfilename\s*=\s*"[^"]*\.stl"/i.test(visual)

/** Every link whose colour can be repainted on a model that is already on screen,
 *  with the colour it should have now (null = none given). */
export function linkPaints(urdf: string): { link: string; hex: string | null }[] {
  const out: { link: string; hex: string | null }[] = []
  for (const m of urdf.matchAll(LINK_BLOCK_RE)) {
    const link = /\bname\s*=\s*"([^"]+)"/i.exec(m[1])?.[1]
    const vs = visualSlice(m[2])
    if (!link || !vs) continue
    const visual = m[2].slice(vs.start, vs.end)
    if (!takesUrdfColor(visual)) continue
    const rgba = visualRgba(urdf, visual)
    out.push({ link, hex: rgba ? rgbaToHex(rgba) : null })
  }
  return out
}

const LINK_BLOCK_RE = /<link\b([^>]*)(?<!\/)>([\s\S]*?)<\/link>/gi

/** The document with every repaintable link's colour taken out. Two versions of a
 *  robot that differ only in part colours give the same text, so the 3-D view can
 *  repaint the parts in place instead of loading the whole model again. Anything a
 *  repaint can't reproduce (see-through or textured materials) is left in. */
export function withoutLinkColors(urdf: string): string {
  return urdf.replace(LINK_BLOCK_RE, (whole: string, attrs: string, body: string) => {
    const vs = visualSlice(body)
    if (!vs) return whole
    const visual = body.slice(vs.start, vs.end)
    if (!takesUrdfColor(visual)) return whole
    const mat = /<material\b[^>]*\/>|<material\b[^>]*>[\s\S]*?<\/material>/i.exec(visual)?.[0] ?? ''
    const ref = /\bname\s*=\s*"([^"]+)"/i.exec(mat)?.[1]
    const source = mat + ((ref && materialDefinition(urdf, ref)) || '')
    const alpha = Number((visualRgba(urdf, visual) ?? '').trim().split(/\s+/)[3] ?? 1)
    if (/<texture\b/i.test(source) || alpha !== 1) return whole
    const plain = visual.replace(mat, '').replace(/>\s+</g, '><')
    return `<link${attrs}>${body.slice(0, vs.start)}${plain}${body.slice(vs.end)}</link>`
  })
}

/** Distinct link colours in the model, for the quick-pick swatches (#405).
 *  `exclude` drops one link (the one being edited) so the picker offers the colours
 *  of the OTHER links only. */
export function collectLinkColors(urdf: string, exclude?: string): string[] {
  const seen = new Set<string>()
  for (const it of parseAssembly(urdf)) {
    if (it.link === exclude) continue
    const c = readLinkColor(urdf, it.link)
    if (c) seen.add(c)
  }
  return [...seen]
}

/** Read a link's `<visual><origin>` (xyz + rpy), for ANY geometry (mesh included),
 *  or null when the link has no visual. */
export function readVisualOrigin(
  urdf: string,
  link: string
): { xyz: [number, number, number]; rpy: [number, number, number] } | null {
  const span = linkSpan(urdf, link)
  if (!span) return null
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vs = visualSlice(body)
  if (!vs) return null
  const visual = body.slice(vs.start, vs.end)
  const x = /<origin\b[^>]*\bxyz\s*=\s*"([^"]+)"/i.exec(visual)
  const r = /<origin\b[^>]*\brpy\s*=\s*"([^"]+)"/i.exec(visual)
  return { xyz: x ? parseVec3(x[1]) : [0, 0, 0], rpy: r ? parseVec3(r[1]) : [0, 0, 0] }
}

/** Insert-or-replace a link's `<visual><origin>` (keeps the opposite face put).
 *  `rpy` defaults to zero; pass it to also orient the visual. Handles both the
 *  self-closing and open `<origin>…</origin>` tag forms. */
export function setVisualOrigin(
  urdf: string,
  link: string,
  xyz: readonly [number, number, number],
  rpy: readonly [number, number, number] = [0, 0, 0]
): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vs = visualSlice(body)
  if (!vs) return urdf
  const tag = `<origin xyz="${fmtVec(xyz)}" rpy="${fmtVec(rpy)}"/>`
  const originRe = /<origin\b[^>]*\/>|<origin\b[^>]*>[\s\S]*?<\/origin>/i
  let visual = body.slice(vs.start, vs.end)
  if (originRe.test(visual)) visual = visual.replace(originRe, tag)
  else visual = visual.replace(/<visual\b[^>]*>/i, (v) => `${v}\n      ${tag}`)
  const nextBody = body.slice(0, vs.start) + visual + body.slice(vs.end)
  return urdf.slice(0, span.bodyStart) + nextBody + urdf.slice(span.bodyEnd)
}

/**
 * A link's `<inertial>` data, in URDF's own units (#553, epic #535 §1).
 *
 * The inertia tensor is deferred — static stability and starting-gain maths
 * don't need it, so {@link setInertial} writes a placeholder identity and this
 * type doesn't surface it. Only mass + CoM matter here.
 */
export interface InertialSpec {
  /**
   * Link mass in **kilograms** — URDF `<mass value>` is SI, per the spec this
   * epic is populating (not inventing). Editor UI works in grams and the parts
   * library stores `mass_g`; both convert at their boundary, they do NOT change
   * what lands in the `.urdf`.
   */
  mass: number
  /** Centre-of-mass origin in the link frame, **metres** (URDF `<origin xyz>`). */
  com: [number, number, number]
}

/** The `<inertial> … </inertial>` (or self-closing `<inertial/>`) sub-span of a
 *  link body, byte offsets, or null. Scopes edits so a mass write never touches
 *  a sibling `<visual>`/`<collision>`. */
function inertialSlice(body: string): { start: number; end: number } | null {
  const open = /<inertial\b[^>]*?(\/?)>/i.exec(body)
  if (!open) return null
  if (open[1] === '/') return { start: open.index, end: open.index + open[0].length }
  const close = body.indexOf('</inertial>', open.index + open[0].length)
  if (close < 0) return null
  return { start: open.index, end: close + 11 }
}

/**
 * Read a link's mass + CoM, or null when it carries no usable `<inertial>`.
 *
 * AUTHORITY: this regex reader is authoritative for the editor's read-your-own-
 * write. `urdf-loader` ALSO parses `<inertial>` into `robot.links[name].inertial`
 * for the live scene (URDFLoader.js), but only on a full reload, so the text is
 * the live source of truth while editing — same as every other `read*` here.
 * The two agree on well-formed URDF; they diverge only on malformed input, where
 * the loader coerces a bad `value` to 0 and this returns null ("no data") so the
 * editor shows the field as unset rather than a spurious 0 kg.
 */
export function readInertial(urdf: string, link: string): InertialSpec | null {
  const span = linkSpan(urdf, link)
  if (!span) return null
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const is = inertialSlice(body)
  if (!is) return null
  const block = body.slice(is.start, is.end)
  const massM = /<mass\b[^>]*\bvalue\s*=\s*"([^"]+)"/i.exec(block)
  if (!massM) return null
  const mass = Number(massM[1])
  if (!Number.isFinite(mass)) return null
  const originM = /<origin\b[^>]*\bxyz\s*=\s*"([^"]+)"/i.exec(block)
  return { mass, com: originM ? parseVec3(originM[1]) : [0, 0, 0] }
}

/** Multi-line `<inertial>` block, 4-space link-body indentation, identity
 *  inertia placeholder (deferred — see {@link InertialSpec}). */
function renderInertial(spec: InertialSpec): string {
  return (
    `<inertial>\n` +
    `      <origin xyz="${fmtVec(spec.com)}" rpy="0 0 0"/>\n` +
    `      <mass value="${fmtNum(spec.mass)}"/>\n` +
    `      <inertia ixx="1" ixy="0" ixz="0" iyy="1" iyz="0" izz="1"/>\n` +
    `    </inertial>`
  )
}

/**
 * Insert-or-replace a link's `<inertial>` (mass + CoM), scoped to that link.
 *
 * Replaces an existing block in place; otherwise inserts at the TOP of the link
 * body (URDF convention: inertial before visual/collision). Only the inertial
 * block is rewritten — surrounding tags and their whitespace are untouched, so
 * `urdfHash()` sees a real change on a mass edit but nothing spurious elsewhere.
 */
export function setInertial(urdf: string, link: string, spec: InertialSpec): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const block = renderInertial(spec)
  const is = inertialSlice(body)
  const nextBody = is
    ? body.slice(0, is.start) + block + body.slice(is.end)
    : `\n    ${block}` + body
  return urdf.slice(0, span.bodyStart) + nextBody + urdf.slice(span.bodyEnd)
}

/** Remove a link's `<inertial>` (the "mass cleared" path). No-op when absent. */
export function removeInertial(urdf: string, link: string): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const is = inertialSlice(body)
  if (!is) return urdf
  // Also swallow the blank line the inserted block left behind, if present.
  let start = is.start
  const before = body.slice(0, start)
  const trimmed = before.replace(/\n[ \t]*$/, '')
  start = trimmed.length
  const nextBody = body.slice(0, start) + body.slice(is.end)
  return urdf.slice(0, span.bodyStart) + nextBody + urdf.slice(span.bodyEnd)
}

/** Read the joint whose `<child>` is `childLink`, or null (e.g. the root link has
 *  none — the move tool uses that to refuse moving the base). */
/** The four joint types the builder can author (a subset of the URDF set). */
export type JointType = 'fixed' | 'revolute' | 'continuous' | 'prismatic'
const JOINT_TYPES: readonly string[] = ['fixed', 'revolute', 'continuous', 'prismatic']

export interface JointDef {
  name: string
  parent: string
  type: JointType
  xyz: Vec3
  rpy: Vec3
  /** The rotation/slide axis, or null for a fixed joint (no `<axis>`). */
  axis: Vec3 | null
  /** Native lower/upper (rad for revolute, m for prismatic); null when absent. */
  limit: { lower: number; upper: number } | null
  /** A `<mimic>` coupling (`value = multiplier·master + offset`), or null. */
  mimic: { joint: string; multiplier: number; offset: number } | null
  /** True when the joint only parks the part ({@link LOOSE_NOTE}). */
  loose?: boolean
}

/**
 * The note inside a `<joint>` that says it only PARKS a part: the part was placed,
 * or freed by deleting its joint, and nobody has joined it to anything. It still
 * needs a joint (the loader fuses rootless links), so without the note a parked
 * part and a joined one look the same. A comment, so other URDF readers skip it,
 * and it lives in the document so undo brings it back with the joint. Joining the
 * part or choosing how it moves rewrites the joint and drops the note.
 */
const LOOSE_NOTE = '    <!-- snakie: not joined -->\n'
const LOOSE_RE = /<!--\s*snakie: not joined\s*-->/i

/** A joint definition that also carries its child link (from `readAllJoints`). */
export interface JointFull extends JointDef {
  child: string
}

/** Parse one `<joint>` from its opening attrs + inner body. */
function parseJoint(attrs: string, body: string): JointFull {
  const originM = /<origin\b[^>]*\bxyz\s*=\s*"([^"]+)"/i.exec(body)
  const rpyM = /<origin\b[^>]*\brpy\s*=\s*"([^"]+)"/i.exec(body)
  const axisM = /<axis\b[^>]*\bxyz\s*=\s*"([^"]+)"/i.exec(body)
  const limM = /<limit\b([^>]*?)\/?>/i.exec(body)
  const lower = limM ? /\blower\s*=\s*"([^"]+)"/.exec(limM[1])?.[1] : undefined
  const upper = limM ? /\bupper\s*=\s*"([^"]+)"/.exec(limM[1])?.[1] : undefined
  const mimM = /<mimic\b([^>]*?)\/?>/i.exec(body)
  const typeRaw = /\btype\s*=\s*"([^"]+)"/.exec(attrs)?.[1] ?? 'fixed'
  return {
    name: /\bname\s*=\s*"([^"]+)"/.exec(attrs)?.[1] ?? '',
    type: (JOINT_TYPES.includes(typeRaw) ? typeRaw : 'fixed') as JointType,
    parent: /<parent\b[^>]*\blink\s*=\s*"([^"]+)"/i.exec(body)?.[1] ?? '',
    child: /<child\b[^>]*\blink\s*=\s*"([^"]+)"/i.exec(body)?.[1] ?? '',
    xyz: originM ? parseVec3(originM[1]) : [0, 0, 0],
    rpy: rpyM ? parseVec3(rpyM[1]) : [0, 0, 0],
    axis: axisM ? parseVec3(axisM[1]) : null,
    limit: lower != null && upper != null ? { lower: Number(lower), upper: Number(upper) } : null,
    mimic: mimM
      ? {
          joint: /\bjoint\s*=\s*"([^"]+)"/.exec(mimM[1])?.[1] ?? '',
          multiplier: Number(/\bmultiplier\s*=\s*"([^"]+)"/.exec(mimM[1])?.[1] ?? '1'),
          offset: Number(/\boffset\s*=\s*"([^"]+)"/.exec(mimM[1])?.[1] ?? '0')
        }
      : null,
    ...(LOOSE_RE.test(body) ? { loose: true } : {})
  }
}

/** The full definition of the joint whose CHILD is `childLink`, or null (root). */
export function readJoint(urdf: string, childLink: string): JointDef | null {
  const re = /<joint\b([^>]*)>([\s\S]*?)<\/joint>/gi
  const childRe = childRef(childLink)
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    if (childRe.test(m[2])) return parseJoint(m[1], m[2])
  }
  return null
}

/** Every `<joint>` in the model (with its child link), in document order. */
export function readAllJoints(urdf: string): JointFull[] {
  const re = /<joint\b([^>]*)>([\s\S]*?)<\/joint>/gi
  const out: JointFull[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    const j = parseJoint(m[1], m[2])
    if (j.child) out.push(j)
  }
  return out
}

/**
 * Each movable joint's limit in DISPLAY units — degrees for a rotating joint,
 * millimetres for a sliding one — keyed by joint name (`{ base_joint: { min: -90,
 * max: 90 } }`). Only joints that declare a `<limit>` are included. Used to seed a
 * new servo↔joint binding's joint range from the joint's REAL travel, so the servo
 * maps onto exactly what the model can do (a hard-coded 0…180 default made the
 * 3-D model clamp when the joint was limited to, say, ±90°).
 */
export function jointDisplayLimits(urdf: string): Record<string, { min: number; max: number }> {
  const out: Record<string, { min: number; max: number }> = {}
  for (const j of readAllJoints(urdf)) {
    if (!j.limit || !j.name) continue
    // rad → deg for revolute/continuous; m → mm for prismatic. (Fixed joints have
    // no meaningful travel, but they carry no `<limit>` anyway.)
    const scale = j.type === 'prismatic' ? 1000 : 180 / Math.PI
    const round2 = (n: number): number => Math.round(n * 100) / 100 // 1.5708 rad → 90, not 89.9954
    out[j.name] = { min: round2(j.limit.lower * scale), max: round2(j.limit.upper * scale) }
  }
  return out
}

/** One row of the kinematic chain view (#354): a link, its depth in the tree, and
 *  the joint that attaches it to its parent (null for the base / a loose root). */
export interface ChainNode {
  link: string
  depth: number
  kind: AssemblyItem['kind']
  mesh?: string
  /** The joint connecting this link to its parent — null for the base / a loose root. */
  joint: JointFull | null
  isBase: boolean
  /** Not reachable from the base — a stray import / detached sub-assembly. */
  loose: boolean
  childCount: number
}

/**
 * Flatten the kinematic hierarchy for the build panel (#354): the base's subtree
 * first (base at depth 0, children indented via child joints, document order among
 * siblings), then every DETACHED part/sub-assembly as its own depth-0 root marked
 * `loose`. Pure — derived from the parsed links + joints, so it's cheap to test and
 * cycle-safe (a malformed loop can't recurse forever).
 */
export function buildChainTree(
  assembly: AssemblyItem[],
  joints: JointFull[],
  base: string | null
): ChainNode[] {
  const info = new Map(assembly.map((it) => [it.link, it]))
  const kids = new Map<string, JointFull[]>() // parent link → its child joints (doc order)
  const isChild = new Set<string>()
  for (const j of joints) {
    const list = kids.get(j.parent)
    if (list) list.push(j)
    else kids.set(j.parent, [j])
    isChild.add(j.child)
  }
  const out: ChainNode[] = []
  const seen = new Set<string>()
  const walk = (link: string, depth: number, joint: JointFull | null, loose: boolean): void => {
    if (seen.has(link)) return // guard: a broken cycle never recurses forever
    seen.add(link)
    const it = info.get(link)
    const children = kids.get(link) ?? []
    out.push({
      link,
      depth,
      kind: it?.kind ?? 'none',
      mesh: it?.mesh,
      joint,
      isBase: link === base && !loose,
      loose,
      childCount: children.length
    })
    for (const j of children) walk(j.child, depth + 1, j, loose)
  }
  // 1) the connected robot, rooted at the base.
  if (base && info.has(base)) walk(base, 0, null, false)
  // 2) loose sub-assemblies: an unseen link that is nobody's child is a loose root.
  for (const it of assembly) {
    if (!seen.has(it.link) && !isChild.has(it.link)) walk(it.link, 0, null, true)
  }
  // 3) safety net — anything still unseen (part of a cycle) is listed flat, loose.
  for (const it of assembly) if (!seen.has(it.link)) walk(it.link, 0, null, true)
  return out
}

/**
 * Rename a `<joint>` (#): rewrite its `name="…"` attribute and every `<mimic
 * joint="…">` that follows it (mimic references a master joint by name). Sanitises
 * to a URDF-safe token and de-duplicates against the other joint names. Returns the
 * new URDF + the actual name used. Parent/child are LINK refs and are untouched.
 * The caller cascades the non-URDF stores (servo map / poses / mirror / limits).
 */
export function renameJoint(urdf: string, from: string, to: string): { urdf: string; name: string } {
  const safe = to.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'joint'
  if (safe === from) return { urdf, name: from }
  const taken = new Set(jointNames(urdf))
  taken.delete(from)
  let name = safe
  let n = 2
  while (taken.has(name)) name = `${safe}_${n++}`
  const e = escapeRe(from)
  const out = urdf
    .replace(new RegExp(`(<joint\\b[^>]*\\bname\\s*=\\s*")${e}(")`, 'g'), `$1${name}$2`)
    .replace(new RegExp(`(<mimic\\b[^>]*\\bjoint\\s*=\\s*")${e}(")`, 'g'), `$1${name}$2`)
  return { urdf: out, name }
}

/** Names of every `<joint>` in the model (for the mimic master picker). */
export function jointNames(urdf: string): string[] {
  const re = /<joint\b([^>]*)>/gi
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    const nm = /\bname\s*=\s*"([^"]+)"/.exec(m[1])?.[1]
    if (nm) out.push(nm)
  }
  return out
}

/**
 * Swap a link's FIRST `<visual>` for a mesh visual IN PLACE (#717): the
 * placeholder-box → real-mesh upgrade. Everything else about the link — its
 * name, its joint (parent, origin, type), its children, its `<inertial>` — is
 * untouched, which is the whole point: the first cut removed-and-re-added the
 * link and thereby deleted the user's subtree, re-parented to root and dropped
 * the inertial. Returns the unchanged text when the link/visual isn't found.
 * Pure.
 */
export function swapLinkVisualToMesh(
  urdf: string,
  link: string,
  meshRel: string,
  scale?: number,
  /** The part's stored mesh orientation (#741) — the placeholder had none, so an
   *  upgrade to the real mesh must bring the correction with it. */
  rotation?: MeshRotation | null,
  /** The part's stored mesh position (#788) — same reasoning: the box it
   *  replaces never needed one, so this is the first chance to apply it. */
  offset?: MeshOffset | null
): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vis = /<visual\b[^>]*>[\s\S]*?<\/visual>/i.exec(body)
  if (!vis) return urdf
  const s =
    scale && scale !== 1 ? ` scale="${fmtNum(scale)} ${fmtNum(scale)} ${fmtNum(scale)}"` : ''
  const replacement =
    `<visual>\n` +
    meshVisualOrigin(rotation, '      ', offset) +
    `      <geometry><mesh filename="${meshRel}"${s}/></geometry>\n` +
    `    </visual>`
  const nextBody = body.slice(0, vis.index) + replacement + body.slice(vis.index + vis[0].length)
  return urdf.slice(0, span.bodyStart) + nextBody + urdf.slice(span.bodyEnd)
}

/** Swap a link's first `<visual>` for a stand-in box IN PLACE: the counterpart
 *  of {@link swapLinkVisualToMesh}, for a part with no model to show. Pure. */
export function swapLinkVisualToBox(
  urdf: string,
  link: string,
  /** Box size in METRES: [x (width), y (depth), z (height)]. */
  size: [number, number, number],
  rgb: [number, number, number]
): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vis = /<visual\b[^>]*>[\s\S]*?<\/visual>/i.exec(body)
  if (!vis) return urdf
  const nextBody =
    body.slice(0, vis.index) + boxVisual(link, size, rgb) + body.slice(vis.index + vis[0].length)
  return urdf.slice(0, span.bodyStart) + nextBody + urdf.slice(span.bodyEnd)
}

/**
 * What a link's FIRST visual geometry is (#717): `box` / `mesh` / `other`, or
 * `null` for a link with no visual (or no such link). The sync reconcile uses
 * it to spot a footprint-box stand-in whose part now ships a real mesh. Pure.
 */
export function linkGeometryKind(urdf: string, link: string): 'box' | 'mesh' | 'other' | null {
  const span = linkSpan(urdf, link)
  if (!span) return null
  const body = urdf.slice(span.bodyStart, span.bodyEnd)
  const vis = /<visual\b[\s\S]*?<geometry>([\s\S]*?)<\/geometry>/i.exec(body)
  if (!vis) return null
  if (/<box\b/i.test(vis[1])) return 'box'
  if (/<mesh\b/i.test(vis[1])) return 'mesh'
  return 'other'
}

/** The file a link's first visual mesh names, or `null` when it has none. Pure. */
export function linkMeshRef(urdf: string, link: string): string | null {
  const span = linkSpan(urdf, link)
  if (!span) return null
  const vis = /<visual\b[\s\S]*?<\/visual>/i.exec(urdf.slice(span.bodyStart, span.bodyEnd))
  return /<mesh\b[^>]*?\bfilename\s*=\s*"([^"]*)"/i.exec(vis?.[0] ?? '')?.[1] ?? null
}

/**
 * Joint names EXCLUDING `fixed` joints — the ones a servo can actually drive.
 * Since #716 every placed part carries a fixed placement joint
 * (`<Part>_joint`), so feeding {@link jointNames} to the servo "drives joint"
 * picker floods it with unmovable entries — and binding one silently does
 * nothing at runtime, because a fixed joint has no value to set. Pure.
 */
export function movableJointNames(urdf: string): string[] {
  const re = /<joint\b([^>]*)>/gi
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    const nm = /\bname\s*=\s*"([^"]+)"/.exec(m[1])?.[1]
    const type = /\btype\s*=\s*"([^"]+)"/.exec(m[1])?.[1]
    if (nm && type?.toLowerCase() !== 'fixed') out.push(nm)
  }
  return out
}

/** A sensible native limit when a joint first becomes movable. */
export function defaultJointLimit(type: JointType): { lower: number; upper: number } {
  return type === 'prismatic'
    ? { lower: 0, upper: 0.05 } // 0–50 mm
    : { lower: -Math.PI / 2, upper: Math.PI / 2 } // ±90°
}

export interface JointSpec {
  type: JointType
  /** Rotation/slide axis (movable joints); defaults to +Z. */
  axis?: Vec3
  /** Native lower/upper (rad/m) for revolute/prismatic; defaults per type. */
  lower?: number
  upper?: number
  /** A `<mimic>` coupling, or null/undefined for none. */
  mimic?: { joint: string; multiplier: number; offset: number } | null
}

/**
 * Rewrite the joint whose child is `childLink` to a new type + axis/limit/mimic,
 * PRESERVING its name, parent and origin. The block is regenerated wholesale
 * (not surgically patched) so a type change can never strand a stale
 * `<axis>`/`<limit>`/`<mimic>`. Movable joints get an `<axis>`; revolute/prismatic
 * additionally get a `<limit>` (the URDF spec requires it), continuous a bare
 * effort/velocity limit. Returns the URDF unchanged if the joint isn't found.
 */
export function setJoint(urdf: string, childLink: string, spec: JointSpec): string {
  const re = /<joint\b[^>]*>[\s\S]*?<\/joint>/gi
  const childRe = childRef(childLink)
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    if (!childRe.test(m[0])) continue
    const blk = m[0]
    const name = /\bname\s*=\s*"([^"]+)"/.exec(blk)?.[1] ?? `${childLink}_joint`
    const parent = /<parent\b[^>]*\blink\s*=\s*"([^"]+)"/i.exec(blk)?.[1] ?? ''
    const oxyz = /<origin\b[^>]*\bxyz\s*=\s*"([^"]+)"/i.exec(blk)?.[1] ?? '0 0 0'
    const orpy = /<origin\b[^>]*\brpy\s*=\s*"([^"]+)"/i.exec(blk)?.[1] ?? '0 0 0'
    const { type } = spec
    const movable = type !== 'fixed'
    const axis = spec.axis ?? [0, 0, 1]
    let inner =
      `    <parent link="${parent}"/>\n` +
      `    <child link="${childLink}"/>\n` +
      `    <origin xyz="${oxyz}" rpy="${orpy}"/>\n`
    if (movable) inner += `    <axis xyz="${fmtVec(axis)}"/>\n`
    if (type === 'revolute' || type === 'prismatic') {
      const def = defaultJointLimit(type)
      const lower = spec.lower ?? def.lower
      const upper = spec.upper ?? def.upper
      inner += `    <limit lower="${fmtNum(lower)}" upper="${fmtNum(upper)}" effort="1" velocity="1"/>\n`
    } else if (type === 'continuous') {
      inner += `    <limit effort="1" velocity="1"/>\n`
    }
    if (movable && spec.mimic && spec.mimic.joint) {
      const mi = spec.mimic
      inner += `    <mimic joint="${mi.joint}" multiplier="${fmtNum(mi.multiplier)}" offset="${fmtNum(mi.offset)}"/>\n`
    }
    const block = `  <joint name="${name}" type="${type}">\n${inner}  </joint>`
    return urdf.slice(0, m.index) + block + urdf.slice(m.index + m[0].length)
  }
  return urdf
}

/** A link + every descendant reachable through child joints (transitive). Used
 *  by the Join tool to forbid a re-parent that would create a cycle. */
export function subtreeOf(urdf: string, link: string): Set<string> {
  const inside = new Set<string>([link])
  const jointOf = (block: string, attr: 'parent' | 'child'): string | undefined =>
    new RegExp(`<${attr}\\b[^>]*\\blink\\s*=\\s*"([^"]+)"`, 'i').exec(block)?.[1]
  for (let changed = true; changed; ) {
    changed = false
    const re = /<joint\b[^>]*>[\s\S]*?<\/joint>/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(urdf))) {
      const parent = jointOf(m[0], 'parent')
      const child = jointOf(m[0], 'child')
      if (parent && child && inside.has(parent) && !inside.has(child)) {
        inside.add(child)
        changed = true
      }
    }
  }
  return inside
}

/**
 * Decide the parent/child orientation for a joint between two links (#354).
 *
 * PREDICTABLE by pick order: `a` (Component 1) is the parent — the anchor that stays
 * put — and `b` (Component 2) is the child that attaches onto it. The ONLY automatic
 * change is to avoid a cycle: if making `a` the parent would loop (because `b` is
 * already an ANCESTOR of `a`), the two are swapped. The user drives the hierarchy;
 * the tool never re-flips it behind their back (the old descendant/depth heuristic
 * guessed wrong for common chains — e.g. a part with a servo attached would wrongly
 * win the "parent" role over the link you were extending).
 *
 * It is base-AGNOSTIC: in a multi-root URDF the caller must still refuse to re-home
 * anything connected to the designated base onto a disconnected part — see
 * handleConnectPicked.
 */
export function orientJoint(urdf: string, a: string, b: string): { parent: string; child: string } {
  if (a === b) return { parent: a, child: b }
  // Swap only when `b` sits ABOVE `a` (making a→b would loop) and `a` doesn't sit
  // above `b`; otherwise honour the pick order (a = parent, b = child).
  if (subtreeOf(urdf, b).has(a) && !subtreeOf(urdf, a).has(b)) return { parent: b, child: a }
  return { parent: a, child: b }
}

/** A joint name derived from `base`, made unique within the URDF. */
export function uniqueJointName(urdf: string, base: string): string {
  const existing = new Set(jointNames(urdf))
  if (!existing.has(base)) return base
  let n = 2
  while (existing.has(`${base}_${n}`)) n++
  return `${base}_${n}`
}

/** Render a complete `<joint>` block from parsed fields — regenerated wholesale
 *  (never surgically patched) so it's immune to open-vs-self-closing tag forms and
 *  can't strand/duplicate a child tag. Movable joints get an `<axis>`;
 *  revolute/prismatic additionally a `<limit>`, continuous a bare effort/velocity. */
function renderJointBlock(j: JointFull): string {
  const movable = j.type !== 'fixed'
  let inner =
    (j.loose ? LOOSE_NOTE : '') +
    `    <parent link="${j.parent}"/>\n` +
    `    <child link="${j.child}"/>\n` +
    `    <origin xyz="${fmtVec(j.xyz)}" rpy="${fmtVec(j.rpy)}"/>\n`
  if (movable) inner += `    <axis xyz="${fmtVec(j.axis ?? [0, 0, 1])}"/>\n`
  if (j.type === 'revolute' || j.type === 'prismatic') {
    const lim = j.limit ?? defaultJointLimit(j.type)
    inner += `    <limit lower="${fmtNum(lim.lower)}" upper="${fmtNum(lim.upper)}" effort="1" velocity="1"/>\n`
  } else if (j.type === 'continuous') {
    inner += `    <limit effort="1" velocity="1"/>\n`
  }
  if (movable && j.mimic && j.mimic.joint) {
    const mi = j.mimic
    inner += `    <mimic joint="${mi.joint}" multiplier="${fmtNum(mi.multiplier)}" offset="${fmtNum(mi.offset)}"/>\n`
  }
  return `  <joint name="${j.name}" type="${j.type}">\n${inner}  </joint>`
}

/** Write `j` as the joint that holds `j.child`: replaces the one that does now,
 *  or adds it when the part is loose. */
export function putJoint(urdf: string, j: JointFull): string {
  const re = /<joint\b[^>]*>[\s\S]*?<\/joint>/gi
  const childRe = childRef(j.child)
  const block = renderJointBlock(j)
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    if (childRe.test(m[0])) {
      // Swallow the indent already in front of the old block; ours brings its own.
      const start = urdf.slice(0, m.index).endsWith('  ') ? m.index - 2 : m.index
      return urdf.slice(0, start) + block + urdf.slice(m.index + m[0].length)
    }
  }
  const at = urdf.lastIndexOf('</robot>')
  return at < 0 ? urdf : urdf.slice(0, at) + block + '\n' + urdf.slice(at)
}

/**
 * Leave each part with ONE joint. Joining a part used to overwrite the joint of
 * another whose name differed only in capitals and leave its own old joint behind,
 * so a saved robot can hold a part twice (and draw it at the wrong one) while its
 * namesake has no joint at all. The joint somebody made wins over one that only
 * parks the part, and the namesake is parked beside the robot, where it can be
 * picked and joined again: where it used to be is not in the document any more.
 * Returns the same text when there is nothing to repair.
 */
export function dropDoubleJoints(urdf: string): string {
  const all = readAllJoints(urdf)
  const keep = new Map<string, number>()
  const doubled = new Set<string>()
  all.forEach((j, i) => {
    const held = keep.get(j.child)
    if (held !== undefined) doubled.add(j.child)
    if (held === undefined || !j.loose || all[held].loose) keep.set(j.child, i)
  })
  if (!doubled.size) return urdf
  let i = -1
  let next = urdf.replace(/\s*<joint\b[^>]*>[\s\S]*?<\/joint>/gi, (block) => {
    const child = readAllJoints(block)[0]?.child
    if (!child) return block // not counted in `all`
    i++
    return keep.get(child) === i ? block : ''
  })
  for (const part of doubled) {
    const base = looseLinks(next).find((root) => subtreeOf(next, root).has(part))
    const twin = looseLinks(next, base).find((l) => l.toLowerCase() === part.toLowerCase())
    if (!base || !twin) continue
    const beside = readAllJoints(next)
      .filter((j) => j.parent === base)
      .map((j) => j.xyz[0])
    next = connectJoint(next, { parent: base, child: twin, xyz: [Math.max(0, ...beside) + 0.08, 0, 0] })
    next = markLoose(next, twin)
  }
  return next
}

/** Rewrite every `<origin>` INSIDE a link (its visuals, collisions and inertial),
 *  adding one where the element has none. Used when the link's own frame moves. */
export function mapLinkOrigins(
  urdf: string,
  link: string,
  fn: (xyz: Vec3, rpy: Vec3) => { xyz: Vec3; rpy: Vec3 }
): string {
  const span = linkSpan(urdf, link)
  if (!span) return urdf
  const originRe = /<origin\b[^>]*\/>|<origin\b[^>]*>[\s\S]*?<\/origin>/i
  const body = urdf
    .slice(span.bodyStart, span.bodyEnd)
    .replace(/<(visual|collision|inertial)\b(?:[^>]*[^/])?>[\s\S]*?<\/\1>/gi, (el) => {
      const tag = originRe.exec(el)?.[0] ?? ''
      const x = /\bxyz\s*=\s*"([^"]+)"/i.exec(tag)
      const r = /\brpy\s*=\s*"([^"]+)"/i.exec(tag)
      const o = fn(x ? parseVec3(x[1]) : [0, 0, 0], r ? parseVec3(r[1]) : [0, 0, 0])
      const next = `<origin xyz="${fmtVec(o.xyz)}" rpy="${fmtVec(o.rpy)}"/>`
      return tag ? el.replace(originRe, next) : el.replace(/^<[^>]*>/, (open) => `${open}\n      ${next}`)
    })
  return urdf.slice(0, span.bodyStart) + body + urdf.slice(span.bodyEnd)
}

/**
 * Every `<joint>` whose `<parent>` or `<child>` names a link the document does
 * not define (#782). A joint with a missing child is invalid URDF: no consumer
 * can build the tree, so the whole model fails to load — one stranded joint
 * costs the user the entire robot, not one part.
 */
export function danglingJoints(urdf: string): JointFull[] {
  const links = new Set(parseAssembly(urdf).map((i) => i.link))
  return readAllJoints(urdf).filter((j) => !links.has(j.child) || !links.has(j.parent))
}

/**
 * Drop every joint that references a link the document doesn't define (#782).
 *
 * The rule this enforces at the write choke point: **prefer emitting neither
 * over a dangling reference**. A joint exists to attach a link; without that
 * link it carries no information a consumer can use, and keeping it costs the
 * whole document. Returns the text unchanged when there is nothing to prune, so
 * it is safe to run on every write (an unchanged document hashes the same).
 */
export function pruneDanglingJoints(urdf: string): string {
  const links = new Set(parseAssembly(urdf).map((i) => i.link))
  return urdf.replace(/\s*<joint\b[^>]*>[\s\S]*?<\/joint>/gi, (block) => {
    const ref = (attr: 'parent' | 'child'): string | undefined =>
      new RegExp(`<${attr}\\b[^>]*\\blink\\s*=\\s*"([^"]+)"`, 'i').exec(block)?.[1]
    const parent = ref('parent')
    const child = ref('child')
    // An unparseable joint is left alone — this prunes DANGLING refs, it isn't a
    // general-purpose validator, and silently eating a joint we didn't understand
    // would be its own kind of data loss.
    if (!parent || !child) return block
    return links.has(parent) && links.has(child) ? block : '\n'
  })
}

/**
 * The Join tool (#354): connect `child` (Component 2) under `parent` (Component 1)
 * at joint origin `xyz`. If the child already has a parent joint it is re-parented
 * (parent + origin rewritten, type/axis/limits preserved); otherwise a new fixed
 * joint is created. Refuses a no-op or a re-parent that would form a cycle
 * (parent within the child's own subtree) — returns the URDF unchanged.
 *
 * It also refuses when either end is not a link this document defines (#782):
 * minting `<joint><child link="X"/></joint>` for an X that doesn't exist writes
 * an unloadable model, and there is nothing useful to write instead.
 */
export function connectJoint(
  urdf: string,
  opts: { parent: string; child: string; xyz?: readonly [number, number, number] }
): string {
  const { parent, child } = opts
  const xyz: Vec3 = [...(opts.xyz ?? [0, 0, 0])] as Vec3
  if (!parent || !child || parent === child) return urdf
  const links = new Set(parseAssembly(urdf).map((i) => i.link))
  if (!links.has(parent) || !links.has(child)) return urdf
  // A URDF is a tree: attaching `child` under one of its own descendants (or
  // itself) would create a loop the loader can't build.
  if (subtreeOf(urdf, child).has(parent)) return urdf
  // Re-parent the child's existing joint by regenerating its block wholesale
  // (accepts any tag form; preserves type/axis/limit/mimic + rpy).
  const re = /<joint\b([^>]*)>([\s\S]*?)<\/joint>/gi
  const childRe = childRef(child)
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    if (!childRe.test(m[2])) continue
    const j = parseJoint(m[1], m[2])
    const block = renderJointBlock({ ...j, parent, child, xyz, loose: false })
    return urdf.slice(0, m.index) + block + urdf.slice(m.index + m[0].length)
  }
  // No existing joint (child is the root / an orphan) → create a fixed one.
  const name = uniqueJointName(urdf, `${child}_joint`)
  const block =
    renderJointBlock({
      name,
      type: 'fixed',
      parent,
      child,
      xyz,
      rpy: [0, 0, 0],
      axis: null,
      limit: null,
      mimic: null
    }) + '\n'
  const idx = urdf.lastIndexOf('</robot>')
  return idx < 0 ? `${urdf.trimEnd()}\n${block}` : urdf.slice(0, idx) + block + urdf.slice(idx)
}

/** Note that `childLink`'s joint only parks it: the part is not joined to anything. */
export function markLoose(urdf: string, childLink: string): string {
  const j = readAllJoints(urdf).find((x) => x.child === childLink)
  if (!j || j.loose) return urdf
  return urdf.replace(/<joint\b[^>]*>[\s\S]*?<\/joint>/gi, (block) =>
    childRef(childLink).test(block)
      ? block.replace(/^(<joint\b[^>]*>)\n?/i, (_m, open: string) => `${open}\n${LOOSE_NOTE}`)
      : block
  )
}

/**
 * Which part a drag on `link` should move, so joined parts stay together: up
 * through every joint `isJoined` says the user made, to the part whose own joint
 * is free to slide. `heldBy` is set instead when that climb reaches the base: the
 * part is joined to the part that stays put, so it can't move without its joint
 * being changed. The base itself gives neither.
 */
export function moveTarget(
  urdf: string,
  link: string,
  isJoined: (joint: JointFull) => boolean
): { link: string } | { heldBy: JointFull } | null {
  const byChild = new Map(readAllJoints(urdf).map((j) => [j.child, j]))
  const own = byChild.get(link)
  if (!own) return null
  const seen = new Set<string>()
  let j: JointFull | undefined = own
  while (j && !seen.has(j.child)) {
    if (j.loose || !isJoined(j)) return { link: j.child }
    seen.add(j.child)
    j = byChild.get(j.parent)
  }
  return { heldBy: own }
}

/** Set the joint origin whose child is `childLink` (moves/orients the whole part).
 *  `rpy` defaults to zero (a plain translation); pass it to orient the joint. */
export function setJointOrigin(
  urdf: string,
  childLink: string,
  xyz: readonly [number, number, number],
  rpy: readonly [number, number, number] = [0, 0, 0]
): string {
  const re = /<joint\b[^>]*>[\s\S]*?<\/joint>/gi
  const childRe = childRef(childLink)
  const originRe = /<origin\b[^>]*\/>|<origin\b[^>]*>[\s\S]*?<\/origin>/i
  let m: RegExpExecArray | null
  while ((m = re.exec(urdf))) {
    if (!childRe.test(m[0])) continue
    const tag = `<origin xyz="${fmtVec(xyz)}" rpy="${fmtVec(rpy)}"/>`
    const block = originRe.test(m[0])
      ? m[0].replace(originRe, tag)
      : m[0].replace(/<\/joint>/i, `  ${tag}\n  </joint>`)
    return urdf.slice(0, m.index) + block + urdf.slice(m.index + m[0].length)
  }
  return urdf
}

/**
 * Add a primitive as a new link + FIXED joint onto `parent` (root fallback), so it
 * attaches to the selected part. Returns the new URDF + the created link name.
 */
export function addPrimitive(
  urdf: string,
  opts: {
    kind: PrimitiveKind
    parent?: string
    linkBase?: string
    dims?: number[]
    origin?: [number, number, number]
    jointXyz?: [number, number, number]
    /** Only parked, not joined to anything yet ({@link LOOSE_NOTE}). */
    loose?: boolean
  }
): { urdf: string; link: string } {
  const parent = opts.parent ?? rootLink(urdf)
  const name = uniqueLinkName(urdf, opts.linkBase ?? opts.kind)
  const dims = opts.dims ?? defaultPrimitiveDims(opts.kind)
  const origin = opts.origin ?? [0, 0, 0]
  const jointXyz = opts.jointXyz ?? [0.06, 0, 0] // beside the parent so it doesn't overlap
  const linkBlock =
    `  <link name="${name}">\n` +
    `    <visual>\n` +
    `      <origin xyz="${fmtVec(origin)}" rpy="0 0 0"/>\n` +
    `      <geometry>${primitiveTag(opts.kind, dims)}</geometry>\n` +
    `      <material name="steel"/>\n` +
    `    </visual>\n` +
    `  </link>\n`
  const jointBlock = parent
    ? `  <joint name="${uniqueJointName(urdf, `${name}_joint`)}" type="fixed">\n` +
      (opts.loose ? LOOSE_NOTE : '') +
      `    <parent link="${parent}"/>\n` +
      `    <child link="${name}"/>\n` +
      `    <origin xyz="${fmtVec(jointXyz)}" rpy="0 0 0"/>\n` +
      `  </joint>\n`
    : ''
  const block = linkBlock + jointBlock
  const idx = urdf.lastIndexOf('</robot>')
  const next = idx < 0 ? `${urdf.trimEnd()}\n${block}` : urdf.slice(0, idx) + block + urdf.slice(idx)
  return { urdf: ensureMaterial(next, 'steel'), link: name }
}

/**
 * Remove the `<joint>` whose child is `childLink` (leaves the child a detached
 * root — the caller keeps it in place / re-homes it). Returns the URDF unchanged
 * when no such joint exists. Handles any joint-tag / attribute layout.
 */
export function removeJoint(urdf: string, childLink: string): string {
  const re = /\s*<joint\b[^>]*>[\s\S]*?<\/joint>/gi
  const childRe = childRef(childLink)
  let removedName: string | undefined
  let out = urdf.replace(re, (block) => {
    if (!childRe.test(block)) return block
    removedName = /\bname\s*=\s*"([^"]+)"/.exec(block)?.[1]
    return '\n'
  })
  // A joint that MIMICKED the removed one now dangles — drop the stale <mimic>.
  if (removedName) {
    const mimicRe = new RegExp(
      `\\s*<mimic\\b[^>]*\\bjoint\\s*=\\s*"${escapeRe(removedName)}"[^>]*\\/?>`,
      'gi'
    )
    out = out.replace(mimicRe, '')
  }
  return out
}

/**
 * Remove a link AND its whole subtree (every descendant reachable through child
 * joints), plus every joint that references any removed link. A URDF is a tree —
 * deleting a non-leaf block otherwise leaves a joint with a dangling parent, which
 * crashes the loader. Best-effort, corruption-safe.
 */
export function removeLink(urdf: string, link: string): string {
  // Collect the subtree: `link` + everything joined below it (transitively).
  const doomed = new Set<string>([link])
  const jointOf = (block: string, attr: 'parent' | 'child'): string | undefined =>
    new RegExp(`<${attr}\\b[^>]*\\blink\\s*=\\s*"([^"]+)"`, 'i').exec(block)?.[1]
  for (let changed = true; changed; ) {
    changed = false
    const re = /<joint\b[^>]*>[\s\S]*?<\/joint>/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(urdf))) {
      const parent = jointOf(m[0], 'parent')
      const child = jointOf(m[0], 'child')
      if (parent && child && doomed.has(parent) && !doomed.has(child)) {
        doomed.add(child)
        changed = true
      }
    }
  }
  let out = urdf
  for (const name of doomed) {
    const span = linkSpan(out, name)
    if (!span) continue
    let start = span.start
    while (start > 0 && /\s/.test(out[start - 1])) start--
    out = out.slice(0, start) + '\n' + out.slice(span.end)
  }
  // Drop every joint touching a removed link (as parent OR child).
  out = out.replace(/\s*<joint\b[^>]*>[\s\S]*?<\/joint>/gi, (block) => {
    const parent = jointOf(block, 'parent')
    const child = jointOf(block, 'child')
    return (parent && doomed.has(parent)) || (child && doomed.has(child)) ? '\n' : block
  })
  return out
}
