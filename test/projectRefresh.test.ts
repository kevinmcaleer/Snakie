import { describe, expect, it } from 'vitest'
import {
  discardProjectFile,
  isReplacingProjectFiles,
  onReloadProject,
  onSettleProject,
  updateProjectFiles
} from '../src/renderer/src/lib/project-refresh'

/** Collects what happened, in order, with the hooks removed afterwards. */
async function watch(fn: (log: string[]) => Promise<unknown>, settle?: () => void): Promise<string[]> {
  const log: string[] = []
  const off = [
    onSettleProject(async () => {
      await Promise.resolve()
      log.push('settle')
      settle?.()
    }),
    onReloadProject(() => log.push('reload'))
  ]
  try {
    await fn(log)
  } finally {
    off.forEach((f) => f())
  }
  return log
}

describe('replacing the project files', () => {
  it('saves what is pending, then updates, then reloads', async () => {
    const log = await watch((l) =>
      updateProjectFiles('x', async () => {
        l.push(`run ${isReplacingProjectFiles()}`)
      })
    )
    // Twice, so writes the first round set off are waited for too.
    expect(log).toEqual(['settle', 'settle', 'run true', 'reload'])
    expect(isReplacingProjectFiles()).toBe(false)
  })

  it('leaves the views alone when nothing came in', async () => {
    const log = await watch(() =>
      updateProjectFiles('x', async () => 0, (n) => n > 0)
    )
    expect(log).not.toContain('reload')
  })

  it('does not touch the files when something could not be saved', async () => {
    let ran = false
    const log = await watch(
      () =>
        expect(
          updateProjectFiles('x', async () => {
            ran = true
          })
        ).rejects.toThrow('disk full'),
      () => {
        throw new Error('disk full')
      }
    )
    expect(ran).toBe(false)
    expect(log).toEqual(['settle'])
    // …and the next try is not blocked by the failed one.
    await expect(updateProjectFiles('x', async () => 1)).resolves.toBe(1)
  })

  it('still reloads when the update stops part-way', async () => {
    const log = await watch(() =>
      expect(
        updateProjectFiles('x', async () => {
          throw new Error('conflict')
        })
      ).rejects.toThrow('conflict')
    )
    expect(log).toContain('reload')
  })

  it('runs one update at a time', async () => {
    let finish = (): void => undefined
    const first = updateProjectFiles('x', () => new Promise<void>((r) => (finish = r)))
    await expect(updateProjectFiles('y', async () => 1)).rejects.toThrow('still updating')
    await new Promise((r) => setTimeout(r))
    finish()
    await first
  })

  it('saves only the discarded file, with either kind of slash', async () => {
    let saves: boolean[] = []
    const off = onSettleProject((saveTab) => {
      saves = ['/p/code/main.py', 'C:\\p\\code\\main.py', '/p/main.py', '/p/xcode/main.py'].map(saveTab)
    })
    await discardProjectFile('code/main.py', async () => undefined)
    off()
    expect(saves).toEqual([true, true, false, false])
  })
})
