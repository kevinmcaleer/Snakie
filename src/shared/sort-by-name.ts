/**
 * Alphabetical order for lists people pick from (boards, profiles…): case-
 * insensitive and natural, so "Pico 2" comes before "Pico 10" and "pico" sits
 * with "Pico". Ties keep their original order (Array.prototype.sort is stable).
 */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Compare two display names alphabetically (case-insensitive, natural numbers). */
export function compareNames(a: string, b: string): number {
  return collator.compare(a.trim(), b.trim())
}

/** A sorted copy of `items`, ordered by the name `nameOf` reads from each one. */
export function sortByName<T>(items: readonly T[], nameOf: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => compareNames(nameOf(a) ?? '', nameOf(b) ?? ''))
}
