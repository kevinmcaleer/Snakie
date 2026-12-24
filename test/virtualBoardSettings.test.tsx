import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { VirtualBoardSettings } from '../src/renderer/src/components/VirtualBoardSettings'
import { SIM_HEAP_DEFAULT_BYTES, SIM_HEAP_PRESETS } from '../src/shared/sim-memory'

/**
 * The virtual board's settings rendered to static HTML (#901).
 *
 * The assertions that matter are the honest ones: the pop-up has to say that the
 * heap is a starting size rather than a cap, and that `gc.mem_free()` doesn't
 * report it. Someone tidying this copy up should have to update a test.
 */

const render = (over: Partial<Parameters<typeof VirtualBoardSettings>[0]> = {}): string =>
  renderToStaticMarkup(
    <VirtualBoardSettings
      value={SIM_HEAP_DEFAULT_BYTES}
      booted={null}
      onChange={() => {}}
      {...over}
    />
  )

describe('VirtualBoardSettings', () => {
  it('offers every preset, with the current one selected and explained', () => {
    const out = render({ value: 192 * 1024 })
    for (const preset of SIM_HEAP_PRESETS) expect(out).toContain(preset.label)
    expect(out).toContain(`<option value="${192 * 1024}" selected="">`)
    expect(out).toContain('Roughly a Pico')
  })

  it('shows the size field for a size that is not a preset', () => {
    const out = render({ value: 300 * 1024 })
    expect(out).toContain('Size in KB')
    expect(out).toContain('value="300"')
    expect(render()).not.toContain('Size in KB')
  })

  it('says the memory is a starting size, not a limit', () => {
    const out = render()
    expect(out).toContain('starting size, not a limit')
    expect(out).toContain('MemoryError')
  })

  it('explains that gc.mem_free() does not report this number', () => {
    // Without this the setting looks broken the first time anyone checks it.
    const out = render()
    expect(out).toContain('gc.mem_free()')
    expect(out).toContain('128')
  })

  it('asks for a restart only when the live board started with something else', () => {
    expect(render({ booted: null })).not.toContain('Restart to use')
    expect(render({ value: 192 * 1024, booted: 192 * 1024 })).not.toContain('Restart to use')
    const out = render({ value: 32 * 1024, booted: 1024 * 1024 })
    expect(out).toContain('Still running with 1 MB')
    expect(out).toContain('Restart to use 32 KB')
    expect(out).toContain('clears the files')
  })
})
