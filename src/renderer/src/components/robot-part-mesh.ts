/**
 * PART→BUILD BODY BRIDGE (#406, #716, epic #720). When a Parts Library part is
 * added to a design, it gets a body in the Build workspace's URDF:
 *
 *  - a part with a `mesh` drops its bundled STL into the project's `meshes/`
 *    and links it (the original #406 path);
 *  - a circuit board WITHOUT a mesh gets a **basic board** made from its 2-D
 *    drawing (`board-model.ts`), written into `meshes/` like any other model;
 *  - anything else without a mesh (a battery, a part with no size) gets a
 *    **footprint box**: its real 2-D dimensions extruded to a family-tuned
 *    height, so the 3-D scene resembles the robot and CoM/support-polygon
 *    geometry stays meaningful (decided under epic #720).
 *
 * Either body lands at the part's MIRRORED breadboard position (initial drop
 * only — Build owns the pose after that), carries `<inertial>` when the part
 * declares a mass (#535: the library mass source), and the created link name is
 * returned so the caller can persist it as `RobotPart.urdfLink` (#626 Part 1).
 */
import type { PartDefinition } from '../../../shared/part'
import type { RobotPart } from '../../../shared/robot'
import { basicBoardFile, boardThicknessMm, hasBasicBoard } from '../../../shared/basic-model'
import {
  addBoxLink,
  addMeshLink,
  blankUrdf,
  linkGeometryKind,
  meshImportScale,
  parseAssembly,
  removeInertial,
  pruneDanglingJoints,
  rootLink,
  setInertial,
  swapLinkVisualToBox,
  swapLinkVisualToMesh,
  type InertialSpec
} from './robot-assembly'
import { isAbsolutePath } from './robot-mesh'
import { isUrdfPath } from './urdf-target'
import { errorMessage } from '../lib/report-error'
import { onSettleProject } from '../lib/project-refresh'

/**
 * Serialise ALL part-body drops. Each does a read-modify-write of a `.urdf` through the
 * fs bridge (NOT the main-process per-path write queue `robot:save` uses), so two drops
 * in quick succession could both read the same base text and the second write would
 * clobber the first's link. Chaining makes each read-modify-write atomic vs. the others.
 */
let chain: Promise<void> = Promise.resolve()
// Get latest and Git wait for these writes before they replace the project's files.
onSettleProject(() => chain)

/**
 * Whether a URDF filename from `robot.yml` is safe to write to: a bare in-project
 * relative path — not absolute, not escaping the project via `..`, and NAMING A
 * `.urdf`. A crafted `robot: { urdf: '../../evil.urdf' }` must not redirect a
 * drop's file write out of the project folder (#406 review), and a
 * `robot: { urdf: 'main.py' }` — however it got there — must not redirect it onto
 * the user's program (#782). The extension check is the second half of that
 * guard: `robot.urdf` is a link the user can set by picking a file, so the value
 * is not trusted to be a robot model just because the field is called `urdf`.
 */
export function safeUrdfName(name: string): boolean {
  if (!name || isAbsolutePath(name)) return false
  if (/(^|[/\\])\.\.([/\\]|$)/.test(name)) return false
  return isUrdfPath(name)
}

/** Shout when a robot-document write is refused. Silence is how #782 stayed
 *  invisible until a user's file was already gone. */
function refuseWrite(path: string): void {
  console.error(
    `[snakie] refusing to write a robot model to "${path}" — a URDF may only be written to a .urdf path (#782)`
  )
}

/**
 * The footprint-box stand-in for a meshless part (#716): real width × depth from
 * the part's declared `dimensions` (mm → m), height by family — a PCB-and-headers
 * slab for board-shaped families, a taller brick for batteries and motors. The
 * colour is the part's PCB colour pulled toward grey, so the box is recognisable
 * but visibly not a real model. Pure.
 */
