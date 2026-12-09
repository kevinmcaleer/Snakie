/**
 * Send project to board (#1479, epic #1471).
 *
 * Copies the project folder to the board, with one tick box: "Send as compiled
 * .mpy". Ticked, every module goes as bytecode (faster to load, less RAM, the
 * source stays on this computer) while main.py and boot.py stay source, and
 * the copy that would shadow it on the board is removed. The choice is
 * remembered per project. The list shows what happens to each file before
 * anything is sent.
 *
 * Opened from the palette ("Send project to board…") and by the Files panel's
 * send arrow when a folder is highlighted.
 */
import { useCallback, useEffect, useState } from 'react'
import type { BoardCapabilities } from '../../../shared/refactor/types'
import type { SendItem } from '../../../shared/compiled-send'
import { hostBaseName } from '../../../shared/transfer-plan'
import { isVirtualPort } from '../../../shared/virtual-device'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { useWorkspace } from '../store/workspace'
import { useFileSelection } from '../store/file-selection'
import { registerPaletteSource } from '../lib/command-palette'
import { probeBoardCapabilities } from '../lib/board-capabilities'
import { enqueueDeviceTask } from '../lib/device-queue'
import { showStatus } from '../lib/status-bar'
import { isProgramRunning, stopRunningProgram } from '../lib/function-timing'
import {
  SEND_PROJECT_EVENT,
  loadCompiledChoice,
  openSendProject,
  prepareSend,
  runSend,
  saveCompiledChoice,
  type PreparedSend
} from '../lib/compiled-send'
import { requestBoard } from './board-dialog-bus'
import './SendProjectDialog.css'

const tagFor = (item: SendItem): { text: string; kind: 'ok' | 'quiet' | 'warn' } => {
  if (item.mode === 'compile') return { text: 'compiled', kind: 'ok' }
  if (item.mode === 'copy') return { text: 'copied', kind: 'quiet' }
  if (item.reason === 'kept as source' || !item.reason) return { text: item.reason ?? 'source', kind: 'quiet' }
  return { text: 'as source', kind: 'warn' }
}

export function SendProjectHost(): JSX.Element | null {
  const [folder, setFolder] = useState<string | null>(null)
  const { currentFolder } = useWorkspace()

  useEffect(() => {
    const onOpen = (e: Event): void => {
      const detail = (e as CustomEvent<{ folder?: string }>).detail
      setFolder(detail?.folder ?? currentFolder ?? '')
    }
    window.addEventListener(SEND_PROJECT_EVENT, onOpen)
    return () => window.removeEventListener(SEND_PROJECT_EVENT, onOpen)
  }, [currentFolder])

  useEffect(
    () =>
      registerPaletteSource(() => [
        {
          id: 'device.sendProject',
          title: 'Send project to board…',
          category: 'Board',
          keywords: ['upload', 'copy', 'folder', 'mpy', 'compiled', 'bytecode', 'deploy'],
          hint: 'Copy the project folder to the board, optionally as compiled .mpy',
          run: () => openSendProject()
        }
      ]),
    []
  )

  if (folder == null) return null
  return <SendProjectDialog folder={folder} onClose={() => setFolder(null)} />
}

