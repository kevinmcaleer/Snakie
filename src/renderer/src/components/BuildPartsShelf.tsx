import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PartLibraryWithParts } from '../../../shared/part'
import type { RobotDefinition } from '../../../shared/robot'
import { blankRobot } from '../../../shared/robot'
import { readRobotModel } from '../../../shared/krf'
import { attachPartBody, queueUrdfEdit, writeUrdfDocument } from './robot-part-mesh'
import {
  addMeshLink,
  blankUrdf,
  meshImportScale,
  removeLink,
  setJoint,
  setJointOrigin,
  setVisualOrigin
} from './robot-assembly'
import { loadStlGeometry, maxSpan } from './robot-mesh-load'
import { meshKind } from './robot-mesh'
import { shaftHole, shaftVisualOrigin } from './build-snap'
import { bodyFileNames, bodyToStl, findBodies, restingOrigin } from './stl-bodies'
import { forgetPrintedThumb, printedThumb } from './printed-thumb'
import { readThreeMf, threeMfFileNames } from './threemf'
import { servoPinFor } from './servo-bind'
import { findPart } from '../../../shared/part'
import { errorMessage, reportError } from '../lib/report-error'
import { showStatus } from '../lib/status-bar'
import { DEFAULT_LAYERS, PartCanvas } from './PartCanvas'
import {
  SHELF_DRAG_TYPE,
  hornUnder,
  printedLabel,
  shelfItems,
  shelfSummary,
  type ShelfItem
} from './build-shelf'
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
    onto?: string | null,
    /** How to turn it so it sits flat on the face it was dropped on. */
    rpy?: [number, number, number] | null
  ) => Promise<PlacedPart | null>
  /** The id of the part being placed right now, for the card's busy state. */
  placing: string | null
  /** Bring a printed part (STL / DAE) into the project. It becomes a card. */
  addPrinted: () => Promise<void>
  /** What dropping a part on `link` will do, in words, for the drag hint. */
  dropHint: (link: string, onHole?: boolean) => string
  /** Turn a printed part whose file holds several separate parts into one
   *  card per part. One already on the robot is taken off first. */
  splitPrinted: (id: string) => Promise<void>
  /** The folder a printed part's `meshRel` is relative to (ends in a slash),
   *  for its card's picture. Null while no project is open. */
  meshBase: string | null
}

/** What a placement made. */
export interface PlacedPart {
  link: string
  /** Set when the part went on a servo's shaft: its joint is a hinge and the
   *  servo should drive it. `pin` is null while the servo's signal is unwired. */
  onServo?: { label: string; pin: string | null }
}