export function placeholderBoxSpec(part: PartDefinition): {
  size: [number, number, number]
  rgb: [number, number, number]
} {
  const FAMILY_HEIGHT_MM: Record<string, number> = {
    Power: 15,
    Motor: 20,
    Carrier: 14
  }
  const dims = part.dimensions
  const wMm = dims && dims.width > 0 ? dims.width : 20
  const dMm = dims && dims.height > 0 ? dims.height : 20
  const hMm = part.basicModel?.heightMm ?? FAMILY_HEIGHT_MM[part.family ?? ''] ?? 12
  // PCB colour → rgb, pulled 40% toward mid-grey (the "stand-in" finish).
  const hex = /^#?([0-9a-f]{6})$/i.exec((part.pcbColor ?? '').trim())
  let rgb: [number, number, number] = [0.55, 0.55, 0.55]
  if (hex) {
    const n = parseInt(hex[1], 16)
    const toward = (c: number): number => {
      const v = c / 255
      return Math.round((v + (0.5 - v) * 0.4) * 1000) / 1000
    }
    rgb = [toward((n >> 16) & 0xff), toward((n >> 8) & 0xff), toward(n & 0xff)]
  }
  return { size: [wMm / 1000, dMm / 1000, hMm / 1000], rgb }
}

/**
 * What came back from copying a part's model into the project. One shape for
 * BOTH failure modes — a reported one (`{ error }`) and a thrown one, which the
 * caller converts — so neither can arrive as a bare `null` that says nothing.
 */
export interface MeshCopyOutcome {
  /** The mesh path relative to the URDF's folder, when the copy succeeded. */
  rel?: string
  /** The copied STL's largest span in its own units, for the mm→m scale. */
  maxDim?: number
  /** Why there is no `rel`. */
  error?: string
  /**
   * What KIND of failure, when the host knows one the person can act on. The
   * generic wording ("could not be read from the part's folder … re-link it")
   * is right for a broken part on the desktop, and wrong for these:
   *  - `unavailable`: this host doesn't carry the part's model at all (the web
   *    build only ships the Standard Parts library);
   *  - `download-failed`: the web build carries it but couldn't fetch it,
   *    almost always because the browser is offline.
   */
  reason?: 'unavailable' | 'download-failed'
}

/** What body a placed part should get, and whether anything went wrong getting it. */
export type PartBodyPlan =
  /** The part's own model, copied into the project — `meshRel` is URDF-relative. */
  | { body: 'mesh'; meshRel: string }
  /**
   * The footprint box. `problem` is set ONLY when the box is a fallback for a
   * mesh that should have been there — i.e. it is never set for a part that
   * simply has no model.
   */
  | { body: 'box'; problem?: string }

/**
 * Decide a placed part's body from the outcome of the mesh copy (#787 fault 3).
 *
 * THE DISTINCTION THIS EXISTS TO MAKE. Before this, `attachPartBody` asked one
 * question — "did the copy hand back a `rel`?" — and answered a missing mesh and
 * an absent mesh identically, with a silent placeholder box. The two are not the
 * same thing:
 *
 *  - a part with **no** `mesh:` is *supposed* to get a footprint box (#716) —
 *    that is most of the standard library, and saying anything about it would be
 *    noise on every single drop;
 *  - a part that **declares** a `mesh:` and doesn't get one is broken. The file
 *    is missing from the part folder, unreadable, or was never copied there —
 *    which is exactly the 9V battery of #787. Rendering it as a generic block
 *    with no word said reads as a *rendering* bug, and it took a filesystem
 *    listing to discover otherwise.
 *
 * The box is still produced in that second case — a part with no body at all is
 * worse than one with a stand-in — but it comes with something to say. Pure, so
 * the rule is tested rather than inferred from the URDF that comes out.
 */
