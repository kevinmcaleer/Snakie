import { describe, expect, it, vi } from 'vitest'
import { createInPageFind } from '../src/renderer/src/lib/in-page-find'

describe('in-page find (web Find & Replace)', () => {
  it('opens and closes, telling listeners', async () => {
    const find = createInPageFind()
    const changes: boolean[] = []
    const closed = vi.fn()
    find.onOpenChange((v) => changes.push(v))
    find.onClosed(closed)
    expect(find.isOpen()).toBe(false)
    await find.open()
    await find.open()
    expect(find.isOpen()).toBe(true)
    find.close()
    find.close()
    expect(find.isOpen()).toBe(false)
    expect(changes).toEqual([true, true, false])
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('relays commands to the editor and status back to the panel', () => {
    const find = createInPageFind()
    const seen: string[] = []
    const off = find.onCommand((cmd) => {
      seen.push(cmd.action)
      find.sendStatus({ matchIndex: 1, matchCount: 3 })
    })
    const status = vi.fn()
    find.onStatus(status)
    find.sendCommand({ action: 'next', query: 'led', replacement: '', matchCase: false, wholeWord: false })
    expect(seen).toEqual(['next'])
    expect(status).toHaveBeenCalledWith({ matchIndex: 1, matchCount: 3 })
    off()
    find.sendCommand({ action: 'prev', query: 'led', replacement: '', matchCase: false, wholeWord: false })
    expect(seen).toEqual(['next'])
  })
})
