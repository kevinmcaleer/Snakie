/**
 * Find & Replace inside the page, for the web build.
 * =============================================================================
 *
 * On desktop, Find & Replace is its own small OS window (`find.html`, #146) that
 * talks to the editor over IPC. A browser tab has no such window, and the web
 * build used to keep the preload fallback's no-op `find` stub, so the Find
 * button and Ctrl/Cmd-F did nothing at all on app.snakie.org.
 *
 * This is the same `window.api.find` contract, served in one page: `open` and
 * `close` show and hide a floating panel ({@link FindPanel}), and the command and
 * status channels are plain listener sets, so `FindReplace` and the AppShell
 * handler that runs the search work unchanged.
 *
 * Pure and DOM-free, so tests drive it directly.
 */
import type { FindCommandPayload, FindStatusPayload } from '../../../preload/index.d'

type Listener<T> = (value: T) => void

/** The `window.api.find` shape, plus what the floating panel subscribes to. */
export interface InPageFind {
  open: () => Promise<void>
  close: () => void
  onClosed: (cb: () => void) => () => void
  sendCommand: (cmd: FindCommandPayload) => void
  onCommand: (cb: Listener<FindCommandPayload>) => () => void
  sendStatus: (status: FindStatusPayload) => void
  onStatus: (cb: Listener<FindStatusPayload>) => () => void
  /** Whether the panel is showing. */
  isOpen: () => boolean
  /** Fires with the new open state, and with `true` again when an already open
   *  panel is asked to open (so it can take focus back). */
  onOpenChange: (cb: Listener<boolean>) => () => void
}

function listeners<T>(): {
  add: (cb: Listener<T>) => () => void
  emit: (value: T) => void
} {
  const set = new Set<Listener<T>>()
  return {
    add: (cb) => {
      set.add(cb)
      return () => {
        set.delete(cb)
      }
    },
    emit: (value) => {
      for (const cb of [...set]) cb(value)
    }
  }
}

export function createInPageFind(): InPageFind {
  let open = false
  const openChange = listeners<boolean>()
  const closed = listeners<void>()
  const commands = listeners<FindCommandPayload>()
  const statuses = listeners<FindStatusPayload>()
  return {
    open: async () => {
      open = true
      openChange.emit(true)
    },
    close: () => {
      if (!open) return
      open = false
      openChange.emit(false)
      closed.emit()
    },
    onClosed: (cb) => closed.add(() => cb()),
    sendCommand: (cmd) => commands.emit(cmd),
    onCommand: (cb) => commands.add(cb),
    sendStatus: (status) => statuses.emit(status),
    onStatus: (cb) => statuses.add(cb),
    isOpen: () => open,
    onOpenChange: (cb) => openChange.add(cb)
  }
}

/** The one the web build installs as `window.api.find`. */
let shared: InPageFind | null = null
export function inPageFind(): InPageFind {
  if (!shared) shared = createInPageFind()
  return shared
}
