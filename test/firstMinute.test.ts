import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  COFFEE_MIN_RUNS,
  FIRST_SEEN_KEY,
  LEGACY_FIRST_SEEN,
  RUN_COUNT_KEY,
  beginSession,
  bumpRunCount,
  dayStamp,
  holdForFirstRun,
  inviteRun,
  readRunCount,
  shouldNudgeCoffee,
  type KeyStore
} from '../src/renderer/src/lib/first-minute'
import { STATUS_TIPS, tipsFor, type StatusTip } from '../src/renderer/src/components/status-tips'
import { isPlotPrint } from '../src/renderer/src/components/Plotter.parse'
import { defaultVisibility } from '../src/renderer/src/components/instruments-registry'

/**
 * The quiet first minute (#1361): telling a brand-new user apart, holding the
 * coffee nudge and the simulator callout back, beginner-only tips, and the
 * folded Plotter that unfolds when the program prints numbers.
 */

function memStore(init: Record<string, string> = {}): KeyStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(init))
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    get length() {
      return data.size
    },
    key: (i) => [...data.keys()][i] ?? null
  }
}

const NOV_29 = new Date(2026, 10, 29, 11, 0)

describe('beginSession', () => {
  it('a machine Snakie has never stored anything on is a first session', () => {
    const store = memStore()
    expect(beginSession(store, NOV_29)).toEqual({ firstSession: true, firstSeen: '2026-11-29' })
    expect(store.getItem(FIRST_SEEN_KEY)).toBe('2026-11-29')
  })

  it('the next page load is not a first session, even on the same day', () => {
    const store = memStore()
    beginSession(store, NOV_29)
    expect(beginSession(store, NOV_29)).toEqual({ firstSession: false, firstSeen: '2026-11-29' })
  })

  it('someone who used Snakie before the rule shipped is not new', () => {
    const store = memStore({ 'snakie.layout.workspaces': '{}' })
    expect(beginSession(store, NOV_29)).toEqual({
      firstSession: false,
      firstSeen: LEGACY_FIRST_SEEN
    })
    expect(store.getItem(FIRST_SEEN_KEY)).toBe(LEGACY_FIRST_SEEN)
  })

  it("other sites' keys on the same origin do not count as Snakie having been used", () => {
    expect(beginSession(memStore({ other: '1' }), NOV_29).firstSession).toBe(true)
  })

  it('blocked storage reads as a returning user, so nothing is held back forever', () => {
    const broken: KeyStore = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => undefined,
      length: 0,
      key: () => null
    }
    expect(beginSession(broken, NOV_29).firstSession).toBe(false)
  })

  it('dayStamp pads and orders as text', () => {
    expect(dayStamp(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect('2026-01-05' < '2026-11-29').toBe(true)
  })
})

describe('run count', () => {
  it('starts at zero and counts up', () => {
    const store = memStore()
    expect(readRunCount(store)).toBe(0)
    expect(bumpRunCount(store)).toBe(1)
    expect(bumpRunCount(store)).toBe(2)
    expect(store.getItem(RUN_COUNT_KEY)).toBe('2')
  })

  it('garbage reads as zero', () => {
    expect(readRunCount(memStore({ [RUN_COUNT_KEY]: 'lots' }))).toBe(0)
  })
})

describe('shouldNudgeCoffee', () => {
  const base = {
    nudged: false,
    firstSession: false,
    firstSeen: '2026-11-29',
    today: '2026-11-30',
    runs: COFFEE_MIN_RUNS
  }

  it('appears on a later day after a few runs', () => {
    expect(shouldNudgeCoffee(base)).toBe(true)
  })

  it('never in the first session, however many runs', () => {
    expect(shouldNudgeCoffee({ ...base, firstSession: true, runs: 50 })).toBe(false)
  })

  it('not on the first day, even in a second session', () => {
    expect(shouldNudgeCoffee({ ...base, today: '2026-11-29' })).toBe(false)
  })

  it('not before a few runs have worked', () => {
    expect(shouldNudgeCoffee({ ...base, runs: COFFEE_MIN_RUNS - 1 })).toBe(false)
  })

  it('once ever', () => {
    expect(shouldNudgeCoffee({ ...base, nudged: true })).toBe(false)
  })
})

describe('holdForFirstRun (the simulated-device callout)', () => {
  it('waits for the first Run in the first session', () => {
    expect(holdForFirstRun(true, false)).toBe(true)
    expect(holdForFirstRun(true, true)).toBe(false)
  })

  it('never holds for a returning user', () => {
    expect(holdForFirstRun(false, false)).toBe(false)
  })
})

describe('beginner tips', () => {
  it('the first session sees only beginner tips, and there are some', () => {
    const tips = tipsFor(true)
    expect(tips.length).toBeGreaterThanOrEqual(3)
    expect(tips.every((t) => t.beginner)).toBe(true)
  })

  it('covers Run, Stop and Learn, and never the Part Editor', () => {
    const text = tipsFor(true)
      .map((t) => t.text)
      .join('\n')
    expect(text).toMatch(/Run/)
    expect(text).toMatch(/Stop/)
    expect(text).toMatch(/Learn/)
    expect(text).not.toMatch(/Part Editor/)
  })

  it('everyone else gets the whole list', () => {
    expect(tipsFor(false)).toBe(STATUS_TIPS)
  })

  it('falls back to the whole list when nothing is marked beginner', () => {
    const plain: StatusTip[] = [{ text: 'a' }, { text: 'b' }]
    expect(tipsFor(true, plain)).toBe(plain)
  })

  it('the YAML flag is spelled the way the parser reads it', () => {
    const raw = readFileSync(
      fileURLToPath(new URL('../src/renderer/src/components/status-tips.yaml', import.meta.url)),
      'utf-8'
    )
    const flags = raw.split('\n').filter((l) => /^\s+beginner:/.test(l))
    expect(flags.length).toBe(tipsFor(true).length)
    expect(flags.every((l) => l.trim() === 'beginner: true')).toBe(true)
  })
})

describe('isPlotPrint (what unfolds a folded Plotter)', () => {
  it('numbers and labelled numbers are plot data', () => {
    expect(isPlotPrint('21.5')).toBe(true)
    expect(isPlotPrint('1, 2, 3')).toBe(true)
    expect(isPlotPrint('temp:21.4 humidity:48')).toBe(true)
  })

  it('prose with a number in it is not', () => {
    expect(isPlotPrint('Blinked 5 times')).toBe(false)
    expect(isPlotPrint('MicroPython v1.28.0 on 2026-04-06; JS with Emscripten')).toBe(false)
  })

  it("the simulator's own telemetry, pin probes and prompts are never counted", () => {
    expect(isPlotPrint('SNK PLOT temp=22 light=500')).toBe(false)
    expect(isPlotPrint('<<SNKV>>0:1')).toBe(false)
    expect(isPlotPrint('>>> 1')).toBe(false)
    expect(isPlotPrint('   ')).toBe(false)
  })
})

describe('defaultVisibility and the Plotter', () => {
  it('keeps the Plotter on by default, as before', () => {
    expect(defaultVisibility(new Set()).plotter).toBe(true)
  })

  it('folds it for a user new since #1361', () => {
    expect(defaultVisibility(new Set(), { plotter: false }).plotter).toBe(false)
  })

  it('still shows it when the code marks it in use', () => {
    expect(defaultVisibility(new Set(['plotter']), { plotter: false }).plotter).toBe(true)
  })
})

describe('Run as the next step (#1394)', () => {
  const base = { firstSession: false, ranThisSession: false, connected: false, runs: 0 }
  it('glows for a new user until their first Run', () => {
    expect(inviteRun({ ...base, firstSession: true })).toBe(true)
    expect(inviteRun({ ...base, firstSession: true, ranThisSession: true })).toBe(false)
  })
  it('glows once a board is connected for someone who has never run anything', () => {
    expect(inviteRun({ ...base, connected: true })).toBe(true)
    expect(inviteRun({ ...base, connected: true, runs: 2 })).toBe(false)
    expect(inviteRun(base)).toBe(false)
  })
})
