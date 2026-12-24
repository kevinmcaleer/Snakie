import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import type { URDFRobot } from 'urdf-loader'
import { paintLink } from '../src/renderer/src/components/robot-link-paint'

/** Two links whose first visual shares one material, as urdf-loader builds them. */
function robot(): { r: URDFRobot; mesh: (link: string, i?: number) => THREE.Mesh } {
  const steel = new THREE.MeshPhongMaterial()
  steel.color.setRGB(0.5, 0.5, 0.5)
  const links: Record<string, THREE.Object3D> = {}
  for (const name of ['a', 'b']) {
    const link = new THREE.Object3D()
    for (let i = 0; i < 2; i++) {
      const visual = Object.assign(new THREE.Object3D(), { isURDFVisual: true })
      visual.add(new THREE.Mesh(new THREE.BufferGeometry(), steel))
      link.add(visual)
    }
    links[name] = link
  }
  links.a.add(links.b) // joined parts nest
  return {
    r: { links } as unknown as URDFRobot,
    mesh: (link, i = 0) => links[link].children[i].children[0] as THREE.Mesh
  }
}
const rgb = (m: THREE.Mesh): number[] => (m.material as THREE.MeshPhongMaterial).color.toArray()

describe('paintLink', () => {
  it('colours only that part, even when parts share a material', () => {
    const { r, mesh } = robot()
    paintLink(r, 'a', '#ff0000')
    expect(rgb(mesh('a'))).toEqual([1, 0, 0])
    expect(rgb(mesh('b'))).toEqual([0.5, 0.5, 0.5])
    expect(rgb(mesh('a', 1))).toEqual([0.5, 0.5, 0.5]) // setLinkColor writes the first visual
  })
  it('reuses the part\'s own material on every later step', () => {
    const { r, mesh } = robot()
    paintLink(r, 'a', '#ff0000')
    const own = mesh('a').material
    paintLink(r, 'a', '#00ff00')
    expect(mesh('a').material).toBe(own)
    expect(rgb(mesh('a'))).toEqual([0, 1, 0])
  })
  it('goes back to white when the colour is taken away, and ignores unknown parts', () => {
    const { r, mesh } = robot()
    paintLink(r, 'a', '#ff0000')
    paintLink(r, 'a', null)
    expect(rgb(mesh('a'))).toEqual([1, 1, 1])
    expect(() => paintLink(r, 'nope', '#ff0000')).not.toThrow()
  })
})
