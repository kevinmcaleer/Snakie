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
  parseAssembly,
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
import { ContextMenu, type ContextMenuItem, type ContextMenuPosition } from './ContextMenu'
import {
  SHELF_DRAG_TYPE,
  hornUnder,
  nextShelfStop,
  printedLabel,
  shelfRestAt,
  shelfItems,
  shelfSummary,
  takeOffPlan,
  type ShelfItem
} from './build-shelf'
import { SHEET_DRAG_SLOP } from './sheet-snap'
import { NEW_PROJECT_EVENT, type NewProjectRequest } from './ProjectSwitcher'
import './BuildPartsShelf.css'

/** Where the shelf's pulled-up height is remembered. */
const TALL_KEY = 'snakie.build.shelfTall'
/** One row of cards, until the real row has been measured. */
const ONE_ROW_PX = 116
const readStored = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
const writeStored = (key: string, value: string): void => {
  try {
    if (value) window.localStorage.setItem(key, value)
    else window.localStorage.removeItem(key)
  } catch {
    /* private mode: the height just isn't remembered */
  }
}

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
  /** Take parts off the robot. With `files`, a printed part's file goes from
   *  the project too, so its card goes with it. */
  remove: (ids: readonly string[], files: boolean) => Promise<void>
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
  /** The folder the state above was read from; undefined until the first read. */
  const [loadedFrom, setLoadedFrom] = useState<string | null | undefined>(undefined)
  // A part placed before the project had a folder: it goes on once it has one.
  const afterSaveRef = useRef<Parameters<BuildShelf['place']> | null>(null)
  // Parts being placed right now. A second press (a double-click) before the
  // first has landed must not put the same part on the robot twice.
  const busyRef = useRef(new Set<string>())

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
      setLoadedFrom(folder ?? null)
    })()
  }, [folder, nonce])

  const items = useMemo(
    () => shelfItems(robot, urdfText, libraries, meshFiles),
    [robot, urdfText, libraries, meshFiles]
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
      if (!item || item.placed || busyRef.current.has(id)) return null
      if (!folder) {
        // The robot is a file, so it needs a project to live in. Ask for one,
        // then carry on with the part the user was placing.
        const request: NewProjectRequest = {
          land: 'robot',
          onSaved: () => {
            afterSaveRef.current = [id, at, onto, rpy]
          }
        }
        showStatus(`Save your project first, then ${item.label} goes on the robot.`)
        window.dispatchEvent(new CustomEvent(NEW_PROJECT_EVENT, { detail: request }))
        return null
      }
      busyRef.current.add(id)
      try {
        return await placeOne(item, at, onto, rpy)
      } finally {
        busyRef.current.delete(id)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [folder, items, urdfName, urdfText, robot, libraries]
  )
  const placeOne = useCallback(
    async (
      item: ShelfItem,
      at?: [number, number, number] | null,
      onto?: string | null,
      rpy?: [number, number, number] | null
    ): Promise<PlacedPart | null> => {
      const id = item.id
      if (!folder) return null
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
            // Already on the robot as the file stands now: leave it be.
            if (parseAssembly(urdf).some((i) => i.mesh === meshRel)) return urdf
            const next = addMeshLink(urdf, {
              meshRel,
              linkBase: item.label,
              scale,
              parent: onto ?? undefined,
              loose: !onto,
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
          await window.api.robot.patchModel(folder, { boardLink: body.link, boardPart: item.def.id }).catch(() => undefined)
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

  // Saved: the project's own robot.yml has been read, so place the waiting part.
  useEffect(() => {
    const waiting = afterSaveRef.current
    if (!waiting || !folder || loadedFrom !== folder) return
    afterSaveRef.current = null
    void place(...waiting)
  }, [folder, loadedFrom, place])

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
      let seen = false
      const made = await importThreeMf(urdfDir, rel).catch((err: unknown) => {
        if (err instanceof AlreadyHere) seen = true
        else reportError('build: read 3MF', err)
        return [] as string[]
      })
      if (seen) {
        showStatus(`Everything in ${name} is already on the shelf.`, { priority: 4, clearAfterMs: 6000 })
        setNonce((n) => n + 1)
        return
      }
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
      let seen = false
      parts = await splitBodies(urdfDir, rel).catch((err: unknown) => {
        if (err instanceof AlreadyHere) seen = true
        else reportError('build: split printed parts', err)
        return 0
      })
      // One shape, and the project already has this exact file: keep one card.
      if (!seen && parts === 1 && /\.stl$/i.test(rel)) {
        const path = `${urdfDir}${rel}`
        const dir = path.replace(/[^/\\]*$/, '')
        const bytes = await window.api.fs.readFileBytes(path).catch(() => null)
        const others = await filesIn(dir, path.slice(dir.length))
        if (bytes && (await alreadyThere(dir, others, bytes))) {
          await window.api.fs.remove(path).catch(() => undefined)
          seen = true
        }
      }
      if (seen) {
        showStatus(`${name} is already on the shelf.`, { priority: 4, clearAfterMs: 6000 })
        setNonce((n) => n + 1)
        return
      }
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
        if (err instanceof AlreadyHere) {
          showStatus(`The parts in ${item.label} are already on the shelf.`, { priority: 4, clearAfterMs: 6000 })
        } else reportError('build: split printed part', err, { notify: errorMessage(err) })
      }
      setNonce((n) => n + 1)
    },
    [folder, items, urdfName]
  )
  const remove = useCallback(
    async (ids: readonly string[], files: boolean): Promise<void> => {
      const chosen = items.filter((i) => ids.includes(i.id))
      if (!folder || chosen.length === 0) return
      const urdfDir = `${folder.replace(/[/\\]$/, '')}/${urdfName}`.replace(/[^/\\]*$/, '')
      const found: { kept: string | null } = { kept: null }
      try {
        await queueUrdfEdit(folder, urdfName, (urdf) => {
          const plan = takeOffPlan(urdf, chosen)
          found.kept = plan.keptBase
          let out = urdf
          for (const link of plan.links) out = removeLink(out, link)
          return out
        })
        const kept = found.kept
        if (files) {
          for (const item of chosen) {
            if (item.kind !== 'printed' || !item.meshRel) continue
            // The base stays, so its file must too.
            if (kept && item.link === kept) continue
            await window.api.fs.remove(`${urdfDir}${item.meshRel}`).catch(() => undefined)
            forgetPrintedThumb(`${urdfDir}${item.meshRel}`)
          }
        }
        if (kept) {
          showStatus(
            `${kept.replace(/_/g, ' ')} is the base, so it stays. Make another part the base first, then take this one off.`,
            { priority: 5, clearAfterMs: 8000 }
          )
        }
      } catch (err) {
        reportError('build: remove parts', err, { notify: errorMessage(err) })
      }
      setNonce((n) => n + 1)
    },
    [folder, items, urdfName]
  )
  return { items, place, placing, addPrinted, dropHint, meshBase, splitPrinted, remove }
}

/** Thrown when everything in a file brought in is already in the project. */
class AlreadyHere extends Error {}

/** The STL files already in `dir` and their sizes, minus `except`. Sizes are
 *  read once, so checking many new parts against them stays quick. */
async function filesIn(dir: string, except?: string): Promise<Map<string, number>> {
  const list = await window.api.fs.readDir(dir.replace(/[/\\]$/, '')).catch(() => [])
  const sizes = new Map<string, number>()
  await Promise.all(
    list
      .filter((e) => e.name !== except && /\.stl$/i.test(e.name))
      .map(async (e) => {
        const size = await window.api.fs
          .stat(`${dir}${e.name}`)
          .then((st) => st.size)
          .catch(() => -1)
        if (size >= 0) sizes.set(e.name, size)
      })
  )
  return sizes
}

/** Whether `dir` already holds a file with exactly these bytes: the same part,
 *  brought in before. */
async function alreadyThere(
  dir: string,
  files: ReadonlyMap<string, number>,
  bytes: Uint8Array
): Promise<boolean> {
  for (const [name, size] of files) {
    if (size !== bytes.length) continue
    const have = await window.api.fs.readFileBytes(`${dir}${name}`).catch(() => null)
    if (!have || have.length !== bytes.length) continue
    let same = true
    for (let i = 0; i < have.length && same; i++) same = have[i] === bytes[i]
    if (same) return true
  }
  return false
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
  const before = await filesIn(dir, path.slice(dir.length))
  const made: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const soup = parts[i].positions
    const tris = Array.from({ length: soup.length / 9 }, (_, t) => t)
    const stl = bodyToStl(soup, null, tris)
    // The same part brought in before keeps its one card.
    if (await alreadyThere(dir, before, stl)) continue
    await window.api.fs.writeFileBytes(`${dir}${names[i]}`, stl)
    made.push(`${relDir}${names[i]}`)
  }
  // Only the copy in the project goes; the file it came from is untouched.
  await window.api.fs.remove(path)
  if (parts.length > 0 && made.length === 0) throw new AlreadyHere()
  return made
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
  const before = await filesIn(dir, file)
  let made = 0
  for (let i = 0; i < bodies.length; i++) {
    const stl = bodyToStl(positions, index, bodies[i].tris)
    // The same part brought in before keeps its one card.
    if (await alreadyThere(dir, before, stl)) continue
    await window.api.fs.writeFileBytes(`${dir}${names[i]}`, stl)
    made++
  }
  geo.dispose()
  if (made === 0) {
    await window.api.fs.remove(path)
    forgetPrintedThumb(path)
    throw new AlreadyHere()
  }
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
  const { items, place, placing, meshBase, splitPrinted, remove } = shelf
  // Cards picked out to act on together (Ctrl/Cmd-click, Shift-click, or the
  // card's menu), and the card a Shift-click reaches from.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const anchorRef = useRef<string | null>(null)
  const [menu, setMenu] = useState<{ pos: ContextMenuPosition; id: string } | null>(null)
  // A card that has gone (deleted, split) can't stay picked.
  useEffect(() => {
    setPicked((was) => {
      const here = new Set(items.map((i) => i.id))
      const next = [...was].filter((id) => here.has(id))
      return next.length === was.size ? was : new Set(next)
    })
  }, [items])
  const pick = (id: string, how: 'toggle' | 'range' | 'only'): void => {
    setPicked((was) => {
      if (how === 'only') return new Set([id])
      const next = new Set(was)
      if (how === 'range' && anchorRef.current) {
        const a = items.findIndex((i) => i.id === anchorRef.current)
        const b = items.findIndex((i) => i.id === id)
        if (a >= 0 && b >= 0) {
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(items[i].id)
          return next
        }
      }
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    if (how !== 'range') anchorRef.current = id
  }
  /** Delete printed parts (their files too) and take other parts off the robot. */
  const clear = (ids: readonly string[]): void => {
    const chosen = items.filter((i) => ids.includes(i.id))
    const printed = chosen.filter((i) => i.kind === 'printed')
    const others = chosen.filter((i) => i.kind !== 'printed' && i.placed)
    if (printed.length === 0 && others.length === 0) {
      showStatus('Parts from Electronics stay on the shelf. Remove them in Electronics.', {
        priority: 4,
        clearAfterMs: 6000
      })
      return
    }
    if (printed.length > 0) {
      const what =
        printed.length === 1 ? printed[0].label : `${printed.length} printed parts`
      const also = others.length > 0 ? ` ${others.length === 1 ? others[0].label : `${others.length} other parts`} will come off the robot and stay on the shelf.` : ''
      if (!window.confirm(`Delete ${what} from this project? The file${printed.length === 1 ? '' : 's'} in its meshes folder will be removed.${also}`)) return
    }
    void remove([...printed, ...others].map((i) => i.id), true)
  }
  const menuItems = (id: string): ContextMenuItem[] => {
    const ids = picked.has(id) && picked.size > 1 ? [...picked] : [id]
    const chosen = items.filter((i) => ids.includes(i.id))
    const one = chosen.length === 1 ? chosen[0] : null
    const placed = chosen.filter((i) => i.placed)
    const printed = chosen.filter((i) => i.kind === 'printed')
    const out: ContextMenuItem[] = []
    if (one && !one.placed) {
      out.push({ key: 'place', label: 'Place on the robot', onSelect: () => void place(one.id) })
    }
    if (placed.length > 0) {
      out.push({
        key: 'off',
        label: placed.length === 1 ? 'Take off the robot' : `Take ${placed.length} off the robot`,
        onSelect: () => void remove(placed.map((i) => i.id), false)
      })
    }
    out.push(
      {
        key: 'pick',
        label: one && picked.has(one.id) ? 'Unselect' : one ? 'Select' : 'Unselect all',
        onSelect: () => (one ? pick(one.id, 'toggle') : setPicked(new Set()))
      },
      {
        key: 'pick-printed',
        label: 'Select all printed parts',
        onSelect: () => setPicked(new Set(items.filter((i) => i.kind === 'printed').map((i) => i.id)))
      },
      { key: 'pick-all', label: 'Select all', onSelect: () => setPicked(new Set(items.map((i) => i.id))) }
    )
    if (printed.length > 0) {
      out.push({
        key: 'delete',
        label: printed.length === 1 ? 'Delete' : `Delete ${printed.length} printed parts`,
        danger: true,
        onSelect: () => clear(ids)
      })
    }
    return out
  }
  // How many separate parts each printed file holds, once its picture is drawn.
  const [bodies, setBodies] = useState<Record<string, number>>({})
  const waiting = items.filter((i) => !i.placed).length
  // Folded once nothing is waiting; the user can open it again from its bar.
  const [open, setOpen] = useState<boolean | null>(null)
  const shown = open ?? waiting > 0
  // A sheet, like the console: drag its bar to resize or fold it, tap the grip
  // to step between folded, one row and tall. `tall` is the card area's height
  // once it has been pulled past one row; it is remembered.
  const [tall, setTallState] = useState<number | null>(() => {
    const n = Number(readStored(TALL_KEY))
    return Number.isFinite(n) && n > 0 ? n : null
  })
  const setTall = (n: number | null): void => {
    setTallState(n)
    writeStored(TALL_KEY, n === null ? '' : String(n))
  }
  const sheetRef = useRef<HTMLElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const oneRowRef = useRef(ONE_ROW_PX)
  useEffect(() => {
    // One row's own height, measured whenever the shelf rests at it.
    if (shown && tall === null && rowRef.current) {
      const h = rowRef.current.offsetHeight
      if (h > 0) oneRowRef.current = h
    }
  })
  const sheetMax = (): number => {
    const space = sheetRef.current?.parentElement?.getBoundingClientRect().height ?? 0
    return Math.max(oneRowRef.current, Math.round(space * 0.5) - 48)
  }
  const drag = useRef<{ id: number; y0: number; from: number; moved: boolean; h: number } | null>(null)
  const draggedAt = useRef(0)
  const onSheetMove = (e: PointerEvent): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (!d.moved) {
      if (Math.abs(e.clientY - d.y0) < SHEET_DRAG_SLOP) return
      d.moved = true
    }
    e.preventDefault()
    d.h = Math.max(0, Math.min(sheetMax(), d.from + (d.y0 - e.clientY)))
    // Follows the hand freely; it only settles on a stop when let go.
    const folded = d.h < oneRowRef.current / 2
    setOpen(!folded)
    if (!folded) setTallState(Math.max(d.h, 40))
  }
  const onSheetUp = (e: PointerEvent): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    window.removeEventListener('pointermove', onSheetMove)
    window.removeEventListener('pointerup', onSheetUp)
    window.removeEventListener('pointercancel', onSheetUp)
    if (!d.moved) return
    draggedAt.current = Date.now()
    const rest = shelfRestAt(d.h, oneRowRef.current, sheetMax())
    setOpen(rest.open)
    setTall(rest.tall)
  }
  const onSheetDown = (e: React.PointerEvent<HTMLElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const t = e.target as HTMLElement
    // Only the bar moves the sheet, and its own buttons stay buttons.
    if (!t.closest('.partshelf__head, .partshelf__grip')) return
    if (t.closest('button:not(.partshelf__grip), a, input')) return
    drag.current = {
      id: e.pointerId,
      y0: e.clientY,
      from: shown ? (rowRef.current?.offsetHeight ?? oneRowRef.current) : 0,
      moved: false,
      h: 0
    }
    window.addEventListener('pointermove', onSheetMove)
    window.addEventListener('pointerup', onSheetUp)
    window.addEventListener('pointercancel', onSheetUp)
  }
  const stepSheet = (): void => {
    const next = nextShelfStop({ open: shown, tall }, oneRowRef.current, sheetMax())
    setOpen(next.open)
    setTall(next.tall)
  }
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
      ref={sheetRef}
      className={`partshelf${shown ? '' : ' partshelf--folded'}${lit ? ' is-lit' : ''}`}
      aria-label="Parts shelf"
      onPointerDown={onSheetDown}
      onClickCapture={(e) => {
        // A drag that ends over a button is not a press on it.
        if (Date.now() - draggedAt.current < 400) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      <button
        type="button"
        className="partshelf__grip"
        onClick={stepSheet}
        title="Drag to resize, or click to step between folded, one row and tall"
        aria-label="Resize the parts shelf"
      >
        <span aria-hidden="true" />
      </button>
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
          {picked.size > 1
            ? `${picked.size} selected. Right-click one, or press Delete`
            : items.length === 0
            ? 'No parts in this project yet'
            : waiting === 0
              ? 'Every part is on the robot'
              : shelfSummary(items)}
        </span>
        <span className="partshelf__links">
          <button type="button" className="partshelf__link" onClick={onOpenElectronics}>
            Open Electronics →
          </button>
        </span>
      </div>
      {shown && (
        <div
          ref={rowRef}
          className={`partshelf__row${tall !== null ? ' partshelf__row--tall' : ''}`}
          style={tall !== null ? { height: tall } : undefined}
        >
          {items.length === 0 ? (
            <p className="partshelf__empty">
              Parts wait here, ready to drag into the space. Press + Add part above to bring
              in a board and parts from Electronics, or a printed part.
            </p>
          ) : (
            items.map((item) => (
              <div key={item.id} className="partshelf__slot">
              <button
                type="button"
                className={`partshelf__card${item.placed ? ' is-placed' : ''}${
                  placing === item.id ? ' is-placing' : ''
                }${picked.has(item.id) ? ' is-picked' : ''}`}
                aria-pressed={picked.has(item.id) || undefined}
                onContextMenu={(e) => {
                  e.preventDefault()
                  if (!picked.has(item.id)) pick(item.id, 'only')
                  setMenu({ pos: { x: e.clientX, y: e.clientY }, id: item.id })
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Delete' && e.key !== 'Backspace') return
                  e.preventDefault()
                  clear(picked.size > 0 ? [...picked] : [item.id])
                }}
                draggable={!item.placed}
                title={
                  item.placed
                    ? `${item.label} is on the robot. Right-click for more`
                    : `Drag ${item.label} into the space, or press to place it. Right-click for more`
                }
                onDragStart={(e) => {
                  e.dataTransfer.setData(SHELF_DRAG_TYPE, item.id)
                  e.dataTransfer.setData('text/plain', item.label)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
                onClick={(e) => {
                  // With Ctrl/Cmd or Shift a press picks cards out instead.
                  if (e.metaKey || e.ctrlKey || e.shiftKey) {
                    pick(item.id, e.shiftKey ? 'range' : 'toggle')
                    return
                  }
                  if (picked.size > 0) setPicked(new Set())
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
      {menu && (
        <ContextMenu position={menu.pos} items={menuItems(menu.id)} onClose={() => setMenu(null)} />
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
