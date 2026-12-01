import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import type { StorybookConfig } from '@storybook/react-vite'

/**
 * Storybook for the renderer's design system (#1274, epic #1377 Flat).
 *
 * Stories live in `stories/`, outside `src/renderer`, so they never reach the
 * app bundle (electron-vite and the web build only follow imports from their
 * entry points) and don't count in `npm run design:audit`.
 *
 * There is no root `vite.config.*`, so the react-vite framework starts from
 * Vite's defaults plus its own React plugin; `viteFinal` adds the renderer's
 * `@renderer` alias so stories can import components the way the app does.
 */
const config: StorybookConfig = {
  stories: ['../stories/**/*.mdx', '../stories/**/*.stories.@(ts|tsx)'],
  addons: ['storybook-addon-pseudo-states'],
  framework: { name: '@storybook/react-vite', options: {} },
  core: { disableTelemetry: true },
  typescript: { reactDocgen: false },
  async viteFinal(cfg) {
    cfg.resolve = cfg.resolve ?? {}
    cfg.resolve.alias = {
      ...(cfg.resolve.alias as Record<string, string> | undefined),
      '@renderer': fileURLToPath(new URL('../src/renderer/src', import.meta.url))
    }
    // The renderer uses the automatic JSX runtime (no `import React`); the
    // framework does not add a React plugin when there is no Vite config to
    // read, so add the app's own one.
    const names = (cfg.plugins ?? []).flat().map((p) => (p && 'name' in p ? p.name : ''))
    if (!names.some((n) => n.startsWith('vite:react'))) {
      cfg.plugins = [...(cfg.plugins ?? []), react()]
    }
    return cfg
  }
}

export default config
