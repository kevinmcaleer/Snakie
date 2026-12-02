import { describe, it, expect } from 'vitest'
import { SimProgramRunner, type SimRunTarget } from '../src/shared/sim-program-runner'

/**
 * A fake interpreter that, like the real worker, runs requests one at a time:
 * a program that loops holds every later request until a reboot, and a reboot
 * resolves the program and rejects everything else that was waiting.
 */
function fakeSim() {
  const sent: string[] = []
  let busy: Array<{ kind: 'run' | 'stream'; code: string; resolve: (v?: unknown) => void; reject: (e: Error) => void }> = []
  let reboots = 0
  const enqueue = (kind: 'run' | 'stream', code: string) =>
    new Promise<unknown>((resolve, reject) => {
      busy.push({ kind, code, resolve, reject })
      pump()
    })
  // The head of the queue runs: a pin watch finishes at once, a program loops.
  const pump = (): void => {
    const head = busy[0]
    if (!head) return
    if (head.kind === 'run') {
      busy.shift()
      head.resolve()
      pump()
    } else if (!sent.includes(head.code + '#' + reboots)) {
      sent.push(head.code + '#' + reboots)
    }
  }
  const target: SimRunTarget = {
    runCaptured: (code) => enqueue('run', code) as Promise<string>,
    runStream: (code) => enqueue('stream', code) as Promise<void>,
    interrupt: async () => {
      if (busy.length === 0) return
      for (const r of busy) {
        if (r.kind === 'stream') r.resolve()
        else r.reject(new Error('interrupted'))
      }
      busy = []
      reboots++
    }
  }
  return { target, sent, programsRunning: () => busy.filter((r) => r.kind === 'stream').length, reboots: () => reboots }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('SimProgramRunner — Stop always wins', () => {
  it('Run, Run again, Stop: nothing comes back after the Stop', async () => {
    const sim = fakeSim()
    const runner = new SimProgramRunner()
    void runner.run(sim.target, 'blink')
    await tick()
    expect(runner.running).toBe(true)
    void runner.run(sim.target, 'blink2')
    await tick()
    // The second Run replaced the first program instead of queueing behind it.
    expect(sim.sent).toEqual(['blink#0', 'blink2#1'])
    runner.stop()
    await sim.target.interrupt()
    await tick()
    expect(sim.programsRunning()).toBe(0)
    expect(runner.running).toBe(false)
    await tick()
    expect(sim.sent).toEqual(['blink#0', 'blink2#1'])
  })

  it('a Stop while the pin watch is waiting cancels the run', async () => {
    const sim = fakeSim()
    const runner = new SimProgramRunner()
    // Something else holds the interpreter (a program started some other way).
    void sim.target.runStream('other')
    await tick()
    void runner.run(sim.target, 'blink')
    await tick()
    runner.stop()
    await sim.target.interrupt()
    await tick()
    await tick()
    // Before the fix, `blink` was sent to the freshly rebooted interpreter here.
    expect(sim.sent).toEqual(['other#0'])
    expect(sim.programsRunning()).toBe(0)
  })

  it('the ending hook belongs to the newest run only', async () => {
    const sim = fakeSim()
    const runner = new SimProgramRunner()
    const log: string[] = []
    const hooks = { onStart: (c: string) => log.push('start ' + c), onEnd: () => log.push('end') }
    void runner.run(sim.target, 'a', hooks)
    await tick()
    void runner.run(sim.target, 'b', hooks)
    await tick()
    // `a` ending (replaced) must not end `b`'s telemetry claim.
    expect(log).toEqual(['start a', 'start b'])
    runner.stop()
    await sim.target.interrupt()
    await tick()
    expect(log).toEqual(['start a', 'start b'])
  })
})
