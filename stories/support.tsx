import type { CSSProperties, JSX, ReactNode } from 'react'

/**
 * Small helpers shared by the design-system stories (#1274). Story-only: none
 * of this ships in the app.
 */

// --- Colour maths (same formulas as scripts/design/css-utils.mjs) ---------

export type RGBA = [number, number, number, number]

export function parseColor(v: string): RGBA | null {
  const s = v.trim().toLowerCase()
  let m = s.match(/^#([0-9a-f]{3,8})$/)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join('')
    const n = (i: number): number => parseInt(h.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
  }
  m = s.match(/^rgba?\(([^)]*)\)$/)
  if (m) {
    const p = m[1]
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number)
    return [p[0], p[1], p[2], p[3] ?? 1]
  }
  return null
}

/** Composite a translucent colour over an opaque one. */
export function over(fg: RGBA, bg: RGBA): RGBA {
  const a = fg[3]
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]
}

function luminance([r, g, b]: RGBA): number {
  const f = (c: number): number => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/** WCAG contrast ratio of `fg` on `bg` (fg composited over bg first). */
export function contrast(fg: string, bg: string): number {
  const b = parseColor(bg)
  const f = parseColor(fg)
  if (!b || !f) return NaN
  const fo = over(f, b)
  const la = luminance(fo)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

// --- Token JSON -------------------------------------------------------------

export interface TokenLeaf {
  $type: string
  $value: unknown
  $description?: string
  $extensions?: { 'com.snakie'?: { css?: string } }
}

/** Flatten a Tokens Studio set into [path, token] pairs. */
export function flatten(o: object, prefix = ''): [string, TokenLeaf][] {
  return Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' && '$value' in v
      ? [[prefix + k, v as TokenLeaf] as [string, TokenLeaf]]
      : flatten(v as object, `${prefix}${k}.`)
  )
}

// --- Layout -------------------------------------------------------------------

export function Section({
  title,
  note,
  children
}: {
  title: string
  note?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <section style={{ marginBottom: 28 }}>
      <h3 style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 700, color: 'var(--head)' }}>
        {title}
      </h3>
      {note && (
        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--txt2)', maxWidth: 680 }}>
          {note}
        </p>
      )}
      {children}
    </section>
  )
}

export const row: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 12
}

/**
 * One column per interaction state. storybook-addon-pseudo-states rewrites
 * every `:hover` / `:focus-visible` / `:active` rule in the app's stylesheets
 * to also match a `pseudo-hover` / `pseudo-focus-visible` / `pseudo-active`
 * class, so tagging an element with that class shows the state for real,
 * through the app's own rules. (Its `parameters.pseudo` selectors are applied
 * before React 18 commits the story, so the classes are set here instead.)
 * The addon's toolbar button can still force a state on a whole story.
 */
export function States({ render }: { render: (cls: string) => ReactNode }): JSX.Element {
  const states: [string, string][] = [
    ['Default', ''],
    ['Hover', 'pseudo-hover'],
    ['Focus', 'pseudo-focus pseudo-focus-visible'],
    ['Pressed', 'pseudo-active']
  ]
  return (
    <div
      style={{ display: 'grid', gridTemplateColumns: 'repeat(4, max-content)', gap: '8px 24px' }}
    >
      {states.map(([label]) => (
        <span key={label} style={{ fontSize: 11, color: 'var(--txt3)' }}>
          {label}
        </span>
      ))}
      {states.map(([label, cls]) => (
        <div key={label}>{render(cls)}</div>
      ))}
    </div>
  )
}

/** A label for a pattern that must not be copied. */
export function Legacy({ children }: { children: ReactNode }): JSX.Element {
  return (
    <p
      style={{
        margin: '4px 0 0',
        fontSize: 12,
        color: 'var(--danger-ink)',
        fontWeight: 600
      }}
    >
      Legacy, do not use: {children}
    </p>
  )
}
