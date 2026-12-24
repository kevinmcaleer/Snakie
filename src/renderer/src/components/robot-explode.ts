/**
 * Exploded-view helpers (#499) — pure math, unit-tested.
 * =============================================================================
 * The Robot View's exploded view takes the robot apart the way it goes together:
 * each part backs straight off the part it is joined to, along the joint's
 * normal, carrying everything joined to it. These helpers work out each part's
 * direction and distance, the animation easing, and the optional orbiting camera
 * path; the three.js wiring lives in RobotView.
 */

export interface Vec3 {
  x: number
  y: number
  z: number
}

/** Smooth in-out cubic easing on [0,1]. */
export function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2
}

/**
 * The explosion progress for an out-and-back animation: rises 0→1 over the
 * first half (eased), holds briefly, and returns 1→0 over the last half — so
 * a recorded clip ends exactly where it started.
 */
export function explodeProgress(t: number, hold = 0.14): number {
  const c = Math.max(0, Math.min(1, t))
  const leg = (1 - hold) / 2
  if (c < leg) return easeInOutCubic(c / leg)
  if (c > 1 - leg) return easeInOutCubic((1 - c) / leg)
  return 1
}

/**
 * Camera position for the optional orbit: a full 2π turn around the vertical
 * axis through `target`, preserving the start's radius and height — t=0 and
 * t=1 are exactly the starting position.
 */
export function orbitPosition(t: number, start: Vec3, target: Vec3): Vec3 {
  const rx = start.x - target.x
  const rz = start.z - target.z
  const a = 2 * Math.PI * t
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  return {
    x: target.x + rx * cos - rz * sin,
    y: start.y,
    z: target.z + rx * sin + rz * cos
  }
}

/** The best supported recording mime — mp4 where the runtime can mux it. */
export function pickVideoMime(
  isSupported: (m: string) => boolean
): { mime: string; ext: string } | null {
  const candidates: [string, string][] = [
    ['video/mp4;codecs=avc1.42E01E', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=h264', 'webm'],
    ['video/webm;codecs=vp9', 'webm'],
    ['video/webm', 'webm']
  ]
  for (const [mime, ext] of candidates) {
    try {
      if (isSupported(mime)) return { mime, ext }
    } catch {
      /* isTypeSupported can throw on odd strings — try the next */
    }
  }
  return null
}

/** A part's own shape (not the parts hung from it) as a world-aligned box. */
export interface Box {
  centre: Vec3
  half: Vec3
}

const AXES = ['x', 'y', 'z'] as const
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z
const minus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const times = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k })
const plus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const unit = (v: Vec3): Vec3 | null => {
  const len = Math.hypot(v.x, v.y, v.z)
  return len > 1e-9 ? times(v, 1 / len) : null
}

/** The stretch of a slide along `dir` over which `a` overlaps `b`, or null when it
 *  never does. Overlaps shallower than `slack` don't count. */
function overlapSpan(a: Box, b: Box, dir: Vec3, slack = 0): [number, number] | null {
  let enter = -Infinity
  let leave = Infinity
  for (const k of AXES) {
    const reach = a.half[k] + b.half[k] - slack
    const gap = a.centre[k] - b.centre[k]
    if (Math.abs(dir[k]) < 1e-9) {
      if (Math.abs(gap) >= reach) return null // never level with each other on this axis
      continue
    }
    const t1 = (-reach - gap) / dir[k]
    const t2 = (reach - gap) / dir[k]
    enter = Math.max(enter, Math.min(t1, t2))
    leave = Math.min(leave, Math.max(t1, t2))
  }
  return enter < leave ? [enter, leave] : null
}

/**
 * How far `a` must slide along `dir`, starting from `from`, to be clear of `b`;
 * `from` itself when it is clear there. Boxes that overlap by less than `slack`
 * count as clear, so parts that merely touch side by side can travel together.
 */
