import { describe, expect, it } from 'vitest'
import { bootDriveName, checkBootDrive, chunks, rp2ChipFor } from '../src/shared/guided-flash'
import { boardProfile } from '../src/shared/board-profiles'

const INFO_2040 = 'UF2 Bootloader v3.0\nModel: Raspberry Pi RP2\nBoard-ID: RPI-RP2\n'
const INFO_2350 = 'UF2 Bootloader v1.0\nModel: Raspberry Pi RP2350\nBoard-ID: RP2350\n'

describe('guided flashing', () => {
  it('knows which chip a board is', () => {
    expect(rp2ChipFor(boardProfile('pico'))).toBe('rp2040')
    expect(rp2ChipFor(boardProfile('pico-w'))).toBe('rp2040')
    expect(rp2ChipFor(boardProfile('pico2'))).toBe('rp2350')
    expect(rp2ChipFor(boardProfile('pico2-w'))).toBe('rp2350')
    expect(bootDriveName('rp2040')).toBe('RPI-RP2')
  })
  it('accepts the right boot drive', () => {
    expect(checkBootDrive('RPI-RP2', INFO_2040, 'rp2040').ok).toBe(true)
    expect(checkBootDrive('RP2350', INFO_2350, 'rp2350').ok).toBe(true)
  })
  it('refuses a folder that is not a UF2 drive', () => {
    const r = checkBootDrive('Downloads', null, 'rp2040')
    expect(r.ok).toBe(false)
    expect(r.problem).toMatch(/Downloads isn't the board's drive/)
  })
  it('refuses the other RP2 chip', () => {
    expect(checkBootDrive('RP2350', INFO_2350, 'rp2040').problem).toMatch(/RP2350 board/)
    expect(checkBootDrive('RPI-RP2', INFO_2040, 'rp2350').ok).toBe(false)
  })
  it('refuses another vendor UF2 drive', () => {
    const r = checkBootDrive('FEATHERBOOT', 'Model: Adafruit Feather\nBoard-ID: SAMD21G18A-Feather-v0\n', 'rp2040')
    expect(r.ok).toBe(false)
  })
  it('splits a write into progress pieces', () => {
    expect(chunks(150, 64)).toEqual([[0, 64], [64, 128], [128, 150]])
  })
})
