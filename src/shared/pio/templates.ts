/**
 * PIO STARTER TEMPLATES (epic #1480, "Learning PIO", Kev's pick A, 2026-12-09)
 *
 * Whole programs that already work, shown at the top of the Commands view.
 * Each one says what it does and which lines to change to make it yours
 * (the pin, the speed, the colours), so nobody has to write PIO from a blank
 * page. The programs are the bundled examples (src/renderer/src/examples);
 * a change points at a line by the text on it, so the line numbers follow
 * the file if it is edited.
 */

export interface PioTemplateChange {
  /** Text on the line to change (the first line that contains it). */
  find: string
  /** What to change there and why, in plain words. `code` is allowed. */
  what: string
}

export interface PioTemplate {
  /** The bundled example it opens: `snakie:open-example/<example>`. */
  example: string
  title: string
  /** One or two sentences: what it does, and what it is for. */
  summary: string
  /** The pins it uses, for the list. */
  pins: string
  changes: PioTemplateChange[]
}

export const PIO_TEMPLATES: readonly PioTemplate[] = [
  {
    example: 'pio_blink',
    title: 'Blink an LED',
    summary:
      'The smallest useful PIO program: the LED blinks on its own while your Python does something else.',
    pins: 'GP25 (the Pico LED)',
    changes: [
      {
        find: 'set_base=Pin(25)',
        what: 'The LED pin. On a Pico W or Pico 2 W use `Pin(15)` and wire an LED to GP15.'
      },
      {
        find: 'freq=2000',
        what: 'The speed. Double `freq` and it blinks twice as fast (2000 to 100,000,000).'
      },
      {
        find: 'set(pins, 1)',
        what: 'How long it stays on: each `nop() [31]` line after this adds 32 cycles.'
      }
    ]
  },
  {
    example: 'pio_square_wave',
    title: 'Square wave',
    summary:
      'An exact 1 MHz square wave on a pin, with none of the wobble a Python loop has. Good for clocking other chips.',
    pins: 'GP15',
    changes: [
      { find: 'set_base=Pin(15)', what: 'The output pin.' },
      {
        find: 'freq=2_000_000',
        what: 'The wave is half of `freq`: 2,000,000 gives 1 MHz, 200,000 gives 100 kHz.'
      }
    ]
  },
  {
    example: 'pio_pwm',
    title: 'Dim an LED (PWM)',
    summary:
      'Pulse-width modulation: send a brightness from 0 to 31 and PIO keeps the LED at that level.',
    pins: 'GP25 (the Pico LED)',
    changes: [
      {
        find: 'sideset_base=Pin(25)',
        what: 'The LED pin. On a Pico W or Pico 2 W use `Pin(15)` and wire an LED to GP15.'
      },
      {
        find: 'sm.put(8)',
        what: 'The brightness, 0 (off) to 31. Call `sm.put()` again at any time to change it.'
      },
      {
        find: 'set(y, 31)',
        what: 'The number of steps. A bigger number gives finer levels but a slower flicker.'
      }
    ]
  },
  {
    example: 'pio_pulse_in',
    title: 'Measure a pulse',
    summary:
      'Times how long a pin stays high, to the microsecond, and hands the count to Python. Use it for buttons, sensors and remote-control receivers.',
    pins: 'GP16 (in)',
    changes: [
      {
        find: 'in_base=Pin(16)',
        what: 'The input pin. Change both `in_base` and `jmp_pin`, and the `Pin(16, ...)` line above.'
      },
      {
        find: 'freq=1_000_000',
        what: 'The resolution: each count is 2 cycles, so 2 µs at 1 MHz. A faster `freq` measures shorter pulses.'
      },
      {
        find: 'count * 2',
        what: 'Turns the count into microseconds. Change the `2` if you change `freq`.'
      }
    ]
  },
  {
    example: 'pio_neopixel',
    title: 'LED strip: WS2812',
    summary:
      'Drives NeoPixel (WS2812) LEDs. PIO makes the exact short and long pulses; Python only says the colours.',
    pins: 'GP22 (data)',
    changes: [
      { find: 'sideset_base=Pin(22)', what: 'The pin wired to the strip’s data in (DIN).' },
      {
        find: 'sm.put(0x00FF00, 8)',
        what: 'One `sm.put()` per LED, in order along the strip. Colours are `0xGGRRBB`: green first.'
      },
      {
        find: 'T1 = 2',
        what: 'The pulse lengths `T1`, `T2`, `T3`. Leave them unless your LEDs are a different chip.'
      }
    ]
  },
  {
    example: 'pio_dotstar',
    title: 'LED strip: DotStar',
    summary:
      'Drives DotStar (APA102) LEDs, which have a clock wire as well as data, so the timing is relaxed and fast.',
    pins: 'GP2 (clock), GP3 (data)',
    changes: [
      {
        find: 'out_base=Pin(3)',
        what: 'The data pin (`out_base`) and the clock pin (`sideset_base`).'
      },
      {
        find: 'sm.put(0xFF0000FF)',
        what: 'One `sm.put()` per LED: `0xFF`, then blue, green, red. Lower the first `FF` (to `E1`–`FF`) to dim it.'
      },
      {
        find: 'sm.put(0xFFFFFFFF)',
        what: 'The end frame. For a long strip, send one more of these for every 64 LEDs.'
      }
    ]
  },
  {
    example: 'pio_uart_tx',
    title: 'Serial out (UART)',
    summary:
      'Sends text as serial, like a spare UART on any pin. Connect it to a USB-serial adapter or another board.',
    pins: 'GP0 (TX)',
    changes: [
      {
        find: 'sideset_base=Pin(0)',
        what: 'The TX pin. Change both `sideset_base` and `out_base`.'
      },
      {
        find: 'freq=8 * 115200',
        what: 'The baud rate is `freq` ÷ 8: use `8 * 9600` for 9600 baud.'
      },
      { find: 'for c in', what: 'What it sends. Each `sm.put()` sends one byte.' }
    ]
  }
]

export const PIO_TEMPLATE_PREFIX = 'tpl:'

/** The template a Commands-view pick names (`tpl:<example>`), if it is one. */
export function findPioTemplate(key: string | null | undefined): PioTemplate | undefined {
  if (!key?.startsWith(PIO_TEMPLATE_PREFIX)) return undefined
  const id = key.slice(PIO_TEMPLATE_PREFIX.length)
  return PIO_TEMPLATES.find((t) => t.example === id)
}

/** The 1-based line of `code` a change points at, or null when it is gone. */
export function templateChangeLine(code: string, change: PioTemplateChange): number | null {
  const i = code.split('\n').findIndex((l) => l.includes(change.find))
  return i < 0 ? null : i + 1
}

/** Templates whose title, summary or pins match a search, in order. */
export function filterPioTemplates(query: string): PioTemplate[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...PIO_TEMPLATES]
  return PIO_TEMPLATES.filter((t) =>
    `${t.title} ${t.summary} ${t.pins} ${t.example}`.toLowerCase().includes(q)
  )
}
