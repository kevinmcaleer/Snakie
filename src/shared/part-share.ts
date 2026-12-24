/**
 * A PART AS THE FILES THE CATALOGUE WANTS (#1442).
 * =============================================================================
 *
 * Sharing a part with the community sends its folder to the parts catalogue:
 * `parts.yml`, its photos and its how-to notes. In the editor those ride in
 * memory (photos as data URLs, notes as text); this turns them back into
 * files, the same names the desktop writes on save, and runs the catalogue's
 * own check so a problem is explained before anything is sent.
 *
 * Pure and DOM-free, so the web and the desktop share one implementation.
 */
import type { PartDefinition } from './part'
import { partToYaml } from './part-yaml'
import { checkCataloguePart, type CatalogueFile, type CatalogueProblem } from './part-catalogue-check'

export interface ShareFile {
  /** Path inside the part's folder: `parts.yml`, `image.png`, `drivers/x.py`. */
  path: string
  bytes: Uint8Array
}

export interface PartShareBundle {
  /** The part's id, which is also its folder name in the catalogue. */
  id: string
  files: ShareFile[]
  /** What the catalogue would refuse, as sentences. Empty when it is ready. */
  problems: CatalogueProblem[]
  /** Things left out on purpose, as sentences to show (a 3-D model, for now). */
  leftOut: string[]
}

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg'
}

/** A data URL as bytes and a file extension, or null when it isn't one. */
export function dataUrlFile(dataUrl: string | undefined): { ext: string; bytes: Uint8Array } | null {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl ?? '')
  if (!m) return null
  const ext = EXT_BY_MIME[m[1].toLowerCase()] ?? (m[1].includes('svg') ? 'svg' : 'png')
  if (!m[2]) return { ext, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) }
  const bin = atob(m[3])
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return { ext, bytes }
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s)

/** A catalogue id from a part's id or name: lowercase letters, digits, dashes. */
export function catalogueId(part: Pick<PartDefinition, 'id' | 'name'>): string {
  const clean = (s: string): string =>
    String(s ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64)
  return clean(part.id) || clean(part.name)
}

/**
 * The files to send for `part`. `extra` are files the caller read from beside
 * the part (a driver `.py`), by their path in the folder.
 */
export function partShareBundle(part: PartDefinition, extra: ShareFile[] = []): PartShareBundle {
  const id = catalogueId(part)
  const out: PartDefinition = { ...part, id }
  delete out.imageData
  delete out.helpText
  delete out.sourceHash
  delete (out as { blocksYaml?: string }).blocksYaml
  const files: ShareFile[] = []
  const leftOut: string[] = []

  const front = dataUrlFile(part.imageData)
  if (front) {
    out.image = `image.${front.ext}`
    files.push({ path: out.image, bytes: front.bytes })
  } else {
    delete out.image
  }

  if (part.rear) {
    const rear = { ...part.rear }
    const back = dataUrlFile(rear.imageData)
    delete rear.imageData
    if (back) {
      rear.image = `rear.${back.ext}`
      files.push({ path: rear.image, bytes: back.bytes })
    } else {
      delete rear.image
    }
    out.rear = Object.keys(rear).length ? rear : undefined
  }

  if (typeof part.helpText === 'string' && part.helpText.trim()) {
    out.help = 'help.md'
    files.push({ path: 'help.md', bytes: text(part.helpText.endsWith('\n') ? part.helpText : `${part.helpText}\n`) })
  } else {
    delete out.help
  }

  const blocks = (part as { blocksYaml?: string }).blocksYaml
  if (typeof blocks === 'string' && blocks.trim()) files.push({ path: 'blocks.yml', bytes: text(blocks) })

  // The 3-D model lives on disk, not in the editor, so it is added afterwards
  // from the part's page ("Help finish this part" takes a model).
  if (typeof out.mesh === 'string' && out.mesh.trim()) {
    if (!extra.some((f) => f.path === out.mesh)) {
      leftOut.push('The 3D model is not sent with it. Add it from the part’s page once it is in the catalogue.')
      delete out.mesh
    }
  }

  for (const f of extra) if (!files.some((x) => x.path === f.path)) files.push(f)
  files.unshift({ path: 'parts.yml', bytes: text(partToYaml(out)) })

  const forCheck: CatalogueFile[] = files.map((f) => ({
    path: f.path,
    size: f.bytes.length,
    head: f.bytes.subarray(0, 16),
    ...(/\.(svg|md|py|yml|yaml|json|txt)$/i.test(f.path) ? { text: new TextDecoder().decode(f.bytes) } : {})
  }))
  const check = checkCataloguePart({ folder: id, files: forCheck, part: out })
  return { id, files, problems: check.problems, leftOut }
}

/** The local driver files a part's `parts.yml` names (to read and send along). */
export function localDriverFiles(part: PartDefinition): string[] {
  const drivers = (part as { drivers?: unknown }).drivers
  if (!Array.isArray(drivers)) return []
  const out: string[] = []
  for (const d of drivers) {
    const src = typeof (d as { source?: unknown })?.source === 'string' ? String((d as { source: string }).source).trim() : ''
    if (!src || /^[a-z]+:/i.test(src)) continue
    if (/\.(py|mpy)$/i.test(src) && !out.includes(src)) out.push(src)
  }
  return out
}
