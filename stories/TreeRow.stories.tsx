import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Section, States } from './support'

/**
 * Tree row: the file trees' `.tree-row` (glyph, name, size on the right).
 * Hover and selection fill the row with `--bg-sunken`. The selected row's
 * name is still the legacy brass `--accent`; pass 3 (#1275) moves it to the
 * `--sel` chip.
 */
const meta: Meta = {
  title: 'Components/Tree row'
}
export default meta
type Story = StoryObj

const ENTRIES = [
  { name: 'lib', dir: true, depth: 0 },
  { name: 'ssd1306.py', dir: false, depth: 1, size: '4.2 KB' },
  { name: 'bme280.py', dir: false, depth: 1, size: '7.9 KB' },
  { name: 'main.py', dir: false, depth: 0, size: '1.1 KB' },
  { name: 'boot.py', dir: false, depth: 0, size: '0 B' }
]

function Tree(): JSX.Element {
  const [sel, setSel] = useState('main.py')
  return (
    <div
      role="tree"
      style={{
        width: 280,
        background: 'var(--panel)',
        border: '1px solid var(--shellbd)',
        padding: '4px 0'
      }}
    >
      {ENTRIES.map((e) => (
        <div
          key={e.name}
          role="treeitem"
          tabIndex={0}
          aria-selected={sel === e.name}
          aria-expanded={e.dir ? true : undefined}
          className={`tree-row${sel === e.name ? ' is-selected' : ''}`}
          style={{ paddingLeft: `${e.depth * 14 + 8}px` }}
          onClick={() => setSel(e.name)}
        >
          <span className="tree-row__glyph" aria-hidden>
            {e.dir ? '▼' : '▤'}
          </span>
          <span className="tree-row__name">{e.name}</span>
          {e.size && <span className="tree-row__size">{e.size}</span>}
        </div>
      ))}
    </div>
  )
}

export const Default: Story = {
  render: () => <Tree />
}

export const RowStates: Story = {
  name: 'States',
  render: () => (
    <Section title="File row">
      <States
        render={(s) => (
          <div style={{ width: 200, background: 'var(--panel)' }}>
            <div
              role="treeitem"
              tabIndex={0}
              className={`tree-row ${s}`}
              style={{ paddingLeft: 8 }}
            >
              <span className="tree-row__glyph" aria-hidden>
                ▤
              </span>
              <span className="tree-row__name">main.py</span>
              <span className="tree-row__size">1.1 KB</span>
            </div>
          </div>
        )}
      />
    </Section>
  )
}
