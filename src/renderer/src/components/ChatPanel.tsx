import { FormEvent, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { LlmMessage, LlmStreamEvent } from '../../../preload/index.d'
import { useWorkspace } from '../store/workspace'
import { useConsole } from '../store/console'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { useChatProviders } from '../hooks/useChatProviders'
import { openSettings } from './settingsBus'
import { AiSettingsTab } from './ChatSettings'
import { ASK_AI_EVENT, askAiAboutError, type AskAiDetail } from '../lib/ask-ai'
import { setAiSetting, useAiAccess } from '../lib/ai-access'
import { hideAiTab, useAiBarSlot, useAiTabShown } from '../lib/ai-tab'
import { changeLabel, changedLabel, planCodeChange, type CodeChange } from '../lib/ai-apply'
import { applyCodeChange, type AppliedChange } from '../lib/ai-apply-editor'
import {
  errorAskContext,
  useLastError,
  type ErrorAskContext
} from '../lib/error-card-store'
import './ChatPanel.css'

/**
 * ASK AI, AS A TAB IN THE CONSOLE SHEET (#18 → #83 → #1407)
 * ========================================================================
 *
 * The multi-provider chat. It used to be a panel on the right; since Kev's
 * call on 2026-12-02 it is a tab beside Console / Problems / Board, so the
 * editor keeps its full width and "Ask AI about this" on an error card just
 * flips the sheet. Like the console, it is dark in both skins.
 *
 *   - Which AI and model sit in the sheet's bar while the tab shows (portalled
 *     into the bar's slot), with a ＋ for a new chat. Keys, Copilot sign-in and
 *     autocomplete stay in Settings → AI.
 *   - Before AI is set up (the web: your own key and "I'm 18 or older"), or
 *     with AI help off, the tab shows that setup itself, not a dead box.
 *   - A code answer offers one button that changes only the lines it is for
 *     ("Change line 11"), with Undo, instead of replacing the whole file.
 *   - If a program stops with an error while you are here, a strip says so.
 *
 * All provider calls run in the main process (or, on the web, straight from
 * the browser to the provider); this only talks to `window.api.llm`.
 */

interface ChatTurn extends LlmMessage {
  /** Stable key for React lists. */
  id: string
  /** What was sent with a question, shown above it ("Sent: NameError on line 11 …"). */
  sent?: string
}

/** "NameError on line 11 and lines 6 to 11 of main.py". */
function describeErrorContext(c: ErrorAskContext, openFile?: string | null): string {
  // On the web an editor model's name is a number, not the file's.
  const name = c.fileName && !/^\d+$/.test(c.fileName) ? c.fileName : openFile
  let s = c.error.split(':')[0]
  if (c.line) s += ` on line ${c.line}`
  if (c.snippet) s += ` and lines ${c.from} to ${c.to}${name ? ` of ${name}` : ''}`
  return s
}

export function ChatPanel(): JSX.Element {
  const access = useAiAccess()
  const { keyStatus } = useChatProviders()
  const ready = access === 'on' && (keyStatus?.hasKey ?? false)
  // Mount the conversation once, and keep it (and what was typed) while setup
  // or another tab shows.
  return (
    <div className="chat">
      {!ready && (
        <div className="chat__setup">
          <AiSettingsTab />
        </div>
      )}
      <ChatThread hidden={!ready} />
    </div>
  )
}

function ChatThread({ hidden }: { hidden: boolean }): JSX.Element {
  const { openFiles, activeId } = useWorkspace()
  const activeFile = openFiles.find((f) => f.id === activeId)
  const { getSinceRun } = useConsole()
  const tabShown = useAiTabShown()
  const slot = useAiBarSlot()

  const {
    providers,
    provider,
    setProviderId,
    model,
    setModel,
    effort,
    setEffort,
    speed,
    setSpeed,
    error: providerError
  } = useChatProviders()

  // ── Thread state ──────────────────────────────────────────────────────────
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [input, setInput] = useState('')
  // AI-first default (issue #82): include the active file ON by default so the
  // model always sees the up-to-date editor content.
  const [includeFile, setIncludeFile] = useLocalStorage<boolean>(
    'snakie.chat.includeActiveFile',
    true
  )
  const [includeConsole, setIncludeConsole] = useState(false)
  /** Set by "Ask AI about this error": what the next message sends instead of
   *  the file and console (#1409). Cleared once sent, or with its ✕. */
  const [errorContext, setErrorContext] = useState<ErrorAskContext | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Live-streaming assistant text for the in-flight reply. */
  const [streaming, setStreaming] = useState<string | null>(null)

  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const streamingRef = useRef('')

  useEffect(() => {
    const unsub = window.api.llm.onStream((event: LlmStreamEvent) => {
      if (event.type === 'start') {
        streamingRef.current = ''
        setStreaming('')
      } else if (event.type === 'delta') {
        streamingRef.current += event.text
        setStreaming(streamingRef.current)
      }
    })
    return unsub
  }, [])

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, streaming, tabShown])

  const sendText = useCallback(
    async (text: string): Promise<void> => {
      if (!text) {
        inputRef.current?.focus()
        return
      }
      if (busy || !provider) return
      setError(null)

      const err = errorContext
      const sent = err
        ? describeErrorContext(err, activeFile?.name)
        : [
            includeFile && activeFile ? activeFile.name : null,
            includeConsole ? 'the console output since the last Run' : null
          ]
            .filter(Boolean)
            .join(' and ') || undefined
      const userTurn: ChatTurn = { id: `u-${Date.now()}`, role: 'user', content: text, sent }
      const history = [...turns, userTurn]
      setTurns(history)
      setInput('')
      setBusy(true)
      setStreaming('')
      streamingRef.current = ''

      const consoleOutput = err
        ? `${err.traceback}\n\n${
            err.snippet
              ? `Lines ${err.from} to ${err.to} of ${err.fileName ?? 'the program'}:\n${err.snippet}`
              : ''
          }`
        : includeConsole
          ? getSinceRun() || undefined
          : undefined
      if (err) setErrorContext(null)

      try {
        const reply = await window.api.llm.sendMessage({
          providerId: provider.id,
          model,
          effort,
          speed,
          messages: history.map((t) => ({ role: t.role, content: t.content })),
          activeFile:
            !err && includeFile && activeFile
              ? { name: activeFile.name, content: activeFile.content }
              : undefined,
          consoleOutput
        })
        setTurns((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: reply }])
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
        setStreaming(null)
        streamingRef.current = ''
      }
    },
    [busy, turns, provider, model, effort, speed, includeFile, activeFile, includeConsole, getSinceRun, errorContext]
  )

  const send = useCallback(
    async (e: FormEvent): Promise<void> => {
      e.preventDefault()
      await sendText(input.trim())
    },
    [input, sendText]
  )

  // Ask AI (#1408): the command palette, Ctrl/Cmd+I and errors open this tab
  // with something attached. We stage the question rather than auto-submit so
  // the user can say what they want first.
  useEffect(() => {
    const handler = (e: Event): void => {
      const about = (e as CustomEvent<AskAiDetail>).detail?.about ?? 'file'
      if (about === 'error') {
        setStrippedFor(lastErrorRef.current)
        const ctx = errorAskContext()
        if (!ctx) return
        setErrorContext(ctx)
        setInput(
          ctx.line ? `Why does line ${ctx.line} stop my program?` : 'What does this error mean?'
        )
      } else if (about === 'console') {
        setIncludeConsole(true)
        setInput((prev) =>
          prev.trim() ? prev : 'Here is my console output. Can you help me understand it?'
        )
      } else {
        setIncludeFile(true)
      }
      // After the sheet has opened, so focus lands in a visible box.
      window.setTimeout(() => inputRef.current?.focus(), 80)
    }
    window.addEventListener(ASK_AI_EVENT, handler)
    return () => window.removeEventListener(ASK_AI_EVENT, handler)
  }, [setIncludeFile])

  const clearThread = useCallback((): void => {
    setTurns([])
    setError(null)
    setStreaming(null)
  }, [])

  // A program that stops with an error while you're here (#1407).
  // Only for an error that came after you opened the tab (or asked about it):
  // the one you came here about needs no reminder.
  const lastError = useLastError()
  const [strippedFor, setStrippedFor] = useState<unknown>(null)
  const lastErrorRef = useRef(lastError)
  lastErrorRef.current = lastError
  useEffect(() => {
    if (tabShown) setStrippedFor(lastErrorRef.current)
  }, [tabShown])
  const showStrip =
    !!lastError &&
    !lastError.fixed &&
    !lastError.dismissed &&
    strippedFor !== lastError &&
    // A fresh error card waiting by another name for the same run.
    (strippedFor as { parsed?: unknown } | null)?.parsed !== lastError.parsed

  const providerLabel = provider?.label ?? 'AI'
  const modelLabel = provider?.models.find((m) => m.id === model)?.label ?? model
  const shownError = error ?? providerError

  return (
    <div className={`chat__main${hidden ? ' chat__main--hidden' : ''}`}>
      {tabShown && !hidden && slot &&
        createPortal(
          <BarControls
            providerLabel={providerLabel}
            modelLabel={modelLabel}
            onNewChat={clearThread}
            menu={
              provider ? (
                <>
                  <MenuSelect
                    label="AI"
                    value={provider.id}
                    onChange={setProviderId}
                    options={providers.map((p) => ({ value: p.id, label: p.label }))}
                  />
                  <MenuSelect
                    label="Model"
                    value={model}
                    onChange={setModel}
                    options={provider.models.map((m) => ({ value: m.id, label: m.label }))}
                  />
                  {provider.efforts && provider.efforts.length > 0 && (
                    <MenuSelect
                      label="Effort"
                      value={effort ?? ''}
                      onChange={setEffort}
                      options={[
                        { value: '', label: 'Auto' },
                        ...provider.efforts.map((v) => ({ value: v, label: v }))
                      ]}
                    />
                  )}
                  {provider.speeds && provider.speeds.length > 0 && (
                    <MenuSelect
                      label="Speed"
                      value={speed ?? ''}
                      onChange={setSpeed}
                      options={[
                        { value: '', label: 'Auto' },
                        ...provider.speeds.map((v) => ({ value: v, label: v }))
                      ]}
                    />
                  )}
                </>
              ) : null
            }
          />,
          slot
        )}

      {showStrip && lastError && (
        <div className="chat__strip" role="status">
          <span className="chat__strip-text">
            <strong>Your program stopped.</strong> {lastError.parsed.error}
            {lastError.card.line ? ` on line ${lastError.card.line}` : ''}.
          </span>
          <button type="button" className="chat__btn" onClick={hideAiTab}>
            Show the console
          </button>
          <button
            type="button"
            className="chat__btn"
            onClick={() => {
              setStrippedFor(lastError)
              askAiAboutError()
            }}
          >
            <span className="chat__spark" aria-hidden="true">
              ✦
            </span>{' '}
            Ask about it
          </button>
          <button
            type="button"
            className="chat__close"
            aria-label="Hide this"
            title="Hide this"
            onClick={() => setStrippedFor(lastError)}
          >
            ✕
          </button>
        </div>
      )}

      <div className="chat__thread" ref={threadRef}>
        {turns.length === 0 && !streaming && (
          <p className="chat__empty">
            Ask about your code or an error. Your question goes to {providerLabel} with your own
            key, along with what the box below says.
          </p>
        )}
        {turns.map((t) => (
          <Bubble
            key={t.id}
            role={t.role}
            content={t.content}
            sent={t.sent}
            assistantLabel={providerLabel}
            file={activeFile ? { name: activeFile.name, content: activeFile.content } : null}
          />
        ))}
        {streaming !== null && (
          <Bubble role="assistant" content={streaming} assistantLabel={providerLabel} streaming file={null} />
        )}
      </div>

      {shownError && <p className="chat__error">{shownError}</p>}

      <form className="chat__composer" onSubmit={send}>
        {errorContext ? (
          <div className="chat__context">
            <span>
              Sends: <strong>{describeErrorContext(errorContext, activeFile?.name)}</strong>. Nothing
              else.
            </span>
            <button
              type="button"
              className="chat__close"
              aria-label="Don't send the error"
              title="Don't send the error"
              onClick={() => setErrorContext(null)}
            >
              ✕
            </button>
          </div>
        ) : (
          <div className="chat__includes">
            <label className="chat__include">
              <input
                type="checkbox"
                checked={includeFile}
                onChange={(e) => setIncludeFile(e.target.checked)}
              />
              {activeFile ? `Send ${activeFile.name}` : 'Send the open file'}
            </label>
            <label className="chat__include">
              <input
                type="checkbox"
                checked={includeConsole}
                onChange={(e) => setIncludeConsole(e.target.checked)}
              />
              Send the console output
            </label>
          </div>
        )}
        <div className="chat__composer-row">
          <textarea
            ref={inputRef}
            className="chat__input"
            placeholder={turns.length ? 'Ask a follow-up…' : `Ask ${providerLabel} about your code…`}
            value={input}
            rows={2}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send(e)
              }
            }}
          />
          <button type="submit" className="chat__btn chat__btn--primary chat__send" aria-busy={busy}>
            {busy ? 'Thinking…' : 'Send'}
          </button>
        </div>
      </form>
    </div>
  )
}

