import * as THREE from 'three'
import type { URDFRobot } from 'urdf-loader'

/**
 * Recolour one link of a robot that is already on screen.
 *
 * Only the link's FIRST visual is painted, because that is the one `setLinkColor`
 * writes to. The loader shares one material between every link that names it, so a
 * link gets its own copy the first time it is painted; after that the copy is simply
 * given the new colour, which is cheap enough to do on every step of a drag.
 *
 * `hex` null means the URDF gives no colour, which the loader draws as white.
 * Channels are used as they are, exactly as urdf-loader reads `rgba`, so a repainted
 * part looks the same as it will when the file is next opened.
 */
export function paintLink(robot: URDFRobot, link: string, hex: string | null): void {
  const visual = robot.links[link]?.children.find(
    (c) => (c as unknown as { isURDFVisual?: boolean }).isURDFVisual
  )
  if (!visual) return
  const n = parseInt((hex ?? '#ffffff').slice(1), 16)
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255)
  const paint = (m: THREE.Material): THREE.Material => {
    const now = (m as THREE.MeshPhongMaterial).color
    if (!now) return m
    // Half a step of an 8-bit channel: already this colour.
    if ([now.r, now.g, now.b].every((v, i) => Math.abs(v - rgb[i]) < 0.002)) return m
    const own = m.userData.paintedFor === link ? m : m.clone()
    own.userData.paintedFor = link
    ;(own as THREE.MeshPhongMaterial).color.setRGB(rgb[0], rgb[1], rgb[2])
    return own
  }
  visual.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(paint) : paint(mesh.material)
  })
}
