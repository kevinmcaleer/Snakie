import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PartLibraryWithParts } from '../../../shared/part'
import type { RobotDefinition } from '../../../shared/robot'
import { blankRobot } from '../../../shared/robot'
import { readRobotModel } from '../../../shared/krf'
import { attachPartBody } from './robot-part-mesh'
import { errorMessage, reportError } from '../lib/report-error'
import { showStatus } from '../lib/status-bar'
import { DEFAULT_LAYERS, PartCanvas } from './PartCanvas'
import { SHELF_DRAG_TYPE, shelfItems, shelfSummary, type ShelfItem } from './build-shelf'
import './BuildPartsShelf.css'

/** A card's picture is the part's board drawing without its pin labels. */
const THUMB_LAYERS = { ...DEFAULT_LAYERS, pins: false }

/** What the shelf knows about the project, loaded off the shared change buses
 *  (the same self-contained pattern as the Sync control). */
export interface BuildShelf {
  items: ShelfItem[]
  /** Put a waiting part on the robot. `at` is where it was dropped, in metres
   *  in the robot's frame; without one it lands beside the base. The first part
   *  placed has no parent, so it becomes the base wherever it is dropped. */
  place: (
    id: string,
    at?: [number, number, number] | null,
    /** The part it was dropped on: the new part joins on to that one, and `at`
     *  is then a point in that part's own frame. */
    onto?: string | null
  ) => Promise<string | null>
  /** The id of the part being placed right now, for the card's busy state. */
  placing: string | null
}

export function useBuildShelf(folder: string | null | undefined): BuildShelf {
  const [robot, setRobot] = useState<RobotDefinition>(() => blankRobot())
  const [libraries, setLibraries] = useState<PartLibraryWithParts[]>([])
  const [urdfText, setUrdfText] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [placing, setPlacing] = useState<string | null>(null)
  const loadSeqRef = useRef(0)

  useEffect(() => window.api.robot.onChanged(() => setNonce((n) => n + 1)), [])
  useEffect(() => window.api.robot.onUrdfChanged(() => setNonce((n) => n + 1)), [])
  useEffect(() => window.api.parts.onChanged?.(() => setNonce((n) => n + 1)) ?? undefined, [])
  useEffect(() => {
    const seq = ++loadSeqRef.current
    void (async (): Promise<void> => {
      const r = await window.api.robot.load(folder ?? undefined).catch(() => blankRobot())
      const libs = await window.api.parts.listLibraries().catch(() => [])
      let urdf: string | null = null
      const rel = readRobotModel(r)?.urdf
      if (rel && folder) {
        urdf = await window.api.fs
          .readFile(`${folder.replace(/[/\\]$/, '')}/${rel}`)
          .catch(() => null)
      }
      if (seq !== loadSeqRef.current) return
      setRobot(r)
      setLibraries(libs as PartLibraryWithParts[])
      setUrdfText(urdf)
    })()
  }, [folder, nonce])

  const items = useMemo(
    () => (folder ? shelfItems(robot, urdfText, libraries) : []),
    [folder, robot, urdfText, libraries]
  )
  const urdfName = readRobotModel(robot)?.urdf || 'robot.urdf'

  const place = useCallback(
    async (
      id: string,
      at?: [number, number, number] | null,
      onto?: string | null
    ): Promise<string | null> => {
      const item = items.find((i) => i.id === id)
      if (!folder || !item || item.placed) return null
      if (!item.def) {
        showStatus(
          `${item.label} isn't in your parts library, so it has no shape to place. Add it in Parts first.`,
          { priority: 5, clearAfterMs: 6000 }
        )
        return null
      }
      setPlacing(id)
      try {
        // Link robot.urdf into the project FIRST when it has none: without the
        // record every Build view keeps resolving "no robot" and the new body
        // would be invisible.
        await window.api.robot.patchModel(folder, { ensureUrdf: urdfName }).catch(() => undefined)
        // Pressed, not dragged: land it close beside the base, in rows, so it
        // is in view and never somewhere to go hunting for.
        const n = items.filter((i) => i.placed).length
        const beside: [number, number, number] = [
          (((n - 1) % 4) - 1.5) * 0.05,
          -0.06 - 0.05 * Math.floor((n - 1) / 4),
          0
        ]
        // The body is named for what the user called the part ("Left hip"), so
        // the robot tree reads in their words, not four "SG90 Micro Servo"s.
        const named = { ...item.def, name: item.label }
        const body = await attachPartBody(folder, urdfName, item.libraryId, named, at ?? beside, onto)
        if (body.problem) reportError('build: part mesh', body.problem, { notify: body.problem })
        if (!body.link) return null
        if (id === 'board') {
          await window.api.robot.patchModel(folder, { boardLink: body.link }).catch(() => undefined)
        } else {
          await window.api.robot.patchPartLinks(folder, [{ partId: id, link: body.link }])
        }
        return body.link
      } catch (err) {
        reportError('build: place part', err, { notify: errorMessage(err) })
        return null
      } finally {
        setPlacing(null)
      }
    },
    [folder, items, urdfName]
  )

  return { items, place, placing }
}

