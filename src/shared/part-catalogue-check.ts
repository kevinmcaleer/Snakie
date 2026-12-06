/**
 * Catalogue part checker (#1443, epic #1436).
 * =============================================================================
 *
 * The rules a part folder must pass to be merged into the community tier of
 * the `snakie-parts` catalogue repo. The catalogue's GitHub Action runs this,
 * and Snakie runs the same function before Publish so a maker hears about a
 * problem before their pull request is opened.
 *
 * Pure and standalone like {@link ./part-completeness}: no fs, no fetch, no
 * YAML parser. The caller reads the folder and hands over each file's path,
 * size and first bytes (text for text files), plus the parsed `parts.yml`.
 * Every file is treated as DATA: nothing here runs, imports or renders
 * contributor content.
 *
 * Problems are written for the maker, in plain words with what to do, because
 * Snakie shows them as they are when a check fails.
 */

import { partCompleteness, type CompletenessInput } from './part-completeness'

/** One file inside the part folder, as the caller read it. */
export interface CatalogueFile {
  /** Path relative to the part folder, `/`-separated: `image.png`, `drivers/x.py`. */
  path: string
  /** Size in bytes. */
  size: number
  /** The first bytes (16 is enough) for type sniffing. Needed for images. */
  head?: Uint8Array
  /** The whole file as text. Needed for `.svg`; used for driver and help files. */
  text?: string
}

export interface CatalogueProblem {
  /** Stable code, for tests and for Snakie to key help on. */
  code:
    | 'folder-name'
    | 'id-mismatch'
    | 'no-parts-yml'
    | 'not-a-part'
    | 'needs-name'
    | 'needs-pins'
    | 'tier-field'
    | 'file-name'
    | 'file-type'
    | 'file-too-big'
    | 'folder-too-big'
    | 'image-mismatch'
    | 'svg-unsafe'
    | 'missing-file'
    | 'driver-host'
    | 'driver-target'
    | 'link-host'
    | 'alias'
    | 'credits-field'
  /** The file it is about, when there is one. */
  file?: string
  /** What is wrong and what to do, in sentence case. */
  message: string
}

export interface CatalogueCheck {
  ok: boolean
  problems: CatalogueProblem[]
}

/** A folder name and part id: lowercase letters, digits and dashes, 2–64 long. */
export const PART_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/

const MB = 1024 * 1024
/** Size limits, in bytes. Published in the catalogue's contributor notes. */
export const CATALOGUE_LIMITS = {
  image: 3 * MB,
  mesh: 8 * MB,
  text: 256 * 1024,
  folder: 20 * MB,
  files: 40
} as const

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'svg'] as const
const MESH_EXT = ['stl', 'glb'] as const
const TEXT_EXT = ['yml', 'yaml', 'md', 'py', 'json', 'txt'] as const
const BINARY_EXT = ['mpy'] as const

/** Hosts a driver URL or library link may point at. Code from anywhere else
 *  would be one click from a child's board with no one having looked at it. */
export const ALLOWED_CODE_HOSTS: readonly string[] = [
  'github.com',
  'raw.githubusercontent.com',
  'gist.githubusercontent.com',
  'gitlab.com',
  'codeberg.org',
  'micropython.org',
  'pypi.org'
]

/** Fields a contributor must not set: the tier comes from where a part sits in
 *  the catalogue, never from the part itself. */
const TIER_FIELDS = ['tier', 'verified', 'trusted', 'official']

/** Board files a driver must never overwrite. */
const PROTECTED_TARGETS = ['main.py', 'boot.py', 'code.py']

