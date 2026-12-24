import { get, request } from 'http'
import { describe, expect, it, vi } from 'vitest'
import { strFromU8, strToU8, unzipSync } from 'fflate'
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, shell: { openExternal: vi.fn() } }))
import { sendPage, sendToBettercad } from '../src/main/bettercad'
import { BC_NOT_KEPT, handToBettercad } from '../src/shared/bettercad-send'
import { packRobot, robotComponents, robotFileName } from '../src/renderer/src/lib/bettercad-robot'
import { unifiedTree } from '../src/renderer/src/components/hierarchy-tree'

const mesh = (file: string): string => `<visual><geometry><mesh filename="${file}" scale="0.001 0.001 0.001"/></geometry></visual>`
const URDF = `<robot name="my_robot">
<link name="pico">${mesh('package://duck/meshes/body.stl')}</link>
<link name="left_foot">${mesh('/lib/servo/body.stl')}</link>
<link name="shell">${mesh('meshes/shell &amp; lid.dae')}</link>
<link name="gone">${mesh('meshes/gone.stl')}</link>
<link name="frame"/>
<joint name="j" type="fixed"><parent link="pico"/><child link="left_foot"/></joint>
</robot>`

describe('packing a robot for BetterCAD', () => {
  const nodes = unifiedTree({
    board: 'pico2w',
    boardLabel: 'Raspberry Pi Pico 2 W',
    boardLink: 'pico',
    parts: [{ id: 's1', lib: 'std', part: 'sg90', label: 'left foot', urdfLink: 'left_foot' }],
    urdf: URDF
  })

  it('names each part as Snakie does, and knows which are bought', () => {
    const got = robotComponents(nodes)
    expect(got).toContainEqual({ link: 'pico', name: 'Raspberry Pi Pico 2 W', bought: true })
    expect(got).toContainEqual({ link: 'left_foot', name: 'left foot', bought: true })
    expect(got).toContainEqual({ link: 'shell', name: 'shell', bought: false })
    expect(got.map((c) => c.link)).not.toContain('frame')
  })

  it('packs every mesh, even two with one name, and says what is missing', async () => {
    const disk: Record<string, string> = {
      '/p/meshes/body.stl': 'BODY',
      '/lib/servo/body.stl': 'SERVO',
      '/p/meshes/shell & lid.dae': 'DAE'
    }
    const { zip, missing } = await packRobot(
      { name: 'PicoDuck', urdf: URDF, base: '/p', components: robotComponents(nodes) },
      {
        read: async (p) => {
          if (!(p in disk)) throw new Error('no file')
          return strToU8(disk[p])
        },
        daeToStl: async (_n, b) => strToU8(`STL of ${strFromU8(b)}`)
      }
    )
    const files = unzipSync(zip)
    const text = (n: string): string => strFromU8(files[n])
    expect(missing).toEqual(['gone.stl'])
    expect(text('meshes/1-body.stl')).toBe('BODY')
    expect(text('meshes/2-body.stl')).toBe('SERVO')
    expect(text('meshes/3-shell_lid.stl')).toBe('STL of DAE')
    expect(text('robot.urdf')).toContain('filename="meshes/2-body.stl" scale="0.001 0.001 0.001"')
    expect(text('robot.urdf')).toContain('filename="meshes/gone.stl"')
    expect(JSON.parse(text('snakie.json'))).toMatchObject({ name: 'PicoDuck', parts: { left_foot: { name: 'left foot', bought: true } } })
  })

  it('names the file after the robot', () => {
    expect(robotFileName('Pico Duck!')).toBe('Pico-Duck.zip')
    expect(robotFileName('//')).toBe('robot.zip')
  })
})

describe('handing it to the BetterCAD tab', () => {
  const ORIGIN = 'https://bettercad.kevsrobots.com'
  const setup = (robot: Promise<Uint8Array>, ms?: number) => {
    const host = new EventTarget()
    const popup = { postMessage: vi.fn() }
    const say = (type: string, origin = ORIGIN, source: unknown = popup): void => {
      host.dispatchEvent(Object.assign(new Event('message'), { data: { type }, origin, source }))
    }
    return { popup, say, result: handToBettercad(popup as unknown as Window, 'Duck', robot, host as unknown as Window, ms) }
  }

  it('sends the robot once BetterCAD is ready, and only to BetterCAD', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const { popup, say, result } = setup(Promise.resolve(bytes))
    say('bettercad:ready', 'https://evil.example')
    say('bettercad:ready', ORIGIN, {})
    await Promise.resolve()
    expect(popup.postMessage).not.toHaveBeenCalled()
    say('bettercad:ready')
    await Promise.resolve()
    const [message, to] = popup.postMessage.mock.calls[0]
    expect(to).toBe(ORIGIN)
    expect(message).toMatchObject({ type: 'snakie:robot', name: 'Duck' })
    expect(new Uint8Array(message.zip)).toEqual(bytes)
    say('bettercad:received')
    expect(await result).toEqual({ ok: true })
  })

  it('says what to do when it fails or nobody answers', async () => {
    const a = setup(Promise.resolve(new Uint8Array()))
    a.say('bettercad:failed')
    expect(await a.result).toEqual({ ok: false, error: BC_NOT_KEPT })
    expect(await setup(Promise.resolve(new Uint8Array()), 5).result).toMatchObject({ ok: false })
  })
})

describe('sending from the desktop app', () => {
  const fetchText = (url: string, headers: Record<string, string> = {}): Promise<{ status?: number; body: string }> =>
    new Promise((resolve, reject) => {
      get(url, { headers }, (res) => {
        let body = ''
        res.on('data', (d) => (body += d)).on('end', () => resolve({ status: res.statusCode, body }))
      }).on('error', reject)
    })

  it('serves the page and the robot at a secret address, then stops', async () => {
    let url = ''
    let opened = (): void => {}
    const ready = new Promise<void>((r) => (opened = r))
    const result = sendToBettercad({ name: 'Duck', zip: strToU8('ZIP') }, async (u) => {
      url = u
      opened()
    })
    await ready
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[\w-]{20,}\/$/)
    expect((await fetchText(url)).body).toContain('Open in BetterCAD')
    expect((await fetchText(`${url}robot.zip`)).body).toBe('ZIP')
    expect((await fetchText(new URL('/robot.zip', url).href)).status).toBe(404)
    // Another site pointed at this computer by name gets nothing.
    expect((await fetchText(url, { host: 'evil.example' })).status).toBe(404)
    request(`${url}done`, { method: 'POST' }).end()
    expect(await result).toEqual({ ok: true })
  })

  it('stops waiting, and stops when the robot is sent again', async () => {
    const open = async (): Promise<void> => {}
    const first = sendToBettercad({ name: 'a', zip: new Uint8Array() }, open)
    const second = sendToBettercad({ name: 'b', zip: new Uint8Array() }, open, 20)
    expect(await first).toMatchObject({ ok: false })
    expect(await second).toMatchObject({ ok: false })
  })

  it('keeps a robot’s name out of the page’s code', () => {
    const page = sendPage('</script><b>"x', 'n')
    expect(page).not.toContain('</script><b>')
    expect(page).toContain('&#60;b&#62;')
  })
})
