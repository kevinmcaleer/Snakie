import { describe, expect, it } from 'vitest'
import { addImportEdit } from '../src/shared/add-import'

describe('addImportEdit (#1597)', () => {
  it('goes after the last import', () => {
    const src = '# Blink\nfrom machine import Pin\nimport time\n\nled = Pin(25)\n'
    expect(addImportEdit(src, 'machine', 'PWM')).toEqual({ line: 4, text: 'from machine import PWM' })
  })
  it('does nothing when it is already imported', () => {
    expect(addImportEdit('from machine import Pin, PWM\n', 'machine', 'PWM')).toBeNull()
    expect(addImportEdit('import time\n', 'time')).toBeNull()
    expect(addImportEdit('from machine import *\n', 'machine', 'ADC')).toBeNull()
  })
  it('goes after leading comments when there are no imports', () => {
    expect(addImportEdit('# Welcome\n#\n\nprint(1)\n', 'gc')).toEqual({ line: 3, text: 'import gc' })
  })
  it('goes after a docstring', () => {
    expect(addImportEdit('"""Robot."""\nx = 1\n', 'gc')).toEqual({ line: 2, text: 'import gc' })
  })
  it('goes first in an empty file', () => {
    expect(addImportEdit('', 'rp2')).toEqual({ line: 1, text: 'import rp2' })
  })
})
