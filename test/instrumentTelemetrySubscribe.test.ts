import { describe, it, expect } from 'vitest'
import { splitTelemetryLines } from '../src/renderer/src/components/instrument-telemetry-subscribe'

describe('splitTelemetryLines', () => {
  it('splits complete newline-terminated lines and carries no remainder', () => {
    const { lines, rest } = splitTelemetryLines('', 'SNK IMU b 1 2 3\nSNK DIST d 100\n')
    expect(lines).toEqual(['SNK IMU b 1 2 3', 'SNK DIST d 100'])
    expect(rest).toBe('')
  })

  it('carries an unfinished final line as the remainder', () => {
    const { lines, rest } = splitTelemetryLines('', 'SNK ENC e 5\nSNK BTN go ')
    expect(lines).toEqual(['SNK ENC e 5'])
    expect(rest).toBe('SNK BTN go ')
  })

  it('prepends the carried buffer so a line split across chunks rejoins', () => {
    const first = splitTelemetryLines('', 'SNK WIFI Home_')
    expect(first.lines).toEqual([])
    expect(first.rest).toBe('SNK WIFI Home_')
    const second = splitTelemetryLines(first.rest, 'Net -40 6 WPA2\n')
    expect(second.lines).toEqual(['SNK WIFI Home_Net -40 6 WPA2'])
    expect(second.rest).toBe('')
  })

  it('normalises CRLF and bare CR newlines', () => {
    const { lines, rest } = splitTelemetryLines('', 'SNK I2C 0x3C\r\nSNK BT a ? -50\rSNK ')
    expect(lines).toEqual(['SNK I2C 0x3C', 'SNK BT a ? -50'])
    expect(rest).toBe('SNK ')
  })

  it('emits an empty line for a blank row but never drops it', () => {
    const { lines, rest } = splitTelemetryLines('', '\nSNK SCOPE pwm 0.5\n')
    expect(lines).toEqual(['', 'SNK SCOPE pwm 0.5'])
    expect(rest).toBe('')
  })
})

import { afterReplPrompt, isTelemetry, parseTelemetry } from '../src/renderer/src/components/instrument-telemetry'
import { parseDistance } from '../src/renderer/src/components/range-telemetry'
import { parseImu } from '../src/renderer/src/components/imu-logic'

/**
 * The first thing a program prints after connecting lands on the line the REPL
 * prompt is waiting on, so its first reading arrives as `>>> SNK …`.
 */
describe('a reading on the same line as the REPL prompt', () => {
  it('is still a reading', () => {
    expect(isTelemetry('>>> SNK SERVO 0 90')).toBe(true)
    expect(parseTelemetry('>>> SNK SERVO bus1 240')).toEqual({ kind: 'servo', pin: 'bus1', angle: 240 })
    expect(parseTelemetry('>>> >>> SNK SERVO 16 45')).toEqual({ kind: 'servo', pin: '16', angle: 45 })
    expect(parseTelemetry('... SNK SERVO 16 45')).toEqual({ kind: 'servo', pin: '16', angle: 45 })
  })

  it('reaches the stream split the way the virtual board sends it', () => {
    let { lines, rest } = splitTelemetryLines('', 'Type "help()" for more information.\r\n>>> ')
    expect(lines.map(parseTelemetry).filter(Boolean)).toEqual([])
    ;({ lines, rest } = splitTelemetryLines(rest, 'SNK SERVO bus1 240\nhip at 240\n'))
    expect(lines.map(parseTelemetry).filter(Boolean)).toEqual([{ kind: 'servo', pin: 'bus1', angle: 240 }])
  })

  it('is read by the range and motion parsers too', () => {
    expect(parseDistance('>>> SNK DIST front 120')).not.toBeNull()
    expect(parseDistance('SNK DIST front 120')).toEqual(parseDistance('>>> SNK DIST front 120'))
    expect(parseImu('>>> SNK IMUQ a 1 0 0 0')).toEqual(parseImu('SNK IMUQ a 1 0 0 0'))
  })

  it('leaves ordinary output alone', () => {
    expect(isTelemetry('>>> print("SNK")')).toBe(false)
    expect(isTelemetry('hello SNK SERVO 0 90')).toBe(false)
    expect(afterReplPrompt('  hello')).toBe('hello')
    expect(afterReplPrompt('>>>x')).toBe('>>>x')
  })
})
