/**
 * `partFolderHash` for Node (the web build's part plugin and the desktop main
 * process). The rule itself lives in `part-content-hash.ts`.
 */
import { createHash } from 'crypto'
import { promises as fsp, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { hashedFile, partHashText } from './part-content-hash'

const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex')

function listSync(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel)).flatMap((n) => {
    const r = rel ? `${rel}/${n}` : n
    if (!hashedFile(r)) return []
    return statSync(join(dir, r)).isDirectory() ? listSync(dir, r) : [r]
  })
}

/** The fingerprint of one part folder, read synchronously (build time). */
export function partFolderHashSync(dir: string): string {
  const files = listSync(dir).map((path) => ({ path, sha256: sha256(readFileSync(join(dir, path))) }))
  return sha256(partHashText(files))
}

async function list(dir: string, rel = ''): Promise<string[]> {
  const names = await fsp.readdir(join(dir, rel))
  const out: string[] = []
  for (const n of names) {
    const r = rel ? `${rel}/${n}` : n
    if (!hashedFile(r)) continue
    const st = await fsp.stat(join(dir, r))
    if (st.isDirectory()) out.push(...(await list(dir, r)))
    else out.push(r)
  }
  return out
}

/** The fingerprint of one part folder, or null when it can't be read. */
export async function partFolderHash(dir: string): Promise<string | null> {
  try {
    const files: Array<{ path: string; sha256: string }> = []
    for (const path of await list(dir)) {
      files.push({ path, sha256: sha256(await fsp.readFile(join(dir, path))) })
    }
    return sha256(partHashText(files))
  } catch {
    return null
  }
}
