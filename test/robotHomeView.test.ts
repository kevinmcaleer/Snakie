import { describe, expect, it } from 'vitest'
import { cameraForView, viewFromCamera } from '../src/renderer/src/components/robot-home-view'
import { sanitiseRobotModel } from '../src/shared/krf'

const near = (got: number[], want: number[], tol = 1e-3): void =>
  want.forEach((w, i) => expect(Math.abs(got[i] - w)).toBeLessThan(tol))

describe('home view', () => {
  it('puts a perspective camera back where it was', () => {
    const pos: [number, number, number] = [-0.3, 0.25, 0.4]
    const target: [number, number, number] = [0.02, 0.05, -0.01]
    const view = viewFromCamera({ pos, target, zoom: 1, halfView: 9, fov: 45 })
    near(cameraForView(view, { fov: 45, orthoDist: 5 }).pos, pos)
  })

  it('counts button zoom as being closer, so home is at 100%', () => {
    const at = (zoom: number): number =>
      cameraForView(viewFromCamera({ pos: [0, 0, 2], target: [0, 0, 0], zoom, halfView: 1, fov: 45 }), {
        fov: 45,
        orthoDist: 5
      }).dist
    expect(at(2)).toBeCloseTo(at(1) / 2, 3)
  })

  it('shows the same amount in orthographic as in perspective', () => {
    const view = viewFromCamera({ pos: [0, 0, 5], target: [0, 0, 0], zoom: 2, halfView: 0.4 })
    expect(view.span).toBeCloseTo(0.2)
    const { dist } = cameraForView(view, { fov: 45, orthoDist: 5 })
    expect(dist * Math.tan(Math.PI / 8)).toBeCloseTo(0.2)
  })

  it('keeps which way round a view from straight above is turned', () => {
    // The orbit controls stop a hair short of the top, on the side it was turned to.
    const view = viewFromCamera({ pos: [1e-6, 1, 0], target: [0, 0, 0], zoom: 1, halfView: 1, fov: 45 })
    expect(view).toMatchObject({ azimuth: 90, polar: 0 })
    const { pos } = cameraForView(view, { fov: 45, orthoDist: 1 })
    expect(pos[0]).toBeGreaterThan(0)
    near([pos[2]], [0], 1e-9)
  })
})

describe('homeView in robot.yml', () => {
  const good = { azimuth: 30, polar: 60, target: [0, 0.1, 0], span: 0.2 }

  it('is kept', () => {
    expect(sanitiseRobotModel({ urdf: 'a.urdf', homeView: good })?.homeView).toEqual(good)
  })

  it.each([
    ['no target', { ...good, target: undefined }],
    ['a short target', { ...good, target: [0, 1] }],
    ['no size', { ...good, span: 0 }],
    ['text for an angle', { ...good, azimuth: 'left' }],
    ['not a record', 'front']
  ])('is dropped with %s', (_, homeView) => {
    expect(sanitiseRobotModel({ urdf: 'a.urdf', homeView })?.homeView).toBeUndefined()
  })
})
