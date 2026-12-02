/**
 * WELCOME CONTENT (#1391) — the markdown files in `./content`, bundled like the
 * What's new notes, and the small amount of shaping they get before rendering.
 * See `./README.md` for what a content file can contain.
 */

const FILES = import.meta.glob<string>('./content/*.md', {
  query: '?raw',
  import: 'default',
  eager: true
})

/** Content file name (without `.md`) → markdown. */
export function contentFiles(files: Record<string, string> = FILES): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [path, text] of Object.entries(files)) {
    out[path.replace(/^.*\//, '').replace(/\.md$/, '')] = text
  }
  return out
}

/** The markdown for `name`, falling back to `default`. */
export function welcomeMarkdown(name: string | null, files = contentFiles()): string {
  return (name && files[name]) || files.default || ''
}

const MARKER = /^\s*<!--\s*(before-first-win|after-first-win|end)\s*-->\s*$/

/**
 * Keep the part of the content that fits: lines between `before-first-win` and
 * the next marker only until the first win, lines after `after-first-win` only
 * after it. Lines outside a marked part always stay. (pure)
 */
export function selectSections(md: string, won: boolean): string {
  let mode: 'all' | 'before' | 'after' = 'all'
  const out: string[] = []
  for (const line of md.replace(/\r\n/g, '\n').split('\n')) {
    const m = MARKER.exec(line)
    if (m) {
      mode = m[1] === 'before-first-win' ? 'before' : m[1] === 'after-first-win' ? 'after' : 'all'
      continue
    }
    if (mode === 'all' || (mode === 'before' && !won) || (mode === 'after' && won)) out.push(line)
  }
  return out.join('\n')
}

const ROLES_MARKER = /^\s*<!--\s*roles\s*-->\s*$/m

/** Split the content where the role choice goes: [above, below]. With no
 *  marker everything is above. (pure) */
export function splitAtRoles(md: string): [string, string] {
  const m = ROLES_MARKER.exec(md)
  if (!m) return [md, '']
  return [md.slice(0, m.index), md.slice(m.index + m[0].length)]
}

/**
 * The part below the role choice for `role` (#1393): `content/<role>.md` when
 * there is one, otherwise what the default content has below its marker. A
 * role file holds only that part; the start card above is the same for all.
 */
export function roleSection(md: string, role: string | null, files = contentFiles()): string {
  const below = splitAtRoles(md)[1]
  return (role && files[role]) || below
}