export function useBuildShelf(folder: string | null | undefined): BuildShelf {
  const [robot, setRobot] = useState<RobotDefinition>(() => blankRobot())
  const [libraries, setLibraries] = useState<PartLibraryWithParts[]>([])
  const [urdfText, setUrdfText] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [placing, setPlacing] = useState<string | null>(null)
  const [meshFiles, setMeshFiles] = useState<string[]>([])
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
      let meshes: string[] = []
      if (folder) {
        const dir = folder.replace(/[/\\]$/, '')
        if (rel) urdf = await window.api.fs.readFile(`${dir}/${rel}`).catch(() => null)
        // Printed parts: the 3-D files beside the robot file, in `meshes/`.
        const urdfDir = (rel || 'robot.urdf').replace(/[^/\\]*$/, '')
        meshes = await window.api.fs
          .readDir(`${dir}/${urdfDir}meshes`)
          // In counting order, so "part 2" comes before "part 10".
          .then((list) =>
            list.map((e) => e.name).sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))
          )
          .catch(() => [])
      }
      if (seq !== loadSeqRef.current) return
      setMeshFiles(meshes)
      setRobot(r)
      setLibraries(libs as PartLibraryWithParts[])
      setUrdfText(urdf)
    })()
  }, [folder, nonce])

  const items = useMemo(
    () => (folder ? shelfItems(robot, urdfText, libraries, meshFiles) : []),
    [folder, robot, urdfText, libraries, meshFiles]
  )
  const urdfName = readRobotModel(robot)?.urdf || 'robot.urdf'

  const place = useCallback(
    async (
      id: string,
      at?: [number, number, number] | null,
      onto?: string | null,
      rpy?: [number, number, number] | null
    ): Promise<PlacedPart | null> => {
      const item = items.find((i) => i.id === id)
      if (!folder || !item || item.placed) return null
      // Dropped on a servo with a free shaft: it goes ON the shaft, as a hinge.
      const servo = hornUnder(items, urdfText, onto)
      const horn = servo?.def?.horn
      const spot: [number, number, number] | null | undefined = horn
        ? [horn.xyz[0] / 1000, horn.xyz[1] / 1000, horn.xyz[2] / 1000]
        : at
      const n = items.filter((i) => i.placed).length
      // Pressed, not dragged: land it close beside the base, in rows, so it
      // is in view and never somewhere to go hunting for.
      const beside: [number, number, number] = [
        (((n - 1) % 4) - 1.5) * 0.05,
        -0.06 - 0.05 * Math.floor((n - 1) / 4),
        0
      ]
      /** Turn the new body's joint into a hinge on the servo's shaft. Anywhere
       *  else on a part, turn the body to sit flat on the face it landed on. */
      const hinge = async (link: string): Promise<PlacedPart> => {
        if (!servo || !horn) {
          if (onto && at && rpy && rpy.some((v) => v !== 0)) {
            await queueUrdfEdit(folder, urdfName, (urdf) => setJointOrigin(urdf, link, at, rpy))
          }
          return { link }
        }
        const rad = (deg: number): number => (deg * Math.PI) / 180
        await queueUrdfEdit(folder, urdfName, (urdf) =>
          setJoint(
            urdf,
            link,
            horn.range
              ? { type: 'revolute', axis: horn.axis, lower: rad(horn.range[0]), upper: rad(horn.range[1]) }
              : { type: 'continuous', axis: horn.axis }
          )
        )
        return {
          link,
          onServo: { label: servo.label, pin: servoPinFor(servo.id, robot.parts ?? [], robot.connections ?? [], (p) =>
              findPart(libraries, p.lib, p.part)
            ) }
        }
      }
      if (item.kind === 'printed' && item.meshRel) {
        setPlacing(id)
        try {
          const dir = folder.replace(/[/\\]$/, '')
          const urdfPath = `${dir}/${urdfName}`
          await window.api.robot.patchModel(folder, { ensureUrdf: urdfName }).catch(() => undefined)
          // A project with no robot file yet gets an empty one to add to.
          const exists = await window.api.fs.readFile(urdfPath).then(
            () => true,
            () => false
          )
          if (!exists) await writeUrdfDocument(urdfPath, blankUrdf('my_robot'))
          const urdfDir = urdfPath.replace(/[^/\\]*$/, '')
          const meshRel = item.meshRel
          // One read of the shape gives both its size (millimetres or metres?)
          // and, for a part going on a servo, the hole the shaft goes through.
          const geo =
            meshKind(meshRel) === 'stl'
              ? await loadStlGeometry(`${urdfDir}${meshRel}`).catch(() => null)
              : null
          const scale = meshImportScale({}, geo ? maxSpan(geo) : undefined)
          const hole =
            horn && geo?.attributes.position
              ? shaftHole(
                  geo.attributes.position.array as ArrayLike<number>,
                  geo.index ? (geo.index.array as ArrayLike<number>) : null,
                  scale
                )
              : null
          // Wherever the file put the shape (a print plate's parts are a long way
          // from its corner), the body's origin is the middle of its underside,
          // so it lands where it was dropped and rests on the surface.
          geo?.computeBoundingBox()
          const box = geo?.boundingBox
          const rest =
            box && !box.isEmpty() ? restingOrigin(box.min.toArray(), box.max.toArray(), scale) : null
          geo?.dispose()
          let made: string | null = null
          await queueUrdfEdit(folder, urdfName, (urdf) => {
            const next = addMeshLink(urdf, {
              meshRel,
              linkBase: item.label,
              scale,
              parent: onto ?? undefined,
              at: spot ?? beside
            })
            made = next.link
            if (!hole || !horn) {
              return rest ? setVisualOrigin(next.urdf, next.link, rest) : next.urdf
            }
            // Sit the shape in its body so the shaft goes through its hole.
            const seat = shaftVisualOrigin(hole, horn.axis)
            return setVisualOrigin(next.urdf, next.link, seat.xyz, seat.rpy)
          })
          return made ? await hinge(made) : null
        } catch (err) {
          reportError('build: place printed part', err, { notify: errorMessage(err) })
          return null
        } finally {
          setPlacing(null)
        }
      }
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
        // The body is named for what the user called the part ("Left hip"), so
        // the robot tree reads in their words, not four "SG90 Micro Servo"s.
        const named = { ...item.def, name: item.label }
        const body = await attachPartBody(folder, urdfName, item.libraryId, named, spot ?? beside, onto)
        if (body.problem) reportError('build: part mesh', body.problem, { notify: body.problem })
        if (!body.link) return null
        if (id === 'board') {
          await window.api.robot.patchModel(folder, { boardLink: body.link }).catch(() => undefined)
        } else {
          await window.api.robot.patchPartLinks(folder, [{ partId: id, link: body.link }])
        }
        return await hinge(body.link)
      } catch (err) {
        reportError('build: place part', err, { notify: errorMessage(err) })
        return null
      } finally {
        setPlacing(null)
      }
    },
    [folder, items, urdfName, urdfText, robot, libraries]
  )

  const addPrinted = useCallback(async (): Promise<void> => {
    if (!folder) return
    const urdfPath = `${folder.replace(/[/\\]$/, '')}/${urdfName}`
    const res = await window.api.robot
      .importMesh(urdfPath)
      .catch((err: unknown) => ({ error: errorMessage(err) }) as { error: string; rel?: string; name?: string; cancelled?: boolean })
    if (res.error) {
      showStatus(`Couldn't bring that file in: ${res.error}`, { priority: 5, clearAfterMs: 6000 })
      return
    }
    if (res.cancelled || !res.rel) return
    const urdfDir = urdfPath.replace(/[^/\\]*$/, '')
    const name = printedLabel(res.name ?? res.rel.replace(/^.*\//, ''))
    let rel = res.rel
    let parts = 0
    // A 3MF names its parts itself: each one becomes a file Build can show.
    if (/\.3mf$/i.test(rel)) {
      const made = await importThreeMf(urdfDir, rel).catch((err: unknown) => {
        reportError('build: read 3MF', err)
        return [] as string[]
      })
      if (made.length === 0) {
        showStatus(`Snakie couldn't find any shapes in ${name}. Try saving it as an STL.`, {
          priority: 5,
          clearAfterMs: 8000
        })
        setNonce((n) => n + 1)
        return
      }
      parts = made.length
      rel = made[0]
    }
    // A print plate saved as one shape: give every part on it its own card.
    if (parts <= 1) {
      parts = await splitBodies(urdfDir, rel).catch((err: unknown) => {
        reportError('build: split printed parts', err)
        return 0
      })
    }
    showStatus(
      parts > 1
        ? `${name} holds ${parts} separate parts. Each one is on the shelf, ready to drag in.`
        : `${name} is on the shelf. Drag it into the space.`,
      { priority: 4, clearAfterMs: parts > 1 ? 8000 : 5000 }
    )
    setNonce((n) => n + 1)
  }, [folder, urdfName])

  const dropHint = useCallback(
    (link: string, onHole?: boolean): string => {
      const servo = hornUnder(items, urdfText, link)
      if (servo) return `Goes on ${servo.label}'s shaft and turns with it`
      const onItem = items.find((i) => i.link === link)
      const name = onItem?.label ?? link.replace(/_/g, ' ')
      return onHole ? `Snaps to a hole on ${name}` : `Joins on to ${name}`
    },
    [items, urdfText]
  )

  const meshBase = folder
    ? `${folder.replace(/[/\\]$/, '')}/${urdfName}`.replace(/[^/\\]*$/, '')
    : null
  const splitPrinted = useCallback(
    async (id: string): Promise<void> => {
      const item = items.find((i) => i.id === id)
      if (!folder || !item?.meshRel) return
      const urdfPath = `${folder.replace(/[/\\]$/, '')}/${urdfName}`
      try {
        // On the robot as one piece: that piece comes off, its parts go on the shelf.
        if (item.link) {
          const link = item.link
          await queueUrdfEdit(folder, urdfName, (urdf) => removeLink(urdf, link))
        }
        const parts = await splitBodies(urdfPath.replace(/[^/\\]*$/, ''), item.meshRel)
        showStatus(
          parts > 1
            ? `${item.label} is now ${parts} separate parts on the shelf, ready to drag in.`
            : `${item.label} is a single part, so there is nothing to split.`,
          { priority: 4, clearAfterMs: 8000 }
        )
      } catch (err) {
        reportError('build: split printed part', err, { notify: errorMessage(err) })
      }
      setNonce((n) => n + 1)
    },
    [folder, items, urdfName]
  )
  return { items, place, placing, addPrinted, dropHint, meshBase, splitPrinted }
}

/**
 * Turn the 3MF at `rel` into one STL per part, beside it, named for the part,
 * and take the 3MF copy away. Returns the new files (relative, like `rel`).
 */
async function importThreeMf(urdfDir: string, rel: string): Promise<string[]> {
  const path = `${urdfDir}${rel}`
  const dir = path.replace(/[^/\\]*$/, '')
  const relDir = rel.replace(/[^/\\]*$/, '')
  const bytes = await window.api.fs.readFileBytes(path)
  const parts = readThreeMf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  const taken = new Set(
    await window.api.fs
      .readDir(dir.replace(/[/\\]$/, ''))
      .then((list) => list.map((e) => e.name.toLowerCase()))
      .catch(() => [] as string[])
  )
  const names = threeMfFileNames(path.slice(dir.length), parts, taken)
  for (let i = 0; i < parts.length; i++) {
    const soup = parts[i].positions
    const tris = Array.from({ length: soup.length / 9 }, (_, t) => t)
    await window.api.fs.writeFileBytes(`${dir}${names[i]}`, bodyToStl(soup, null, tris))
  }
  // Only the copy in the project goes; the file it came from is untouched.
  await window.api.fs.remove(path)
  return names.map((n) => `${relDir}${n}`)
}

/**
 * When the STL at `rel` (beside the robot file in `urdfDir`) holds several
 * separate bodies, write each as its own file next to it and take the
 * all-in-one copy away. Returns how many parts it became (1 = left alone).
 */
async function splitBodies(urdfDir: string, rel: string): Promise<number> {
  if (meshKind(rel) !== 'stl') return 1
  const path = `${urdfDir}${rel}`
  const geo = await loadStlGeometry(path)
  const positions = geo.attributes.position?.array as ArrayLike<number> | undefined
  const index = geo.index ? (geo.index.array as ArrayLike<number>) : null
  const bodies = positions ? findBodies(positions, index) : []
  if (!positions || bodies.length < 2) {
    geo.dispose()
    return 1
  }
  const dir = path.replace(/[^/\\]*$/, '')
  const file = path.slice(dir.length)
  const taken = new Set(
    await window.api.fs
      .readDir(dir.replace(/[/\\]$/, ''))
      .then((list) => list.map((e) => e.name.toLowerCase()))
      .catch(() => [] as string[])
  )
  const names = bodyFileNames(file, bodies.length, taken)
  for (let i = 0; i < bodies.length; i++) {
    await window.api.fs.writeFileBytes(`${dir}${names[i]}`, bodyToStl(positions, index, bodies[i].tris))
  }
  geo.dispose()
  // Only the copy in the project goes; the file it came from is untouched.
  await window.api.fs.remove(path)
  forgetPrintedThumb(path)
  return bodies.length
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
  onOpenElectronics
}: {
  shelf: BuildShelf
  onOpenElectronics: () => void
}): JSX.Element {
  const { items, place, placing, addPrinted, meshBase, splitPrinted } = shelf
  // How many separate parts each printed file holds, once its picture is drawn.
  const [bodies, setBodies] = useState<Record<string, number>>({})
  const waiting = items.filter((i) => !i.placed).length
  // Folded once nothing is waiting; the user can open it again from its bar.
  const [open, setOpen] = useState<boolean | null>(null)
  const shown = open ?? waiting > 0
  // The guide's "Show the parts shelf": open it and light it for a moment.
  const [lit, setLit] = useState(false)
  useEffect(() => {
    let t = 0
    const onShow = (): void => {
      setOpen(true)
      setLit(true)
      window.clearTimeout(t)
      t = window.setTimeout(() => setLit(false), 1800)
    }
    window.addEventListener('snakie:build-show-shelf', onShow)
    return () => {
      window.removeEventListener('snakie:build-show-shelf', onShow)
      window.clearTimeout(t)
    }
  }, [])

  return (
    <section
      className={`partshelf${shown ? '' : ' partshelf--folded'}${lit ? ' is-lit' : ''}`}
      aria-label="Parts shelf"
    >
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
          <button type="button" className="partshelf__link" onClick={() => void addPrinted()}
            title="Bring in an STL, 3MF or DAE file. It waits here until you place it."
          >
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
              <div key={item.id} className="partshelf__slot">
              <button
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
                  ) : item.kind === 'printed' ? (
                    <PrintedPicture
                      path={meshBase && item.meshRel ? `${meshBase}${item.meshRel}` : null}
                      onBodies={(n) =>
                        setBodies((was) => (was[item.id] === n ? was : { ...was, [item.id]: n }))
                      }
                    />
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
              {item.kind === 'printed' && (bodies[item.id] ?? 1) > 1 && (
                <button
                  type="button"
                  className="partshelf__splitbtn"
                  title={`This file holds ${bodies[item.id]} separate parts. Give each one its own card.`}
                  onClick={() => {
                    if (
                      item.placed &&
                      !window.confirm(
                        `${item.label} is on the robot as one piece. Split it into ${bodies[item.id]} parts? The single piece comes off the robot and the parts wait on the shelf.`
                      )
                    )
                      return
                    void splitPrinted(item.id)
                  }}
                >
                  Split into {bodies[item.id]}
                </button>
              )}
              </div>
            ))
          )}
        </div>
      )}
    </section>
  )
}

/** A printed part's picture: its own shape, or a plain solid until that is
 *  drawn (and for a file that can't be). */
function PrintedPicture({
  path,
  onBodies
}: {
  path: string | null
  onBodies?: (count: number) => void
}): JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setSrc(null)
    if (path && meshKind(path) === 'stl') {
      void printedThumb(path).then((look) => {
        if (!live) return
        setSrc(look.url)
        onBodies?.(look.bodies)
      })
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])
  return src ? <img className="partshelf__shape" src={src} alt="" draggable={false} /> : <PrintedGlyph />
}

/** The stand-in picture: a plain solid, since the file has no drawing. */
function PrintedGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 48 48" width="44" height="44" className="partshelf__printed">
      <path d="M24 6 42 15v18L24 42 6 33V15z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M6 15l18 9 18-9M24 24v18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  )
}