/** Which AI and model, in the sheet's bar, opening a small menu; and ＋ new chat. */
function BarControls({
  providerLabel,
  modelLabel,
  onNewChat,
  menu
}: {
  providerLabel: string
  modelLabel: string
  onNewChat: () => void
  menu: ReactNode
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div className="chat-bar" ref={ref}>
      <button
        type="button"
        className="chat-bar__chip"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title="Which AI and model"
      >
        <span className="chat__spark" aria-hidden="true">
          ✦
        </span>
        <span className="chat-bar__provider">{providerLabel}</span>
        <span className="chat-bar__model">{modelLabel}</span>
        <span aria-hidden="true">▾</span>
      </button>
      <button
        type="button"
        className="chat-bar__icon"
        onClick={onNewChat}
        title="New chat"
        aria-label="New chat"
      >
        ＋
      </button>
      {open && (
        <div className="chat-bar__menu" role="dialog" aria-label="Ask AI settings">
          {menu}
          <div className="chat-bar__row">
            <button
              type="button"
              className="chat__btn"
              onClick={() => {
                onNewChat()
                setOpen(false)
              }}
            >
              Clear the chat
            </button>
            <button
              type="button"
              className="chat__btn"
              onClick={() => {
                setOpen(false)
                openSettings('chat')
              }}
            >
              Keys and settings
            </button>
          </div>
          <button
            type="button"
            className="chat-bar__off"
            onClick={() => {
              setOpen(false)
              setAiSetting(false)
            }}
          >
            Switch AI help off
          </button>
        </div>
      )}
    </div>
  )
}

