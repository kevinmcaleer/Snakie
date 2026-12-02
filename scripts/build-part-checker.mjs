#!/usr/bin/env node
/**
 * BUNDLE THE CATALOGUE PART CHECKER (#1443, epic #1436).
 * =============================================================================
 *
 * The `snakie-parts` catalogue repo checks every contributed part with the
 * same rules Snakie uses before Publish. Those rules live here, in
 * `src/shared/part-completeness.ts`, `part-catalogue-check.ts` and
 * `part-catalogue-index.ts`, and have no runtime dependencies. This script
 * bundles them into one plain ES module for the catalogue's `tools/` folder:
 *
 *     npm run parts:checker                 # → dist-part-checker/part-checker.mjs
 *     npm run parts:checker -- ../snakie-parts/tools   # write it straight there
 *
 * Commit the result in snakie-parts whenever the rules change.
 */
import { build } from 'vite'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(process.argv[2] ?? resolve(root, 'dist-part-checker'))
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: false,
    minify: false,
    target: 'node20',
    lib: {
      entry: resolve(root, 'scripts/part-checker-entry.ts'),
      formats: ['es'],
      fileName: () => 'part-checker.mjs'
    },
  }
})
// Stamp where it came from (a lib build drops rollup's banner when minify is off).
const out = resolve(outDir, 'part-checker.mjs')
writeFileSync(
  out,
  `// GENERATED from kevinmcaleer/Snakie ${version} by \`npm run parts:checker\`.\n` +
    '// Do not edit here: change src/shared/part-*.ts in Snakie and regenerate.\n' +
    readFileSync(out, 'utf8')
)
console.log(`part-checker.mjs → ${outDir}`)
