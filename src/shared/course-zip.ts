/**
 * COURSE ZIPS (#1428, epic #1421): a course folder in one file, for SharePoint,
 * a shared drive, or a GitHub repository.
 * =============================================================================
 *
 * The zip is the course folder and nothing else, so it round-trips through
 * {@link courseFromFiles} with no loss. fflate is already a dependency.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { courseFromFiles, courseToFiles, NotACourseError, slugify, type CourseDoc, type CourseFiles } from './course-doc'

/** Zip a course folder, wrapped in a folder named after the course. */
export function zipCourse(doc: CourseDoc, opts: { pupil?: boolean } = {}): Uint8Array {
  const files = courseToFiles(doc, opts)
  const root = slugify(doc.title) || 'course'
  const entries: Record<string, Uint8Array> = {}
  for (const [path, text] of Object.entries(files)) entries[`${root}/${path}`] = strToU8(text)
  return zipSync(entries, { level: 6 })
}

/** A zip's text files. Throws {@link NotACourseError} when it isn't a zip. */
export function unzipToFiles(bytes: Uint8Array): CourseFiles {
  let raw: Record<string, Uint8Array>
  try {
    raw = unzipSync(bytes)
  } catch {
    throw new NotACourseError("That file isn't a zip Snakie can open.")
  }
  const files: CourseFiles = {}
  for (const [path, data] of Object.entries(raw)) {
    if (path.endsWith('/') || path.startsWith('__MACOSX/')) continue
    if (!/\.(ya?ml|md|py|txt)$/i.test(path)) continue
    files[path] = strFromU8(data)
  }
  return files
}

/** Open a course zip. Throws {@link NotACourseError} with a plain reason. */
export function courseFromZip(bytes: Uint8Array): CourseDoc {
  return courseFromFiles(unzipToFiles(bytes))
}

export const courseZipName = (doc: CourseDoc, pupil: boolean): string =>
  `${slugify(doc.title) || 'course'}${pupil ? '' : '-teacher-copy'}.zip`
