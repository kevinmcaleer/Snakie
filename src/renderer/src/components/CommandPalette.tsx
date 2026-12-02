import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { rankEntries, type Ranked } from '../../../shared/command-palette'
import { readRecentCommands, rememberCommand, type PaletteCommand } from '../lib/command-palette'
import './CommandPalette.css'

/**
 * THE COMMAND PALETTE (#1460, epic #1459).
 * =============================================================================
 *
 * Every command in one searchable list: Ctrl/Cmd+Shift+P or F1, or the search
 * button in the toolbar for touch. The list is handed in (see `AppShell`):
 * the menu's commands, generated from the menu template, plus everything the
 * shell and the editor register. This component only searches, shows and runs.
 *
 * NOTHING IS GREYED OUT. A command that can't work right now keeps its row and
 * says why underneath; choosing it shows the reason with the next steps as
 * buttons ("No file is open." → New file / Open file) instead of doing nothing.
 *
 * ACCESSIBLE AS A COMBOBOX. The input owns the list (`aria-activedescendant`),
 * so arrow keys move the selection while typing continues, and a polite live
 * region says how many commands match, so a screen reader hears the result of
 * each keystroke.
 */

interface CommandPaletteProps {
  commands: readonly PaletteCommand[]
  /** Text already typed, e.g. from a link that opens the palette at a topic. */
  initialQuery?: string
  /** Shown in the footer: how to open it again. */
  shortcutHint?: string
  onClose: () => void
}

/** Only this many rows render: enough to scroll, few enough to stay instant. */
const MAX_ROWS = 60

