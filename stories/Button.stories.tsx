import type { Meta, StoryObj } from '@storybook/react-vite'
import { Legacy, Section, States, row } from './support'

/**
 * Button: the app's `.btn` classes, styled by flat.css. Green means "press
 * this", so a view gets one primary. Red is for stop, reset and destructive
 * actions only.
 */
const meta: Meta = {
  title: 'Components/Button'
}
export default meta
type Story = StoryObj

const PlayIcon = (): JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 4l13 8-13 8z" fill="currentColor" />
  </svg>
)
const GearIcon = (): JSX.Element => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
  >
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
  </svg>
)

export const Variants: Story = {
  render: () => (
    <div>
      <Section
        title="Variants"
        note="One primary green action per view. Secondary is the default; ghost sits in toolbars and headers."
      >
        <div style={row}>
          <button className="btn btn--primary">Run</button>
          <button className="btn">Save as…</button>
          <button className="btn btn--ghost">Cancel</button>
          <button className="btn btn--danger">Reset board</button>
          <button className="btn btn--ghost btn--danger">Delete file</button>
          <button className="btn btn--icon" aria-label="Settings" title="Settings">
            <GearIcon />
          </button>
          <button className="btn btn--knob" aria-label="Settings" title="Settings">
            <GearIcon />
          </button>
        </div>
      </Section>
      <Section title="Small" note="btn--sm, for dense rows and panel headers.">
        <div style={row}>
          <button className="btn btn--primary btn--sm">Install</button>
          <button className="btn btn--sm">Details</button>
          <button className="btn btn--ghost btn--sm">Skip</button>
          <button className="btn btn--danger btn--sm">Stop</button>
        </div>
      </Section>
      <Section title="With an icon">
        <div style={row}>
          <button
            className="btn btn--primary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <PlayIcon /> Run
          </button>
          <button
            className="btn btn--knob is-active"
            aria-label="Selected tool"
            title="Selected tool"
          >
            <GearIcon />
          </button>
        </div>
      </Section>
    </div>
  )
}

export const InteractionStates: Story = {
  name: 'States',
  render: () => (
    <div>
      {(
        [
          ['Primary', 'btn btn--primary', 'Run'],
          ['Secondary', 'btn', 'Save as…'],
          ['Ghost', 'btn btn--ghost', 'Cancel'],
          ['Danger', 'btn btn--danger', 'Reset board']
        ] as const
      ).map(([title, cls, label]) => (
        <Section key={title} title={title}>
          <States render={(s) => <button className={`${cls} ${s}`}>{label}</button>} />
        </Section>
      ))}
    </div>
  )
}

export const NotReadyYet: Story = {
  name: 'When an action cannot run yet',
  render: () => (
    <div>
      <Section
        title="Do: keep the button live and say what to do next"
        note="Snakie never greys out an option. Pressing it explains the next step (or does it)."
      >
        <div style={{ ...row, alignItems: 'flex-start', flexDirection: 'column', gap: 6 }}>
          <button className="btn btn--primary">Flash firmware</button>
          <span style={{ fontSize: 12, color: 'var(--txt2)' }}>
            Connect a board to flash firmware. Plug it in with a data USB cable.
          </span>
        </div>
      </Section>
      <Section title="Don't: a disabled button">
        <button className="btn btn--primary" disabled>
          Flash firmware
        </button>
        <Legacy>a disabled control says “no” without saying why.</Legacy>
      </Section>
    </div>
  )
}
