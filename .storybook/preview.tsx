import type { Decorator, Preview } from '@storybook/react-vite'

// The same fonts and stylesheets the app loads, in the same order
// (src/renderer/src/main.tsx): fonts, index.css, then flat.css LAST so its
// tokens and `:root .x` rules win.
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import '@fontsource/plus-jakarta-sans/400.css'
import '@fontsource/plus-jakarta-sans/500.css'
import '@fontsource/plus-jakarta-sans/600.css'
import '@fontsource/plus-jakarta-sans/700.css'
import '@fontsource/nunito-sans/400.css'
import '@fontsource/nunito-sans/600.css'
import '@fontsource/nunito-sans/700.css'
import '@fontsource/nunito-sans/800.css'
// Component sheets the stories use. In the app they load (through App) before
// index.css and flat.css; importing them here first keeps that order, so a tie
// goes the same way it does in Snakie.
import '../src/renderer/src/components/WorkspaceSwitcher.css'
import '../src/renderer/src/components/SettingsDialog.css'
import '../src/renderer/src/components/PromptModal.css'
import '../src/renderer/src/components/Notice.css'
import '../src/renderer/src/components/BuildEmptyState.css'
import '../src/renderer/src/components/InstrumentWindow.css'
import '../src/renderer/src/components/EditorTabs.css'
import '../src/renderer/src/components/LocalFileTree.css'
import '../src/renderer/src/index.css'
import '../src/renderer/src/flat.css'
import './preview.css'

/**
 * Sets `data-theme` and `data-density` on <html>, exactly as the settings
 * store does in the app: 'skeuomorph' is the light (parchment) skin, 'dark'
 * the warm charcoal one.
 */
const withTheme: Decorator = (Story, context) => {
  const theme = (context.globals.theme as string) || 'skeuomorph'
  const density = (context.globals.density as string) || 'compact'
  // Set during render (not in an effect), so the first paint, and a
  // screenshot, is already in the right skin. The decorator re-runs whenever a
  // toolbar global changes.
  document.documentElement.setAttribute('data-theme', theme)
  document.documentElement.setAttribute('data-density', density)
  return (
    <div className="sb-canvas">
      <Story />
    </div>
  )
}

const preview: Preview = {
  decorators: [withTheme],
  globalTypes: {
    theme: {
      description: 'Skin (sets data-theme on <html>)',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'skeuomorph', title: 'Light (parchment)' },
          { value: 'dark', title: 'Dark (warm charcoal)' }
        ],
        dynamicTitle: true
      }
    },
    density: {
      description: 'Density (sets data-density on <html>)',
      toolbar: {
        title: 'Density',
        icon: 'component',
        items: [
          { value: 'compact', title: 'Compact' },
          { value: 'comfortable', title: 'Comfortable' }
        ],
        dynamicTitle: true
      }
    }
  },
  initialGlobals: { theme: 'skeuomorph', density: 'compact' },
  parameters: {
    layout: 'fullscreen',
    backgrounds: { disable: true },
    options: {
      storySort: { order: ['Tokens', 'Components'] }
    }
  }
}

export default preview
