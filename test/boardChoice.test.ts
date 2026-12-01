import { describe, expect, it } from 'vitest'
import {
  isPickerCancelled,
  isUsbBlocked,
  linkWantsVirtual,
  pickRunTarget,
  setVirtualChosen,
  shortBoardName,
  virtualChosen
} from '../src/renderer/src/lib/board-choice'
import { VIRTUAL_PORT_PATH, WEBSERIAL_PICK_PATH } from '../src/shared/virtual-device'

/**
 * No silent fallback to the virtual board (#1396, #1397): Run uses a real
 * board, reports a missing one, and takes the virtual board only on request.
 */
const SIM = { path: VIRTUAL_PORT_PATH }
const PICK = { path: WEBSERIAL_PICK_PATH }
const PICO = { path: 'webserial://0' }
const COM3 = { path: 'COM3' }

describe('where Run goes when nothing is connected', () => {
  it('uses a plugged-in board, the last one first', () => {
    expect(
      pickRunTarget({
        ports: [COM3, { path: 'COM4' }, SIM],
        lastRealPort: 'COM4',
        virtualChosen: false,
        web: false
      })
    ).toEqual({ kind: 'connect', path: 'COM4' })
    expect(
      pickRunTarget({
        ports: [PICO, PICK, SIM],
        lastRealPort: null,
        virtualChosen: true,
        web: true
      })
    ).toEqual({ kind: 'connect', path: 'webserial://0' })
  })

  it('never treats the USB picker as a board', () => {
    expect(
      pickRunTarget({ ports: [PICK, SIM], lastRealPort: null, virtualChosen: false, web: true })
    ).toEqual({ kind: 'ask', reason: 'notfound' })
  })

  it('asks instead of switching to the virtual board', () => {
    expect(
      pickRunTarget({ ports: [SIM], lastRealPort: null, virtualChosen: false, web: false })
    ).toEqual({ kind: 'ask', reason: 'notfound' })
  })

  it('reports a board that was unplugged, even if the virtual board was chosen before', () => {
    expect(
      pickRunTarget({
        ports: [PICK, SIM],
        lastRealPort: 'webserial://0',
        virtualChosen: true,
        web: true
      })
    ).toEqual({ kind: 'ask', reason: 'unplugged' })
  })

  it('goes straight to the virtual board once it was chosen this session', () => {
    expect(
      pickRunTarget({ ports: [PICK, SIM], lastRealPort: null, virtualChosen: true, web: true })
    ).toEqual({ kind: 'connect', path: VIRTUAL_PORT_PATH })
  })

  it('offers only the virtual board where the browser has no USB', () => {
    expect(
      pickRunTarget({ ports: [SIM], lastRealPort: null, virtualChosen: false, web: true })
    ).toEqual({ kind: 'ask', reason: 'nousb' })
  })
})

describe('the session choice and links', () => {
  it('remembers the virtual board for the session', () => {
    const m = new Map<string, string>()
    const store = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k)
    }
    expect(virtualChosen(store)).toBe(false)
    setVirtualChosen(true, store)
    expect(virtualChosen(store)).toBe(true)
    setVirtualChosen(false, store)
    expect(virtualChosen(store)).toBe(false)
  })

  it('reads ?board=virtual from a class link', () => {
    expect(linkWantsVirtual('?board=virtual')).toBe(true)
    expect(linkWantsVirtual('?lesson=3&board=Virtual')).toBe(true)
    expect(linkWantsVirtual('?board=pico')).toBe(false)
    expect(linkWantsVirtual('')).toBe(false)
  })
})

describe('reading the browser', () => {
  it('tells a school policy block from a cancelled chooser', () => {
    expect(isUsbBlocked({ name: 'SecurityError', message: 'Access denied' })).toBe(true)
    expect(isUsbBlocked({ name: 'NotFoundError', message: 'No port selected by the user.' })).toBe(
      false
    )
    expect(
      isPickerCancelled({ name: 'NotFoundError', message: 'No port selected by the user.' })
    ).toBe(true)
  })

  it('shortens the board name for the badge', () => {
    expect(shortBoardName('Raspberry Pi Pico 2 W')).toBe('Pico 2 W')
    expect(shortBoardName('ESP32 DevKit')).toBe('ESP32 DevKit')
    expect(shortBoardName(null)).toBeNull()
  })
})
