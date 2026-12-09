/**
 * PIO CHALLENGES (epic #1480, "Learning PIO", Kev's pick A, 2026-12-09)
 *
 * A lesson step can set a timing goal ("blink at 2 Hz") that Snakie checks by
 * running the learner's own program in the PIO emulator and measuring the pin,
 * the same numbers the workbench's timing diagram shows. When something is
 * off it says what it measured ("yours takes 32 ms, 16 times too fast"), so
 * the learner knows which way to go. A fenced block in the lesson markdown:
 *
 *     ```pio-challenge
 *     what: blink
 *     pin: 25
 *     period: 0.5 s          (or frequency: 2 Hz)
 *     duty: 50%              (on for half of each period)
 *     shortest: 8.68 us      (the shortest pulse, e.g. one serial bit)
 *     press: 16              (hold GP16 high for a while, like a button)
 *     pushes: 1              (at least this many values reach Python)
 *     tolerance: 5%
 *     button: Check my blink
 *     hint: PIO can't run slower than about 2 kHz…
 *     ---
 *     (one working answer, for "Show me one way")
 *     ```
 *
 * Every key is optional except that there should be something to check. Pure
 * and DOM-free, so tests and the lesson panel share it.
 */
import { readPioFile, type PioProgram } from './assemble'
import { get, put, step, type PioState } from './emulator'
import { setupMachine } from './setup'

export interface PioChallenge {
  /** The word for one period in messages: "blink", "wave". */
  what: string
  pin: number | null
  /** Seconds per period. */
  period: number | null
  /** Fraction of each period the pin is high, 0–1. */
  duty: number | null
  /** Seconds: the shortest high or low pulse. */
  shortest: number | null
  /** A GPIO held high for part of the run, like a pressed button. */
  press: number | null
  /** At least this many values must reach the RX FIFO. */
  pushes: number | null
  /** Allowed error, as a fraction (0.05 = 5%). */
  tolerance: number
  button: string
  hint: string
  /** A working program, for "Show me one way". */
  answer: string
  /** Lines the reader didn't understand (shown to lesson authors). */
  errors: string[]
}

export interface ChallengeCheck {
  ok: boolean
  text: string
}

export interface ChallengeResult {
  passed: boolean
  /** Something stops every check (no program, an error, the wrong pin). */
  problem: string | null
  checks: ChallengeCheck[]
  /** One line for a pass: what was measured. */
  summary: string
  /** Extra advice beside the checks, or null. */
  note: string | null
}

const TIME_UNITS: Record<string, number> = {
  s: 1,
  sec: 1,
  ms: 1e-3,
  us: 1e-6,
  µs: 1e-6,
  μs: 1e-6,
  ns: 1e-9
}
const FREQ_UNITS: Record<string, number> = { hz: 1, khz: 1e3, mhz: 1e6 }

function num(text: string): number {
  return Number(text.replace(/[_,]/g, ''))
}

/** "0.5 s", "250ms", "8.68 µs" → seconds; a bare number is seconds. */
export function parseTime(text: string): number | null {
  const m = /^\s*([\d_.,]+)\s*([a-zµμ]*)\s*$/i.exec(text)
  if (!m) return null
  const unit = m[2] ? TIME_UNITS[m[2].toLowerCase()] : 1
  const v = num(m[1])
  return unit && Number.isFinite(v) && v > 0 ? v * unit : null
}

/** "2 Hz", "1 MHz", "115200" → Hz. */
export function parseFrequency(text: string): number | null {
  const m = /^\s*([\d_.,]+)\s*([a-z]*)\s*$/i.exec(text)
  if (!m) return null
  const unit = m[2] ? FREQ_UNITS[m[2].toLowerCase()] : 1
  const v = num(m[1])
  return unit && Number.isFinite(v) && v > 0 ? v * unit : null
}

function percent(text: string): number | null {
  const m = /^\s*([\d.]+)\s*(%?)\s*$/.exec(text)
  if (!m) return null
  const v = Number(m[1])
  return m[2] || v > 1 ? v / 100 : v
}

function gpio(text: string): number | null {
  const m = /^\s*(?:GP|GPIO)?(\d+)\s*$/i.exec(text)
  return m ? Number(m[1]) & 31 : null
}