export function partBodyPlan(
  part: Pick<PartDefinition, 'mesh' | 'id' | 'name'>,
  copy: MeshCopyOutcome | null | undefined
): PartBodyPlan {
  if (copy?.rel) return { body: 'mesh', meshRel: copy.rel }
  const mesh = typeof part.mesh === 'string' ? part.mesh.trim() : ''
  // No model declared: the footprint box IS the right answer. Say nothing.
  if (!mesh) return { body: 'box' }
  const who = (part.name || part.id || 'This part').trim() || 'This part'
  // Friendly, actionable wording when the host says what kind of failure it was.
  if (copy?.reason === 'download-failed') {
    return {
      body: 'box',
      problem:
        `Couldn't download ${who}'s 3-D model — check your connection. ` +
        `It's a plain block for now; open ⇄ Sync and choose “Upgrade to mesh” to try again.`
    }
  }
  if (copy?.reason === 'unavailable') {
    return {
      body: 'box',
      problem:
        `${who}'s 3-D model isn't available in the browser yet, so it's a plain block here. ` +
        `Open the project in the Snakie desktop app to see the real model.`
    }
  }
  // Trailing full stop dropped: the sentence below adds its own.
  const why = copy?.error?.trim().replace(/[.。]+$/, '')
  return {
    body: 'box',
    problem:
      `${who} links the 3-D model “${mesh}”, but it could not be read from the part's folder` +
      `${why ? ` — ${why}` : ''}. Showing a plain block instead; re-link the model in the Part Editor's 3-D tab.`
  }
}

/**
 * Make the part's basic board and keep it in the project's `meshes/`, next to
 * the URDF. Returns the path the URDF names it by.
 *
 * Always written fresh under the same name: two of the same board share one
 * file, and adding one after changing the drawing brings the file up to date.
 */
export async function writeBasicBoard(
  folder: string,
  urdfName: string,
  libraryId: string,
  part: PartDefinition
): Promise<string> {
  const { basicBoardDae } = await import('./board-photo')
  const dae = await basicBoardDae(part)
  const sub = urdfName.includes('/') ? `/${urdfName.slice(0, urdfName.lastIndexOf('/'))}` : ''
  const meshes = `${folder.replace(/[/\\]$/, '')}${sub}/meshes`
  await window.api.fs.mkdir(meshes)
  const file = basicBoardFile(libraryId, part.id)
  await window.api.fs.writeFile(`${meshes}/${file}`, dae)
  return `meshes/${file}`
}

/**
 * The mirrored Build-workspace position for a placed part (#716, decided under
 * epic #720). RobotPart.x/y are stored in the wiring canvas's viewBox PIXELS —
 * NOT millimetres — drawn at one fixed px-per-mm (`PX_PER_MM`), so the caller
 * supplies that scale (`canvasPxPerMm`) and the px
 * divide out FIRST; the part's mm half-dimensions then re-centre the box (the
 * stored x/y is the part's top-left) and the result lands in metres on the
 * ground plane. Canvas y grows DOWN the screen while URDF y grows left, so y is
 * negated or the scene comes out mirror-imaged. `null` for a part placed
 * without a position (click-add auto-layout) — the caller falls back to the
 * legacy stagger. Pure.
 */
export function mirroredOrigin(
  placed: Pick<RobotPart, 'x' | 'y'>,
  part: PartDefinition,
  pxPerMm: number
): [number, number, number] | null {
  if (typeof placed.x !== 'number' || typeof placed.y !== 'number' || !(pxPerMm > 0)) return null
  const dims = part.dimensions
  const cxMm = placed.x / pxPerMm + (dims && dims.width > 0 ? dims.width / 2 : 0)
  const cyMm = placed.y / pxPerMm + (dims && dims.height > 0 ? dims.height / 2 : 0)
  const round = (mm: number): number => Math.round(mm) / 1000
  return [round(cxMm), -round(cyMm), 0]
}

/**
 * The `<inertial>` a placed part contributes (#535's `library` mass source, live
 * at last): mass in grams → kilograms, CoM in part-frame millimetres → metres.
 * With no declared CoM, a box body defaults its CoM to the box centre (half the
 * box height up — a uniform box's true centroid) rather than the ground-plane
 * origin; a mesh body keeps the link origin. `null` when the part declares no
 * usable mass — absence, not zero, per the everywhere-else convention. Pure.
 */
