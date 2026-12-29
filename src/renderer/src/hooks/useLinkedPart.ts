import { useEffect, useMemo, useState } from 'react'
import { findLinkedPart, partLinkForBoard, type BoardPartLink } from '../../../shared/board-part-link'
import type { PartDefinition } from '../../../shared/part'

/**
 * The part that IS this board, once it has loaded (#934).
 *
 * Most boards have none — `board-part-link.ts` links 11 of the 225 — so the parts
 * libraries are only read for a board that HAS a link. Opening a details page
 * must not cost a library read on the overwhelming majority of boards that would
 * only throw the answer away.
 *
 * Null covers "no link", "still loading" and "that library isn't installed"
 * alike, because the view does the same thing for all three: shows the board on
 * its own, with no empty frame where the hardware would have been.
 */
export function useLinkedPart(boardId: string): { link: BoardPartLink; part: PartDefinition } | null {
  const link = useMemo(() => partLinkForBoard(boardId), [boardId])
  const [part, setPart] = useState<PartDefinition | null>(null)

  useEffect(() => {
    setPart(null)
    if (!link) return
    let live = true
    void window.api?.parts
      ?.listLibraries?.()
      .then((libs) => {
        if (live) setPart(findLinkedPart<PartDefinition, (typeof libs)[number]>(libs, link))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [link])

  return link && part ? { link, part } : null
}
