import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { meshObjectFromBytes } from './robot-mesh-load'

/**
 * A DAE written out as a binary STL (Send to BetterCAD). The URDF loader Build
 * uses drops the turn a DAE's own up axis asks for and keeps its unit scale, so
 * this does the same: the part arrives standing as it does in Build.
 */
export async function daeToStl(name: string, bytes: Uint8Array): Promise<Uint8Array | null> {
  const object = meshObjectFromBytes(name, bytes.slice().buffer)
  if (!object) return null
  object.position.set(0, 0, 0)
  object.quaternion.identity()
  object.updateMatrixWorld(true)
  const out = new STLExporter().parse(object, { binary: true })
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
}