export function partInertial(
  part: Pick<PartDefinition, 'mass_g' | 'com_xyz'>,
  boxHeightM?: number
): InertialSpec | null {
  if (typeof part.mass_g !== 'number' || part.mass_g <= 0) return null
  const com: [number, number, number] = part.com_xyz
    ? [part.com_xyz[0] / 1000, part.com_xyz[1] / 1000, part.com_xyz[2] / 1000]
    : [0, 0, boxHeightM ? boxHeightM / 2 : 0]
  return { mass: part.mass_g / 1000, com }
}

/**
 * Run an arbitrary URDF edit on the SAME serialisation chain the placement
 * bridge uses (#717: the sync reconcile removes links, swaps placeholders for
 * meshes and writes library masses — read-modify-writes that would race a
 * concurrent drop if they went around the chain). `edit` gets the current text
 * and returns the new text, or `null` for "leave the file alone". Resolves true
 * when a write happened (the URDF-changed bus is notified); false otherwise.
 */
export async function queueUrdfEdit(
  folder: string,
  urdfName: string,
  edit: (urdf: string) => string | null
): Promise<boolean> {
  if (!folder) return false
  if (!safeUrdfName(urdfName)) {
    refuseWrite(urdfName)
    return false
  }
  let wrote = false
  const run = chain.then(async () => {
    const urdfPath = `${folder.replace(/[/\\]$/, '')}/${urdfName}`
    let urdf: string
    try {
      urdf = await window.api.fs.readFile(urdfPath)
    } catch {
      return // no URDF — nothing to edit
    }
    const edited = edit(urdf)
    if (edited == null) return
    // Never let an edit leave a joint whose child link isn't in the document —
    // that URDF fails to load in ANY consumer (#782 fault 3). Prefer emitting
    // neither over a dangling reference.
    const next = pruneDanglingJoints(edited)
    if (next === urdf) return
    await window.api.fs.writeFile(urdfPath, next)
    wrote = true
    window.api.robot.notifyUrdfChanged()
  })
  chain = run.catch(() => undefined)
  await run
  return wrote
}

/**
 * Write a COMPLETE robot document to `path`, on the same serialisation chain as
 * every other bridge write, and announce it (#782).
 *
 * The path is checked before anything is written: a robot document is a
 * whole-file replacement, so landing it on the wrong file destroys that file.
 * A non-`.urdf` path is refused loudly and nothing is written — there is no
 * fallback path, by design. Resolves true when it wrote.
 */
export async function writeUrdfDocument(path: string, text: string): Promise<boolean> {
  if (!isUrdfPath(path)) {
    refuseWrite(path)
    return false
  }
  let wrote = false
  const run = chain.then(async () => {
    const next = pruneDanglingJoints(text)
    await window.api.fs.writeFile(path, next)
    wrote = true
    window.api.robot.notifyUrdfChanged()
  })
  chain = run.catch(() => undefined)
  await run
  return wrote
}

/** What {@link attachPartBody} did: the link it created, and anything the user
 *  needs to be told about it. */
export interface AttachedPartBody {
  /** The created link name, or `null` when nothing was written. */
  link: string | null
  /** Set when the part declares a mesh that could not be attached (#787) — the
   *  part still got a footprint box, but the caller must SAY so. */
  problem?: string
}

/**
 * Give `part` its Build-workspace body in the project URDF `urdfName`: the
 * bundled mesh when it has one, else the footprint box; at the mirrored board
 * position when the placement carries one; with `<inertial>` when the part
 * declares mass. Creates a blank URDF at that name if the project had none.
 * Only touches the `.urdf` file (+ its `meshes/`) — the CALLER links `urdfName`
 * in `robot.yml` and persists the returned link name as `RobotPart.urdfLink`.
 *
 * Best-effort on the mesh copy: a failed copy still degrades to the footprint
 * box, so the part always has a body. What CHANGED in #787 is that it no longer
 * does so silently — {@link partBodyPlan} separates "this part has no model"
 * from "this part's model is missing", and the second comes back as `problem`
 * for the caller to surface. A generic block with nothing said reads as a
 * rendering bug; it took a filesystem listing to discover the 9V battery's STL
 * had never been copied.
 *
 * Announces the URDF change so an open Build view refreshes (#716 — previously
 * only a remount noticed).
 */
