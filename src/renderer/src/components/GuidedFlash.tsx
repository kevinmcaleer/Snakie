/**
 * Guided firmware flashing for RP2 boards: five steps, one at a time.
 * =============================================================================
 *
 * Kev's picks (2026-12-09, all A, mockups https://claude.ai/artifact/112x7MX5WJBhjwyXc1SCHE):
 *   1. a wizard, one step on screen, rather than a checklist;
 *   2. a connected board is restarted into flashing mode by Snakie
 *      (`machine.bootloader()`), with BOOTSEL by hand as the fallback;
 *   3. on the web the boot drive is picked as a FOLDER and checked through its
 *      `INFO_UF2.TXT` before anything is written;
 *   4. the end reconnects and reads the new version off the board.
 *
 * It lives inside `FirmwareFlasher`, which still owns the build (downloaded or
 * picked), the desktop flash and its progress; "Change board or version" hands
 * back to that full form. Every button stays live (no greyed-out options):
 * pressing one early says what is still missing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FlashProgress } from '../../../preload/index.d'
import {
  BOOTLOADER_SNIPPET,
  GUIDED_STEPS,
  bootDriveName,
  checkBootDrive,
  chunks,
  type DriveCheck,
  type GuidedStep,
  type Rp2Chip
} from '../../../shared/guided-flash'
import { heldSerialPort } from '../../../shared/flash-dialog'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { isElectron } from '../lib/platform'
import { requestBoard } from './board-dialog-bus'
import './GuidedFlash.css'

/** Minimal File System Access shapes this needs (not in every TS lib). */
interface DirHandle {
  name: string
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileHandle>
}
interface FileHandle {
  getFile(): Promise<File>
  createWritable(): Promise<{ write(d: BufferSource): Promise<void>; close(): Promise<void> }>
}
type DirPicker = (opts?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<DirHandle>

export interface GuidedBuild {
  /** `1.29.0`, when known. */
  version?: string
  fileName: string
  state: 'loading' | 'ready' | 'failed'
  /** The official download, for the "download it yourself" fallback. */
  url?: string
  /** WEB: the firmware itself. */
  bytes: Uint8Array<ArrayBuffer> | null
}

interface Props {
  boardLabel: string
  chip: Rp2Chip
  build: GuidedBuild
  /** DESKTOP: the boot drive detection found, if any, and a way to look again. */
  mountPath: string
  detect: () => Promise<unknown>
  /** DESKTOP: flash with the parent's settings (download + copy). */
  flashDesktop: () => Promise<void>
  /** Progress lines, shared with the parent's log/outcome. */
  emit: (p: FlashProgress) => void
  percent: number | null
  outcome: 'idle' | 'success' | 'error'
  lastError: string | null
  /** Clear the parent's run (log/percent/outcome) before a new try. */
  clearRun: () => void
  onChangeSetup: () => void
  onClose: () => void
  /** WEB fallback when the download fails: the official file's address… */
  downloadUrl?: string
  /** …a file picked by hand… */
  onLocalFile: (file: File) => void
  /** …or another go at the download. */
  onRetryDownload: () => void
}

const B = ({
  go,
  onClick,
  children,
  label
}: {
  go?: boolean
  onClick: () => void
  children: React.ReactNode
  label?: string
}): JSX.Element => (
  <button
    type="button"
    className={`btn ${go ? 'btn--primary btn--lg' : 'btn--ghost'}`}
    onClick={onClick}
    aria-label={label}
  >
    {children}
  </button>
)

/** The board, with BOOTSEL circled. Drawn, not a photo: it reads at any size. */
function PicoPicture({ chip }: { chip: Rp2Chip }): JSX.Element {
  return (
    <svg
      className="gflash__pico"
      viewBox="0 0 200 120"
      role="img"
      aria-label="Where the BOOTSEL button is"
    >
      <rect x="18" y="14" width="172" height="92" rx="6" fill="#2f7d4f" />
      {Array.from({ length: 14 }, (_, i) => (
        <g key={i}>
          <circle cx={32 + i * 11.5} cy="20" r="3.2" fill="#e6c35a" />
          <circle cx={32 + i * 11.5} cy="100" r="3.2" fill="#e6c35a" />
        </g>
      ))}
      <rect x="4" y="46" width="26" height="28" rx="3" fill="#c9ccd1" />
      <rect x="0" y="52" width="8" height="16" fill="#9aa0a6" />
      <rect x="92" y="44" width="34" height="34" rx="3" fill="#1d1f1c" />
      <text x="109" y="64" fontSize="7" fill="#8d9389" textAnchor="middle" fontFamily="monospace">
        {chip === 'rp2350' ? 'RP2350' : 'RP2040'}
      </text>
      <rect x="52" y="64" width="18" height="16" rx="2" fill="#f2f2ee" />
      <circle cx="61" cy="72" r="5" fill="#d9d9d2" stroke="#b5b5ad" />
      <circle
        className="gflash__ring"
        cx="61"
        cy="72"
        r="13"
        fill="none"
        stroke="#5cd38f"
        strokeWidth="3"
      />
      <text x="61" y="97" fontSize="9" fill="#fff" textAnchor="middle" fontWeight="700">
        BOOTSEL
      </text>
    </svg>
  )
}

export function GuidedFlash(props: Props): JSX.Element {
  const { boardLabel, chip, build, mountPath, detect, emit, percent, outcome } = props
  const drive = bootDriveName(chip)
  const desktop = isElectron()
  const status = useDeviceStatus()
  const connected = heldSerialPort(status) !== null && status.state === 'connected'
  /** What it runs now, read once: after the restart the board is gone. */
  const before = useRef<string | undefined>(status.runtime?.version)
  if (!before.current && status.runtime?.version) before.current = status.runtime.version

  const [step, setStep] = useState<GuidedStep>(0)
  const [byHand, setByHand] = useState(false)
  const [restarting, setRestarting] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  const [dir, setDir] = useState<DirHandle | null>(null)
  const [check, setCheck] = useState<DriveCheck | null>(null)
  const [nudge, setNudge] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [files, setFiles] = useState<string[] | null>(null)
  const [reconnecting, setReconnecting] = useState(false)

  const fileInput = useRef<HTMLInputElement>(null)
  /**
   * WEB: the build couldn't be downloaded (micropython.org sends no CORS
   * header, and Snakie's relay may be down). Never a dead end: download it in a
   * normal tab, pick the file, or try again, right where you are.
   */
  const fallback =
    !desktop && build.state === 'failed' ? (
      <div className="gflash__fallback" role="status">
        <p>
          <b>Snakie couldn’t fetch the firmware for you.</b> Get it in two clicks instead:
        </p>
        <ol className="gflash__ol">
          <li>
            {props.downloadUrl ? (
              <a className="firmware-link" href={props.downloadUrl} target="_blank" rel="noreferrer" download>
                Download {props.downloadUrl.split('/').pop()}
              </a>
            ) : (
              'Download the .uf2 for your board from micropython.org'
            )}{' '}
            (it goes to your Downloads folder).
          </li>
          <li>
            <button type="button" className="gflash__link" onClick={() => fileInput.current?.click()}>
              Choose the downloaded file
            </button>
          </li>
        </ol>
        <p className="gflash__small">
          <button type="button" className="gflash__link" onClick={props.onRetryDownload}>
            Try the download again
          </button>{' '}
          ·{' '}
          <button type="button" className="gflash__link" onClick={props.onChangeSetup}>
            Change board or version
          </button>
        </p>
        <input
          ref={fileInput}
          type="file"
          accept=".uf2"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) {
              setNudge(null)
              props.onLocalFile(f)
            }
          }}
        />
      </div>
    ) : null

  const go = useCallback((s: GuidedStep) => {
    setNudge(null)
    setStep(s)
  }, [])

  // DESKTOP: the drive appearing is the cue, so look for it while waiting.
  useEffect(() => {
    if (!desktop || (step !== 1 && step !== 2) || mountPath) return undefined
    const t = window.setInterval(() => void detect(), 1500)
    return () => window.clearInterval(t)
  }, [desktop, step, mountPath, detect])
  useEffect(() => {
    if (desktop && step === 1 && mountPath) go(2)
  }, [desktop, step, mountPath, go])

  // The flash finishing moves on by itself.
  useEffect(() => {
    if (step === 3 && outcome === 'success') go(4)
  }, [step, outcome, go])

  // Step 5: once the board is back, list its files, to show they survived.
  const version = status.state === 'connected' && connected ? status.runtime?.version : undefined
  useEffect(() => {
    if (step !== 4 || !version || files) return
    window.api.device
      .listDir('/')
      .then((entries) => setFiles(entries.filter((e) => !e.isDir).map((e) => e.name)))
      .catch(() => setFiles([]))
  }, [step, version, files])

  /** Step 2, option A: ask the running board to restart into its bootloader. */
  const restart = async (): Promise<void> => {
    setRestarting('busy')
    try {
      // The board drops off USB mid-command, so never wait for an answer.
      await Promise.race([
        window.api.device.exec(BOOTLOADER_SNIPPET).catch(() => undefined),
        new Promise((r) => window.setTimeout(r, 1500))
      ])
      await window.api.device.disconnect().catch(() => undefined)
      setRestarting('done')
    } catch {
      setRestarting('failed')
      setByHand(true)
    }
  }

  /** Step 3 (web): pick the drive as a folder and check it is the boot drive. */
  const chooseDrive = async (): Promise<void> => {
    setNudge(null)
    const picker = (window as unknown as { showDirectoryPicker?: DirPicker }).showDirectoryPicker
    if (!picker) {
      setCheck({
        ok: false,
        problem:
          'This browser can’t write to a drive. Open Snakie in Chrome or Edge, or use the Snakie desktop app.'
      })
      return
    }
    try {
      const handle = await picker({ mode: 'readwrite', id: 'snakie-uf2' })
      let info: string | null = null
      try {
        info = await (await (await handle.getFileHandle('INFO_UF2.TXT')).getFile()).text()
      } catch {
        info = null
      }
      setDir(handle)
      setCheck(checkBootDrive(handle.name, info, chip))
    } catch {
      // Cancelled: nothing to say, the button is still there.
    }
  }

  /** Step 4 (web): write the firmware in pieces, with real progress. */
  const writeToDrive = async (): Promise<void> => {
    if (!dir || !build.bytes) return
    const bytes = build.bytes
    setWriting(true)
    props.clearRun()
    let written = 0
    try {
      emit({ kind: 'log', message: `Writing ${build.fileName} to ${dir.name}…`, percent: 0 })
      const file = await dir.getFileHandle(build.fileName, { create: true })
      const w = await file.createWritable()
      for (const [a, b] of chunks(bytes.length)) {
        await w.write(bytes.subarray(a, b))
        written = b
        emit({ kind: 'log', message: '', percent: Math.round((written / bytes.length) * 100) })
      }
      try {
        await w.close()
      } catch {
        // The board restarts the moment the last block lands, taking the drive
        // with it, so the browser's tidy-up can fail. Every byte is written.
      }
      emit({ kind: 'done', ok: true, message: 'Copied. The board is restarting.' })
    } catch (err) {
      if (written === bytes.length)
        emit({ kind: 'done', ok: true, message: 'Copied. The board is restarting.' })
      else
        emit({ kind: 'done', ok: false, message: err instanceof Error ? err.message : String(err) })
    } finally {
      setWriting(false)
    }
  }

  const startFlash = (): void => {
    if (build.state !== 'ready') {
      setNudge(
        build.state === 'loading'
          ? 'The firmware is still downloading. Try again in a moment.'
          : 'The firmware isn’t here yet: download it and choose the file (just above).'
      )
      return
    }
    if (desktop) {
      if (!mountPath) {
        setNudge(`No ${drive} drive yet. Go back a step and put the board into flashing mode.`)
        return
      }
      props.clearRun()
      go(3)
      void props.flashDesktop()
      return
    }
    if (!check?.ok) {
      setNudge(`Choose the ${drive} drive first.`)
      return
    }
    go(3)
    void writeToDrive()
  }

  const reconnect = async (): Promise<void> => {
    setReconnecting(true)
    setFiles(null)
    try {
      await requestBoard('notfound')
    } finally {
      setReconnecting(false)
    }
  }

  const newV = build.version
  const steps = (
    <div className="gflash__steps" aria-label={`Step ${step + 1} of 5: ${GUIDED_STEPS[step]}`}>
      {GUIDED_STEPS.map((s, i) => (
        <span
          key={s}
          className={i < step ? 'done' : i === step ? 'on' : ''}
          aria-current={i === step ? 'step' : undefined}
        >
          <span className="gflash__step-name">
            {i + 1}. {s}
          </span>
        </span>
      ))}
    </div>
  )

  let body: JSX.Element
  let foot: JSX.Element
  if (step === 0) {
    body = (
      <>
        <h3>Let’s put MicroPython {newV ?? ''} on it</h3>
        <dl className="gflash__ver">
          <dt>Board</dt>
          <dd>{boardLabel}</dd>
          <dt>On it now</dt>
          <dd className={before.current ? 'old' : ''}>
            {before.current ? `MicroPython ${before.current}` : 'Not known (no board connected)'}
          </dd>
          <dt>Putting on</dt>
          <dd>
            MicroPython {newV ?? ''}{' '}
            {build.state === 'ready' && <span className="ok">✓ ready</span>}
            {build.state === 'loading' && <span className="gflash__small">downloading…</span>}
            {build.state === 'ready' && build.fileName && build.fileName !== 'firmware.uf2' && (
              <span className="gflash__small">{build.fileName}</span>
            )}
            {build.state === 'failed' && <span className="gflash__small">not downloaded yet</span>}
          </dd>
        </dl>
        {fallback}
        <p className="gflash__small">
          Files on the board stay where they are: flashing only replaces MicroPython itself. Takes
          about a minute.{' '}
          <button type="button" className="gflash__link" onClick={props.onChangeSetup}>
            Change board or version
          </button>
        </p>
      </>
    )
    foot = (
      <>
        <span className="gflash__l">Nothing changes on the board until step 4.</span>
        <B onClick={props.onClose}>Cancel</B>
        <B go onClick={() => go(1)}>
          Next: flashing mode →
        </B>
      </>
    )
  } else if (step === 1) {
    const auto = connected && !byHand && restarting !== 'done'
    body = auto ? (
      <>
        <h3>Put the board into flashing mode</h3>
        <p>
          Your board is connected, so Snakie can restart it into flashing mode for you. No buttons
          to hold.
        </p>
        <div className="gflash__status gflash__status--ok">
          <i />
          <span>
            <b>Connected</b> · {boardLabel}
          </span>
        </div>
        <p className="gflash__small">
          It disconnects from Snakie and comes back as a drive called <b>{drive}</b>.{' '}
          <button type="button" className="gflash__link" onClick={() => setByHand(true)}>
            I’d rather do it by hand
          </button>
        </p>
      </>
    ) : (
      <>
        <h3>Put the board into flashing mode</h3>
        {restarting === 'done' ? (
          <p>
            Snakie asked the board to restart. A drive called <b>{drive}</b> should open on your
            computer in a moment. If it doesn’t, do it by hand:
          </p>
        ) : null}
        <div className="gflash__row">
          <PicoPicture chip={chip} />
          <ol className="gflash__ol">
            <li>
              <b>Unplug</b> the board from USB.
            </li>
            <li>
              <b>Hold BOOTSEL</b> (the white button).
            </li>
            <li>
              Keep holding it and <b>plug the board back in</b>, then let go.
            </li>
          </ol>
        </div>
        <div
          className={`gflash__status${desktop && mountPath ? ' gflash__status--ok' : ' gflash__status--wait'}`}
        >
          <i />
          <span>
            {desktop && mountPath ? (
              <>
                <b>{drive}</b> found
              </>
            ) : (
              <>
                {desktop ? 'Watching for' : 'A drive called'} <b>{drive}</b>
                {desktop ? '…' : ' should open on your computer.'}
              </>
            )}
          </span>
        </div>
        <p className="gflash__small">No drive? Try another USB cable: some only carry power.</p>
      </>
    )
    foot = (
      <>
        <B onClick={() => go(0)}>← Back</B>
        {auto ? (
          <B go onClick={() => void restart()}>
            {restarting === 'busy' ? 'Restarting…' : 'Restart into flashing mode'}
          </B>
        ) : desktop ? (
          <B
            go
            onClick={() =>
              mountPath
                ? go(2)
                : setNudge(`Still watching for ${drive}. Hold BOOTSEL while you plug in.`)
            }
          >
            Next: the drive →
          </B>
        ) : (
          <B go onClick={() => go(2)}>
            I can see {drive} →
          </B>
        )}
      </>
    )
  } else if (step === 2) {
    body = desktop ? (
      <>
        <h3>The {drive} drive</h3>
        {mountPath ? (
          <div className="gflash__status gflash__status--ok">
            <i />
            <span>
              <b>{drive}</b> · {mountPath}
            </span>
          </div>
        ) : (
          <div className="gflash__status gflash__status--wait">
            <i />
            <span>
              Watching for <b>{drive}</b>…
            </span>
          </div>
        )}
        <p className="gflash__small">
          Snakie copies the firmware onto it. Keep the board plugged in until it restarts.
        </p>
      </>
    ) : (
      <>
        <h3>Choose the {drive} drive</h3>
        <p>
          Your browser asks which folder Snakie may use. Pick the <b>{drive}</b> drive, then press{' '}
          <b>Allow</b> when it asks to let Snakie edit files there.
        </p>
        {check && (
          <div
            className={`gflash__status ${check.ok ? 'gflash__status--ok' : 'gflash__status--bad'}`}
            role="status"
          >
            <i />
            <span>
              {check.ok ? (
                <>
                  <b>{dir?.name}</b> · {check.model ?? 'boot drive'}, checked. Matches your board.
                </>
              ) : (
                check.problem
              )}
            </span>
          </div>
        )}
        {fallback}
      </>
    )
    foot = (
      <>
        <B onClick={() => go(1)}>← Flashing mode</B>
        {!desktop && check?.ok && <B onClick={() => void chooseDrive()}>Choose drive again</B>}
        {!desktop && !check?.ok ? (
          <B go onClick={() => void chooseDrive()}>
            Choose drive
          </B>
        ) : (
          <B go onClick={startFlash}>
            Flash MicroPython {newV ?? ''}
          </B>
        )}
      </>
    )
  } else if (step === 3) {
    const failed = outcome === 'error'
    body = failed ? (
      <>
        <h3>That didn’t work</h3>
        <div className="gflash__status gflash__status--bad" role="status">
          <i />
          <span>{props.lastError ?? 'The copy stopped part way.'}</span>
        </div>
        <p>
          Put the board back into flashing mode and try again. Nothing is lost: it still has its old
          firmware.
        </p>
      </>
    ) : (
      <>
        <h3>Flashing MicroPython {newV ?? ''}…</h3>
        <div
          className="gflash__bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? 0}
        >
          <i style={{ width: `${percent ?? 0}%` }} />
        </div>
        <div className="gflash__warn">
          <span aria-hidden="true">⚠</span>
          <span>
            <b>Keep the board plugged in.</b> The drive closes by itself when it’s done and the
            board restarts.
          </span>
        </div>
      </>
    )
    foot = failed ? (
      <>
        <B onClick={props.onClose}>Close</B>
        <B go onClick={() => go(1)}>
          Try again
        </B>
      </>
    ) : (
      <span className="gflash__l">
        {writing || percent !== null ? `${percent ?? 0}%` : 'Starting…'}
      </span>
    )
  } else {
    const same = version && newV && version.replace(/^v/, '') === newV
    body = !version ? (
      <>
        <h3>Copied. Now reconnect to check it</h3>
        <p>
          The board has restarted with the new firmware. Connect it again and Snakie reads the
          version off it, so you know it worked.
        </p>
      </>
    ) : same ? (
      <>
        <div className="gflash__big">
          <div className="gflash__tick" aria-hidden="true">
            ✓
          </div>
          <div>
            <h3>Your board is running MicroPython {version}</h3>
            <div className="gflash__small">
              Checked on the board just now.{before.current ? ` It was ${before.current}.` : ''}
            </div>
          </div>
        </div>
        <dl className="gflash__ver">
          <dt>Your files</dt>
          <dd>
            {files === null
              ? 'Checking…'
              : files.length === 0
                ? 'No files on the board'
                : `${files.slice(0, 2).join(', ')}${files.length > 2 ? ` and ${files.length - 2} more` : ''} still on the board ✓`}
          </dd>
          <dt>What’s new</dt>
          <dd>
            <a
              className="firmware-link"
              href={`https://github.com/micropython/micropython/releases/tag/v${version}`}
              target="_blank"
              rel="noreferrer"
            >
              MicroPython {version} release notes
            </a>
          </dd>
        </dl>
      </>
    ) : (
      <>
        <h3>The board still says MicroPython {version}</h3>
        <div className="gflash__warn">
          <span aria-hidden="true">⚠</span>
          <span>
            The copy may not have reached the board. Put it back into flashing mode and try again.
          </span>
        </div>
      </>
    )
    foot = !version ? (
      <>
        <B onClick={props.onClose}>Close</B>
        <B go onClick={() => void reconnect()}>
          {reconnecting ? 'Connecting…' : 'Connect and check'}
        </B>
      </>
    ) : same ? (
      <B go onClick={props.onClose}>
        Done
      </B>
    ) : (
      <>
        <B onClick={props.onClose}>Close</B>
        <B go onClick={() => go(1)}>
          Try again
        </B>
      </>
    )
  }

  return (
    <div className="gflash">
      {steps}
      <div className="gflash__bd">{body}</div>
      <div className="gflash__ft">
        {nudge && (
          <p className="gflash__nudge" role="status">
            {nudge}
          </p>
        )}
        {foot}
      </div>
    </div>
  )
}
