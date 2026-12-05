/**
 * Contributor credit, authors and aliases for the catalogue (#1452, #1446, epic #1445).
 * =============================================================================
 *
 * `credits.yml` at the root of snakie-parts records who added what to each part.
 * Only the catalogue's merge job writes it (a contribution that touches it is
 * never merged automatically), so a credit can't be claimed, only earned:
 *
 *     hc-sr04:
 *       - name: Kev            # shown on the part page
 *         login: kevinmcaleer  # GitHub account, used for the author rule
 *         made: true           # made the part: an AUTHOR of it
 *         what: [the part]
 *         date: 2026-12-02
 *
 * The part's AUTHORS (whoever made it) and the MAINTAINERS can agree to a change
 * that touches pins or drivers (#1451, see part-change.ts). To change or remove
 * a credit name, a contributor reports the part and the maintainer edits the file.
 *
 * Pure: bundled into snakie-parts' tools by `npm run parts:checker` and used by
 * Snakie's part page.
 */

import type { CreditWhat } from './part-change'

/** Who can agree to any change to any part. */
export const CATALOGUE_MAINTAINERS: readonly string[] = ['kevinmcaleer']

export interface PartCredit {
  name: string
  login?: string
  made?: boolean
  what: string[]
  date?: string
  pr?: number
}

export type CreditsFile = Record<string, PartCredit[]>

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** Read a parsed `credits.yml`, dropping anything malformed. */
export function readCredits(parsed: unknown): CreditsFile {
  const out: CreditsFile = {}
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out
  for (const [id, list] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const credits: PartCredit[] = []
    for (const c of list) {
      if (!c || typeof c !== 'object') continue
      const r = c as Record<string, unknown>
      const name = str(r.name) ?? str(r.login)
      if (!name) continue
      const credit: PartCredit = {
        name,
        what: Array.isArray(r.what) ? r.what.map((w) => String(w).trim()).filter(Boolean) : []
      }
      const login = str(r.login)
      if (login) credit.login = login
      if (r.made === true) credit.made = true
      const date = str(r.date) ?? (r.date instanceof Date ? r.date.toISOString().slice(0, 10) : undefined)
      if (date) credit.date = date
      if (typeof r.pr === 'number') credit.pr = r.pr
      credits.push(credit)
    }
    if (credits.length) out[id] = credits
  }
  return out
}

/** GitHub logins that made the part. */
export function authorsOf(credits: PartCredit[] | undefined): string[] {
  return [...new Set((credits ?? []).filter((c) => c.made && c.login).map((c) => c.login!.toLowerCase()))]
}

/** May this GitHub user agree to a held change to the part? */
export function canApproveChange(login: string, credits: PartCredit[] | undefined): boolean {
  const l = login.toLowerCase()
  return CATALOGUE_MAINTAINERS.includes(l) || authorsOf(credits).includes(l)
}

/**
 * Add a merged contribution's credit. One entry per person: a second
 * contribution adds to what they did rather than repeating their name.
 */
export function addCredit(
  file: CreditsFile,
  id: string,
  who: { name: string; login: string },
  what: CreditWhat[],
  opts: { made?: boolean; date: string; pr?: number }
): CreditsFile {
  const list = [...(file[id] ?? [])]
  const i = list.findIndex((c) => c.login?.toLowerCase() === who.login.toLowerCase())
  const words = what.filter((w) => w !== 'the part' || opts.made)
  if (i >= 0) {
    const c = list[i]
    list[i] = {
      ...c,
      made: c.made || opts.made || undefined,
      what: [...new Set([...c.what, ...words])],
      date: opts.date
    }
    if (!list[i].made) delete list[i].made
  } else {
    const c: PartCredit = { name: who.name, login: who.login, what: words, date: opts.date }
    if (opts.made) c.made = true
    if (opts.pr) c.pr = opts.pr
    list.push(c)
  }
  return { ...file, [id]: list }
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** "Made by Kev · 3D model by Priya · Photo by Sam", with the rest counted. */
export function creditLine(credits: PartCredit[] | undefined, max = 3): { text: string; more: number } {
  const parts: string[] = []
  for (const c of credits ?? []) {
    const what = c.made ? 'made' : c.what.filter((w) => w !== 'the part').slice(0, 2).join(' and ')
    if (!what) continue
    parts.push(c.made ? `Made by ${c.name}` : `${cap(what)} by ${c.name}`)
  }
  return { text: parts.slice(0, max).join(' · '), more: Math.max(0, parts.length - max) }
}

/**
 * Ids and aliases that clash across the catalogue: an alias that is another
 * part's id, or one alias claimed by two parts. Returns one sentence per clash.
 */
export function aliasClashes(parts: Array<{ id: string; aliases?: unknown }>): string[] {
  const ids = new Set(parts.map((p) => p.id))
  const owner = new Map<string, string>()
  const out: string[] = []
  for (const p of parts) {
    const aliases = Array.isArray(p.aliases) ? p.aliases.map((a) => String(a).trim()).filter(Boolean) : []
    for (const a of aliases) {
      if (a === p.id) continue
      if (ids.has(a)) out.push(`${p.id}: the alias ${a} is already another part's id.`)
      else if (owner.has(a) && owner.get(a) !== p.id) out.push(`${p.id}: the alias ${a} is already used by ${owner.get(a)}.`)
      else owner.set(a, p.id)
    }
  }
  return out
}

/** The catalogue id an old name points at (itself when it is an id). */
export function resolvePartAlias(
  id: string,
  parts: Array<{ id: string; aliases?: string[] }>
): string | null {
  if (parts.some((p) => p.id === id)) return id
  return parts.find((p) => p.aliases?.includes(id))?.id ?? null
}
