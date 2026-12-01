import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { InstrumentWindow } from '@renderer/components/InstrumentWindow'
import { Section } from './support'

/**
 * Instrument chrome: the app's `InstrumentWindow` (title bar with grip, name,
 * source pill, live toggle, dock and close keys). Instruments are a fixed
 * surface: they stay dark in both skins, with their own inks (the `.instr`
 * scope, exported as `color.fixed.instrument.*`). Switch the theme in the
 * toolbar: the window must not change.
 */
const meta: Meta<typeof InstrumentWindow> = {
  title: 'Components/Instrument chrome',
  component: InstrumentWindow
}
export default meta
type Story = StoryObj<typeof InstrumentWindow>

function Readout(): JSX.Element {
  return (
    <div style={{ padding: 16, background: 'var(--panel2)', textAlign: 'center' }}>
      <div
        style={{ fontFamily: 'var(--font-mono)', fontSize: 40, color: '#8fe6b6', lineHeight: 1.1 }}
      >
        3.28 V
      </div>
      <div style={{ fontSize: 12, color: 'var(--txt2)', marginTop: 4 }}>
        DC voltage · GP26 (ADC0)
      </div>
    </div>
  )
}

function Live(): JSX.Element {
  const [live, setLive] = useState(true)
  return (
    <InstrumentWindow
      name="Multimeter"
      source="GP26 battery"
      live={live}
      onToggleLive={() => setLive((v) => !v)}
      onToggleDock={() => {}}
      onClose={() => {}}
    >
      <Readout />
    </InstrumentWindow>
  )
}

export const Multimeter: Story = {
  render: () => <Live />
}

export const LiveOff: Story = {
  name: 'Live off',
  render: () => (
    <Section title="Live polling off" note="The toggle stays live: pressing it starts polling.">
      <InstrumentWindow
        name="Oscilloscope"
        source="GP13 led_status"
        live={false}
        onToggleLive={() => {}}
        onToggleDock={() => {}}
        onClose={() => {}}
      >
        <Readout />
      </InstrumentWindow>
    </Section>
  )
}