export function CommandPalette({
  commands,
  initialQuery = '',
  shortcutHint,
  onClose
}: CommandPaletteProps): JSX.Element {
  const [query, setQuery] = useState(initialQuery)
  const [active, setActive] = useState(0)
  /** The command chosen while it can't run: its guidance replaces the list. */
  const [blocked, setBlocked] = useState<PaletteCommand | null>(null)
  const recent = useMemo(() => readRecentCommands(), [])
  const dialogRef = useFocusTrap<HTMLDivElement>(true)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const results = useMemo(
    () => rankEntries(commands, query, recent).slice(0, MAX_ROWS),
    [commands, query, recent]
  )
  const byId = useMemo(() => new Map(commands.map((c) => [c.id, c])), [commands])

  // Back from the guidance view: the search box has focus again at once, so
  // the next key (another Escape, more typing) lands in the palette.
  useEffect(() => {
    if (!blocked) inputRef.current?.focus()
  }, [blocked])

  // A new query starts at the top.
  useEffect(() => setActive(0), [query])

  // Keep the selected row in view as the arrows move it.
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [active])

  /** Close, then run: focus goes back to where it was before the command
   *  moves it (an editor action focuses the editor, a dialog its first field). */
  const runNow = (cmd: PaletteCommand): void => {
    rememberCommand(cmd.id)
    onClose()
    window.setTimeout(() => cmd.run(), 0)
  }

  const choose = (cmd: PaletteCommand | undefined): void => {
    if (!cmd) return
    if (cmd.guidance) {
      rememberCommand(cmd.id)
      setBlocked(cmd)
      return
    }
    runNow(cmd)
  }

  const onKeyDown = (e: ReactKeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (blocked) {
        setBlocked(null)
      } else onClose()
      return
    }
    if (blocked) return
    const n = results.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (n) setActive((i) => (i + 1) % n)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (n) setActive((i) => (i - 1 + n) % n)
    } else if (e.key === 'PageDown') {
      e.preventDefault()
      if (n) setActive((i) => Math.min(n - 1, i + 8))
    } else if (e.key === 'PageUp') {
      e.preventDefault()
      if (n) setActive((i) => Math.max(0, i - 8))
    } else if (e.key === 'Home' && e.ctrlKey) {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End' && e.ctrlKey) {
      e.preventDefault()
      if (n) setActive(n - 1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(results[active]?.entry)
    }
  }

  const activeId = results[active] ? optionId(active) : undefined
  const firstPlain = results.findIndex((r) => !r.recent)
  const showRecentHeads = !query.trim() && results.some((r) => r.recent)

  return (
    <div
      className="cmdp-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="cmdp"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onKeyDown}
      >
        {blocked ? (
          <Guidance
            key={blocked.id}
            command={blocked}
            steps={(blocked.guidance?.next ?? [])
              .map((id) => byId.get(id))
              .filter((c): c is PaletteCommand => !!c)}
            onStep={choose}
            onBack={() => {
              setBlocked(null)
            }}
          />
        ) : (
          <>
            <div className="cmdp__search">
              <SearchGlyph />
              <input
                ref={inputRef}
                className="cmdp__input"
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls="cmdp-list"
                aria-autocomplete="list"
                aria-activedescendant={activeId}
                aria-label="Search commands and help"
                placeholder="Search commands and help"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <ul
              className="cmdp__list"
              id="cmdp-list"
              role="listbox"
              aria-label="Commands"
              ref={listRef}
            >
              {results.map((r, i) => (
                <Row
                  key={r.entry.id}
                  r={r}
                  index={i}
                  active={i === active}
                  head={
                    showRecentHeads
                      ? i === 0 && r.recent
                        ? 'Recently used'
                        : i === firstPlain
                          ? 'All commands'
                          : undefined
                      : undefined
                  }
                  onHover={() => setActive(i)}
                  onChoose={() => choose(r.entry)}
                />
              ))}
              {results.length === 0 && (
                <li className="cmdp__empty" role="presentation">
                  Nothing matches &ldquo;{query.trim()}&rdquo;. Try fewer letters, or search the
                  help with the Help panel.
                </li>
              )}
            </ul>
            <p className="cmdp__sr" aria-live="polite" role="status">
              {results.length === 0
                ? 'No commands match.'
                : `${results.length}${results.length === MAX_ROWS ? ' or more' : ''} ${results.length === 1 ? 'command' : 'commands'}.`}
            </p>
            <p className="cmdp__foot" aria-hidden="true">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> to move
              </span>
              <span>
                <kbd>Enter</kbd> to run
              </span>
              <span>
                <kbd>Esc</kbd> to close
              </span>
              {shortcutHint && (
                <span className="cmdp__foot-open">
                  Open with <kbd>{shortcutHint}</kbd>
                </span>
              )}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

function optionId(i: number): string {
  return `cmdp-opt-${i}`
}

function Row({
  r,
  index,
  active,
  head,
  onHover,
  onChoose
}: {
  r: Ranked<PaletteCommand>
  index: number
  active: boolean
  head?: string
  onHover: () => void
  onChoose: () => void
}): JSX.Element {
  const c = r.entry
  const sub = c.guidance?.reason ?? c.hint
  return (
    <>
      {head && (
        <li className="cmdp__head" role="presentation">
          {head}
        </li>
      )}
      <li
        id={optionId(index)}
        data-index={index}
        role="option"
        aria-selected={active}
        className={`cmdp__row${active ? ' cmdp__row--active' : ''}`}
        // Mouse down, not click: the input must keep focus, or the combobox
        // loses its place for a screen reader between press and release.
        onMouseDown={(e) => e.preventDefault()}
        onMouseMove={onHover}
        onClick={onChoose}
      >
        <span className="cmdp__cat">{c.category}</span>
        <span className="cmdp__main">
          <span className="cmdp__title">
            <Highlight text={c.title} indices={r.indices} />
          </span>
          {sub && <span className={`cmdp__sub${c.guidance ? ' cmdp__sub--why' : ''}`}>{sub}</span>}
        </span>
        {c.keys && <kbd className="cmdp__keys">{c.keys}</kbd>}
      </li>
    </>
  )
}

/** The title with its matched letters in bold. */
function Highlight({ text, indices }: { text: string; indices: number[] }): JSX.Element {
  if (indices.length === 0) return <>{text}</>
  const hit = new Set(indices)
  const parts: JSX.Element[] = []
  let run = ''
  let runHit = false
  const flush = (k: number): void => {
    if (!run) return
    parts.push(runHit ? <mark key={k}>{run}</mark> : <span key={k}>{run}</span>)
    run = ''
  }
  for (let i = 0; i < text.length; i++) {
    const h = hit.has(i)
    if (h !== runHit) {
      flush(i)
      runHit = h
    }
    run += text[i]
  }
  flush(text.length)
  return <>{parts}</>
}

/** What a command that can't run now shows instead: why, and what to do. */
function Guidance({
  command,
  steps,
  onStep,
  onBack
}: {
  command: PaletteCommand
  steps: PaletteCommand[]
  onStep: (c: PaletteCommand) => void
  onBack: () => void
}): JSX.Element {
  const firstRef = useRef<HTMLButtonElement>(null)
  useEffect(() => firstRef.current?.focus(), [])
  return (
    <div className="cmdp__guide" role="group" aria-labelledby="cmdp-guide-title">
      <p className="cmdp__guide-kicker">{command.category}</p>
      <h2 className="cmdp__guide-title" id="cmdp-guide-title">
        {command.title}
      </h2>
      <p className="cmdp__guide-why" role="status">
        {command.guidance?.reason}
      </p>
      <div className="cmdp__guide-steps">
        {steps.map((s, i) => (
          <button
            key={s.id}
            ref={i === 0 ? firstRef : undefined}
            type="button"
            // One green action: the first next step is the one to take.
            className={`btn ${i === 0 ? 'btn--primary' : 'btn--ghost'}`}
            onClick={() => onStep(s)}
          >
            {s.title}
          </button>
        ))}
        <button
          ref={steps.length === 0 ? firstRef : undefined}
          type="button"
          className="btn btn--ghost cmdp__guide-back"
          onClick={onBack}
        >
          Back to commands
        </button>
      </div>
    </div>
  )
}

function SearchGlyph(): JSX.Element {
  return (
    <svg
      className="cmdp__glyph"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10.4 10.4 14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
