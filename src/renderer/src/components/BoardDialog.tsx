import { useCallback, useEffect, useState } from 'react'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { useViewportSize } from '../hooks/useViewportSize'
import {
  isPickerCancelled,
  isUsbBlocked,
  setVirtualChosen,
  shortBoardName,
  type BoardAsk
} from '../lib/board-choice'
import { useActiveBoardName } from '../store/active-board'
import {
  isRealBoardPort,
  VIRTUAL_PORT_PATH,
  WEBSERIAL_PICK_PATH
} from '../../../shared/virtual-device'
import {
  registerBoardDialogHost,
  setBoardDialogOpen,
  type BoardDialogRequest
} from './board-dialog-bus'
import { VirtualIcon } from './VirtualIcon'
import './BoardDialog.css'

const WEB = !!import.meta.env.VITE_SNAKIE_WEB

const TITLES: Record<BoardAsk, string> = {
  notfound: 'No board found',
  unplugged: 'Your board was unplugged',
  blocked: 'This computer can’t reach USB boards',
  nousb: 'Use the virtual board here'
}

/** A USB cable that stops short of a board: "nothing is plugged in". */
function CableArt(): JSX.Element {
  return (
    <svg className="bdlg__art" width="230" height="74" viewBox="0 0 230 74" aria-hidden="true">
      <path d="M4 37 H70" stroke="currentColor" strokeWidth="5" strokeLinecap="round" fill="none" />
      <rect
        x="70"
        y="29"
        width="22"
        height="16"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <path
        d="M100 37 h6 M114 37 h6 M128 37 h6"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <rect
        x="142"
        y="8"
        width="84"
        height="58"
        rx="6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <rect x="142" y="29" width="10" height="16" rx="1.5" fill="currentColor" opacity=".55" />
      <rect
        x="176"
        y="24"
        width="24"
        height="24"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="162" cy="18" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.8" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <circle key={i} cx={152 + i * 13} cy="61" r="2" fill="currentColor" />
      ))}
    </svg>
  )
}

/**
 * THE BOARD DIALOG (#1397) — what happens when Snakie has no board to run on.
 * Try again, search for a board, or use the virtual board; never a silent
 * switch. Words and buttons follow the reason: a board that went away, a school
 * computer that blocks USB, or a device (iPad) that has no USB at all.
 */
