import { useEffect, useMemo, useState, type JSX } from 'react'
import { withOverlay } from '../../../shared/board-overlay'
import { boardByName, boardFeatures, boardHardware, matchBoard, type BoardMatch } from '../../../shared/about-board'
import { boardName, type FirmwareReport } from '../../../shared/firmware-report'
import type { IndexedBoard } from '../../../shared/board-index'
import { loadBoardIndex, thumbUrl } from '../lib/board-index-source'
import { useLinkedPart } from '../hooks/useLinkedPart'
import { PartPreview } from './PartPreview'

/**
 * The Board tab of About this board and firmware: the hardware, as opposed to
 * what it runs. Describes the CONNECTED board, which need not be the one picked
 * in the mini board view; only the virtual board goes by that pick, because it
 * is what the virtual board acts like. The rules are in `about-board.ts`.
 */
export function AboutBoard({
  report,
  virtual,
  actsLike,
  onFindBoard
}: {
  report: FirmwareReport
  virtual: boolean
  actsLike: string | null
  onFindBoard: () => void
}): JSX.Element {
  const [boards, setBoards] = useState<IndexedBoard[] | null>(null)
  useEffect(() => {
    let live = true
    const show = (next: { boards: IndexedBoard[] }): void => {
      if (live) setBoards(withOverlay(next.boards))
    }
    void loadBoardIndex(show).then(show)
    return () => {
      live = false
    }
  }, [])

  const match = useMemo<BoardMatch | null>(() => {
    if (!boards) return null
    if (!virtual) return matchBoard(report, boards)
    const board = boardByName(actsLike, boards)
    return board ? { board, generic: false } : null
  }, [boards, report, virtual, actsLike])
  // A generic build's photo, maker and pins belong to a dev kit, not this board.
  const board = match && !match.generic ? match.board : null
  const hardware = useLinkedPart(board?.id ?? '')

  if (!boards) return <p className="fwabout__reading">Looking up the board…</p>

  const { rows, sources } = boardHardware(virtual ? null : report, match?.board ?? null)
  const features = match ? boardFeatures(match) : []
  const photo = thumbUrl(board?.thumb ?? null)
  const name = board
    ? `${board.vendor} ${board.product}`.trim()
    : ((virtual ? actsLike : boardName(report)) ?? 'Your board')
  const intro = virtual
    ? 'The virtual board acts like this one. These are the real board’s details.'
    : match?.generic
      ? `This firmware fits any ${match.board.product} board, so it can’t say which one you have. Find yours to see its photo and memory.`
      : board
        ? 'Going by the firmware on it. If yours is a different board, look it up in Board Finder.'
        : 'Snakie doesn’t have this board in its list yet, so this is what the board says about itself.'

  return (
    <div className="fwabout__ov">
      <div className="fwabout__sum">
        {photo && <img className="fwabout__photo" src={photo} alt={name} />}
        <div className="fwabout__sum-main">
          <h3>{name}</h3>
          <div className="fwabout__sub">{intro}</div>
          <div className="fwabout__board-acts">
            {board?.url && (
              <a className="fwabout__link" href={board.url} target="_blank" rel="noreferrer">
                {board.vendor ? `${board.vendor} product page` : 'Product page'}
              </a>
            )}
            <button type="button" className="fwabout__link" onClick={onFindBoard}>
              Board Finder
            </button>
          </div>
        </div>
      </div>
      <div className="fwabout__grid">
        {rows.length > 0 && (
          <div className="fwabout__card">
            <h4>Hardware</h4>
            <dl className="fwabout__kv">
              {rows.map((r) => (
                <div key={r.label}>
                  <dt>{r.label}</dt>
                  <dd>{r.label === 'Unique ID' ? <code>{r.value}</code> : r.value}</dd>
                </div>
              ))}
            </dl>
            {sources.length > 0 && (
              <p className="fwabout__src">Published figures from {sources.join('; ')}.</p>
            )}
          </div>
        )}
        {features.length > 0 && (
          <div className="fwabout__card">
            <h4>{match?.generic ? 'What the chip has' : 'On the board'}</h4>
            <ul className="fwabout__has">
              {features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {hardware && (
        <div className="fwabout__card">
          <h4>Pins</h4>
          <PartPreview
            part={hardware.part}
            libraryId={hardware.link.libraryId}
            pinout
            className="fwabout__pins"
          />
        </div>
      )}
    </div>
  )
}