/** A labelled `<select>` in the AI menu. */
function MenuSelect({
  label,
  value,
  onChange,
  options
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
}): JSX.Element {
  return (
    <label className="chat-bar__field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * One message. Fenced code blocks break out into a before/after card with one
 * button that changes just the lines the block is for (#1407), plus Copy.
 */
function Bubble({
  role,
  content,
  sent,
  assistantLabel,
  streaming,
  file
}: {
  role: 'user' | 'assistant'
  content: string
  sent?: string
  assistantLabel: string
  streaming?: boolean
  file: { name: string; content: string } | null
}): JSX.Element {
  const segments = parseSegments(content)
  return (
    <>
      {sent && <span className="chat__sent">Sent: {sent}</span>}
      <div className={`chat__bubble chat__bubble--${role}`}>
        {role === 'assistant' && (
          <div className="chat__bubble-head">
            <span className="chat__bubble-role">{assistantLabel}</span>
          </div>
        )}
        <div className="chat__bubble-body">
          {segments.map((seg, i) =>
            seg.type === 'code' ? (
              <CodeBlock key={i} code={seg.text} file={role === 'assistant' && !streaming ? file : null} />
            ) : (
              <p className="chat__text" key={i}>
                {inlineCode(seg.text)}
                {streaming && i === segments.length - 1 && <span className="chat__caret">▍</span>}
              </p>
            )
          )}
        </div>
      </div>
    </>
  )
}

function CodeBlock({
  code,
  file
}: {
  code: string
  file: { name: string; content: string } | null
}): JSX.Element {
  // Frozen once applied, so the card keeps saying what it did.
  const [done, setDone] = useState<{ change: CodeChange; applied: AppliedChange } | null>(null)
  const [undone, setUndone] = useState(false)
  const change = done?.change ?? (file ? planCodeChange(file.content, code) : null)
  const oldLines =
    change && change.kind === 'lines' && file
      ? file.content.replace(/\r\n/g, '\n').split('\n').slice(change.from - 1, change.to)
      : null
  const shownOld = done ? null : oldLines
  return (
    <div className="chat__code">
      <pre className="chat__code-pre">
        {shownOld?.map((l, i) => (
          <span className="chat__code-del" key={`d${i}`}>
            {l || ' '}
          </span>
        ))}
        {(change && change.kind === 'lines' && !done ? change.text : code).split('\n').map((l, i) => (
          <span className={shownOld ? 'chat__code-add' : 'chat__code-line'} key={`a${i}`}>
            {l || ' '}
          </span>
        ))}
      </pre>
      <div className="chat__code-bar">
        <span className="chat__code-where">
          {file && change && change.kind !== 'insert' && change.kind !== 'file'
            ? `${file.name} · ${change.from === change.to ? `line ${change.from}` : `lines ${change.from}–${change.to}`}`
            : file?.name ?? ''}
        </span>
        {change && file && !done && (
          <button
            type="button"
            className="chat__btn chat__btn--primary"
            onClick={() => {
              const applied = applyCodeChange(change, () => setUndone(true))
              if (applied && change.kind !== 'same') {
                setDone({ change, applied })
                setUndone(false)
              }
            }}
          >
            {changeLabel(change, file.name)}
          </button>
        )}
        {done && !undone && (
          <>
            <span className="chat__btn chat__btn--done">✓ {changedLabel(done.change, file?.name)}</span>
            <button
              type="button"
              className="chat__btn"
              onClick={() => {
                if (done.applied.undo()) setUndone(true)
                else setDone(null)
              }}
            >
              Undo
            </button>
          </>
        )}
        {done && undone && (
          <button
            type="button"
            className="chat__btn chat__btn--primary"
            onClick={() => {
              setDone(null)
              setUndone(false)
            }}
          >
            Undone. Try again?
          </button>
        )}
        <CopyButton text={code} />
      </div>
    </div>
  )
}

/** Copies `text`, with brief confirmation. */
function CopyButton({ text }: { text: string }): JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="chat__btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        } catch {
          // Clipboard unavailable — ignore.
        }
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/** `name` in a reply shows as code. */
function inlineCode(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`)/g).map((part, i) =>
    part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : (
      part
    )
  )
}

type Segment = { type: 'text' | 'code'; text: string }

/**
 * Split a message into alternating text and fenced-code segments. Handles
 * ```lang fences; the optional language tag on the opening fence is dropped.
 */
function parseSegments(content: string): Segment[] {
  const segments: Segment[] = []
  const fence = /```[^\n]*\n?([\s\S]*?)```/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = fence.exec(content)) !== null) {
    if (m.index > last) {
      const text = content.slice(last, m.index)
      if (text.trim()) segments.push({ type: 'text', text: text.trim() })
    }
    segments.push({ type: 'code', text: m[1].replace(/\n$/, '') })
    last = fence.lastIndex
  }
  if (last < content.length) {
    const text = content.slice(last)
    if (text.trim() || segments.length === 0) segments.push({ type: 'text', text: text })
  }
  return segments.length > 0 ? segments : [{ type: 'text', text: content }]
}
