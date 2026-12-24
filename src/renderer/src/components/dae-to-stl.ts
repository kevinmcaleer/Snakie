import { meshObjectFromBytes, objectToStl } from './robot-mesh-load'

/**
 * A DAE written out as a binary STL (Send to BetterCAD): the boards Snakie makes
 * from a part's drawing, and any DAE brought in. Null when it can't be read.
 */
export async function daeToStl(name: string, bytes: Uint8Array): Promise<Uint8Array | null> {
  const object = meshObjectFromBytes(name, bytes.slice().buffer)
  return object ? objectToStl(object) : null
}
