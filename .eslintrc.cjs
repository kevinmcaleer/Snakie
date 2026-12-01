/* eslint-env node */
module.exports = {
  root: true,
  env: {
    browser: true,
    es2021: true,
    node: true
  },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true }
  },
  settings: {
    react: { version: 'detect' }
  },
  plugins: ['@typescript-eslint', 'react', 'react-hooks'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react/recommended',
    'plugin:react/jsx-runtime',
    'plugin:react-hooks/recommended',
    'prettier'
  ],
  rules: {
    '@typescript-eslint/ban-ts-comment': 'off',
    '@typescript-eslint/explicit-function-return-type': 'off'
  },
  ignorePatterns: [
    // ESLint skips dot-folders by default; lint the Storybook config (#1274).
    '!.storybook',
    'storybook-static',
    'out',
    'dist',
    'node_modules',
    '*.d.ts',
    // Emscripten's own output (#950) — generated, minified, and not ours to
    // restyle. What we ship from it is checked by mpyCompile.test.ts instead.
    'resources/mpy-cross/**',
    // The kevsrobots suite components, copied from kevsrobots.com unchanged.
    'src/renderer/src/vendor/**'
  ]
}
