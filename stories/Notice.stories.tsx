import type { Meta, StoryObj } from '@storybook/react-vite'
import { Notice, NoticeStack } from '@renderer/components/Notice'

/**
 * Notice banner: the app's `Notice` (one clamped line, the action on it, the
 * detail behind a caret). The `chrome` variant still wears Soft Shell's manila
 * gradient; it is one of the first screens pass 3 (#1275) migrates to Flat
 * tokens (`--goldbg` / `--goldink` for a warning, `--danger-ink` for an error).
 */
const meta: Meta<typeof Notice> = {
  title: 'Components/Notice banner',
  component: Notice,
  args: {
    summary: 'This project uses 2 instrument libraries that are not on the board yet.',
    action: { label: 'Install', onClick: () => {} },
    detail: 'Snakie copies snakie_scope.py and snakie_meter.py to /lib on the board.',
    onDismiss: () => {}
  }
}
export default meta
type Story = StoryObj<typeof Notice>

export const Info: Story = {}

export const ErrorTone: Story = {
  name: 'Error',
  args: {
    tone: 'error',
    summary: 'Couldn’t copy the drivers: the board stopped answering.',
    action: { label: 'Try again', onClick: () => {} },
    forceExpanded: true,
    detail:
      'Press Reset on the board, then Try again. If it keeps happening, unplug it and plug it back in.'
  }
}

export const OnTheBoardView: Story = {
  name: 'On the Board View (canvas)',
  args: { variant: 'canvas', summary: 'The BME280 needs a driver: bme280.py.' },
  render: (args) => (
    <div style={{ background: 'var(--blueprint)', padding: 16, borderRadius: 8 }}>
      <Notice {...args} />
    </div>
  )
}

export const Stack: Story = {
  render: () => (
    <NoticeStack>
      <Notice summary="2 parts need drivers." action={{ label: 'Install', onClick: () => {} }} />
      <Notice tone="error" summary="main.py imports a module that is not on the board: ssd1306." />
    </NoticeStack>
  )
}
