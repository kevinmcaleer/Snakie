/**
 * A downloaded community part as the app's part shape, for the web build
 * (#1440). The desktop reads the same folder off disk in main's `readPart`;
 * this does the same from bytes in memory.
 */
import type { PartDefinition } from '../../../shared/part'
import { partFromYaml } from '../../../shared/part-yaml'
import { sniffImage } from '../../../shared/part-catalogue-check'
import type { FetchedCommunityPart } from '../../../shared/part-community'

/** A downloaded file as a data URL (the CSP allows `data:` images, not GitHub's). */
function dataUrl(bytes: Uint8Array, name: string): string {
  const kind = /\.svg$/i.test(name) ? 'svg+xml' : (sniffImage(bytes.subarray(0, 16)) ?? 'png')
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:image/${kind};base64,${btoa(bin)}`
}

/** One catalogue part as the app's part shape, the way the desktop reads it off disk. */
export function communityPartDefinition(p: FetchedCommunityPart): PartDefinition | null {
  const text = (name: string | undefined): string | undefined =>
    name && p.files[name] ? new TextDecoder().decode(p.files[name]) : undefined
  let part: PartDefinition
  try {
    part = partFromYaml(text('parts.yml') ?? '')
  } catch {
    return null
  }
  if (!part.id) part.id = p.id
  if (!Array.isArray(part.headers)) part.headers = []
  if (part.image && p.files[part.image]) part.imageData = dataUrl(p.files[part.image], part.image)
  if (part.rear?.image && p.files[part.rear.image]) {
    part.rear = { ...part.rear, imageData: dataUrl(p.files[part.rear.image], part.rear.image) }
  }
  const help = text(part.help)
  if (help !== undefined) part.helpText = help
  const blocks = text('blocks.yml')
  if (blocks?.trim()) part.blocksYaml = blocks
  return part
}
