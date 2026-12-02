/**
 * LIVE PIN STATE FROM THE SIMULATOR (#1318, #1362).
 *
 * The simulated `machine` module (sim-machine.ts) calls `machine._watch` on
 * every pin change. {@link PIN_WATCH_PY} points that at a `print` of a short
 * OSC escape, and {@link PinEventStream} takes those escapes back out of the
 * output, so the console only ever sees the program's own text. Shared by the
 * lesson embeds and the app's simulated device (desktop and web).
 */

/** What the simulator says a pin is doing. */
export interface PinEvent {
  /** `p`: a digital level (0 or 1). `w`: a PWM duty, 0 to 65535. `x`: one
   *  NeoPixel's colour, 0xRRGGBB, with `pin` as `<data pin>#<index>`. */
  kind: 'p' | 'w' | 'x'
  /** The pin as the program named it: `15`, `GP15`, `LED`; `12#0` for a pixel. */
  pin: string
  value: number
}

const MARK = '\x1b]7373;'
const END = '\x07'
/** A pin message is short; a longer unfinished one is not ours. */
const MAX_PENDING = 96

/**
 * The simulated `machine` module is asked to report pin changes on stdout
 * ({@link PIN_WATCH_PY}), as OSC escapes: `ESC ] 7373 ; kind ; pin ; value BEL`.
 * This takes them back out of the stream, across chunk boundaries, so the
 * terminal only ever sees the program's own output.
 */
export class PinEventStream {
  private pending = ''

  push(chunk: string): { text: string; events: PinEvent[] } {
    let data = this.pending + chunk
    this.pending = ''
    const events: PinEvent[] = []
    let text = ''
    for (;;) {
      const at = data.indexOf(MARK)
      if (at < 0) break
      const end = data.indexOf(END, at)
      if (end < 0) {
        if (data.length - at > MAX_PENDING) break
        text += data.slice(0, at)
        this.pending = data.slice(at)
        return { text, events }
      }
      text += data.slice(0, at)
      const [kind, pin, value] = data.slice(at + MARK.length, end).split(';')
      const n = Number(value)
      if ((kind === 'p' || kind === 'w' || kind === 'x') && pin && Number.isFinite(n)) events.push({ kind, pin, value: n })
      data = data.slice(end + 1)
    }
    // Hold back a tail that may be the start of a message.
    for (let keep = Math.min(MARK.length - 1, data.length); keep > 0; keep--) {
      if (MARK.startsWith(data.slice(data.length - keep))) {
        this.pending = data.slice(data.length - keep)
        data = data.slice(0, data.length - keep)
        break
      }
    }
    return { text: text + data, events }
  }
}

/**
 * Turns the reporting on. Run once per interpreter, captured, so it prints
 * nothing and leaves no name behind in the REPL.
 */
export const PIN_WATCH_PY = `
def __snakie_watch_pins():
    import machine
    def tell(kind, pin, value):
        print('\\x1b]7373;%s;%s;%s\\x07' % (kind, pin, value), end='')
    machine._watch = tell
__snakie_watch_pins()
del __snakie_watch_pins
`