export function clearDistance(a: Box, b: Box, dir: Vec3, from = 0, slack = 0): number {
  const span = overlapSpan(a, b, dir, slack)
  return span && from > span[0] && from < span[1] ? span[1] : from
}

/** How far `a` slides along `dir` before `b` is behind it for good. */
const wayPast = (a: Box, b: Box, dir: Vec3): number => Math.max(0, overlapSpan(a, b, dir)?.[1] ?? 0)

export interface DirectionInput {
  /** The part, and the part it is joined to. */
  box: Box
  parent: Box
  /** Middle of the whole robot: settles which way a part centred on its joint goes. */
  centre: Vec3
  /** The way the parent's picked face looks (world), for a joint made with Join. */
  normal?: Vec3 | null
  /** Where the joint is (world). Needed to notice a part that was flipped over. */
  point?: Vec3 | null
  /** What the joint turns about or slides along (world), when it moves. */
  axis?: Vec3 | null
}

/**
 * Which way a part comes off the part it is joined to. Best first: the joint's
 * recorded normal; else the line a hinge, wheel or slider moves about; else (a
 * fixed joint in an imported robot, or a part not joined yet) straight out of
 * the side of the parent the part sits on.
 */
export function explodeDirection(d: DirectionInput): Vec3 {
  const { box, parent, centre } = d
  const n = d.normal && unit(d.normal)
  if (n) {
    // The normal already looks out of the parent, so it is right even for a servo
    // sunk into a pocket. The exception is a part flipped over to BEHIND the face:
    // it leaves by the back, unless that is no shorter a way out.
    const back = times(n, -1)
    const behind = !!d.point && dot(minus(box.centre, d.point), n) < 0
    if (behind && wayPast(box, parent, back) < wayPast(box, parent, n) * 0.5) return back
    return n
  }
  const away = minus(box.centre, parent.centre)
  const outward = minus(box.centre, centre)
  const size = Math.max(...AXES.map((k) => parent.half[k] + box.half[k]))
  /** A line has no way round of its own: take the end that leads off the parent. */
  const pointed = (line: Vec3): Vec3 => {
    const side = Math.abs(dot(line, away)) > size * 0.02 ? dot(line, away) : dot(line, outward)
    return side < 0 ? times(line, -1) : line
  }
  const a = d.axis && unit(d.axis)
  if (a) return pointed(a)
  let best: (typeof AXES)[number] = 'y'
  let most = -Infinity
  for (const k of ['y', 'x', 'z'] as const) {
    const apart = Math.abs(away[k]) - box.half[k] - parent.half[k]
    if (apart > most + 1e-9) {
      most = apart
      best = k
    }
  }
  return pointed({ x: 0, y: 0, z: 0, [best]: 1 })
}

export interface ExplodePart {
  name: string
  /** The part it is joined to; null for the one that stays put. */
  parent: string | null
  box: Box
  /** Unit direction it leaves its parent in. */
  dir: Vec3
}

/**
 * How far each part moves RELATIVE TO ITS PARENT when the robot is fully apart.
 * Parts carry what is joined to them, so these add up along a chain and every
 * joint opens along its own normal.
 *
 * Worked from the tips inwards: a part and everything on it are spread out first,
 * then slid off the parent as one group until nothing in it overlaps the parent or
 * a group already placed there, plus `gap`. Two parts leaving the same way are
 * placed nearest first, so they end up in a line and never pass through each other.
 */
