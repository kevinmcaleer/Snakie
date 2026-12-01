import type { CSSProperties } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Section, States } from './support'

/**
 * Input, select and search. Text boxes and dropdowns take a 3:1 edge,
 * `--border-control` (WCAG 1.4.11), from flat.css's input rule, so they read
 * as something you can type in. Buttons keep the hairline: their fill already
 * says "button".
 */
const meta: Meta = {
  title: 'Components/Input, select and search'
}
export default meta
type Story = StoryObj

const field: CSSProperties = {
  height: 'var(--d-control-h)',
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--border-control)',
  background: 'var(--card)',
  color: 'var(--head)',
  fontFamily: 'var(--font-ui)',
  fontSize: 13,
  minWidth: 220
}
const label: CSSProperties = {
  display: 'grid',
  gap: 4,
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--txt2)'
}

const SearchIcon = (): JSX.Element => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    aria-hidden="true"
  >
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-4-4" />
  </svg>
)

export const Fields: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 20, maxWidth: 420 }}>
      <label style={label}>
        File name
        <input style={field} defaultValue="main.py" />
      </label>
      <label style={label}>
        Board
        <select
          className="settings-select"
          style={{ minHeight: 'var(--d-control-h)' }}
          defaultValue="pico"
        >
          <option value="pico">Raspberry Pi Pico</option>
          <option value="pico2">Raspberry Pi Pico 2 W</option>
          <option value="esp32">ESP32-S3</option>
        </select>
      </label>
      <label style={label}>
        Search parts
        <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
          <span style={{ position: 'absolute', left: 10, color: 'var(--txt3)', display: 'flex' }}>
            <SearchIcon />
          </span>
          <input
            type="search"
            style={{ ...field, paddingLeft: 30, width: '100%' }}
            placeholder="Search 300 parts"
          />
        </span>
      </label>
      <label style={label}>
        Prompt input (the dialog&apos;s real class)
        <input className="prompt-modal__input" defaultValue="sensor.py" />
      </label>
    </div>
  )
}

export const FieldStates: Story = {
  name: 'States',
  render: () => (
    <Section
      title="Text box"
      note="Focus shows the app-wide 2px focus ring. A field that needs fixing says so in --danger-ink below it, never by disabling Save."
    >
      <States render={(s) => <input className={s} style={field} defaultValue="main.py" />} />
      <div style={{ marginTop: 16, display: 'grid', gap: 4 }}>
        <input
          style={{ ...field, borderColor: 'var(--danger)' }}
          defaultValue="my file?.py"
          aria-invalid="true"
        />
        <span style={{ fontSize: 12, color: 'var(--danger-ink)' }}>
          File names can&apos;t contain “?”. Try my_file.py.
        </span>
      </div>
    </Section>
  )
}
