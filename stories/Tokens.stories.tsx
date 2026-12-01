import type { CSSProperties, JSX } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import light from '../docs/design/tokens/color-light.json'
import dark from '../docs/design/tokens/color-dark.json'
import core from '../docs/design/tokens/core.json'
import { Section, contrast, flatten, type TokenLeaf } from './support'

/**
 * Token swatches, read from the generated Tokens Studio export in
 * docs/design/tokens/ (`npm run design:tokens`), so they always show what the
 * CSS cascade resolves to. Both skins are shown side by side whatever the
 * toolbar's theme is: these are light/dark pairs.
 */
const meta: Meta = {
  title: 'Tokens',
  parameters: { layout: 'fullscreen' }
}
export default meta
type Story = StoryObj

const LIGHT = new Map(flatten(light.color))
const DARK = new Map(flatten(dark.color))
const val = (m: Map<string, TokenLeaf>, path: string): string => String(m.get(path)?.$value ?? '')

const cell: CSSProperties = {
  padding: '6px 10px',
  borderBottom: '1px solid var(--shellbd)',
  fontSize: 12,
  verticalAlign: 'middle'
}
const mono: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 11 }

/** A swatch painted on its own skin's panel, so translucent tokens read right. */
function Swatch({ color, ground }: { color: string; ground: string }): JSX.Element {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span
        style={{
          display: 'inline-block',
          width: 44,
          height: 28,
          borderRadius: 6,
          background: ground,
          boxShadow: '0 0 0 1px var(--border-control)'
        }}
      >
        <span
          style={{
            display: 'block',
            width: '100%',
            height: '100%',
            borderRadius: 6,
            background: color
          }}
        />
      </span>
      <span style={mono}>{color}</span>
    </span>
  )
}

const GROUPS: [string, string][] = [
  ['surface', 'Surfaces'],
  ['text', 'Text ramp'],
  ['action', 'Action: green = something you can press'],
  ['success', 'Success: state on / OK (not pressable)'],
  ['danger', 'Danger: stop, reset, errors'],
  ['warn', 'Warn: amber is for warnings only'],
  ['sel', 'Selected: the calm chip for the current tab, segment or mode'],
  ['border', 'Borders'],
  ['focus', 'Focus'],
  ['rail', 'Activity rail'],
  ['syntax', 'Code'],
  ['fixed', 'Fixed surfaces: the same in both skins']
]

function ColourTable({ group }: { group: string }): JSX.Element {
  const rows = [...LIGHT.entries()].filter(([p]) => p.startsWith(group + '.'))
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 960 }}>
      <thead>
        <tr style={{ textAlign: 'left', color: 'var(--txt2)' }}>
          <th style={cell}>Role</th>
          <th style={cell}>CSS</th>
          <th style={cell}>Light</th>
          <th style={cell}>Dark</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([path, t]) => (
          <tr key={path}>
            <td style={cell}>
              <div style={{ fontWeight: 600 }}>{path}</div>
              {t.$description && (
                <div style={{ color: 'var(--txt2)', fontSize: 11 }}>{t.$description}</div>
              )}
            </td>
            <td style={{ ...cell, ...mono }}>{t.$extensions?.['com.snakie']?.css ?? ''}</td>
            <td style={cell}>
              <Swatch color={String(t.$value)} ground={val(LIGHT, 'surface.panel')} />
            </td>
            <td style={cell}>
              <Swatch color={val(DARK, path)} ground={val(DARK, 'surface.panel')} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export const Colours: Story = {
  render: () => (
    <div>
      {GROUPS.map(([g, title]) => (
        <Section key={g} title={title}>
          <ColourTable group={g} />
        </Section>
      ))}
    </div>
  )
}

// [ink, ground, minimum]: 4.5 for text, 3 for icons, edges and rings.
const PAIRS: [string, string, number][] = [
  ['text.primary', 'surface.panel', 4.5],
  ['text.secondary', 'surface.panel', 4.5],
  ['text.tertiary', 'surface.panel', 4.5],
  ['text.tertiary', 'surface.sunken', 4.5],
  ['text.caption', 'surface.panel', 4.5],
  ['text.placeholder', 'surface.card', 4.5],
  ['action.on', 'action.default', 4.5],
  ['action.text', 'surface.panel', 4.5],
  ['danger.on', 'danger.default', 4.5],
  ['danger.ink', 'surface.panel', 4.5],
  ['warn.default', 'surface.panel', 4.5],
  ['warn.ink', 'warn.bg', 4.5],
  ['warn.on-dot', 'warn.dot', 4.5],
  ['sel.ink', 'sel.bg', 4.5],
  ['sel.ring', 'surface.sunken', 3],
  ['border.control', 'surface.card', 3],
  ['focus.ring', 'surface.panel', 3],
  ['rail.ink', 'rail.bg', 4.5],
  ['syntax.comment', 'surface.editor', 4.5],
  ['syntax.string', 'surface.editor', 4.5],
  ['fixed.instrument.text', 'fixed.instrument.bg', 4.5],
  ['fixed.instrument.text-secondary', 'fixed.instrument.bg', 4.5],
  ['fixed.blueprint.ink', 'fixed.blueprint.bg', 4.5]
]

function Pair({
  map,
  ink,
  ground,
  min
}: {
  map: Map<string, TokenLeaf>
  ink: string
  ground: string
  min: number
}): JSX.Element {
  const fg = val(map, ink)
  const bg = val(map, ground)
  const r = contrast(fg, bg)
  const pass = r >= min
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: 64,
          height: 30,
          padding: '0 10px',
          borderRadius: 6,
          background: bg,
          color: fg,
          fontWeight: 600,
          boxShadow: min === 3 ? `inset 0 0 0 2px ${fg}` : undefined
        }}
      >
        Aa
      </span>
      <span style={{ ...mono, fontWeight: 600 }}>{r.toFixed(2)}:1</span>
      <span
        style={{
          fontSize: 11,
          fontWeight: 700,
          color: pass ? 'var(--greentext)' : 'var(--danger-ink)'
        }}
      >
        {pass ? 'AA' : 'Fails'}
      </span>
    </span>
  )
}

