import type { CSSProperties, ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Section, row } from './support'

/**
 * Badge, chip and status pill. The app has 77 bespoke versions and no shared
 * class yet (see docs/design/ui-inventory.md), so these are the proposed
 * canonical shapes, built only from the exported tokens. Colour carries
 * meaning: success = on / OK, amber = a warning, red = an error, and a neutral
 * chip for everything else. A pill is a status, not a button: only green
 * things are pressable.
 */
const meta: Meta = { title: 'Components/Badge, chip and status pill' }
export default meta
type Story = StoryObj

const pill: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  height: 22,
  padding: '0 8px',
  borderRadius: 999,
  fontFamily: 'var(--font-ui)',
  fontSize: 12,
  fontWeight: 600,
  lineHeight: 1,
  background: 'var(--panel2)',
  color: 'var(--head)',
  border: '1px solid var(--shellbd)'
}

function StatusPill({ dot, children }: { dot: string; children: ReactNode }): JSX.Element {
  return (
    <span style={pill}>
      <span
        style={{ width: 8, height: 8, borderRadius: 999, background: dot }}
        aria-hidden="true"
      />
      {children}
    </span>
  )
}

export const StatusPills: Story = {
  name: 'Status pill',
  render: () => (
    <Section title="Status pill" note="A dot carries the state; the label always says it in words.">
      <div style={row}>
        <StatusPill dot="var(--success)">Connected</StatusPill>
        <StatusPill dot="var(--gold)">Simulated device</StatusPill>
        <StatusPill dot="var(--danger)">Upload failed</StatusPill>
        <StatusPill dot="var(--txt3)">Not connected</StatusPill>
      </div>
    </Section>
  )
}

export const Chips: Story = {
  name: 'Chip',
  render: () => (
    <div>
      <Section title="Neutral chip" note="Tags and filters. Selected uses the --sel chip.">
        <div style={row}>
          <span style={pill}>I2C</span>
          <span style={pill}>Sensor</span>
          <span
            style={{
              ...pill,
              background: 'var(--sel)',
              color: 'var(--sel-ink)',
              border: '1px solid var(--sel-ring)'
            }}
          >
            Selected filter
          </span>
        </div>
      </Section>
      <Section title="Action chip" note="Green, because it can be pressed: it is a small button.">
        <div style={row}>
          <button
            type="button"
            style={{
              ...pill,
              cursor: 'pointer',
              background: 'var(--greenpill)',
              color: 'var(--greentext)',
              border: '1px solid transparent'
            }}
          >
            + Add part
          </button>
        </div>
      </Section>
    </div>
  )
}

export const Badges: Story = {
  name: 'Badge',
  render: () => (
    <Section
      title="Count badge"
      note="Counts on tabs and the rail. Errors in red, warnings in amber, otherwise neutral."
    >
      <div style={row}>
        {(
          [
            ['3', 'var(--danger)', '#fff'],
            ['2', 'var(--warn)', 'var(--card)'],
            ['12', 'var(--panel2)', 'var(--head)']
          ] as const
        ).map(([n, bg, fg]) => (
          <span
            key={n + bg}
            style={{
              ...pill,
              height: 18,
              minWidth: 18,
              padding: '0 6px',
              justifyContent: 'center',
              fontSize: 11,
              fontWeight: 700,
              background: bg,
              color: fg,
              border: 0
            }}
          >
            {n}
          </span>
        ))}
      </div>
    </Section>
  )
}
