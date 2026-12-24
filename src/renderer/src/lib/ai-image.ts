import { imageFromDataUrl } from '../../../main/llm/providers/images'
import type { LlmImage } from '../../../main/llm/types'

/** The longest side sent to a model: enough to read a silkscreen, small enough
 *  for every provider's limits. */
export const AI_IMAGE_MAX_SIDE = 1568

/** The size to draw a `w` x `h` picture at so its longest side fits. (pure) */
export function fitForAi(w: number, h: number, max = AI_IMAGE_MAX_SIDE): { w: number; h: number } {
  const longest = Math.max(w, h)
  if (!(longest > 0)) return { w: 0, h: 0 }
  const k = Math.min(1, max / longest)
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

/** A photo as a JPEG no bigger than a model needs. Null when it can't be read. */
export async function photoForAi(dataUrl: string): Promise<LlmImage | null> {
  try {
    const img = new Image()
    img.src = dataUrl
    await img.decode()
    const size = fitForAi(img.naturalWidth, img.naturalHeight)
    if (!size.w) return null
    const canvas = document.createElement('canvas')
    canvas.width = size.w
    canvas.height = size.h
    const g = canvas.getContext('2d')
    if (!g) return null
    // A cut-out photo has a see-through background: put white behind it.
    g.fillStyle = '#fff'
    g.fillRect(0, 0, size.w, size.h)
    g.drawImage(img, 0, 0, size.w, size.h)
    return imageFromDataUrl(canvas.toDataURL('image/jpeg', 0.86))
  } catch {
    return null
  }
}
