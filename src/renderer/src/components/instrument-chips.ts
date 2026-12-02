import type { PinEvent } from '../../../shared/sim-pins'

/**
 * Which instruments get a chip in the console bar: the ones the file uses
 * first (in registry order), then any others that are open. Pure, so the rule
 * is unit tested.
 */
export function chipDefs<T extends { id: string }>(
  defs: readonly T[],
  used: ReadonlySet<string>,
  open: (id: string) => boolean
): T[] {
  return [...defs.filter((d) => used.has(d.id)), ...defs.filter((d) => !used.has(d.id) && open(d.id))]
}

/**
 * What the board's own LED is doing, for the LED chip: on, off, or `null` when
 * the running program has not touched it (or nothing is running).
 */
export function ledChipState(pins: Iterable<PinEvent>): boolean | null {
  for (const e of pins) {
    if (/^(led|wl_gpio0)$/i.test(e.pin)) return e.value > 0
  }
  return null
}
