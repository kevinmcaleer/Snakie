import type { Meta, StoryObj } from '@storybook/react-vite'
import { BuildEmptyState } from '@renderer/components/BuildEmptyState'
import { Section } from './support'

/**
 * Empty state: where Snakie guides the user to the next step instead of
 * greying anything out. Says what is missing, why it matters, and offers one
 * green action (plus a quieter alternative). The Build workspace's
 * `BuildEmptyState` is the reference; 42 components still roll their own.
 */
const meta: Meta = { title: 'Components/Empty state' }
export default meta
type Story = StoryObj

const noop = (): void => {}

export const BuildWorkspace: Story = {
  name: 'Build workspace',
  render: () => (
    <div style={{ maxWidth: 720 }}>
      <BuildEmptyState onNewRobot={noop} onOpenRobot={noop} />
    </div>
  )
}

export const Panel: Story = {
  name: 'In a panel',
  render: () => (
    <Section title="Small empty state" note="For a side panel: one line on what to do, one action.">
      <div
        style={{
          width: 300,
          padding: '24px 16px',
          background: 'var(--panel)',
          border: '1px solid var(--shellbd)',
          borderRadius: 8,
          textAlign: 'center'
        }}
      >
        <p style={{ margin: '0 0 4px', fontWeight: 700, color: 'var(--head)' }}>
          No board connected
        </p>
        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--txt2)' }}>
          Plug in a board with a data USB cable, or run your code on the simulated device.
        </p>
        <button className="btn btn--primary">Connect a board</button>
      </div>
    </Section>
  )
}
