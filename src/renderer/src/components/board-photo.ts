/**
 * The picture for the top of a basic 3-D board (`board-model.ts`): the part's
 * photo, placed as it is in the drawing, over the board's own colour. Made into
 * one small JPEG so the model file stays a sensible size.
 */
import type { PartDefinition } from '../../../shared/part'
import { boardDae } from './board-model'

/** The picture's longest side, in pixels: about 20 a millimetre on a Pico. */
const MAX_PX = 1024

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    // A catalogue photo comes from another site; without this the canvas can't
    // be read back.
    if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** The top face as a data URL, or `null` when there is no photo to use. */
export async function boardPhoto(part: PartDefinition): Promise<string | null> {
  const d = part.dimensions
  if (!part.imageData || part.basicModel?.photo === false || !d) return null
  if (typeof document === 'undefined') return null
  const img = await loadImage(part.imageData)
  if (!img) return null
  const k = MAX_PX / Math.max(d.width, d.height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(d.width * k))
  canvas.height = Math.max(1, Math.round(d.height * k))
  const g = canvas.getContext('2d')
  if (!g) return null
  g.fillStyle = '#0f5a2e'
  if (part.pcbColor) g.fillStyle = part.pcbColor
  g.fillRect(0, 0, canvas.width, canvas.height)
  const l = part.imageLayer ?? { x: 0, y: 0, w: 1, h: 1 }
  const w = l.w * canvas.width
  const h = l.h * canvas.height
  g.globalAlpha = l.opacity ?? 1
  try {
    g.drawImage(img, l.x * canvas.width, l.y * canvas.height, w, h)
    return canvas.toDataURL('image/jpeg', 0.85)
  } catch {
    return null // a picture this page isn't allowed to read back
  }
}

/** The whole basic board, photo included, as the text of a `.dae` file. */
export async function basicBoardDae(part: PartDefinition): Promise<string> {
  return boardDae(part, await boardPhoto(part))
}
