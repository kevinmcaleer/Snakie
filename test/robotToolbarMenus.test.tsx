// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { RobotToolbar } from '../src/renderer/src/components/RobotToolbar'

/**
 * Build's Add part and Import / Export menus opened BEHIND the floating Select /
 * Move / Join tools: they were drawn inside the tool row, which stacks below
 * those tools. They belong to the page, where nothing in the 3-D stage covers
 * them.
 */
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('the Build tool row menus', () => {
  let host: HTMLElement
  let root: Root
  const onAdd = vi.fn()
  const nothing = (): void => {}

  beforeEach(() => {
    onAdd.mockClear()
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    act(() =>
      root.render(
        <RobotToolbar
          tool="select"
          onSetTool={nothing}
          canEdit
          canPose
          onAdd={onAdd}
          measureActive={false}
          onToggleMeasure={nothing}
          canUndo={false}
          canRedo={false}
          onUndo={nothing}
          onRedo={nothing}
          onAddJoint={nothing}
          onOpenElectronics={nothing}
          onOpenRobot={nothing}
        />
      )
    )
  })
  afterEach(() => {
    act(() => root.unmount())
    document.body.replaceChildren()
  })

  const button = (text: string): HTMLButtonElement =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!
  const menus = (): Element[] => [...document.querySelectorAll('[role="menu"]')]

  it.each(['Add part', 'Import / Export'])('opens %s on the page, outside the tool row', (name) => {
    act(() => button(name).click())
    expect(menus()).toHaveLength(1)
    expect(menus()[0].parentElement).toBe(document.body)
    expect(menus()[0].contains(document.activeElement)).toBe(true)
  })

  it('stays open for a press inside it, so the choice still lands', () => {
    act(() => button('Add part').click())
    act(() => void button('Box').dispatchEvent(new Event('pointerdown', { bubbles: true })))
    expect(menus()).toHaveLength(1)
    act(() => button('Box').click())
    expect(onAdd).toHaveBeenCalledWith('box')
    expect(menus()).toHaveLength(0)
  })

  it('closes on a press elsewhere', () => {
    act(() => button('Add part').click())
    act(() => void document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))
    expect(menus()).toHaveLength(0)
  })

  it('closes on Escape and hands focus back to its button', () => {
    act(() => button('Import / Export').click())
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(menus()).toHaveLength(0)
    expect(document.activeElement).toBe(button('Import / Export'))
  })
})
