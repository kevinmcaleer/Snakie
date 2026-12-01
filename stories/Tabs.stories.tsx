import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Section, States } from './support'

/**
 * Tabs: the editor's file tabs (`.editor-tab`) and the Settings tabs
 * (`.settings-tab`). The current tab is marked by ink and a 2px underline in
 * `--head`, not by a colour.
 */
const meta: Meta = {
  title: 'Components/Tabs'
}
export default meta
type Story = StoryObj

function EditorTabs(): JSX.Element {
  const files = [
    { name: 'main.py', dirty: true },
    { name: 'sensor.py', dirty: false },
    { name: '[boot.py]', dirty: false }
  ]
  const [active, setActive] = useState('main.py')
  return (
    <div className="editor-header" style={{ display: 'flex', width: 520 }}>
      <div className="editor-tabs" role="tablist" aria-label="Open files">
        {files.map((f) => (
          <div
            key={f.name}
            role="tab"
            aria-selected={active === f.name}
            className={`editor-tab${active === f.name ? ' editor-tab--active' : ''}`}
            onClick={() => setActive(f.name)}
          >
            {f.dirty && <span className="editor-tab__dirty" aria-hidden="true" />}
            <span className="editor-tab__label">{f.name}</span>
            <button type="button" className="editor-tab__close" aria-label={`Close ${f.name}`}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="editor-tabs__new" title="New file" aria-label="New file">
          +
        </button>
      </div>
    </div>
  )
}

function SettingsTabs(): JSX.Element {
  const [tab, setTab] = useState('Appearance')
  return (
    <div className="settings-tabs" role="tablist" style={{ width: 420 }}>
      {['Appearance', 'Editor', 'Chat'].map((t) => (
        <button
          key={t}
          role="tab"
          aria-selected={tab === t}
          className={`settings-tab${tab === t ? ' is-active' : ''}`}
          onClick={() => setTab(t)}
        >
          {t}
        </button>
      ))}
    </div>
  )
}

export const Default: Story = {
  render: () => (
    <div>
      <Section
        title="Editor tabs"
        note="An amber dot marks unsaved changes (amber = warning). Device files are [bracketed]."
      >
        <EditorTabs />
      </Section>
      <Section title="Settings tabs">
        <SettingsTabs />
      </Section>
    </div>
  )
}

export const TabStates: Story = {
  name: 'States',
  render: () => (
    <Section title="Editor tab">
      <States
        render={(s) => (
          <div className="editor-tabs" style={{ background: 'var(--panel)' }}>
            <div role="tab" tabIndex={0} className={`editor-tab ${s}`}>
              <span className="editor-tab__label">sensor.py</span>
              <button type="button" className="editor-tab__close" aria-label="Close">
                ×
              </button>
            </div>
          </div>
        )}
      />
    </Section>
  )
}
