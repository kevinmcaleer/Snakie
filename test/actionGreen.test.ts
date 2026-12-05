import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Colour rule (#1380, epic #1377): Snakie green means "you can press this".
 *
 * The action green is the `--green` token. A rule that paints text or a fill
 * with it must be styling something pressable: a button, a link, a switch, a
 * draggable handle. State that is merely "on" or "OK" (live, connected, saved,
 * pinned, a bus line asserted) uses `--success`, and labels or badges use the
 * neutral ink ramp. See the colour-role table in docs/design/design-system.md.
 */

function stylesheets(dir = 'src/renderer/src'): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...stylesheets(p))
    else if (name.endsWith('.css')) out.push(p)
  }
  return out
}

/** Paints text or a fill with the action green. */
const ACTION_GREEN = /(^|[;{\s])(color|background(-color)?)\s*:\s*var\(--green\b/

/** Selectors that name something the user presses. */
const PRESSABLE =
  /btn|button|__key\b|cta|primary|__save\b|__open\b|__next\b|act--|__seg\b|editor-tab|switch:checked|__handle|(^|[\s>+~])a([\s:.[]|$)|link/

/**
 * Reviewed exceptions: green here is content, not chrome.
 * Adding a row means the green is data colour (e.g. a type code), not a
 * signal to press. Prefer `--success` or the ink ramp instead.
 */
const REVIEWED = [
  // Buttons whose class names don't say so (#1275): Stage all in Git, the
  // Copy meshes offer in the robot view, and ERC's Show (its icon too).
  '.git__stage-all',
  '.robotview__note-action',
  '.erc__show',
  // Type-coded icons in the Variables panel (list/tuple share the green hue
  // the way the editor colours them); they're a legend, not an action.
  '.vars__icon--list',
  '.vars__icon--tuple',
  // Done steps in the lesson menu, matching the tappable step bar's done
  // segments (the lessons panel design Kev approved, #1412).
  '.lsn-pop__num.is-done'
]

type Hit = { file: string; line: number; selector: string }

function actionGreenRules(): Hit[] {
  const hits: Hit[] = []
  for (const file of stylesheets()) {
    const clean = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) =>
      c.replace(/[^\n]/g, ' ')
    )
    for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!ACTION_GREEN.test(m[2])) continue
      const line = clean.slice(0, m.index).split('\n').length
      for (const raw of m[1].split(',')) {
        const selector = raw.trim().replace(/\s+/g, ' ')
        if (selector) hits.push({ file, line, selector })
      }
    }
  }
  return hits
}

describe('the action green is only for things you can press (#1380)', () => {
  it('finds the rules it is checking', () => {
    // Guards the scanner itself: the primary button must be found.
    expect(actionGreenRules().some((h) => h.selector.includes('.btn--primary'))).toBe(true)
  })

  it('paints no non-pressable element with --green', () => {
    const offenders = actionGreenRules().filter(
      (h) => !PRESSABLE.test(h.selector) && !REVIEWED.some((r) => h.selector.startsWith(r))
    )
    expect(
      offenders.map((h) => `${h.file}:${h.line}  ${h.selector}`),
      'green means "press this": use --success for state, the ink ramp for labels'
    ).toEqual([])
  })

  it('keeps a distinct --success token for state', () => {
    const flat = readFileSync('src/renderer/src/flat.css', 'utf8')
    expect(flat).toMatch(/--success:/)
  })
})
