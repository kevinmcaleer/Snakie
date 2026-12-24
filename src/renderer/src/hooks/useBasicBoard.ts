import { useEffect, useMemo, useState } from 'react'
import type { PartDefinition } from '../../../shared/part'
import { hasBasicBoard } from '../../../shared/basic-model'

/**
 * The 3-D board Snakie makes from a part's drawing, as the bytes of a `.dae`
 * file: `undefined` while it is being made, `null` when it can't be (or the
 * part has a model of its own). Remade when the drawing changes. The maker and
 * three.js load on first use.
 */
export function useBasicBoard(part: PartDefinition): ArrayBuffer | null | undefined {
  const wanted = hasBasicBoard(part)
  const [photo, setPhoto] = useState<{ key: unknown[]; url: string | null } | null>(null)
  const [make, setMake] = useState<{ dae: typeof import('../components/board-model').boardDae } | null>(
    null
  )
  const { imageData, imageLayer, dimensions, pcbColor, basicModel } = part
  const layer = JSON.stringify(imageLayer ?? null)
  const w = dimensions?.width
  const h = dimensions?.height
  const usePhoto = basicModel?.photo !== false

  // The photo is the slow half, so it is only redone when it would differ.
  const key = useMemo(
    () => [imageData, layer, w, h, pcbColor, usePhoto],
    [imageData, layer, w, h, pcbColor, usePhoto]
  )
  useEffect(() => {
    if (!wanted) return
    let live = true
    void import('../components/board-photo')
      .then(async (m) => {
        const url = await m.boardPhoto(part).catch(() => null)
        if (live) setPhoto({ key, url })
      })
      .catch(() => live && setPhoto({ key, url: null }))
    return () => {
      live = false
    }
    // `key` holds everything about the part the photo depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, key])
  useEffect(() => {
    if (!wanted) return
    let live = true
    void import('../components/board-model').then((m) => live && setMake({ dae: m.boardDae }))
    return () => {
      live = false
    }
  }, [wanted])

  // Until the first photo is ready there is nothing to show; after that the last
  // one stays up while its replacement is drawn, so the board never blinks out.
  return useMemo(() => {
    if (!wanted) return null
    if (!make || !photo) return undefined
    try {
      const text = make.dae(part, usePhoto && imageData ? photo.url : null)
      return new TextEncoder().encode(text).buffer as ArrayBuffer
    } catch {
      return null
    }
  }, [wanted, make, photo, part, usePhoto, imageData])
}