export function parsePioChallenge(text: string): PioChallenge {
  const c: PioChallenge = {
    what: 'wave',
    pin: null,
    period: null,
    duty: null,
    shortest: null,
    press: null,
    pushes: null,
    tolerance: 0.05,
    button: 'Check it',
    hint: '',
    answer: '',
    errors: []
  }
  const lines = (text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const cut = lines.findIndex((l) => /^\s*---\s*$/.test(l))
  if (cut >= 0)
    c.answer =
      lines
        .slice(cut + 1)
        .join('\n')
        .replace(/^\n+|\s+$/g, '') + '\n'
  const hints: string[] = []
  for (const line of cut >= 0 ? lines.slice(0, cut) : lines) {
    if (!line.trim()) continue
    const m = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(line)
    if (!m) {
      c.errors.push(line.trim())
      continue
    }
    const key = m[1].toLowerCase()
    const v = m[2].trim()
    const bad = (): void => {
      c.errors.push(line.trim())
    }
    switch (key) {
      case 'what':
        c.what = v || c.what
        break
      case 'pin':
        c.pin = gpio(v) ?? (bad(), null)
        break
      case 'period':
        c.period = parseTime(v) ?? (bad(), null)
        break
      case 'frequency':
      case 'freq': {
        const f = parseFrequency(v)
        if (f) c.period = 1 / f
        else bad()
        break
      }
      case 'duty':
        c.duty = percent(v) ?? (bad(), null)
        break
      case 'shortest':
        c.shortest = parseTime(v) ?? (bad(), null)
        break
      case 'press':
        c.press = gpio(v) ?? (bad(), null)
        break
      case 'pushes':
        c.pushes = /^\d+$/.test(v) ? Number(v) : (bad(), null)
        break
      case 'tolerance':
        c.tolerance = percent(v) ?? (bad(), c.tolerance)
        break
      case 'button':
        c.button = v || c.button
        break
      case 'hint':
        hints.push(v)
        break
      default:
        bad()
    }
  }
  c.hint = hints.join(' ')
  return c
}

/** 0.5 → "0.5 s", 0.032 → "32 ms", 8.68e-6 → "8.68 µs". */
export function formatTime(seconds: number): string {
  const [v, u] =
    seconds >= 0.1
      ? [seconds, 's']
      : seconds >= 1e-4
        ? [seconds * 1e3, 'ms']
        : seconds >= 1e-7
          ? [seconds * 1e6, 'µs']
          : [seconds * 1e9, 'ns']
  return `${Number(v.toPrecision(3))} ${u}`
}

function times(ratio: number): string {
  return ratio >= 10 ? String(Math.round(ratio)) : String(Number(ratio.toFixed(1)))
}

/** The most cycles a check runs: about a second of work at worst. */
export const MAX_CHECK_CYCLES = 3_000_000

const STALL_WORDS: Record<string, string> = {
  'tx-empty': 'it is waiting at pull() for data, and the program never sm.put()s any',
  autopull: 'it is waiting for data, and the program never sm.put()s any',
  'rx-full': 'it is waiting for Python to take a value',
  autopush: 'it is waiting for Python to take a value',
  'wait-gpio': 'it is waiting for a pin to change',
  'wait-irq': 'it is waiting for an IRQ flag',
  'irq-wait': 'it is waiting for an IRQ flag to clear'
}

function pickProgram(
  programs: PioProgram[],
  drives: (p: PioProgram) => boolean
): PioProgram | null {
  return programs.find((p) => !p.error && drives(p)) ?? programs[0] ?? null
}

/** Run the learner's program and measure it against the challenge. */
export function checkPioChallenge(c: PioChallenge, source: string): ChallengeResult {
  const fail = (problem: string): ChallengeResult => ({
    passed: false,
    problem,
    checks: [],
    summary: '',
    note: null
  })
  const file = readPioFile(source ?? '')
  const pinName = c.pin === null ? '' : `GP${c.pin}`
  const prog = pickProgram(file.programs, (p) => {
    if (c.pin === null) return true
    const m = setupMachine(p, file.machines[p.name])
    return m.pins.some((x) => x.gpio === c.pin && x.roles.some((r) => r !== 'in' && r !== 'wait'))
  })
  if (!prog)
    return fail(
      'There is no PIO program in the editor yet. Write one with @rp2.asm_pio, or press Show me one way.'
    )
  if (prog.error) return fail(`Line ${prog.error.line}: ${prog.error.message}`)
  const sm = file.machines[prog.name]
  const setup = setupMachine(prog, sm)
  const cfg = setup.config
  const freq = setup.freq
  if (
    c.pin !== null &&
    !setup.pins.some((x) => x.gpio === c.pin && x.roles.some((r) => r !== 'in' && r !== 'wait'))
  ) {
    return fail(
      `${prog.name} doesn't drive ${pinName} yet. Give its StateMachine set_base=Pin(${c.pin}) (or sideset_base, or out_base), matching how the program changes the pin.`
    )
  }

  // How long to run: four and a half periods, or plenty for a pulse.
  const want = c.period ? Math.ceil(c.period * freq * 4.5) + 64 : 200_000
  const total = Math.min(MAX_CHECK_CYCLES, want)
  const puts = file.puts[prog.name] ?? []
  const bit = c.pin ?? 0
  let s: PioState = setup.initial
  let putsUsed = 0
  let pushes = 0
  let pushedAfterPress = 0
  let level = c.pin === null ? 0 : ((s.pinOut & s.pinDir) >>> bit) & 1
  const edges: { cycle: number; level: number }[] = []
  let ran = 0
  for (; ran < total; ran++) {
    const pressed = c.press !== null && ran >= total * 0.1 && ran < total * 0.5
    const ext = pressed ? (1 << c.press!) >>> 0 : 0
    s = step(cfg, s, ext).state
    if (s.stall && (s.stall.kind === 'tx-empty' || s.stall.kind === 'autopull') && puts.length) {
      s = put(cfg, s, puts[putsUsed++ % puts.length].value) ?? s
    }
    while (s.rx.length) {
      const g = get(s)
      if (!g) break
      s = g.state
      pushes++
      if (c.press === null || ran >= total * 0.1) pushedAfterPress++
    }
    if (c.pin !== null) {
      const l = ((s.pinOut & s.pinDir) >>> bit) & 1
      if (l !== level) {
        edges.push({ cycle: ran, level: l })
        level = l
        if (c.period && edges.length >= 10) break
      }
    }
  }
  const window = ran / freq
  const checks: ChallengeCheck[] = []
  const notes: string[] = []

  const rises = edges.filter((e) => e.level === 1).map((e) => e.cycle)
  const highs: number[] = []
  const lows: number[] = []
  for (let i = 1; i < edges.length; i++) {
    const d = edges[i].cycle - edges[i - 1].cycle
    if (edges[i - 1].level === 1) highs.push(d)
    else lows.push(d)
  }
  const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length
  const waves = rises.length >= 2 && highs.length >= 1 && lows.length >= 1

  if (c.pin !== null && (c.period !== null || c.duty !== null || c.shortest !== null)) {
    if (waves) {
      checks.push({ ok: true, text: `${pinName} turns on and off` })
    } else {
      const stall = s.stall ? STALL_WORDS[s.stall.kind] : null
      const why = stall
        ? `: ${stall}`
        : edges.length === 0
          ? ` in the first ${formatTime(window)} (${ran.toLocaleString('en')} cycles at ${freq.toLocaleString('en')} Hz)`
          : `: it changed ${edges.length === 1 ? 'once' : `${edges.length} times`} in ${formatTime(window)}, then stayed ${level ? 'on' : 'off'}`
      checks.push({
        ok: false,
        text: `${pinName} ${edges.length === 0 ? "doesn't change" : "doesn't keep turning on and off"}${why}.`
      })
      if (c.period && ran >= MAX_CHECK_CYCLES && freq > 1e6)
        notes.push(
          `A lower freq= makes it easier to see: at ${freq.toLocaleString('en')} Hz that is a lot of cycles.`
        )
    }
  }

  const period = waves ? (rises[rises.length - 1] - rises[0]) / (rises.length - 1) / freq : null
  const high = highs.length ? avg(highs) / freq : null
  const low = lows.length ? avg(lows) / freq : null

  if (c.duty !== null && c.pin !== null) {
    const name =
      Math.abs(c.duty - 0.5) < 0.005
        ? "It's on as long as it's off"
        : `It's on for ${Math.round(c.duty * 100)}% of each ${c.what}`
    if (high === null || low === null) {
      checks.push({ ok: false, text: `${name}: needs ${pinName} to turn on and off first.` })
    } else {
      const frac = high / (high + low)
      const ok = Math.abs(frac - c.duty) <= Math.max(c.tolerance, 0.02)
      checks.push({
        ok,
        text: ok
          ? name
          : `${name}. Yours is on for ${formatTime(high)} and off for ${formatTime(low)} (${Math.round(frac * 100)}% on).`
      })
    }
  }

  if (c.period !== null && c.pin !== null) {
    const goal = `One ${c.what} takes ${formatTime(c.period)}`
    if (period === null) {
      const slow = rises.length < 2 && ran >= want - 1
      checks.push({
        ok: false,
        text: slow
          ? `${goal}. Yours didn't finish one in ${formatTime(window)}, so it's too slow.`
          : `${goal}: needs ${pinName} to turn on and off first.`
      })
    } else {
      const ratio = period / c.period
      const ok = Math.abs(ratio - 1) <= c.tolerance
      checks.push({
        ok,
        text: ok
          ? `${goal} (yours: ${formatTime(period)})`
          : ratio < 1
            ? `${goal}. Yours takes ${formatTime(period)}, ${ratio > 0.5 ? `${Math.round((1 - ratio) * 100)}% too fast` : `${times(1 / ratio)} times too fast`}.`
            : `${goal}. Yours takes ${formatTime(period)}, ${ratio < 2 ? `${Math.round((ratio - 1) * 100)}% too slow` : `${times(ratio)} times too slow`}.`
      })
    }
  }

  if (c.shortest !== null && c.pin !== null) {
    const goal = `The shortest pulse lasts ${formatTime(c.shortest)}`
    const all = [...highs, ...lows]
    if (!all.length) {
      checks.push({ ok: false, text: `${goal}: needs ${pinName} to turn on and off first.` })
    } else {
      const got = Math.min(...all) / freq
      const ratio = got / c.shortest
      const ok = Math.abs(ratio - 1) <= c.tolerance
      checks.push({
        ok,
        text: ok
          ? `${goal} (yours: ${formatTime(got)})`
          : `${goal}. Yours is ${formatTime(got)}, ${ratio < 1 ? 'too short' : 'too long'}.`
      })
    }
  }

  if (c.pushes !== null) {
    const got = c.press !== null ? pushedAfterPress : pushes
    const ok = got >= c.pushes
    const what = c.press !== null ? ` when GP${c.press} goes high` : ''
    checks.push({
      ok,
      text: ok
        ? `It sends a value to Python${what}`
        : `It should send a value to Python${what}, with push(). ${pushes ? `It sent ${pushes}, at the wrong time.` : 'Nothing arrived.'}`
    })
  }

  if (!checks.length) return fail('This challenge has nothing to check yet.')
  const passed = checks.every((x) => x.ok)
  const parts: string[] = []
  if (high !== null && low !== null && c.duty !== null)
    parts.push(`${formatTime(high)} on, ${formatTime(low)} off`)
  else if (period !== null && c.period !== null)
    parts.push(`one ${c.what} every ${formatTime(period)}`)
  return {
    passed,
    problem: null,
    note: notes.length && !passed ? notes.join(' ') : null,
    checks,
    summary: passed
      ? `You did it.${parts.length ? ` ${parts.join(', ')}, measured on the timing diagram.` : ''}`
      : ''
  }
}

/** What the learner is aiming for, before anything is checked. */
export function challengeGoals(c: PioChallenge): string[] {
  const pin = c.pin === null ? null : `GP${c.pin}`
  const goals: string[] = []
  if (pin && (c.period !== null || c.duty !== null || c.shortest !== null))
    goals.push(`${pin} turns on and off`)
  if (pin && c.duty !== null)
    goals.push(
      Math.abs(c.duty - 0.5) < 0.005
        ? "It's on as long as it's off"
        : `It's on for ${Math.round(c.duty * 100)}% of each ${c.what}`
    )
  if (pin && c.period !== null) goals.push(`One ${c.what} takes ${formatTime(c.period)}`)
  if (pin && c.shortest !== null) goals.push(`The shortest pulse lasts ${formatTime(c.shortest)}`)
  if (c.pushes !== null)
    goals.push(
      `It sends a value to Python${c.press !== null ? ` when GP${c.press} goes high` : ''}`
    )
  return goals
}
