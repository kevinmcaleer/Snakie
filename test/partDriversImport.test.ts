import { beforeAll, describe, expect, it } from 'vitest'
import { createRequire } from 'module'
import { existsSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { partFromYaml } from '../src/shared/part-yaml'
import { moduleById } from '../src/shared/modules-catalog'
import { SIM_MACHINE_PY } from '../src/shared/sim-machine'
import {
  driverInstallMethod,
  driverModuleId
} from '../src/renderer/src/components/part-editor.util'

/**
 * Every library a Standard part names can really be put on a board: the part says
 * where it comes from, the file is there, and MicroPython can import it. A part
 * that only NAMED its library (the BNO055 did) showed it as missing with nothing
 * to install.
 */
const require = createRequire(import.meta.url)
const ROOT = join(__dirname, '..', 'examples', 'parts', 'snakie-standard')
const MODULES_DIR = join(__dirname, '..', 'micropython', 'modules')

const parts = readdirSync(ROOT)
  .filter((id) => existsSync(join(ROOT, id, 'parts.yml')))
  .map((id) => partFromYaml(readFileSync(join(ROOT, id, 'parts.yml'), 'utf-8')))

/** Boards whose library is built into the maker's own firmware. */
const IN_FIRMWARE = ['motor2040', 'servo2040']

const withLibrary = parts.filter((p) => p.library?.module && !IN_FIRMWARE.includes(p.id))
const byId = (id: string): (typeof parts)[number] => parts.find((p) => p.id === id)!

describe('part libraries can be installed', () => {
  it.each(withLibrary.map((p) => p.id))('%s says where its library comes from', (id) => {
    const part = byId(id)
    expect(part.drivers?.length ?? 0).toBeGreaterThan(0)
    for (const d of part.drivers ?? []) {
      if (driverInstallMethod(d.source) === 'module') {
        expect(moduleById(driverModuleId(d.source))?.importName).toBe(part.library?.module)
      } else {
        expect(existsSync(join(ROOT, id, d.source)), d.source).toBe(true)
        expect(d.target).toBe(`lib/${d.source}`)
      }
    }
  })

  it.each(['pca9685', 'mx1508', 'rcwl-1601', 'grove-buzzer', 'bno055', 'waveshare-bus-servo-adapter'])(
    '%s has a library',
    (id) => expect(withLibrary.map((p) => p.id)).toContain(id)
  )

  it('the bus servo and its adapter ship the same sts_servo.py', () => {
    // Both install to lib/sts_servo.py, so a change to one must be copied to the other.
    const read = (id: string): string => readFileSync(join(ROOT, id, 'sts_servo.py'), 'utf-8')
    expect(read('waveshare-bus-servo-adapter')).toBe(read('sts3215-bus-servo'))
  })
})

describe('part libraries import in MicroPython', () => {
  let mp: { runPython: (code: string) => unknown; FS: { writeFile: (p: string, d: string) => void; mkdir: (p: string) => void } }

  beforeAll(async () => {
    const { loadMicroPython } = await import(
      require.resolve('@micropython/micropython-webassembly-pyscript/micropython.mjs')
    )
    mp = await loadMicroPython({ stdout: () => undefined, stderr: () => undefined })
    mp.runPython(SIM_MACHINE_PY)
    mp.FS.mkdir('/partlib')
  }, 30000)

  const files = withLibrary.flatMap((p) =>
    (p.drivers ?? []).flatMap((d) => {
      if (driverInstallMethod(d.source) !== 'module') return [[p.id, join(ROOT, p.id, d.source)]]
      const def = moduleById(driverModuleId(d.source))
      return def?.source.kind === 'bundled' ? [[p.id, join(MODULES_DIR, def.source.file)]] : []
    })
  )

  it.each(files)('%s', (id, file) => {
    const name = byId(id).library!.module!
    mp.FS.writeFile(`/partlib/${name}.py`, readFileSync(file, 'utf-8'))
    expect(() =>
      mp.runPython(
        `import sys\nif '/partlib' not in sys.path: sys.path.append('/partlib')\nsys.modules.pop('${name}', None)\nimport ${name}`
      )
    ).not.toThrow()
  })
})
