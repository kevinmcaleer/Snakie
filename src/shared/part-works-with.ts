/**
 * "Works with" badges for the part page (#1449, epic #1445).
 * =============================================================================
 *
 * A sensor or driver says which kinds of board it is safe to connect straight
 * to. The guess comes from the part's free-text voltage: a part that runs at
 * 3.3 V works with the 3.3 V boards Snakie programs (Pico, ESP32, XIAO). A
 * part's author can override the guess with `worksWith:` in parts.yml.
 *
 * Only parts that connect to a board get badges: not boards themselves, power,
 * wires or connectors. An unclear voltage gives no badges rather than a wrong one.
 */

export interface WorksWithBoard {
  id: string
  label: string
}

export const WORKS_WITH_BOARDS: readonly WorksWithBoard[] = [
  { id: 'pico', label: 'Pico' },
  { id: 'esp32', label: 'ESP32' },
  { id: 'xiao', label: 'XIAO' }
]

const CONNECTS = new Set(['sensor', 'input', 'output', 'motor driver', 'breakout', 'display'])

/** The supply range a voltage text gives, in volts, or null when unclear. */
export function voltageRange(text: string | undefined): [number, number] | null {
  if (!text) return null
  // The first figure or range only: "5V logic, 5-12V motors" means 5 V logic.
  const m = /(\d+(?:\.\d+)?)\s*(?:V\s*)?(?:[-–]|to)\s*(\d+(?:\.\d+)?)\s*V|(\d+(?:\.\d+)?)\s*V/i.exec(text)
  if (!m) return null
  if (m[3]) {
    const v = Number(m[3])
    return [v, v]
  }
  const lo = Number(m[1])
  const hi = Number(m[2])
  return lo <= hi ? [lo, hi] : [hi, lo]
}

/** Ids of the boards a part works with (empty when it isn't that kind of part). */
export function worksWith(part: {
  family?: string
  voltage?: string
  mcu?: string
  worksWith?: string[]
}): string[] {
  const known = new Set(WORKS_WITH_BOARDS.map((b) => b.id))
  if (part.worksWith?.length) return part.worksWith.map((s) => s.toLowerCase()).filter((s) => known.has(s))
  if (part.mcu || !CONNECTS.has(String(part.family ?? '').toLowerCase())) return []
  const r = voltageRange(part.voltage)
  if (!r) return []
  // 3.3 V inside the range, allowing the usual 3.0 V and 3.6 V ends.
  return r[0] <= 3.3 && r[1] >= 3.0 ? WORKS_WITH_BOARDS.map((b) => b.id) : []
}

export function worksWithLabel(id: string): string {
  return WORKS_WITH_BOARDS.find((b) => b.id === id)?.label ?? id
}