const ext = (path: string): string => {
  const base = path.slice(path.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

const hasExt = (list: readonly string[], e: string): boolean => list.includes(e)

/** A safe relative path: no absolute, no `..`, no hidden files, at most one
 *  folder deep, plain characters only. */
function safeRelativePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\')) return false
  const segs = path.split('/')
  if (segs.length > 2) return false
  return segs.every((s) => s !== '' && s !== '.' && s !== '..' && !s.startsWith('.') && /^[A-Za-z0-9._-]+$/.test(s))
}

/** What the first bytes say the image is, or null. */
export function sniffImage(head: Uint8Array | undefined): 'png' | 'jpeg' | 'webp' | null {
  if (!head || head.length < 12) return null
  const b = head
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  const ascii = (i: number, n: number): string => String.fromCharCode(...b.slice(i, i + n))
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp'
  return null
}

/** Why an SVG is unsafe to show, or null when it is plain artwork. SVG is XML
 *  that browsers will run script from, so anything active is refused. */
export function svgProblem(text: string | undefined): string | null {
  if (text === undefined) return 'could not be read'
  const t = text.toLowerCase()
  if (/<script\b/.test(t)) return 'contains a script'
  if (/\son[a-z]+\s*=/.test(t)) return 'contains an event handler (onload, onclick…)'
  if (/javascript:/.test(t)) return 'contains a javascript: link'
  if (/<foreignobject\b/.test(t)) return 'contains embedded HTML (foreignObject)'
  if (/<!entity\b/.test(t)) return 'declares XML entities'
  if (/(?:href|src)\s*=\s*["']\s*(?:https?:)?\/\//.test(t)) return 'loads something from the internet'
  return null
}

/** Is this an https URL on an allowed host (or a subdomain of one)? */
export function allowedCodeUrl(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  const host = u.hostname.toLowerCase()
  return ALLOWED_CODE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
}

const fmtMB = (n: number): string => `${Math.round((n / MB) * 10) / 10} MB`

/**
 * Check one part folder. `folder` is the folder's name inside `parts/`;
 * `part` is the parsed `parts.yml` (or undefined when it would not parse).
 */
export function checkCataloguePart(input: {
  folder: string
  files: CatalogueFile[]
  part: unknown
}): CatalogueCheck {
  const problems: CatalogueProblem[] = []
  const add = (p: CatalogueProblem): void => {
    problems.push(p)
  }
  const { folder } = input
  const files = Array.isArray(input.files) ? input.files : []
  const byPath = new Map(files.map((f) => [f.path, f]))

  if (!PART_ID_PATTERN.test(folder)) {
    add({
      code: 'folder-name',
      message: `The folder name "${folder}" can only use lowercase letters, numbers and dashes.`
    })
  }

  // --- Files -------------------------------------------------------------
  if (!byPath.has('parts.yml')) {
    add({ code: 'no-parts-yml', message: 'The folder needs a parts.yml file describing the part.' })
  }
  if (files.length > CATALOGUE_LIMITS.files) {
    add({
      code: 'folder-too-big',
      message: `The part has ${files.length} files. Up to ${CATALOGUE_LIMITS.files} are allowed.`
    })
  }
  let total = 0
  for (const f of files) {
    total += f.size
    if (!safeRelativePath(f.path)) {
      add({
        code: 'file-name',
        file: f.path,
        message: `Rename "${f.path}": use letters, numbers, dots, dashes and underscores, at most one folder deep.`
      })
      continue
    }
    const e = ext(f.path)
    if (hasExt(IMAGE_EXT, e)) {
      if (f.size > CATALOGUE_LIMITS.image) {
        add({
          code: 'file-too-big',
          file: f.path,
          message: `${f.path} is ${fmtMB(f.size)}. Photos can be up to ${fmtMB(CATALOGUE_LIMITS.image)}; a smaller copy looks the same in Snakie.`
        })
      }
      if (e === 'svg') {
        const why = svgProblem(f.text)
        if (why) add({ code: 'svg-unsafe', file: f.path, message: `${f.path} ${why}. Export it as a plain drawing or a PNG.` })
      } else {
        const kind = sniffImage(f.head)
        const want = e === 'jpg' ? 'jpeg' : e
        if (kind !== want) {
          add({
            code: 'image-mismatch',
            file: f.path,
            message: kind
              ? `${f.path} is really a ${kind.toUpperCase()} file. Rename it to end in .${kind === 'jpeg' ? 'jpg' : kind}.`
              : `${f.path} is not a PNG, JPEG or WebP picture.`
          })
        }
      }
    } else if (hasExt(MESH_EXT, e)) {
      if (f.size > CATALOGUE_LIMITS.mesh) {
        add({
          code: 'file-too-big',
          file: f.path,
          message: `${f.path} is ${fmtMB(f.size)}. 3D models can be up to ${fmtMB(CATALOGUE_LIMITS.mesh)}; try exporting with fewer triangles.`
        })
      }
    } else if (hasExt(TEXT_EXT, e) || hasExt(BINARY_EXT, e)) {
      if (f.size > CATALOGUE_LIMITS.text) {
        add({
          code: 'file-too-big',
          file: f.path,
          message: `${f.path} is ${Math.round(f.size / 1024)} KB. Text and driver files can be up to ${CATALOGUE_LIMITS.text / 1024} KB.`
        })
      }
    } else {
      add({
        code: 'file-type',
        file: f.path,
        message: `${f.path} is not a file type a part can carry (photos, 3D models, YAML, Markdown and MicroPython).`
      })
    }
  }
  if (total > CATALOGUE_LIMITS.folder) {
    add({
      code: 'folder-too-big',
      message: `The part is ${fmtMB(total)} in all. Up to ${fmtMB(CATALOGUE_LIMITS.folder)} is allowed.`
    })
  }

  // --- parts.yml ---------------------------------------------------------
  const part = input.part
  if (byPath.has('parts.yml') && (!part || typeof part !== 'object' || Array.isArray(part))) {
    add({ code: 'not-a-part', file: 'parts.yml', message: 'parts.yml could not be read as a part. Open it in Snakie and save it again.' })
    return { ok: false, problems }
  }
  if (!part || typeof part !== 'object') return { ok: problems.length === 0, problems }
  const p = part as Record<string, unknown>

  if (typeof p.id === 'string' && p.id.trim() !== folder) {
    add({
      code: 'id-mismatch',
      file: 'parts.yml',
      message: `The part's id is "${p.id}" but its folder is "${folder}". They need to match.`
    })
  }
  for (const k of TIER_FIELDS) {
    if (k in p) {
      add({
        code: 'tier-field',
        file: 'parts.yml',
        message: `Remove "${k}" from parts.yml. A part's tier is set by the catalogue, not by the part.`
      })
    }
  }
  // Credit is earned by merging, never claimed (#1452): it lives in the
  // catalogue's credits.yml, which only the merge job writes.
  for (const k of ['credits', 'authors']) {
    if (k in p) {
      add({
        code: 'credits-field',
        file: 'parts.yml',
        message: `Remove "${k}" from parts.yml. Credit is added for you when your change is merged.`
      })
    }
  }
  // Old names this part is known by (#1446): same shape as an id.
  if ('aliases' in p) {
    const list = Array.isArray(p.aliases) ? p.aliases : null
    if (!list) add({ code: 'alias', file: 'parts.yml', message: 'aliases should be a list of other ids, like [pi-zero-2-w].' })
    for (const a of list ?? []) {
      if (!PART_ID_PATTERN.test(String(a))) {
        add({ code: 'alias', file: 'parts.yml', message: `The alias "${String(a)}" can only use lowercase letters, numbers and dashes.` })
      }
    }
  }
  const c = partCompleteness(p as CompletenessInput)
  if (c.required.includes('name')) add({ code: 'needs-name', file: 'parts.yml', message: 'Give the part a name.' })
  if (c.required.includes('pins')) add({ code: 'needs-pins', file: 'parts.yml', message: 'Add at least one pin.' })

  // Files parts.yml points at must be in the folder.
  const refs: string[] = []
  const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
  for (const v of [p.image, p.help, p.mesh, (p.rear as Record<string, unknown> | undefined)?.image]) {
    const s = str(v)
    if (s) refs.push(s)
  }
  for (const r of refs) {
    if (!byPath.has(r)) {
      add({ code: 'missing-file', file: r, message: `parts.yml mentions ${r}, but it is not in the folder.` })
    }
  }

  // Drivers: where the code comes from, and where it lands on the board.
  const drivers = Array.isArray(p.drivers) ? p.drivers : []
  for (const d of drivers) {
    if (!d || typeof d !== 'object') continue
    const src = str((d as Record<string, unknown>).source) ?? ''
    const target = str((d as Record<string, unknown>).target) ?? ''
    if (/^[a-z]+:\/\//i.test(src)) {
      if (!allowedCodeUrl(src)) {
        add({
          code: 'driver-host',
          file: 'parts.yml',
          message: `The driver ${src} is not on an allowed site. Use an https link on ${ALLOWED_CODE_HOSTS.slice(0, 3).join(', ')} or another listed host, or put the .py file in the part folder.`
        })
      }
    } else if (/\.(py|mpy)$/i.test(src) && !/^(module|github|gitlab|pypi):/i.test(src)) {
      if (!byPath.has(src)) {
        add({ code: 'missing-file', file: src, message: `The driver ${src} is not in the part folder.` })
      }
    }
    if (target) {
      const norm = target.replace(/\\/g, '/')
      const base = norm.slice(norm.lastIndexOf('/') + 1).toLowerCase()
      const atRoot = !norm.replace(/^\//, '').includes('/')
      if (norm.split('/').includes('..') || (atRoot && PROTECTED_TARGETS.includes(base))) {
        add({
          code: 'driver-target',
          file: 'parts.yml',
          message: `A driver can't be copied to "${target}": it would overwrite someone's own program. Use a folder such as lib/.`
        })
      }
    }
  }

  const lib = p.library && typeof p.library === 'object' ? (p.library as Record<string, unknown>) : null
  const libUrl = lib ? str(lib.url) : null
  if (libUrl && !allowedCodeUrl(libUrl)) {
    add({
      code: 'link-host',
      file: 'parts.yml',
      message: `The library link ${libUrl} needs to be an https link on an allowed code host such as GitHub.`
    })
  }
  const docs = lib ? str(lib.docs) : null
  if (docs && !/^https:\/\//i.test(docs)) {
    add({ code: 'link-host', file: 'parts.yml', message: `The docs link ${docs} needs to start with https://.` })
  }

  return { ok: problems.length === 0, problems }
}

/**
 * Decide whether a pull request's changed paths are a single part and nothing
 * else: every path under `parts/<one-id>/`. Only such a pull request may be
 * merged automatically; anything touching the catalogue's own files (verified
 * list, workflows, other parts) waits for a person.
 */
export function singlePartChange(paths: string[]): { ok: boolean; folder: string | null; outside: string[] } {
  const folders = new Set<string>()
  const outside: string[] = []
  for (const raw of paths) {
    const m = /^parts\/([^/]+)\/(.+)$/.exec(String(raw))
    if (m && safeRelativePath(m[2])) folders.add(m[1])
    else outside.push(String(raw))
  }
  const [folder] = [...folders]
  return {
    ok: outside.length === 0 && folders.size === 1,
    folder: folders.size === 1 ? folder : null,
    outside
  }
}