/**
 * THE PARTS SHELF: a strip along the bottom of the Build space with a card per
 * project part. Drag a card into the space to put the part where you let go,
 * or press it to place it beside the base. Parts already on the robot keep
 * their card, with a tick, so the shelf is also the list of what the robot is
 * made of. Folds away once every part is placed.
 */
export function BuildPartsShelf({
  shelf,
  onAddPrinted,
  onOpenElectronics
}: {
  shelf: BuildShelf
  /** Bring in a printed part (STL / DAE). */
  onAddPrinted: () => void
  onOpenElectronics: () => void
}): JSX.Element {
  const { items, place, placing } = shelf
  const waiting = items.filter((i) => !i.placed).length
  // Folded once nothing is waiting; the user can open it again from its bar.
  const [open, setOpen] = useState<boolean | null>(null)
  const shown = open ?? waiting > 0

  return (
    <section className={`partshelf${shown ? '' : ' partshelf--folded'}`} aria-label="Parts shelf">
      <div className="partshelf__head">
        <button
          type="button"
          className="partshelf__fold"
          aria-expanded={shown}
          title={shown ? 'Fold the parts shelf away' : 'Show the parts shelf'}
          onClick={() => setOpen(!shown)}
        >
          <span className="partshelf__chev" aria-hidden="true">
            {shown ? '▾' : '▸'}
          </span>
          <span className="partshelf__title">Parts shelf</span>
        </button>
        <span className="partshelf__sub">
          {items.length === 0
            ? 'No parts in this project yet'
            : waiting === 0
              ? 'Every part is on the robot'
              : shelfSummary(items)}
        </span>
        <span className="partshelf__links">
          <button type="button" className="partshelf__link" onClick={onAddPrinted}>
            + Printed part
          </button>
          <button type="button" className="partshelf__link" onClick={onOpenElectronics}>
            Open Electronics →
          </button>
        </span>
      </div>
      {shown && (
        <div className="partshelf__row">
          {items.length === 0 ? (
            <p className="partshelf__empty">
              Add a board and parts in Electronics and they wait here, ready to drag into the
              space. A printed part can go straight in.
            </p>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`partshelf__card${item.placed ? ' is-placed' : ''}${
                  placing === item.id ? ' is-placing' : ''
                }`}
                draggable={!item.placed}
                title={
                  item.placed
                    ? `${item.label} is on the robot`
                    : `Drag ${item.label} into the space, or press to place it`
                }
                onDragStart={(e) => {
                  e.dataTransfer.setData(SHELF_DRAG_TYPE, item.id)
                  e.dataTransfer.setData('text/plain', item.label)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                onClick={() => {
                  if (item.placed) {
                    showStatus(`${item.label} is already on the robot.`, {
                      priority: 3,
                      clearAfterMs: 3000
                    })
                  } else void place(item.id)
                }}
              >
                <span className="partshelf__thumb" aria-hidden="true">
                  {item.def ? (
                    <PartCanvas part={item.def} readOnly visible={THUMB_LAYERS} />
                  ) : (
                    <span className="partshelf__nopic">?</span>
                  )}
                </span>
                <span className="partshelf__name">{item.label}</span>
                {item.placed && (
                  <span className="partshelf__tick" aria-label="On the robot">
                    ✓
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </section>
  )
}