export function explodeLayout(parts: ExplodePart[], gap: number): Map<string, Vec3> {
  const out = new Map<string, Vec3>()
  const byName = new Map(parts.map((p) => [p.name, p]))
  const kids = new Map<string, ExplodePart[]>()
  for (const p of parts) {
    if (p.parent === null || !byName.has(p.parent)) continue
    kids.set(p.parent, [...(kids.get(p.parent) ?? []), p])
  }
  const slack = gap * 0.1
  /** The boxes of `p` and all it carries, spread out around `p` where it stands. */
  const spread = (p: ExplodePart): Box[] => {
    const placed = [p.box]
    const along = (k: ExplodePart): number => dot(minus(k.box.centre, p.box.centre), k.dir)
    for (const k of [...(kids.get(p.name) ?? [])].sort((a, b) => along(a) - along(b))) {
      const group = spread(k)
      let t = gap
      // `t` only grows, and a box once passed stays passed, so this settles.
      for (let moved = true; moved; ) {
        moved = false
        for (const a of group) {
          for (const b of placed) {
            if (clearDistance(a, b, k.dir, t, slack) > t) {
              t = clearDistance(a, b, k.dir, t) + gap
              moved = true
            }
          }
        }
      }
      const by = times(k.dir, t)
      out.set(k.name, by)
      placed.push(...group.map((g) => ({ centre: plus(g.centre, by), half: g.half })))
    }
    return placed
  }
  for (const p of parts) {
    if (p.parent !== null && byName.has(p.parent)) continue
    out.set(p.name, { x: 0, y: 0, z: 0 })
    spread(p)
  }
  return out
}

/** How far the furthest corner of any part is from `from`, with the parts moved
 *  `f` of the way to their exploded places: what the camera has to take in. */
export function explodedReach(parts: { box: Box; offset: Vec3 }[], f: number, from: Vec3): number {
  let far = 0
  for (const { box, offset } of parts) {
    const c = minus(plus(box.centre, times(offset, f)), from)
    far = Math.max(far, Math.hypot(...AXES.map((k) => Math.abs(c[k]) + box.half[k])))
  }
  return far
}

/** Candidate recording mimes, best first. Bare `video/mp4` is deliberately
 *  absent: engines can accept it while lacking a working encoder (Electron has
 *  no H.264), yielding empty/invalid files — codecs must be explicit. */
export const RECORD_MIME_CANDIDATES: readonly string[] = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1.4D401E',
  'video/webm;codecs=h264',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm'
]

/** File extension for a (negotiated) recorder mime. */
export const extForMime = (mime: string): string => (mime.includes('mp4') ? 'mp4' : 'webm')

/** Container sanity check: mp4 must carry `ftyp` at offset 4; webm/mkv the
 *  EBML magic. Empty/near-empty output (a codec that silently failed) → false. */
export function videoBytesLookValid(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 2048) return false
  if (mime.includes('mp4')) {
    return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70 // 'ftyp'
  }
  return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3 // EBML
}

/**
 * Prove a mime actually RECORDS on this engine: a short silent capture of the
 * canvas (frames forced via requestFrame so a static scene still yields data),
 * validated by {@link videoBytesLookValid}. `isTypeSupported` alone lies —
 * it can accept a container whose encoder is missing.
 */
export async function probeRecorderMime(
  canvas: HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream },
  candidates: readonly string[] = RECORD_MIME_CANDIDATES,
  probeMs = 350
): Promise<string | null> {
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) return null
  for (const mime of candidates) {
    try {
      if (!MediaRecorder.isTypeSupported(mime)) continue
      const stream = canvas.captureStream(30)
      const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void }
      const rec = new MediaRecorder(stream, { mimeType: mime })
      const chunks: Blob[] = []
      rec.ondataavailable = (e): void => {
        if (e.data.size) chunks.push(e.data)
      }
      const done = new Promise<void>((res) => {
        rec.onstop = (): void => res()
        rec.onerror = (): void => res()
      })
      rec.start()
      const kick = window.setInterval(() => track.requestFrame?.(), 40)
      await new Promise((res) => window.setTimeout(res, probeMs))
      window.clearInterval(kick)
      rec.stop()
      await done
      stream.getTracks().forEach((t) => t.stop())
      const blob = new Blob(chunks, { type: mime })
      if (blob.size > 0) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        if (videoBytesLookValid(bytes, mime)) return mime
      }
    } catch {
      /* constructor/encoder rejected this combo — try the next */
    }
  }
  return null
}
