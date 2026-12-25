/**
 * Let go of a finished 3-D view's graphics memory NOW.
 *
 * `renderer.dispose()` frees what the renderer made but keeps the WebGL context,
 * and with it the drawing buffers, until the canvas is garbage collected. An
 * iPhone gives a page little room and closes it when that runs out, so going in
 * and out of Build a few times must not leave a pile of them behind.
 */
import type { WebGLRenderer } from 'three'

export function releaseRenderer(renderer: WebGLRenderer): void {
  renderer.dispose()
  renderer.forceContextLoss()
}
