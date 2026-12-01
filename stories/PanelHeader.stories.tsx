import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { PanelHeader } from '@renderer/components/PanelHeader'
import { Section } from './support'

/**
 * Panel header: the app's `PanelHeader` component. A sentence-case title in
 * the UI font (not spaced-out mono capitals) and ghost icon actions on the
 * right, over a 1px hairline.
 */
const meta: Meta<typeof PanelHeader> = {
  title: 'Components/Panel header',
  component: PanelHeader,
  args: { title: 'Files' }
}
export default meta
type Story = StoryObj<typeof PanelHeader>

const Icon = ({ d }: { d: string }): JSX.Element => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
)

const actions = (
  <div className="btn-seg">
    <button className="btn btn--icon" aria-label="New file" title="New file">
      <Icon d="M12 5v14M5 12h14" />
    </button>
    <button className="btn btn--icon" aria-label="Refresh" title="Refresh">
      <Icon d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
    </button>
  </div>
)

const Frame = ({ children }: { children: ReactNode }): JSX.Element => (
  <div style={{ width: 320, background: 'var(--panel)', border: '1px solid var(--shellbd)' }}>
    {children}
  </div>
)

export const WithActions: Story = {
  name: 'With actions',
  render: (args) => (
    <Frame>
      <PanelHeader {...args} actions={actions} />
      <div style={{ padding: 12, color: 'var(--txt2)', fontSize: 12 }}>Panel body</div>
    </Frame>
  )
}

export const TitleOnly: Story = {
  name: 'Title only',
  args: { title: 'Outline' },
  render: (args) => (
    <Frame>
      <PanelHeader {...args} />
    </Frame>
  )
}

export const Examples: Story = {
  render: () => (
    <Section
      title="Headers across the app"
      note="Sentence case, UI font, 36px compact / 44px comfortable."
    >
      <div style={{ display: 'grid', gap: 12 }}>
        {['Files', 'Packages', 'Source control', 'Variables'].map((t) => (
          <Frame key={t}>
            <PanelHeader title={t} actions={actions} />
          </Frame>
        ))}
      </div>
    </Section>
  )
}
