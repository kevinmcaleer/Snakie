/**
 * Sign-in only when sharing (#1395, epic #1389). See docs/sign-in.md.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { accountButtonShown } from '../src/renderer/src/components/SuiteBar'

describe('the toolbar account button', () => {
  it('never shows before a new user’s first Run', () => {
    for (const role of [null, 'student', 'maker', 'teacher'])
      expect(accountButtonShown({ inviteRun: true, role, signedIn: false })).toBe(false)
  })

  it('stays away from a signed-out student', () => {
    expect(accountButtonShown({ inviteRun: false, role: 'student', signedIn: false })).toBe(false)
  })

  it('shows for a signed-in student, so they can sign out', () => {
    expect(accountButtonShown({ inviteRun: false, role: 'student', signedIn: true })).toBe(true)
  })

  it('shows for makers, teachers and people who skipped the role', () => {
    for (const role of [null, 'maker', 'teacher'])
      expect(accountButtonShown({ inviteRun: false, role, signedIn: false })).toBe(true)
  })
})

/** Every renderer file under src/renderer/src. */
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

describe('where Snakie can ask someone to sign in', () => {
  // Adding a sign-in prompt somewhere new? Make it appear only when the person
  // chooses to share or publish, say what is sent and to whom, and leave them
  // where they were if they say no. Then add it here and to docs/sign-in.md.
  const ALLOWED = [
    'components/SuiteBar.tsx', // the account button itself
    'components/SendToKevsrobotsDialog.tsx', // Electronics, Send to kevsrobots
    'components/ShareProjectDialog.tsx' // Share, project page on kevsrobots
  ]

  it('only the account button and the two share dialogs call kevsrobots sign-in', () => {
    const root = join(__dirname, '../src/renderer/src')
    const callers = files(root)
      .filter((f) => /\.signIn\(\)/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1).replace(/\\/g, '/'))
      .sort()
    expect(callers).toEqual([...ALLOWED].sort())
  })

  it('the toolbar is the only place the account button is mounted', () => {
    const root = join(__dirname, '../src/renderer/src')
    const mounts = files(root)
      .filter((f) => !f.endsWith('SuiteBar.tsx') && /<SuiteAccount\b/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(root.length + 1).replace(/\\/g, '/'))
    expect(mounts).toEqual(['components/Toolbar.tsx'])
  })
})
