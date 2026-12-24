import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import './GitPublishDialog.css'
import './ShareProjectDialog.css'
import './SendToBettercadDialog.css'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { useWorkspaceLayout } from '../store/layout'
import { IS_WEB } from '../lib/env'
import { folderName } from '../lib/project-model'
import { packRobot, robotComponents, robotFileName, type PackedRobot } from '../lib/bettercad-robot'
import { bettercadReceiveUrl, handToBettercad, type BcResult } from '../../../shared/bettercad-send'
import { useHierarchy } from './use-hierarchy'
import { downloadBlob } from './svg-export'

/**
 * SEND TO BETTERCAD: the Build robot, opened as a BetterCAD model with every
 * part a component of its own, in place and with its joints.
 *
 * Opened from Build and from Share project. It lists what will go, sends it, and
 * always offers the same robot as a file, for when a browser won't pass it on.
 */
export interface SendToBettercadDialogProps {
  /** The project folder, for the names its parts have in Electronics. */
  folder: string | null
  /** The robot as it stands now, unsaved edits included. */
  urdf: string
  /** The folder the URDF's mesh paths start from. */
  base: string
  onClose: () => void
}

type Phase = 'ready' | 'sending' | 'sent'

export function SendToBettercadDialog({ folder, urdf, base, onClose }: SendToBettercadDialogProps): JSX.Element {
  const dialogRef = useFocusTrap<HTMLDivElement>(true)
  const { switchWorkspace } = useWorkspaceLayout()
  const { nodes, robot } = useHierarchy({ folder: folder ?? undefined, urdf })
  // The project's name, as the project menu shows it.
  const name = robot.name?.trim() || (folder ? folderName(folder) : '') || 'My robot'
  const components = useMemo(() => robotComponents(nodes), [nodes])
  const [phase, setPhase] = useState<Phase>('ready')
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState<string[]>([])
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const pack = (): Promise<PackedRobot> =>
    packRobot(
      { name, urdf, base, components },
      {
        read: (path) => window.api.fs.readFileBytes(path),
        daeToStl: async (file, bytes) => (await import('./dae-to-stl')).daeToStl(file, bytes)
      }
    )

  const send = async (): Promise<void> => {
    setError(null)
    setMissing([])
    // Opened before anything is awaited: a browser only allows it in the press.
    const popup = IS_WEB ? window.open(bettercadReceiveUrl(), '_blank') : null
    if (IS_WEB && !popup) {
      setError('Your browser stopped the new tab. Allow pop-ups for Snakie and press Send again, or save the robot file and open it in BetterCAD.')
      return
    }
    setPhase('sending')
    const packed = pack()
    void packed.then((p) => alive.current && setMissing(p.missing)).catch(() => undefined)
    let result: BcResult
    try {
      if (popup) result = await handToBettercad(popup, name, packed.then((p) => p.zip))
      else {
        const desktop = window.api.bettercad
        result = desktop
          ? await desktop.send({ name, zip: (await packed).zip })
          : { ok: false, error: 'Restart Snakie to finish its update, then send it again. Or save the robot file.' }
      }
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    if (!alive.current) return
    if (result.ok) setPhase('sent')
    else {
      setError(result.error)
      setPhase('ready')
    }
  }

  const save = async (): Promise<void> => {
    setError(null)
    try {
      const packed = await pack()
      setMissing(packed.missing)
      downloadBlob(new Blob([packed.zip.slice().buffer], { type: 'application/zip' }), robotFileName(name))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const empty = components.length === 0
  const bought = components.some((c) => c.bought)

  // On the page itself: Build's own panels would sit over it, or clip it.
  return createPortal(
    <div
      className="gh-pub__overlay"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div ref={dialogRef} className="gh-pub share send-bc" role="dialog" aria-modal="true" aria-labelledby="send-bc-title">
        <h2 className="gh-pub__title" id="send-bc-title">
          Send {name} to BetterCAD
        </h2>
        {empty ? (
          <>
            <p className="gh-pub__help">
              Your robot has no parts in Build yet. Put the parts from Electronics in place first, and each one becomes
              a component in BetterCAD.
            </p>
            <div className="gh-pub__actions">
              <button type="button" className="gh-pub__btn" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                className="gh-pub__btn gh-pub__btn--primary"
                onClick={() => {
                  onClose()
                  switchWorkspace('robot')
                }}
              >
                Go to Build
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="gh-pub__help">
              Each part becomes its own component, where it is now and with its joints. Your robot in Snakie stays as it is.
            </p>
            <ul className="send-bc__parts" aria-label="Components">
              {components.map((c) => (
                <li key={c.link}>
                  <span className="send-bc__name">{c.name}</span>
                  {c.bought && <span className="send-bc__tag">Bought part</span>}
                </li>
              ))}
            </ul>
            {bought && (
              <p className="gh-pub__help">
                Bought parts come in see-through, to design around. BetterCAD leaves them out of your prints.
              </p>
            )}
            {phase === 'sending' && (
              <p className="gh-pub__note gh-pub__note--busy" role="status">
                {IS_WEB ? 'Sending it to the BetterCAD tab…' : 'Your browser is opening. Press Open in BetterCAD there.'}
              </p>
            )}
            {phase === 'sent' && (
              <p className="gh-pub__note" role="status">
                Sent. It’s open in your BetterCAD tab: save it there to keep it.
              </p>
            )}
            {missing.length > 0 && (
              <p className="gh-pub__note" role="status">
                These 3-D shapes couldn’t be read, so they were left out: {missing.join(', ')}.
              </p>
            )}
            {error && (
              <p className="gh-pub__error" role="alert">
                {error}
              </p>
            )}
            <div className="gh-pub__actions send-bc__actions">
              <button type="button" className="gh-pub__btn" onClick={() => void save()}>
                Save the robot file
              </button>
              <button type="button" className="gh-pub__btn" onClick={onClose}>
                {phase === 'sent' ? 'Done' : 'Close'}
              </button>
              <button type="button" className="gh-pub__btn gh-pub__btn--primary" onClick={() => void send()}>
                {phase === 'ready' ? 'Send to BetterCAD' : 'Send again'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  )
}

export default SendToBettercadDialog
