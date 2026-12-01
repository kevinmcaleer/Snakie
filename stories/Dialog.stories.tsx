import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { PromptProvider, usePrompt } from '@renderer/components/PromptModal'

/**
 * Dialog: the app's in-app prompt (`PromptProvider` / `usePrompt`, the
 * replacement for `window.prompt`, which Electron's renderer lacks). A card
 * over a dimmed backdrop; the dialog is the one thing that floats, so it is
 * the one thing with a shadow. Ghost Cancel, one green primary.
 */
const meta: Meta = {
  title: 'Components/Dialog',
  parameters: { layout: 'fullscreen' }
}
export default meta
type Story = StoryObj

function Opener({ autoOpen }: { autoOpen: boolean }): JSX.Element {
  const prompt = usePrompt()
  const [answer, setAnswer] = useState<string | null>(null)
  const open = (): void => {
    void prompt('Name the new file', 'main.py').then(setAnswer)
  }
  useEffect(() => {
    if (autoOpen) open()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      <button className="btn btn--primary" onClick={open}>
        New file…
      </button>
      {answer !== null && <span style={{ color: 'var(--txt2)' }}>You typed: {answer}</span>}
    </div>
  )
}

export const Prompt: Story = {
  render: () => (
    <PromptProvider>
      <Opener autoOpen />
    </PromptProvider>
  )
}

export const Closed: Story = {
  render: () => (
    <PromptProvider>
      <Opener autoOpen={false} />
    </PromptProvider>
  )
}
