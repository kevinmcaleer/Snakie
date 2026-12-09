/**
 * Runs a program on the simulator so that Stop always wins.
 * =============================================================================
 *
 * A sim run is two requests to the interpreter: the pin watch (#1362), then the
 * program itself. Both queue behind whatever the interpreter is doing. Press
 * Run while a program loops and the new pin watch waits behind the loop; press
 * Stop and the reboot rejects that pin watch, which the run swallowed, so it
 * went on to send the program to the FRESH interpreter. The program came back
 * after Stop, without its pin watch (a dark board LED), and the toolbar had
 * already flipped to Reset, whose Ctrl-D the busy interpreter never reads.
 *
 * So every run carries a generation number. Stop bumps it, and a run that sees
 * a newer generation after any await gives up instead of sending its program.
 * And a Run while a program is running replaces it, the way a board's Run
 * interrupts the old program first, rather than queueing behind a loop that
 * never ends.
 *
 * Shared by the web worker device and the desktop SimulatedDevice.
 */
import { PIN_WATCH_PY } from './sim-pins'
import { bridgeAsmThumb } from './thumb/bridge'

/** The slice of a sim runtime a run needs. */
export interface SimRunTarget {
  runCaptured(code: string): Promise<string>
  runStream(code: string): Promise<void>
  /** Idle: a gentle Ctrl-C. Busy: reboot the interpreter. */
  interrupt(): Promise<void>
}

export interface SimRunHooks {
  /** The program is about to be sent (the demo telemetry gate's `begin`). */
  onStart?: (code: string) => void
  /** This run's program finished or was stopped (the gate's `end`). */
  onEnd?: () => void
}

export class SimProgramRunner {
  private gen = 0
  /** A program of the CURRENT generation is executing on the interpreter. */
  private active = false

  /** True while a program sent by {@link run} is executing. */
  get running(): boolean {
    return this.active
  }

  async run(target: SimRunTarget, code: string, hooks: SimRunHooks = {}): Promise<void> {
    const gen = ++this.gen
    // A Run while a program runs replaces it: queued behind a `while True:` the
    // new program would never start.
    if (this.active) {
      this.active = false
      await target.interrupt()
    }
    if (gen !== this.gen) return
    // Ask the simulated `machine` module to report its pins (#1362). Before
    // every run: Stop restarts the interpreter, which forgets it.
    await target.runCaptured(PIN_WATCH_PY).catch(() => undefined)
    // Stopped (or replaced) while the pin watch waited: don't send the program.
    if (gen !== this.gen) return
    this.active = true
    hooks.onStart?.(code)
    try {
      // asm_thumb functions become calls into Snakie's Arm emulator (#1471):
      // the WebAssembly MicroPython has no inline assembler of its own.
      await target.runStream(bridgeAsmThumb(code))
    } finally {
      // A newer run owns the interpreter (and the gate) now: leave both alone.
      if (gen === this.gen) {
        this.active = false
        hooks.onEnd?.()
      }
    }
  }

  /** Stop: any run still on its way to the interpreter gives up. Call this
   *  BEFORE interrupting the runtime. */
  stop(): void {
    this.gen++
    this.active = false
  }
}
