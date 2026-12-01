- **Design tokens export and Storybook (#1274).** The Flat tokens are now
  exported to `docs/design/tokens/` in Tokens Studio JSON (`core.json` scales
  and densities, `color-light.json`, `color-dark.json`, `$themes.json`,
  `$metadata.json`) with semantic role names, generated from the real CSS
  cascade by `npm run design:tokens`; `--check` (and a vitest test) fails when
  the committed JSON is stale. A Storybook for the renderer (`npm run
  storybook`, `npm run build-storybook`) has a Theme and Density toolbar, token
  swatches with light/dark contrast ratios, and stories with states for the
  canonical components: button, segmented control, panel header, dialog,
  badge/chip/status pill, empty state, input/select/search, notice banner,
  tabs, tree row, card and instrument chrome.
