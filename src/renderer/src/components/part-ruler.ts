/**
 * Tick marks for the part editor's millimetre rulers.
 *
 * The step adapts to the zoom so numbered ticks never crowd: it is the smallest
 * of 1, 2, 5, 10, 20, 50… mm whose spacing on screen is at least `minGapPx`.
 * Minor ticks split a step into five (or two for the 2s).
 */
export interface RulerTick {
  /** Distance from the board's edge, in millimetres. */
  mm: number
  /** A numbered tick. */
  major: boolean
}

const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500]

export function rulerStep(pxPerMm: number, minGapPx = 34): number {
  if (!(pxPerMm > 0)) return STEPS[STEPS.length - 1]
  return STEPS.find((s) => s * pxPerMm >= minGapPx) ?? STEPS[STEPS.length - 1]
}

export function rulerTicks(lengthMm: number, pxPerMm: number, minGapPx = 34): RulerTick[] {
  if (!(lengthMm > 0) || !(pxPerMm > 0)) return []
  const step = rulerStep(pxPerMm, minGapPx)
  const parts = step === 2 || step === 20 || step === 200 ? 2 : 5
  const minor = step / parts
  const out: RulerTick[] = []
  const count = Math.floor(lengthMm / minor + 1e-6)
  for (let i = 0; i <= count; i++) {
    const mm = Math.round(i * minor * 1000) / 1000
    out.push({ mm, major: Math.abs(mm / step - Math.round(mm / step)) < 1e-6 })
  }
  return out
}

/** "25.4 mm": the board's full size, shown at the end of a ruler. */
export function rulerLength(mm: number): string {
  return `${Math.round(mm * 10) / 10} mm`
}
