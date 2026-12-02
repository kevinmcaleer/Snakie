/**
 * THE QUIET FIRST MINUTE (#1361, design review epic #1374) — pure rules.
 * =============================================================================
 *
 * A brand-new user should spend their first minute on ONE thing: press Run and
 * watch the board react. The review found six things competing for that minute
 * (a callout over the code, the coffee nudge, the Plotter running, the Part
 * Editor tip, …). This module answers the two questions every one of those
 * needs to ask:
 *
 *  - Is this the user's FIRST SESSION? Decided once per page load, from
 *    whether Snakie has ever stored anything on this machine/browser.
 *  - Have they RUN anything yet, and how many runs have reached a board?
 *
 * Storage-injected and clock-injected so the rules are unit tests
 * (test/firstMinute.test.ts) instead of something you find out by clearing
 * site data.
 */

/** When this install first opened (`YYYY-MM-DD`, local time). */
export const FIRST_SEEN_KEY = 'snakie.firstSeen'
/** How many runs have reached a board (simulated or real). */
export const RUN_COUNT_KEY = 'snakie.runs.count'
/**
 * The `firstSeen` value written for someone who used Snakie before this rule
 * existed: they are not new, and every "on a later day" check passes for them.
 */
export const LEGACY_FIRST_SEEN = '0000-00-00'
/** Runs needed before the coffee nudge may appear (on a later day). */
export const COFFEE_MIN_RUNS = 3
/** Fired on `window` after every run that reached a board. */
export const RUN_RECORDED_EVENT = 'snakie:run-recorded'

/** The slice of `localStorage` these rules use. */
export interface KeyStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  readonly length: number
  key(index: number): string | null
}

/** Local calendar day as `YYYY-MM-DD` (string order = date order). */
export function dayStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Has Snakie stored anything here before (any `snakie.*` key)? */
function hasSnakieKeys(store: KeyStore): boolean {
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i)
    if (k && k.startsWith('snakie.') && k !== FIRST_SEEN_KEY) return true
  }
  return false
}

/** What {@link beginSession} decided for this page load. */
export interface SessionStart {
  /** This page load is the user's very first. */
  firstSession: boolean
  /** The stored first-seen day (or {@link LEGACY_FIRST_SEEN}). */
  firstSeen: string
}

/**
 * Decide, once per page load, whether this is the user's first session — and
 * record the first-seen day if it is.
 *
 * MUST run before anything else writes a `snakie.*` key (it is called from the
 * renderer entry, ahead of the app's own modules): a stored `firstSeen` means
 * "seen before"; no `firstSeen` but other Snakie keys means someone who used
 * Snakie before this rule shipped, who is not new; nothing at all means new.
 */
export function beginSession(store: KeyStore, now: Date = new Date()): SessionStart {
  try {
    const stored = store.getItem(FIRST_SEEN_KEY)
    if (stored) return { firstSession: false, firstSeen: stored }
    if (hasSnakieKeys(store)) {
      store.setItem(FIRST_SEEN_KEY, LEGACY_FIRST_SEEN)
      return { firstSession: false, firstSeen: LEGACY_FIRST_SEEN }
    }
    const today = dayStamp(now)
    store.setItem(FIRST_SEEN_KEY, today)
    return { firstSession: true, firstSeen: today }
  } catch {
    // Storage blocked: treat as a returning user, so nothing is held back
    // forever on a browser that can never remember the first session ended.
    return { firstSession: false, firstSeen: LEGACY_FIRST_SEEN }
  }
}

/** How many runs have reached a board, as stored. */
export function readRunCount(store: Pick<KeyStore, 'getItem'>): number {
  try {
    const n = Number(store.getItem(RUN_COUNT_KEY))
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  } catch {
    return 0
  }
}

/** Add one to the stored run count; returns the new count. */
export function bumpRunCount(store: Pick<KeyStore, 'getItem' | 'setItem'>): number {
  const next = readRunCount(store) + 1
  try {
    store.setItem(RUN_COUNT_KEY, String(next))
  } catch {
    // Ignore write failures — the count is a nicety.
  }
  return next
}

/**
 * May the coffee nudge appear? Never in the first session; after that only on
 * a LATER DAY than the first one, once a few runs have worked — a thank-you
 * for something that already helped, not a toll at the door. Shown once ever
 * (`nudged`).
 */
export function shouldNudgeCoffee(opts: {
  nudged: boolean
  firstSession: boolean
  firstSeen: string
  today: string
  runs: number
}): boolean {
  if (opts.nudged || opts.firstSession) return false
  if (opts.today <= opts.firstSeen) return false
  return opts.runs >= COFFEE_MIN_RUNS
}

/**
 * Hold back a "first-run explanation" (the simulated-device callout) until the
 * user has run something: in the first session, before the first Run, the code
 * is the only thing that should be on screen. Everyone else sees it as before.
 */
export function holdForFirstRun(firstSession: boolean, ranThisSession: boolean): boolean {
  return firstSession && !ranThisSession
}

/**
 * Should Run glow as the next step (#1394)? In the first session until the
 * first Run, and also for anyone who has just connected a board but has never
 * run anything: connecting is only half the job, Run is the other half.
 */
export function inviteRun(opts: {
  firstSession: boolean
  ranThisSession: boolean
  connected: boolean
  runs: number
}): boolean {
  if (opts.ranThisSession) return false
  return opts.firstSession || (opts.connected && opts.runs === 0)
}

// ---------------------------------------------------------------------------
// The live session — decided at import, from the renderer entry.
// ---------------------------------------------------------------------------

function browserStore(): KeyStore | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

const liveStore = browserStore()

/** This page load's answer. Import this module early (see `main.tsx`). */
export const SESSION: SessionStart = liveStore
  ? beginSession(liveStore)
  : { firstSession: false, firstSeen: LEGACY_FIRST_SEEN }

let ranThisSession = false

/** Has anything been run since this page loaded? */
export function hasRunThisSession(): boolean {
  return ranThisSession
}

/** Record a run that reached a board, and tell anyone listening. */
export function recordRun(): void {
  ranThisSession = true
  const runs = liveStore ? bumpRunCount(liveStore) : 0
  try {
    window.dispatchEvent(new CustomEvent(RUN_RECORDED_EVENT, { detail: { runs } }))
  } catch {
    // No window (tests) — nothing to tell.
  }
}

/** Stored run count for the live store. */
export function liveRunCount(): number {
  return liveStore ? readRunCount(liveStore) : 0
}