function BoardDialog({
  req,
  onDone
}: {
  req: BoardDialogRequest
  onDone: (connected: boolean) => void
}): JSX.Element {
  const [reason, setReason] = useState<BoardAsk>(req.reason)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [tips, setTips] = useState(false)
  const sheet = useViewportSize() === 'phone'
  const boardName = shortBoardName(useActiveBoardName()) ?? 'Pico'
  const ref = useFocusTrap<HTMLDivElement>(true)

  const connect = useCallback(
    async (path: string): Promise<void> => {
      await window.api.device.connect(path)
      onDone(true)
    },
    [onDone]
  )

  const tryAgain = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setNote(null)
    try {
      const ports = await window.api.device.listPorts()
      const real = ports.filter((p) => isRealBoardPort(p.path))
      const board = real.find((p) => p.path === req.lastRealPort) ?? real[0]
      if (board) {
        setVirtualChosen(false)
        await connect(board.path)
        return
      }
      setNote(
        WEB
          ? 'Still no board. If it is plugged in, press Search for a board to let the browser see it.'
          : 'Still no board. Check the cable is a data cable, and that no other app has the board open.'
      )
    } catch (err) {
      setNote(`Couldn’t connect: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }, [busy, connect, req.lastRealPort])

  // Web only: the browser's own USB chooser. Must run inside the click.
  const search = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setNote(null)
    try {
      setVirtualChosen(false)
      await connect(WEBSERIAL_PICK_PATH)
    } catch (err) {
      if (isUsbBlocked(err)) setReason('blocked')
      else if (!isPickerCancelled(err))
        setNote(`Couldn’t open that board: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }, [busy, connect])

  const chooseVirtual = useCallback(async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      setVirtualChosen(true)
      await connect(VIRTUAL_PORT_PATH)
    } catch (err) {
      setNote(
        `Couldn’t start the virtual board: ${err instanceof Error ? err.message : String(err)}`
      )
      setBusy(false)
    }
  }, [busy, connect])

  const usb = reason === 'notfound' || reason === 'unplugged'
  const body: Record<BoardAsk, JSX.Element> = {
    notfound: (
      <>
        Snakie couldn’t find a board on USB. Plug it in with a <strong>data</strong> cable (some
        cables only charge), then try again.
      </>
    ),
    unplugged: (
      <>
        Your board disconnected. Plug it back in and press Try again. Your code is safe in the
        editor.
      </>
    ),
    blocked: (
      <>
        This computer’s settings turn off USB boards in the browser, so Snakie can’t search for one.
        You can run your code on the virtual board now, and ask your IT team to allow{' '}
        <strong>Web Serial</strong> for this site.
      </>
    ),
    nousb: (
      <>
        This browser can’t talk to USB boards (iPads, phones, Safari and Firefox can’t). Your code
        runs on the virtual board on this screen. To use a real board, open Snakie in Chrome or Edge
        on a laptop or Chromebook.
      </>
    )
  }

  return (
    <div
      className={`bdlg-overlay${sheet ? ' bdlg-overlay--sheet' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onDone(false)
      }}
    >
      <div
        className="bdlg"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bdlg-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.preventDefault()
            onDone(false)
          }
        }}
      >
        {sheet ? (
          <div className="bdlg__grab" aria-hidden="true" />
        ) : (
          <button
            type="button"
            className="bdlg__close"
            aria-label="Close"
            onClick={() => onDone(false)}
          >
            ×
          </button>
        )}
        {reason !== 'nousb' && <CableArt />}
        <h2 className="bdlg__title" id="bdlg-title">
          {TITLES[reason]}
        </h2>
        <p className="bdlg__body">{body[reason]}</p>
        {usb && (
          <div className="bdlg__row">
            <button
              type="button"
              className="btn btn--primary bdlg__btn"
              onClick={() => void tryAgain()}
            >
              {busy ? 'Looking…' : 'Try again'}
            </button>
            {WEB && (
              <button
                type="button"
                className="btn btn--ghost bdlg__btn"
                onClick={() => void search()}
              >
                Search for a board…
              </button>
            )}
          </div>
        )}
        {note && (
          <p className="bdlg__note" role="status">
            {note}
          </p>
        )}
        {usb && <div className="bdlg__or">or, no board with you?</div>}
        <button type="button" className="bdlg__choice" onClick={() => void chooseVirtual()}>
          <VirtualIcon size={30} />
          <span className="bdlg__choice-text">
            <b>Use the virtual board</b>
            <span>
              A {boardName} on screen. Your code runs and its LED lights up, with no hardware.
            </span>
          </span>
          <span className="bdlg__go" aria-hidden="true">
            ›
          </span>
        </button>
        {usb && (
          <button
            type="button"
            className="bdlg__help"
            aria-expanded={tips}
            onClick={() => setTips(!tips)}
          >
            Why can’t Snakie see my board?
          </button>
        )}
        {usb && tips && (
          <ul className="bdlg__tips">
            <li>Some USB cables only carry power. Try another cable.</li>
            <li>
              Close other apps or browser tabs that have the board open (Thonny, another Snakie
              tab).
            </li>
            <li>
              A Pico that shows up as a drive called RPI-RP2 has no MicroPython yet: use Flash
              firmware in the status bar.
            </li>
            {WEB && <li>In the browser’s list, pick the board and press Connect.</li>}
          </ul>
        )}
        {reason === 'blocked' && (
          <p className="bdlg__note">
            For IT: Snakie needs the Web Serial API (the <code>DefaultSerialGuardSetting</code>{' '}
            policy) allowed for this site.
          </p>
        )}
      </div>
    </div>
  )
}

/** Mounted once in the shell: shows the dialog whenever something asks. */
export function BoardDialogHost(): JSX.Element | null {
  const [req, setReq] = useState<BoardDialogRequest | null>(null)
  useEffect(() => {
    registerBoardDialogHost((r) => setReq(r))
    return () => registerBoardDialogHost(null)
  }, [])
  useEffect(() => setBoardDialogOpen(req !== null), [req])
  const done = useCallback(
    (connected: boolean) => {
      req?.resolve(connected)
      setReq(null)
    },
    [req]
  )
  return req ? <BoardDialog req={req} onDone={done} /> : null
}