export async function attachPartBody(
  folder: string,
  urdfName: string,
  libraryId: string,
  part: PartDefinition,
  /** Joint origin in metres (the caller's mirrored board position), or null for
   *  the legacy stagger. */
  atOrigin: [number, number, number] | null,
  /** The link this body joins on to (a part it was dropped on). Defaults to the
   *  base; ignored when the robot has no such link. `atOrigin` is in ITS frame. */
  parentLink?: string | null
): Promise<AttachedPartBody> {
  if (!folder) return { link: null }
  if (!safeUrdfName(urdfName)) {
    refuseWrite(urdfName)
    return { link: null }
  }
  let created: string | null = null
  let problem: string | undefined
  const run = chain.then(async () => {
    const dir = folder.replace(/[/\\]$/, '')
    const urdfPath = `${dir}/${urdfName}`
    // Copy the part's bundled STL into <dir>/meshes/ (collision-safe, in main).
    // A THROWN failure is turned into the same shape a reported one has, so both
    // reach `partBodyPlan` with something to say rather than as a bare null.
    // A board Snakie makes from the drawing needs no file, even with one saved.
    const basic = hasBasicBoard(part)
    const res: MeshCopyOutcome | null = part.mesh && !basic
      ? await window.api.robot
          .importPartMesh(urdfPath, libraryId, part.id, part.mesh)
          .catch((err: unknown): MeshCopyOutcome => ({ error: errorMessage(err) }))
      : null
    // Read the project URDF, or start a blank one if the project had none.
    let urdf: string
    try {
      urdf = await window.api.fs.readFile(urdfPath)
    } catch {
      urdf = blankUrdf('my_robot')
    }
    const at = atOrigin ?? undefined
    // Dropped on a part ⇒ joined to it; anywhere else it is only parked.
    const joined = (text: string): boolean =>
      !!parentLink && parseAssembly(text).some((i) => i.link === parentLink)
    const joinTo = (text: string): string | undefined =>
      joined(text) ? (parentLink ?? undefined) : (rootLink(text) ?? undefined)
    const plan = partBodyPlan(part, res)
    // No model of its own, but it is a board: make one from the drawing. If that
    // fails the part still gets its box, and the caller hears why.
    let boardRel: string | null = null
    if (plan.body === 'box' && basic) {
      try {
        boardRel = await writeBasicBoard(folder, urdfName, libraryId, part)
      } catch (err) {
        problem = `Couldn't make a 3-D board for ${part.name || part.id} (${errorMessage(err)}), so it's a plain block for now.`
      }
    }
    let link: string
    if (boardRel) {
      ;({ urdf, link } = addMeshLink(urdf, {
        meshRel: boardRel,
        linkBase: part.name || part.id,
        parent: rootLink(urdf),
        loose: true,
        at,
        rgb: placeholderBoxSpec(part).rgb
      }))
      const inertial = partInertial(part, boardThicknessMm(part) / 1000)
      if (inertial) urdf = setInertial(urdf, link, inertial)
    } else if (plan.body === 'mesh') {
      const scale = meshImportScale(part, res?.maxDim)
      ;({ urdf, link } = addMeshLink(urdf, {
        meshRel: plan.meshRel,
        linkBase: part.name || part.id,
        scale,
        parent: joinTo(urdf),
        loose: !joined(urdf),
        at,
        // The part's stored corrections ride in as the VISUAL's origin: the
        // rotation as `rpy` (#741) so a mesh authored on its side lands standing
        // up, and the position as `xyz` (#788) so one whose origin was a
        // build-plate corner lands where the part says. URDF applies them in
        // that order, which is the order every other consumer uses.
        rotation: part.meshRotation,
        offset: part.meshOffset
      }))
      const inertial = partInertial(part)
      if (inertial) urdf = setInertial(urdf, link, inertial)
    } else {
      problem = problem ?? plan.problem
      const box = placeholderBoxSpec(part)
      ;({ urdf, link } = addBoxLink(urdf, {
        linkBase: part.name || part.id,
        size: box.size,
        rgb: box.rgb,
        parent: joinTo(urdf),
        loose: !joined(urdf),
        at
      }))
      const inertial = partInertial(part, box.size[2])
      if (inertial) urdf = setInertial(urdf, link, inertial)
    }
    // A body is a link AND its joint — never one without the other (#782).
    await window.api.fs.writeFile(urdfPath, pruneDanglingJoints(urdf))
    created = link
    // Tell every window's Build view the URDF changed on disk (#716) — without
    // this, an open Robot View shows the new part only after a remount.
    window.api.robot.notifyUrdfChanged()
  })
  // Keep the chain alive even if this drop throws, so a later drop still runs.
  chain = run.catch(() => undefined)
  await run
  return { link: created, problem }
}

