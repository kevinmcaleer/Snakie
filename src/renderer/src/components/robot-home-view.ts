import type { HomeView } from '../../../shared/robot'

/**
 * The robot's HOME VIEW: where the navigation cube's Home button goes. It is
 * kept as an angle, a point to look at and how much is in view, not as a camera,
 * so the same home works in perspective and orthographic and in any window size.
 */

type Vec3 = [number, number, number]

/** The camera as the viewer holds it. `fov` is absent for an orthographic one,
 *  which shows `halfView` metres above and below the middle instead. */
export interface CameraPose {
  pos: Vec3
  target: Vec3
  zoom: number
  halfView: number
  /** Vertical field of view, degrees. */
  fov?: number
}

const DEG = Math.PI / 180
/** Straight up or down has no left or right, so stop a hair short: the turn of a
 *  top view survives. */
const MIN_POLAR = 0.01

const round = (n: number, dp: number): number => Number(n.toFixed(dp))

/** Describe what the camera is showing now. */
export function viewFromCamera(c: CameraPose): HomeView {
  const [x, y, z] = [c.pos[0] - c.target[0], c.pos[1] - c.target[1], c.pos[2] - c.target[2]]
  const dist = Math.hypot(x, y, z) || 1
  const half = c.fov === undefined ? c.halfView : dist * Math.tan((c.fov / 2) * DEG)
  return {
    azimuth: round(Math.atan2(x, z) / DEG, 2),
    polar: round(Math.acos(Math.min(1, Math.max(-1, y / dist))) / DEG, 2),
    target: [round(c.target[0], 5), round(c.target[1], 5), round(c.target[2], 5)],
    span: round(half / (c.zoom || 1), 5)
  }
}

/** Where to put a camera to show `view`, at 100% zoom. An orthographic camera
 *  can stand anywhere along the line, so it is given `orthoDist`. */
export function cameraForView(
  view: HomeView,
  opts: { fov?: number; orthoDist: number }
): { pos: Vec3; dist: number } {
  const dist = opts.fov === undefined ? opts.orthoDist : view.span / Math.tan((opts.fov / 2) * DEG)
  const polar = Math.min(180 - MIN_POLAR, Math.max(MIN_POLAR, view.polar)) * DEG
  const az = view.azimuth * DEG
  const [tx, ty, tz] = view.target
  return {
    pos: [
      tx + dist * Math.sin(polar) * Math.sin(az),
      ty + dist * Math.cos(polar),
      tz + dist * Math.sin(polar) * Math.cos(az)
    ],
    dist
  }
}
