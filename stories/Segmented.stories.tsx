import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Section, States } from './support'

/**
 * Segmented control. The current segment is the calm `--sel` chip (fill
 * `--sel`, ink `--sel-ink`, 1px `--sel-ring`), never green and never brass.
 */
const meta: Meta = {
  title: 'Components/Segmented control'
}
export default meta
type Story = StoryObj

function SettingsSegment({
  options,
  initial
}: {
  options: string[]
  initial: string
}): JSX.Element {
  const [value, setValue] = useState(initial)
  return (
    <div className="settings-segment" role="radiogroup" aria-label="Example">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={value === o}
          className={`settings-segment__btn${value === o ? ' is-active' : ''}`}
          onClick={() => setValue(o)}
        >
          {o}
        </button>
      ))}
    </div>
  )
}

function WorkspaceSegment(): JSX.Element {
  const [ws, setWs] = useState('Code')
  return (
    <div className="ws-switcher" role="group" aria-label="Workspace">
      <div className="ws-switcher__seg">
        {['Blocks', 'Code', 'Electronics', 'Build'].map((w) => (
          <button
            key={w}
            type="button"
            className={`ws-switcher__btn${ws === w ? ' is-active' : ''}`}
            aria-pressed={ws === w}
            onClick={() => setWs(w)}
          >
            {w}
          </button>
        ))}
      </div>
    </div>
  )
}

export const Default: Story = {
  render: () => (
    <div>
      <Section title="Settings segment" note=".settings-segment: Theme, Density, editor paper.">
        <SettingsSegment options={['Light', 'Dark']} initial="Light" />
        <div style={{ height: 12 }} />
        <SettingsSegment options={['Lines', 'Dots', 'Off']} initial="Dots" />
      </Section>
      <Section title="Workspace switcher" note=".ws-switcher in the toolbar.">
        <WorkspaceSegment />
      </Section>
    </div>
  )
}

export const SegmentStates: Story = {
  name: 'States',
  render: () => (
    <div>
      <Section title="Unselected segment">
        <States
          render={(s) => (
            <div className="settings-segment">
              <button className={`settings-segment__btn ${s}`}>Lines</button>
              <button className="settings-segment__btn is-active">Dots</button>
            </div>
          )}
        />
      </Section>
      <Section title="Workspace button">
        <States
          render={(s) => (
            <div className="ws-switcher__seg">
              <button className={`ws-switcher__btn ${s}`}>Blocks</button>
              <button className="ws-switcher__btn is-active">Code</button>
            </div>
          )}
        />
      </Section>
    </div>
  )
}
