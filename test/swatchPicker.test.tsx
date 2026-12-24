// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SwatchPicker } from '../src/renderer/src/components/SwatchPicker'
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const well = (): HTMLInputElement => host.querySelector('input')!
/** What the browser does for one step of a drag inside the picker. */
const drag = (hex: string): void =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(well(), hex)
    well().dispatchEvent(new Event('input', { bubbles: true }))
  })
const letGo = (): void => act(() => void well().dispatchEvent(new Event('change', { bubbles: true })))

describe('SwatchPicker', () => {
  it('previews each step of a drag and saves once, at the end', () => {
    const onChange = vi.fn()
    const onPreview = vi.fn()
    act(() =>
      root.render(<SwatchPicker value="#111111" fallback="#000000" used={[]} onChange={onChange} onPreview={onPreview} />)
    )
    drag('#222222')
    drag('#333333')
    expect(onPreview.mock.calls).toEqual([['#222222'], ['#333333']])
    expect(onChange).not.toHaveBeenCalled()
    expect(well().value).toBe('#333333')
    letGo()
    letGo()
    expect(onChange.mock.calls).toEqual([['#333333']])
  })
  it('keeps the colour when the panel closes mid-drag', () => {
    const onChange = vi.fn()
    act(() => root.render(<SwatchPicker fallback="#000000" used={[]} onChange={onChange} onPreview={() => {}} />))
    drag('#222222')
    act(() => root.render(<p />))
    expect(onChange.mock.calls).toEqual([['#222222']])
  })
  it('reports every step to onChange when there is no preview', () => {
    const onChange = vi.fn()
    act(() => root.render(<SwatchPicker fallback="#000000" used={[]} onChange={onChange} />))
    drag('#222222')
    letGo()
    expect(onChange.mock.calls).toEqual([['#222222']])
  })
})
