import type { CSSProperties } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Section, row } from './support'

/**
 * Card. Flat has one card for the work (the editor and console share it), and
 * small cards for choices such as starters and demo projects: `--card` fill,
 * 1px `--shellbd` hairline, 8px radius, no shadow (cards sit in the layout;
 * they don't float). There is no shared card class yet (11 components roll
 * their own), so this is the proposed canonical shape, built from tokens.
 */
const meta: Meta = { title: 'Components/Card' }
export default meta
type Story = StoryObj

const card: CSSProperties = {
  width: 240,
  padding: 16,
  background: 'var(--card)',
  border: '1px solid var(--shellbd)',
  borderRadius: 8,
  display: 'grid',
  gap: 6
}

export const ChoiceCards: Story = {
  name: 'Choice cards',
  render: () => (
    <Section
      title="Starter cards"
      note="One green action across the set: the card you are most likely to want."
    >
      <div style={row}>
        {(
          [
            ['Blink an LED', 'Your first program: the onboard LED, on and off.', true],
            ['Read a sensor', 'Print the temperature every second.', false],
            ['Drive a motor', 'Spin a DC motor forwards and back.', false]
          ] as const
        ).map(([t, d, primary]) => (
          <article key={t} style={card}>
            <h4 style={{ margin: 0, fontSize: 14, color: 'var(--head)' }}>{t}</h4>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--txt2)' }}>{d}</p>
            <div style={{ marginTop: 6 }}>
              <button className={`btn btn--sm${primary ? ' btn--primary' : ''}`}>Open</button>
            </div>
          </article>
        ))}
      </div>
    </Section>
  )
}

export const WorkCard: Story = {
  name: 'The work card',
  render: () => (
    <Section
      title="Editor + console"
      note="The editor and console sit together in one rounded card on the shell ground."
    >
      <div
        style={{
          width: 520,
          border: '1px solid var(--shellbd)',
          borderRadius: 8,
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            background: 'var(--editor)',
            padding: 12,
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            color: 'var(--head)',
            minHeight: 90
          }}
        >
          <span style={{ color: 'var(--kw)' }}>import</span> machine
          <br />
          led = machine.Pin(<span style={{ color: 'var(--str)' }}>&quot;LED&quot;</span>,
          machine.Pin.OUT)
          <br />
          <span style={{ color: 'var(--com)' }}># toggle every half second</span>
        </div>
        <div
          style={{
            background: 'var(--con)',
            borderTop: '1px solid var(--shellbd)',
            padding: 12,
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            color: '#5dff8a',
            minHeight: 60
          }}
        >
          &gt;&gt;&gt; MicroPython v1.24 on Raspberry Pi Pico
        </div>
      </div>
    </Section>
  )
}