/** Swaps under way, by body, so that two open views of one project
 *  don't both do the work. */
const bodySwaps = new Map<string, Promise<string | undefined>>()

/**
 * Give the body `link` another part's shape IN PLACE: the project moved to a
 * different board. Where the body sits, what it is joined to and what is joined
 * to it all stay. A part with no model to show gets the stand-in box, never the
 * old part's shape.
 *
 * `keepMass`: the user weighed or estimated this body, so its mass is left alone.
 *
 * Resolves with anything the user should be told (a model that couldn't be
 * copied). Throws when the body could not be changed.
 */
export function swapPartBody(
  folder: string,
  urdfName: string,
  libraryId: string,
  part: PartDefinition,
  link: string,
  keepMass: boolean
): Promise<string | undefined> {
  const key = [folder, urdfName, link, libraryId, part.id].join('\n')
  const running = bodySwaps.get(key)
  if (running) return running
  const swap = (async (): Promise<string | undefined> => {
    let problem: string | undefined
    let change: (urdf: string) => string
    let heightM: number | undefined
    if (hasBasicBoard(part)) {
      const rel = await writeBasicBoard(folder, urdfName, libraryId, part)
      change = (urdf) => swapLinkVisualToMesh(urdf, link, rel)
      heightM = boardThicknessMm(part) / 1000
    } else {
      const copy: MeshCopyOutcome | null = part.mesh
        ? await window.api.robot
            .importPartMesh(`${folder.replace(/[/\\]$/, '')}/${urdfName}`, libraryId, part.id, part.mesh)
            .catch((err: unknown): MeshCopyOutcome => ({ error: errorMessage(err) }))
        : null
      const plan = partBodyPlan(part, copy)
      if (plan.body === 'mesh') {
        const scale = meshImportScale(part, copy?.maxDim)
        change = (urdf) =>
          swapLinkVisualToMesh(urdf, link, plan.meshRel, scale, part.meshRotation, part.meshOffset)
      } else {
        problem = plan.problem
        const box = placeholderBoxSpec(part)
        heightM = box.size[2]
        change = (urdf) => swapLinkVisualToBox(urdf, link, box.size, box.rgb)
      }
    }
    let found = false
    await queueUrdfEdit(folder, urdfName, (urdf) => {
      found = linkGeometryKind(urdf, link) !== null
      if (!found) return null
      const next = change(urdf)
      if (keepMass) return next
      const inertial = partInertial(part, heightM)
      return inertial ? setInertial(next, link, inertial) : removeInertial(next, link)
    })
    if (!found) throw new Error(`The 3-D body "${link}" could not be changed in ${urdfName}.`)
    return problem
  })().finally(() => bodySwaps.delete(key))
  bodySwaps.set(key, swap)
  return swap
}
