/**
 * MESH LOADING (#742) — the ONE place a mesh file becomes geometry, a measurement
 * or a scene object.
 *
 * This existed three times before: twice in `RobotView` (once to MEASURE an
 * imported STL for the mm→m scale guess, once to LOAD meshes for the URDF
 * renderer) and once hand-rolled in the main process (`stlMaxDim` in
 * `src/main/robot/ipc.ts`). Two of those computed the same number by different
 * code, and that number drives the import scale — the thing that produces a part
 * a thousand times too big when it disagrees.
 *
 * The main-process twin STAYS: it runs where three.js isn't available, so the
 * import heuristic works without the renderer. It is the deliberate second
 * implementation of {@link maxSpan}, and `test/meshMeasure.test.ts` holds the two
 * against the same fixtures so a file they disagree about fails CI.
 *
 * Separate from `robot-mesh.ts` on purpose: that module is pure path logic and
 * deliberately three-free (cheap to unit-test, no three.js dragged into other
 * bundles). The heavy parsers live here, imported only from the lazily-loaded
 * views that actually render.
 */
import * as THREE from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { dirname, meshKind } from './robot-mesh'

/** The default surface for a mesh whose URDF declares no material (#319). */
export function neutralMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.1, roughness: 0.85 })
}

/**
 * The X-rotation (radians) that puts a LOADED object into the part's own **Z-up**
 * frame — the frame URDF works in, and the one a part's `meshRotation` (#741) is
 * expressed in.
 *
 * The two loaders hand back objects in different frames and that difference has
 * to be spent somewhere:
 *
 *  - an **STL** carries no up-axis, and URDF/CAD convention makes it Z-up
 *    already → no correction;
 *  - a **DAE** declares its own `up_axis` and `ColladaLoader` has already applied
 *    it, leaving the scene Y-up like three itself → rotate it BACK by +90° so it
 *    speaks the same Z-up as everything else.
 *
 * A viewer then lays the whole Z-up stage down by −90° once, for three's Y-up
 * world. Net result for each kind is exactly what the views did before this
 * existed; the gain is that there is now a single frame in which a rotation
 * means the same thing for both.
 */
export function meshUpAxisFix(path: string): number {
  return meshKind(path) === 'dae' ? Math.PI / 2 : 0
}

/** A small wireframe cube standing in for a mesh that failed to load (#319). */
export function placeholderMesh(material: THREE.Material | null): THREE.Mesh {
  const mat = material ?? new THREE.MeshStandardMaterial({ color: 0xb4544e, wireframe: true })
  return new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.04), mat)
}

/**
 * The largest bounding-box span of a geometry, in the mesh's OWN units — the
 * number the mm→m import heuristic is thresholded on (see `meshImportScale` in
 * `robot-assembly.ts`, which owns that threshold). `0` for an empty geometry.
 */
export function maxSpan(geo: THREE.BufferGeometry): number {
  geo.computeBoundingBox()
  const size = new THREE.Vector3()
  geo.boundingBox?.getSize(size)
  const span = Math.max(size.x, size.y, size.z)
  return Number.isFinite(span) ? span : 0
}

/**
 * The loading manager for a DAE's pictures. A board Snakie made carries its
 * photo INSIDE the file as a `data:` URL, and ColladaLoader puts the model's
 * folder in front of every picture it names, so that has to come off again.
 */
function pictureManager(): THREE.LoadingManager {
  const m = new THREE.LoadingManager()
  m.setURLModifier((url) => {
    const at = url.indexOf('data:')
    return at > 0 ? url.slice(at) : url
  })
  return m
}

/**
 * A loaded model as a binary STL, for somewhere that only takes STL (sharing to
 * kevsrobots). Kept in the frame and size the URDF gives the original, so the
 * same `<mesh>` line works for either: a DAE's own unit scale is baked in, and
 * its loader's Y-up turn is taken back out.
 */
export function objectToStl(obj: THREE.Object3D): Uint8Array {
  obj.position.set(0, 0, 0)
  obj.quaternion.identity()
  obj.updateMatrixWorld(true)
  const view = new STLExporter().parse(obj, { binary: true }) as unknown as DataView
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
}

/** Read + parse an STL into geometry. Rejects if the file can't be read/parsed. */
export async function loadStlGeometry(
  path: string,
  manager?: THREE.LoadingManager
): Promise<THREE.BufferGeometry> {
  const bytes = await window.api.fs.readFileBytes(path)
  return new STLLoader(manager).parse(bytes.buffer as ArrayBuffer)
}

/**
 * Load a mesh someone has only just picked or linked — bytes in memory, not a
 * file in a part's folder — so it can be previewed before it is sent anywhere
 * (helping finish a part on the web, where there is no folder). `name` only
 * decides the kind, by its extension.
 */
export function meshObjectFromBytes(name: string, bytes: ArrayBuffer): THREE.Object3D | null {
  try {
    const kind = meshKind(name)
    if (kind === 'stl') return new THREE.Mesh(new STLLoader().parse(bytes), neutralMaterial())
    if (kind === 'dae')
      return new ColladaLoader(pictureManager()).parse(new TextDecoder().decode(bytes), '')?.scene ?? null
    return null
  } catch {
    return null
  }
}

/**
 * The largest span of the mesh at `path`, or `undefined` when it can't be
 * measured — a kind we don't parse, or an unreadable/undecodable file. Feed the
 * result to `meshImportScale(…, span)`, which turns it into a scale; `undefined`
 * there means "no measurement", leaving the declared units (or 1) to decide.
 */
export async function measureMeshFile(path: string): Promise<number | undefined> {
  if (meshKind(path) !== 'stl') return undefined
  try {
    return maxSpan(await loadStlGeometry(path))
  } catch {
    return undefined // unreadable / malformed — the caller falls back
  }
}

/**
 * Load a mesh file for RENDERING: an STL becomes a `Mesh` (given `material`, or
 * a neutral one), a DAE its parsed scene. Returns `null` for everything that
 * can't be shown — an unsupported kind (`.obj`/`.glb`), an unreadable file, a
 * parse failure, or a DAE with no scene — so one branch covers every failure and
 * the CALLER owns what a failure looks like (a placeholder, a note, a retry).
 */
export async function loadMeshObject(
  path: string,
  opts: { manager?: THREE.LoadingManager; material?: THREE.Material | null } = {}
): Promise<THREE.Object3D | null> {
  const kind = meshKind(path)
  try {
    if (kind === 'stl') {
      const geo = await loadStlGeometry(path, opts.manager)
      return new THREE.Mesh(geo, opts.material ?? neutralMaterial())
    }
    if (kind === 'dae') {
      const text = await window.api.fs.readFile(path)
      const dae = new ColladaLoader(pictureManager()).parse(text, dirname(path) + '/')
      return dae?.scene ?? null
    }
    return null // unsupported kind
  } catch {
    return null
  }
}
