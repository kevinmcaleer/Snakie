/**
 * PACK A ROBOT FOR BETTERCAD: the .zip Send to BetterCAD hands over.
 * =============================================================================
 *
 * Inside: the robot's URDF, one STL per mesh it names, and `snakie.json` with
 * what each part is called in Snakie and whether it is one you buy. BetterCAD
 * makes a component of every URDF link and names it from those notes. It shows
 * bought parts (a board, a servo) as see-through bodies to design around, so
 * they never land in a print.
 *
 * Meshes are found the way Build finds them and copied to `meshes/`, so a robot
 * whose files live outside the project still arrives whole. BetterCAD reads STL
 * only, so a DAE is written out again as one.
 */
import { strToU8, zipSync } from 'fflate'
import type { HierarchyNode } from '../components/hierarchy-tree'
import { flattenHierarchy } from '../components/hierarchy-tree'
import { baseName, meshKind, resolveMeshPath } from '../components/robot-mesh'
import { urdfMeshRefs } from './share-project'

export interface RobotComponent {
  link: string
  name: string
  /** From the parts library or the board: something you buy, not print. */
  bought: boolean
}

/** Every part of the robot with a shape of its own: what becomes a component. */
export function robotComponents(nodes: readonly HierarchyNode[]): RobotComponent[] {
  return flattenHierarchy(nodes).flatMap((n) =>
    n.link && n.geometry !== 'none' ? [{ link: n.link, name: n.label || n.link, bought: n.kind !== 'link' }] : []
  )
}

const unescapeXml = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

export interface PackDeps {
  read: (path: string) => Promise<Uint8Array>
  /** A DAE as a binary STL, in the DAE's own frame, or null when it can't be read. */
  daeToStl: (name: string, bytes: Uint8Array) => Promise<Uint8Array | null>
}

export interface PackedRobot {
  zip: Uint8Array
  /** Meshes that couldn't be read, by file name. */
  missing: string[]
}

export async function packRobot(
  o: { name: string; urdf: string; base: string; components: readonly RobotComponent[] },
  deps: PackDeps
): Promise<PackedRobot> {
  const files: Record<string, Uint8Array> = {}
  const missing: string[] = []
  const renamed = new Map<string, string>()
  for (const [i, ref] of urdfMeshRefs(o.urdf).entries()) {
    const plain = unescapeXml(ref)
    const file = baseName(plain.replace(/[?#].*$/, ''))
    try {
      const path = resolveMeshPath(o.base, plain.replace(/^package:\/\/[^/]+\//i, '').replace(/^file:\/\//i, ''))
      const bytes = await deps.read(path)
      const stl = meshKind(plain) === 'stl' ? bytes : meshKind(plain) === 'dae' ? await deps.daeToStl(file, bytes) : null
      if (!stl) throw new Error('not a mesh BetterCAD reads')
      // Numbered, so two meshes with one name in different folders both go.
      const to = `meshes/${i + 1}-${file.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '_') || 'mesh'}.stl`
      files[to] = stl
      renamed.set(ref, to)
    } catch {
      missing.push(file || plain)
    }
  }
  const urdf = o.urdf.replace(
    /(<mesh\b[^>]*?\bfilename\s*=\s*)(["'])(.*?)\2/gi,
    (all, head: string, q: string, ref: string) => {
      const to = renamed.get(ref.trim())
      return to ? `${head}${q}${to}${q}` : all
    }
  )
  files['robot.urdf'] = strToU8(urdf)
  files['snakie.json'] = strToU8(
    JSON.stringify({
      version: 1,
      name: o.name,
      parts: Object.fromEntries(o.components.map((c) => [c.link, { name: c.name, bought: c.bought }]))
    })
  )
  return { zip: zipSync(files), missing }
}

/** The robot file's name on disk. */
export function robotFileName(name: string): string {
  return `${name.trim().replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'robot'}.zip`
}
