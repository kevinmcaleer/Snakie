import { describe, expect, it } from 'vitest'
import { changeLabel, planCodeChange } from '../src/renderer/src/lib/ai-apply'

const FILE = `from machine import Pin
from time import sleep

led = Pin("LED", Pin.OUT)
count = 0

while True:
    led.toggle()
    print("blink", count)
    sleep(0.5)
    count = cuont + 1
`

describe('planCodeChange (#1407)', () => {
  it('changes only the line a one-line fix is for, keeping its indent', () => {
    const c = planCodeChange(FILE, 'count = count + 1')
    expect(c).toEqual({ kind: 'lines', from: 11, to: 11, text: '    count = count + 1' })
    expect(changeLabel(c)).toBe('Change line 11')
  })

  it('matches a few lines and keeps the block shape', () => {
    const c = planCodeChange(FILE, '    led.toggle()\n    print("blink", count)\n    sleep(0.25)\n')
    expect(c).toEqual({
      kind: 'lines',
      from: 8,
      to: 10,
      text: '    led.toggle()\n    print("blink", count)\n    sleep(0.25)'
    })
    expect(changeLabel(c)).toBe('Change lines 8 to 10')
  })

  it('treats a whole program as the file', () => {
    const fixed = FILE.replace('cuont', 'count')
    const c = planCodeChange(FILE, fixed)
    expect(c.kind).toBe('file')
    expect(changeLabel(c, 'main.py')).toBe('Replace main.py')
  })

  it('says when the block is already there', () => {
    expect(planCodeChange(FILE, 'led = Pin("LED", Pin.OUT)').kind).toBe('same')
  })

  it('puts unrelated code in at the cursor rather than overwriting', () => {
    const c = planCodeChange(FILE, 'import network\nwlan = network.WLAN(network.STA_IF)')
    expect(c.kind).toBe('insert')
    expect(changeLabel(c)).toBe('Put in at the cursor')
  })

  it('fills an empty file', () => {
    expect(planCodeChange('\n', 'print("hi")').kind).toBe('file')
  })
})
