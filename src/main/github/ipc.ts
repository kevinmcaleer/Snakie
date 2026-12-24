import { app, ipcMain, shell } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  GithubSession,
  deviceStart,
  devicePoll,
  githubConfigured,
  type DeviceStart,
  type GhCourseShare,
  type GhNewPart,
  type GhPartFix,
  type GhResult,
  type GhStatus,
  type GhTokenStore
} from '../../shared/github-account'
import { codeloadZipUrl, type SendChangesRequest } from '../../shared/github-repo'
import { kevsrobotsClient, signInToKevsrobots } from '../kevsrobots/ipc'
import { clearKey, getKey, setKey } from '../llm/keyStore'

/**
 * Sign in with GitHub on the DESKTOP (#1441), with GitHub's device flow: no
 * client secret, no local web server. Snakie shows a short code and opens
 * github.com/login/device in the system browser; the person types the code
 * there and Snakie polls until GitHub says yes. The token is kept with Electron
 * safeStorage (the OS keychain where there is one), through the same store as
 * the LLM keys, and every GitHub call runs here in main: the renderer's CSP
 * doesn't allow api.github.com, and the token never needs to reach it.
 */

const STORE_ID = 'github'
const fetchFn = (input: string, init?: RequestInit): Promise<Response> => fetch(input, init)

const store: GhTokenStore = {
  load: async () => (await getKey(STORE_ID)) || null,
  save: async (token) => {
    if (token) await setKey(STORE_ID, token)
    else await clearKey(STORE_ID)
  }
}

const session = new GithubSession(store, fetchFn, githubConfigured().desktop, undefined, kevsrobotsClient)

let pending: DeviceStart | null = null
let finishing: Promise<GhResult<GhStatus>> | null = null

async function finish(): Promise<GhResult<GhStatus>> {
  const start = pending
  if (!start) return { ok: false, error: 'Press Sign in with GitHub first.' }
  const deadline = Date.now() + start.expiresIn * 1000
  let wait = start.interval
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, wait * 1000))
    if (pending !== start) return { ok: false, error: 'Sign-in was started again.' }
    const res = await devicePoll(fetchFn, start.deviceCode, wait).catch(() => ({ wait }))
    if ('token' in res) {
      pending = null
      return { ok: true, value: await session.signedIn(res.token) }
    }
    if ('error' in res) {
      pending = null
      return { ok: false, error: res.error }
    }
    wait = res.wait
  }
  pending = null
  return { ok: false, error: 'The code ran out. Press Sign in again for a new one.' }
}

export function registerGithubIpc(): void {
  ipcMain.handle('github:status', () => session.status())
  ipcMain.handle('github:startSignIn', async () => {
    try {
      pending = await deviceStart(fetchFn)
      void shell.openExternal(pending.verificationUri)
      return {
        ok: true,
        value: { userCode: pending.userCode, verificationUri: pending.verificationUri }
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('github:finishSignIn', () => {
    finishing ??= finish().finally(() => {
      finishing = null
    })
    return finishing
  })
  ipcMain.handle('github:signOut', () => session.signOut())
  ipcMain.handle('github:kevsrobots', () => kevsrobotsClient.githubState())
  ipcMain.handle('github:connectViaKevsrobots', async () => {
    const res = await signInToKevsrobots({ connectGithub: true })
    return res.ok ? session.useKevsrobots() : res
  })
  ipcMain.handle('github:sendPartFix', (_e, fix: GhPartFix) => session.sendPartFix(fix))
  ipcMain.handle('github:sendNewPart', (_e, share: GhNewPart) => session.sendNewPart(share))
  ipcMain.handle('github:shareCourse', (_e, share: GhCourseShare) => session.shareCourse(share))
  ipcMain.handle('github:partSends', (_e, partId: string) => session.partSends(String(partId)))
  ipcMain.handle('github:approvePartChange', (_e, n: number) => session.approvePartChange(Number(n)))
  ipcMain.handle('github:makeVerified', (_e, partId: string) => session.makeVerified(String(partId)))
  // Open from GitHub: reads run here (the renderer's CSP keeps it off GitHub).
  ipcMain.handle('github:repoInfo', (_e, owner: string, name: string, asMe?: boolean) =>
    session.repoInfo(safeName(owner), safeName(name), asMe === true)
  )
  ipcMain.handle('github:repoSnapshot', (_e, owner: string, name: string, ref: string) =>
    session.repoSnapshot(safeName(owner), safeName(name), String(ref))
  )
  ipcMain.handle('github:repoFile', (_e, owner: string, name: string, commit: string, path: string) =>
    session.repoFile(safeName(owner), safeName(name), String(commit), String(path))
  )
  ipcMain.handle('github:sendRepoChanges', (_e, req: SendChangesRequest) => session.sendRepoChanges(req))
  ipcMain.handle('github:repoArchive', (_e, owner: string, name: string, ref: string | null) => {
    const o = safeName(owner)
    const n = safeName(name)
    const r = ref ? String(ref) : null
    return session.repoArchive(codeloadZipUrl(o, n, r), o, n, r)
  })
  // Where Snakie keeps a copy it opened from GitHub: <userData>/GitHub/<owner>/<name>.
  ipcMain.handle('github:copyFolderFor', async (_e, owner: string, name: string) => {
    const dir = join(app.getPath('userData'), 'GitHub', safeName(owner), safeName(name))
    await mkdir(dir, { recursive: true })
    return dir
  })
}

/** Owner and repo names only: never a path that could climb out of a folder. */
function safeName(s: unknown): string {
  const v = String(s ?? '')
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(v) || v === '.' || v === '..') throw new Error('Not a GitHub name')
  return v
}