export const ContrastPairs: Story = {
  name: 'Contrast pairs',
  render: () => (
    <Section
      title="Contrast pairs"
      note="Every graded pairing in both skins, computed from the exported values. Text needs 4.5:1; icons, control edges, the selected ring and the focus ring need 3:1 (shown as a ring). npm run design:contrast checks the full set."
    >
      <table style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', color: 'var(--txt2)' }}>
            <th style={cell}>Ink on ground</th>
            <th style={cell}>Needs</th>
            <th style={cell}>Light</th>
            <th style={cell}>Dark</th>
          </tr>
        </thead>
        <tbody>
          {PAIRS.map(([ink, ground, min]) => (
            <tr key={ink + ground}>
              <td style={{ ...cell, ...mono }}>
                {ink} on {ground}
              </td>
              <td style={cell}>{min}:1</td>
              <td style={cell}>
                <Pair map={LIGHT} ink={ink} ground={ground} min={min} />
              </td>
              <td style={cell}>
                <Pair map={DARK} ink={ink} ground={ground} min={min} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
}

const coreFlat = (group: object): [string, TokenLeaf][] => flatten(group)

export const Scales: Story = {
  render: () => (
    <div>
      <Section title="Type" note="Plus Jakarta Sans for chrome, IBM Plex Mono for code.">
        {coreFlat(core.font.size).map(([k, t]) => (
          <div
            key={k}
            style={{ display: 'flex', alignItems: 'baseline', gap: 16, margin: '4px 0' }}
          >
            <span style={{ ...mono, width: 90, color: 'var(--txt2)' }}>
              {k} · {String(t.$value)}
            </span>
            <span style={{ fontSize: String(t.$value) }}>Run your first program</span>
            <span style={{ fontSize: String(t.$value), fontFamily: 'var(--font-mono)' }}>
              print(&quot;hello&quot;)
            </span>
          </div>
        ))}
      </Section>
      <Section title="Spacing (4px base)">
        {coreFlat(core.spacing).map(([k, t]) => (
          <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 16, margin: '4px 0' }}>
            <span style={{ ...mono, width: 90, color: 'var(--txt2)' }}>
              {k} · {String(t.$value)}
            </span>
            <span
              style={{
                height: 12,
                width: String(t.$value),
                background: 'var(--green)',
                borderRadius: 2
              }}
            />
          </div>
        ))}
      </Section>
      <Section title="Radius">
        <div style={{ display: 'flex', gap: 16 }}>
          {coreFlat(core.radius).map(([k, t]) => (
            <div key={k} style={{ textAlign: 'center' }}>
              <div
                style={{
                  width: 64,
                  height: 48,
                  background: 'var(--card)',
                  border: '1px solid var(--border-control)',
                  borderRadius: String(t.$value)
                }}
              />
              <div style={{ ...mono, marginTop: 4, color: 'var(--txt2)' }}>
                {k} · {String(t.$value)}
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section
        title="Elevation"
        note="Flat: nothing in the layout has a shadow. Only things that float get one."
      >
        <div style={{ display: 'flex', gap: 24 }}>
          <div
            style={{
              padding: 16,
              background: 'var(--card)',
              border: '1px solid var(--shellbd)',
              borderRadius: 8
            }}
          >
            none: in the layout
          </div>
          <div
            style={{
              padding: 16,
              background: 'var(--card)',
              border: '1px solid var(--shellbd)',
              borderRadius: 8,
              boxShadow: 'var(--fl-float-shadow)'
            }}
          >
            float: menus, popovers, dialogs
          </div>
        </div>
      </Section>
      <Section title="Z-index and motion">
        <div style={{ display: 'flex', gap: 48 }}>
          <div>
            {coreFlat(core.zIndex).map(([k, t]) => (
              <div key={k} style={mono}>
                {k}: {String(t.$value)}
              </div>
            ))}
          </div>
          <div>
            {coreFlat(core.motion).map(([k, t]) => (
              <div key={k} style={mono}>
                {k}: {String(t.$value)}
              </div>
            ))}
          </div>
        </div>
      </Section>
      <Section title="Density" note="Set by data-density on <html>; switch it in the toolbar.">
        <table style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: 'var(--txt2)' }}>
              <th style={cell}>Token</th>
              <th style={cell}>Compact</th>
              <th style={cell}>Comfortable</th>
            </tr>
          </thead>
          <tbody>
            {coreFlat(core.density.comfortable).map(([k, t]) => {
              const compact = (core.density.compact as Record<string, TokenLeaf | undefined>)[k]
              return (
                <tr key={k}>
                  <td style={{ ...cell, ...mono }}>{t.$extensions?.['com.snakie']?.css}</td>
                  <td style={{ ...cell, ...mono }}>
                    {compact ? String(compact.$value) : '(component sheet)'}
                  </td>
                  <td style={{ ...cell, ...mono }}>{String(t.$value)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Section>
    </div>
  )
}
