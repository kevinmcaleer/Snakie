import { describe, it, expect } from 'vitest'
import { createConsoleBuffer } from '../src/renderer/src/store/console-buffer'

/**
 * The popped-out console seeds itself from this buffer. With a program (or the
 * virtual board's demo) feeding the instruments, `SNK` telemetry used to fill
 * all 500 retained lines, so the pop-out opened completely black.
 */
describe('console buffer', () => {
  it('keeps real output when telemetry floods the stream', () => {
    const buf = createConsoleBuffer(500)
    buf.push('MicroPython v1.24.0 on 2024-10-25; Raspberry Pi Pico 2 W with RP2350\r\n')
    buf.push('Type "help()" for more information.\r\n>>> ')
    for (let i = 0; i < 2000; i++) buf.push(`SNK ENC enc ${i}\nSNK SCOPE ch1 0.99${i % 10}\n`)
    const all = buf.getAll()
    expect(all).toContain('MicroPython v1.24.0')
    expect(all).toContain('>>> ')
    expect(all).not.toContain('SNK')
  })

  it('drops telemetry and control lines split across chunks', () => {
    const buf = createConsoleBuffer()
    buf.push('hello\nSN')
    buf.push('K PLOT temp=22.4\nSNKCMD stop\nworld\n')
    expect(buf.getAll()).toBe('hello\nworld')
  })

  it('still bounds what it keeps', () => {
    const buf = createConsoleBuffer(3)
    buf.push('a\nb\nc\nd\ne\n')
    expect(buf.getAll()).toBe('c\nd\ne')
  })

  it('returns only the output since Run', () => {
    const buf = createConsoleBuffer()
    buf.push('old line\n')
    buf.markRun()
    buf.push('SNK METER adc0 1.8 V\nnew line\n')
    expect(buf.getSinceRun()).toBe('new line')
  })
})
