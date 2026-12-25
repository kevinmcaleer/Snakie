/**
 * A PICTURE OF A PRINTED PART for its shelf card. A printed part is an STL, so
 * it has no drawing; without a picture a plate of seventeen parts is seventeen
 * identical cards. One small off-screen renderer draws each shape once, from
 * the front-left and a little above, and the picture is kept for the session.
 */
import * as THREE from 'three'
import { releaseRenderer } from '../lib/release-webgl'
import { loadStlGeometry } from './robot-mesh-load'
import { findBodies } from './stl-bodies'

/** A printed part's picture, and how many separate parts its file holds. */
export interface PrintedLook {
  url: string | null
  bodies: number
}

const SIZE = 144
let renderer: THREE.WebGLRenderer | null = null
let failed = false
const done = new Map<string, Promise<PrintedLook>>()
let queue: Promise<unknown> = Promise.resolve()
let waiting = 0

function draw(geo: THREE.BufferGeometry): string | null {
  if (failed) return null
  try {
    renderer ??= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  } catch {
    failed = true
    return null
  }
  renderer.setSize(SIZE, SIZE, false)
  renderer.setClearColor(0x000000, 0)
  geo.computeBoundingBox()
  const box = geo.boundingBox
  if (!box || box.isEmpty()) return null
  const centre = box.getCenter(new THREE.Vector3())
  const radius = box.getSize(new THREE.Vector3()).length() / 2 || 1
  const scene = new THREE.Scene()
  // STL is Z-up; lay it down for three's Y-up world like the Build space does.
  const stage = new THREE.Group()
  stage.rotation.x = -Math.PI / 2
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color: 0xa9b4c4, metalness: 0.05, roughness: 0.8 })
  )
  if (!geo.attributes.normal) geo.computeVertexNormals()
  mesh.position.copy(centre).multiplyScalar(-1)
  stage.add(mesh)
  scene.add(stage)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b6257, 1.6))
  const key = new THREE.DirectionalLight(0xffffff, 1.8)
  key.position.set(1, 2, 1.5)
  scene.add(key)
  const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.01, radius * 10)
  camera.position.set(-1, 0.9, 1.2).normalize().multiplyScalar(radius * 4)
  camera.lookAt(0, 0, 0)
  renderer.render(scene, camera)
  const url = renderer.domElement.toDataURL('image/png')
  mesh.material.dispose()
  return url
}

/** A picture (data URL) of the STL at `path` (null when it can't be drawn) and
 *  its count of separate parts. Worked out one file at a time, once per file. */
export function printedThumb(path: string): Promise<PrintedLook> {
  let hit = done.get(path)
  if (!hit) {
    waiting++
    hit = (queue = queue.then(async () => {
      try {
        const geo = await loadStlGeometry(path)
        const url = draw(geo)
        const positions = geo.attributes.position?.array as ArrayLike<number> | undefined
        const bodies = positions
          ? findBodies(positions, geo.index ? (geo.index.array as ArrayLike<number>) : null).length
          : 1
        geo.dispose()
        return { url, bodies: Math.max(1, bodies) }
      } catch {
        return { url: null, bodies: 1 }
      } finally {
        // The last picture of the batch: the renderer isn't needed again soon.
        if (--waiting === 0 && renderer) {
          releaseRenderer(renderer)
          renderer = null
        }
      }
    })) as Promise<PrintedLook>
    done.set(path, hit)
  }
  return hit
}

/** Forget a file's picture (it was replaced or removed). */
export function forgetPrintedThumb(path: string): void {
  done.delete(path)
}