function SendProjectDialog({ folder, onClose }: { folder: string; onClose: () => void }): JSX.Element {
  const status = useDeviceStatus()
  const connected = status.state === 'connected'
  const virtual = connected && isVirtualPort(status.path)
  const { deviceTargetDir } = useFileSelection()
  const { openFolder, currentFolder } = useWorkspace()
  // The open project sends its contents to the top of the board, so main.py
  // runs at boot. Any other highlighted folder is copied in as a folder.
  const asContents = !!folder && folder === currentFolder
  const dest = asContents ? '/' : deviceTargetDir
  const ref = useFocusTrap<HTMLDivElement>(true)

  const [compiled, setCompiled] = useState(() => (folder ? loadCompiledChoice(folder) : false))
  const [caps, setCaps] = useState<BoardCapabilities | undefined>()
  const [prep, setPrep] = useState<PreparedSend | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // The board's .mpy format and chip, for matching (real boards only).
  useEffect(() => {
    if (!connected || virtual) {
      setCaps(undefined)
      return
    }
    let live = true
    probeBoardCapabilities()
      .then((c) => live && setCaps(c ?? undefined))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [connected, virtual, status.path])

  useEffect(() => {
    if (!folder) return
    let live = true
    setPreparing(true)
    setError(null)
    prepareSend(folder, dest, compiled, caps, asContents)
      .then((p) => live && setPrep(p))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)))
      .finally(() => live && setPreparing(false))
    return () => {
      live = false
    }
  }, [folder, dest, compiled, caps, asContents])

  const toggle = (on: boolean): void => {
    setCompiled(on)
    if (folder) saveCompiledChoice(folder, on)
  }

  const send = useCallback(async (): Promise<void> => {
    if (!prep || sending) return
    setSending(true)
    const name = hostBaseName(folder)
    try {
      // A running program holds the board; file copies would wait behind it.
      await stopRunningProgram()
      const sent = await enqueueDeviceTask({
        key: `send-project:${folder}->${dest}`,
        label: asContents ? `Sending ${name} to the board` : `Sending ${name} → ${dest}`,
        run: async (ctx) => {
          ctx.setSteps(prep.items.map((i) => i.label))
          const result = await runSend(
            prep,
            (ev) => ctx.step(ev.index, ev.state === 'copying' ? 'running' : ev.state, ev.error),
            () => ctx.cancelled
          )
          if (!result.ok) throw new Error(result.error ?? 'Send stopped.')
          return result.sent
        }
      })
      const n = prep.items.filter((i) => i.mode === 'compile').length
      showStatus(`Sent ${sent} file${sent === 1 ? '' : 's'} to the board${n ? `, ${n} compiled` : ''}.`, {
        priority: 4,
        clearAfterMs: 6000
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSending(false)
    }
  }, [prep, sending, folder, dest, asContents, onClose])

  const items = prep?.items ?? []
  const count = items.length

  let footer: JSX.Element
  if (!folder) {
    footer = (
      <>
        <span className="sendp__note">Open your project&apos;s folder, then send it.</span>
        <button type="button" className="btn btn--primary" onClick={() => void openFolder()}>
          Open folder
        </button>
      </>
    )
  } else if (!connected) {
    footer = (
      <>
        <span className="sendp__note">Connect a board to send to.</span>
        <button type="button" className="btn btn--primary" onClick={() => void requestBoard('notfound')}>
          Connect board
        </button>
      </>
    )
  } else {
    footer = (
      <>
        <span className="sendp__note">
          {isProgramRunning() ? 'Stops the running program first. ' : ''}
          {compiled ? 'Old .py copies on the board are removed' : 'Old .mpy copies on the board are removed'}
        </span>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void send()}
          aria-busy={sending || preparing}
        >
          {sending ? 'Sending…' : preparing ? 'Getting ready…' : `Send ${count} file${count === 1 ? '' : 's'}`}
        </button>
      </>
    )
  }

  return (
    <>
      <div className="sendp-scrim" onClick={onClose} />
      <div ref={ref} className="sendp" role="dialog" aria-modal="true" aria-label="Send project to board">
        <div className="sendp__hd">
          <h3>Send project to board</h3>
          <button type="button" className="sendp__x" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="sendp__bd">
          {folder && (
            <p className="sendp__where">
              {asContents ? (
                <>
                  Everything in <code>{hostBaseName(folder)}</code>, to the top of the {virtual ? 'virtual board' : 'board'}{' '}
                  so <code>main.py</code> runs when it starts
                </>
              ) : (
                <>
                  <code>{hostBaseName(folder)}</code> into <code>{dest}</code> on the {virtual ? 'virtual board' : 'board'}
                </>
              )}
            </p>
          )}
          <label className={`sendp__tick${compiled ? ' sendp__tick--on' : ''}`}>
            <input type="checkbox" checked={compiled} onChange={(e) => toggle(e.target.checked)} />
            <span>
              <b>Send as compiled .mpy</b>
              <span className="sendp__sub">
                Loads faster and uses less memory. Your source stays on this computer; main.py and boot.py stay as
                source.
              </span>
            </span>
          </label>
          {folder && (
            <ul className="sendp__list" aria-label="What gets sent">
              {items.map((item) => {
                const tag = tagFor(item)
                return (
                  <li key={item.local} title={item.reason && tag.kind === 'warn' ? item.reason : undefined}>
                    <code>
                      {item.label}
                      {item.mode === 'compile' && <> → {item.device.split('/').pop()}</>}
                    </code>
                    <span className={`sendp__tag sendp__tag--${tag.kind}`}>{tag.text}</span>
                    {tag.kind === 'warn' && <span className="sendp__why">{item.reason}</span>}
                  </li>
                )
              })}
              {!items.length && !preparing && <li className="sendp__empty">This folder has no files to send.</li>}
            </ul>
          )}
          {prep?.note && (
            <p className={`sendp__match${prep.noteIsWarning ? ' sendp__match--warn' : ''}`}>
              <i aria-hidden="true" />
              {prep.note}
            </p>
          )}
          {error && <p className="sendp__err">{error}</p>}
        </div>
        <div className="sendp__ft">{footer}</div>
      </div>
    </>
  )
}
