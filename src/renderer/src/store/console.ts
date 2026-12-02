/**
 * Console store (issue #78).
 *
 * No renderer-side console buffer existed before this — device output lived only
 * inside the xterm instance (`ShellPanel`/`Terminal`), which can't be read back.
 * This store subscribes ONCE to `window.api.device.onData`, decodes the bytes,
 * and keeps a bounded line buffer so the chat can attach recent REPL output as
 * context. Instrument telemetry is filtered out first (see `console-buffer.ts`),
 * so the buffer holds what the console shows.
 *
 * It also records a "Run marker": the buffer position when the user pressed Run.
 * `getSinceRun()` returns everything printed after that marker, so "send console
 * to chat" delivers just the current program's output rather than all scrollback.
 *
 * Implemented as a React context (matching `store/diagnostics.ts`). Consume via
 * `useConsole()`; wrap the app in <ConsoleProvider> near the root.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode
} from 'react'
import { createConsoleBuffer, type ConsoleBuffer } from './console-buffer'

export interface ConsoleStore {
  /** Snapshot of all retained console lines (oldest first), joined with `\n`. */
  getAll: () => string
  /** Console output printed since the last {@link ConsoleStore.markRun} call. */
  getSinceRun: () => string
  /** Record the current buffer position as the start of a Run (called on Run). */
  markRun: () => void
}

const ConsoleContext = createContext<ConsoleStore | null>(null)

/** Provides the console store. Wrap the app once near the root. */
export function ConsoleProvider({ children }: { children: ReactNode }): JSX.Element {
  // Created once; holds only what the console shows (telemetry filtered out),
  // so a stream of instrument data can't evict the real output — see
  // console-buffer.ts.
  const bufferRef = useRef<ConsoleBuffer | null>(null)
  if (!bufferRef.current) bufferRef.current = createConsoleBuffer()
  const buffer = bufferRef.current

  useEffect(() => {
    const decoder = new TextDecoder()
    const unsub = window.api.device.onData((chunk) => {
      buffer.push(decoder.decode(chunk, { stream: true }))
    })
    return unsub
  }, [buffer])

  const getAll = useCallback((): string => buffer.getAll(), [buffer])
  const getSinceRun = useCallback((): string => buffer.getSinceRun(), [buffer])
  const markRun = useCallback((): void => buffer.markRun(), [buffer])

  const store = useMemo<ConsoleStore>(
    () => ({ getAll, getSinceRun, markRun }),
    [getAll, getSinceRun, markRun]
  )

  return createElement(ConsoleContext.Provider, { value: store }, children)
}

/** Access the console store. Must be used within <ConsoleProvider>. */
export function useConsole(): ConsoleStore {
  const ctx = useContext(ConsoleContext)
  if (!ctx) throw new Error('useConsole must be used within a ConsoleProvider')
  return ctx
}
