/**
 * THE COMMANDS VIEW OF THE PIO TAB (epic #1480, Kev's pick A, 2026-12-09)
 *
 * Every PIO command, grouped by what it does, with a search box. Picking one
 * shows how to write it, what each argument means and an example, with one
 * green button that puts it into the program: after the caret when it is in a
 * PIO program, else at the end of the one the tab is showing, else as a new
 * little program. The words are the editor hovers' own (shared/pio/docs.ts).
 */
import { useEffect, useMemo, useState } from 'react'
import {
  PIO_COMMAND_GROUPS,
  filterPioCommands,
  findPioCommand,
  pioCommandUses,
  planPioInsert,
  type PioCommand,
  type PioInsertPlan
} from '../../../shared/pio/commands'
import {
  closePioWorkbench,
  openPioWorkbench,
  setPioPick,
  setPioView,
  usePioTab,
  type PioView
} from '../lib/pio-tab'
import {
  PIO_TEMPLATE_PREFIX,
  filterPioTemplates,
  findPioTemplate,
  templateChangeLine,
  type PioTemplate,
  type PioTemplateChange
} from '../../../shared/pio/templates'
import { getActiveEditor, subscribeActiveEditor } from './editorBridge'
import { dispatchAction } from '../lib/action-link'
import { findExample } from '../examples'

/** Markdown-ish `code` in the reference text, as <code>. */
function words(text: string): JSX.Element[] {
  return text
    .split(/(`[^`]+`)/)
    .map((part, i) =>
      part.startsWith('`') && part.endsWith('`') ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : (
        <span key={i}>{part}</span>
      )
    )
}

/** The editor's caret line, following it as it moves. */
function useCaretLine(): number | null {
  const [line, setLine] = useState<number | null>(
    () => getActiveEditor()?.getPosition()?.lineNumber ?? null
  )
  useEffect(() => {
    let subs: { dispose: () => void }[] = []
    const off = subscribeActiveEditor((editor) => {
      subs.forEach((d) => d.dispose())
      subs = []
      if (!editor) return
      setLine(editor.getPosition()?.lineNumber ?? null)
      subs.push(editor.onDidChangeCursorPosition((e) => setLine(e.position.lineNumber)))
    })
    return () => {
      off()
      subs.forEach((d) => d.dispose())
    }
  }, [])
  return line
}

function applyPlan(plan: PioInsertPlan, compact: boolean): string {
  const ed = getActiveEditor()
  const model = ed?.getModel()
  if (!ed || !model) return 'Open a Python file in the editor first, then press it again.'
  const show = (line: number, col = 1): void => {
    ed.revealLineInCenterIfOutsideViewport(line)
    ed.setPosition({ lineNumber: line, column: col })
    if (!compact) ed.focus()
  }
  const range = (line: number, col: number) => ({
    startLineNumber: line,
    startColumn: col,
    endLineNumber: line,
    endColumn: col
  })
  if (plan.kind === 'explain') {
    show(plan.line)
    return plan.message
  }
  ed.pushUndoStop()
  if (plan.kind === 'line') {
    const col = model.getLineMaxColumn(plan.after)
    ed.executeEdits('pio-commands', [{ range: range(plan.after, col), text: '\n' + plan.text }])
    show(plan.after + 1, plan.text.length + 1)
    ed.pushUndoStop()
    return `Added ${plan.text.trim()} on line ${plan.after + 1}.`
  }
  if (plan.kind === 'append') {
    ed.executeEdits('pio-commands', [{ range: range(plan.line, plan.column), text: plan.text }])
    show(plan.line, plan.column + plan.text.length)
    ed.pushUndoStop()
    return `Added${plan.text} to line ${plan.line}.`
  }
  // A new program at the end of the file, and `import rp2` at the top if missing.
  const last = model.getLineCount()
  const tail = model.getLineContent(last).trim() === '' ? '\n' : '\n\n'
  const edits = [
    { range: range(last, model.getLineMaxColumn(last)), text: tail + plan.text + '\n' }
  ]
  if (plan.addImport) edits.unshift({ range: range(1, 1), text: 'import rp2\n' })
  ed.executeEdits('pio-commands', edits)
  const at = model.getLineCount() - plan.text.split('\n').length
  show(at, 1)
  ed.pushUndoStop()
  return `Started a PIO program, my_pio, at line ${at}${plan.addImport ? ', and added import rp2 at the top' : ''}. Rename it as you like.`
}

/** Open a template's program as a new file (the bundled example). */
function openTemplate(t: PioTemplate): void {
  dispatchAction({ kind: 'open-example', example: t.example })
}

/**
 * Put the caret on the line a "what to change" item points at: in the file
 * in the editor when it holds that line, else in a fresh copy of the
 * template, opened first. Never a dead end.
 */
function jumpToChange(t: PioTemplate, change: PioTemplateChange, compact: boolean): string {
  const go = (): boolean => {
    const ed = getActiveEditor()
    const model = ed?.getModel()
    if (!ed || !model) return false
    const line = templateChangeLine(model.getValue(), change)
    if (line === null) return false
    const text = model.getLineContent(line)
    const at = text.indexOf(change.find)
    ed.revealLineInCenterIfOutsideViewport(line)
    ed.setSelection({
      startLineNumber: line,
      startColumn: at + 1,
      endLineNumber: line,
      endColumn: at + 1 + change.find.length
    })
    if (!compact) ed.focus()
    return true
  }
  if (go()) return ''
  openTemplate(t)
  setTimeout(go, 80)
  return `Opened ${t.title} as a new file and selected the line to change.`
}

function TemplateDetail({ t, compact }: { t: PioTemplate; compact: boolean }): JSX.Element {
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => setNote(null), [t.example])
  const code = findExample(t.example)?.code ?? ''
  return (
    <div className="pio-cmd__d pio-tpl" aria-live="polite">
      <h3 className="pio-tpl__t">{t.title}</h3>
      <p className="pio-cmd__sum">{words(t.summary)}</p>
      <p className="pio-tpl__pins">Pins: {t.pins}</p>
      <div className="pio-cmd__acts">
        <button
          type="button"
          className="pio-btn pio-btn--go"
          onClick={() => {
            openTemplate(t)
            setNote(
              `Opened ${t.title} as a new file. Press Run to try it, then change the lines below.`
            )
          }}
        >
          Use this template
        </button>
        <button
          type="button"
          className="pio-btn"
          onClick={() => {
            openTemplate(t)
            setTimeout(() => openPioWorkbench(null), 50)
          }}
        >
          Step through it
        </button>
      </div>
      {note && <p className="pio-cmd__note">{note}</p>}
      <div className="pio-cmd__g">What to change</div>
      <ol className="pio-tpl__ch">
        {t.changes.map((c) => {
          const line = templateChangeLine(code, c)
          return (
            <li key={c.find}>
              <button
                type="button"
                className="pio-tpl__line"
                title="Show this line in the editor"
                onClick={() => setNote(jumpToChange(t, c, compact) || null)}
              >
                {line ? `Line ${line}` : 'Find it'}
              </button>
              <span>
                <code>{c.find}</code> {words(c.what)}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export function PioViewSwitch({ view }: { view: PioView }): JSX.Element {
  return (
    <span className="pio-view" role="tablist" aria-label="What the PIO tab shows">
      {(
        [
          ['machine', 'Machine'],
          ['commands', 'Commands']
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={view === id}
          className={`pio-view__b${view === id ? ' is-on' : ''}`}
          onClick={() => setPioView(id)}
        >
          {label}
        </button>
      ))}
    </span>
  )
}

export function PioCommands({
  source,
  program,
  picker,
  compact = false
}: {
  source: string
  /** The program the tab shows (Insert's target), or null when there is none. */
  program: string | null
  picker: JSX.Element | null
  compact?: boolean
}): JSX.Element {
  const tab = usePioTab()
  const caret = useCaretLine()
  const [query, setQuery] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const template = findPioTemplate(tab.pick)
  const picked: PioCommand = findPioCommand(tab.pick) ?? PIO_COMMAND_GROUPS[0].commands[0]
  const uses = useMemo(() => pioCommandUses(source, program), [source, program])
  const plan = useMemo(
    () => planPioInsert(source, caret, program, picked),
    [source, caret, program, picked]
  )
  const matches = useMemo(() => new Set(filterPioCommands(query).map((c) => c.key)), [query])
  const templates = useMemo(() => filterPioTemplates(query), [query])
  useEffect(() => setNote(null), [picked.key])

  const pick = (c: PioCommand): void => setPioPick(c.key)
  const pickTemplate = (t: PioTemplate): void => setPioPick(PIO_TEMPLATE_PREFIX + t.example)
  const params = picked.doc.signatures
    .flatMap((s) => s.params)
    .filter((p, i, all) => all.findIndex((q) => q.name === p.name) === i)
  const groups = PIO_COMMAND_GROUPS.map((g) => ({
    ...g,
    commands: g.commands.filter((c) => matches.has(c.key))
  })).filter((g) => g.commands.length)
  const where =
    plan.kind === 'line'
      ? caret !== null && plan.after === caret
        ? `Goes after line ${plan.after}, where your cursor is${program ? `, in ${program}` : ''}.`
        : `Goes at the end of ${program ?? 'the program'}. Put your cursor in the program to choose the spot.`
      : plan.kind === 'append'
        ? `Goes on the end of line ${plan.line}${caret === plan.line ? ', where your cursor is' : ', the last instruction'}.`
        : plan.kind === 'new'
          ? 'There is no PIO program in this file yet, so this starts one at the end.'
          : null

  const actions = (
    <>
      <div className="pio-cmd__acts">
        <button
          type="button"
          className="pio-btn pio-btn--go"
          onClick={() => setNote(applyPlan(plan, compact))}
        >
          {plan.label}
        </button>
        {picked.example && (
          <button
            type="button"
            className="pio-btn"
            onClick={() => {
              dispatchAction({ kind: 'open-example', example: picked.example! })
              setTimeout(() => openPioWorkbench(null), 50)
            }}
          >
            Step through an example
          </button>
        )}
      </div>
      <p className="pio-cmd__note">{note ?? where}</p>
    </>
  )

  return (
    <div className={`pio${compact ? ' pio--compact' : ''}`}>
      <div className="pio-bar">
        {picker && <span className="pio-prog">{picker}</span>}
        <PioViewSwitch view="commands" />
        <span className="pio-sp" />
        <button
          type="button"
          className="pio-x"
          aria-label="Close the PIO workbench"
          title="Close the workbench"
          onClick={closePioWorkbench}
        >
          ✕
        </button>
      </div>
      <div className="pio-cmd">
        <div className="pio-cmd__list">
          <label className="pio-cmd__search">
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              value={query}
              placeholder="Search commands and templates"
              aria-label="Search PIO commands"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const first = filterPioCommands(query)[0]
                  if (first) pick(first)
                  else if (templates[0]) pickTemplate(templates[0])
                }
              }}
            />
          </label>
          {templates.length > 0 && (
            <div role="group" aria-label="Start from a template">
              <div className="pio-cmd__g">Start from a template</div>
              {templates.map((t) => {
                const on = template?.example === t.example
                return (
                  <button
                    key={t.example}
                    type="button"
                    className={`pio-cmd__i pio-cmd__i--tpl${on ? ' is-on' : ''}`}
                    aria-current={on}
                    onClick={() => pickTemplate(t)}
                  >
                    {t.title}
                  </button>
                )
              })}
            </div>
          )}
          {groups.length === 0 && templates.length === 0 && (
            <p className="pio-cmd__none">
              Nothing matches “{query}”.{' '}
              <button type="button" className="pio-link" onClick={() => setQuery('')}>
                Show them all
              </button>
            </p>
          )}
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <div className="pio-cmd__g">{g.title}</div>
              {g.commands.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className={`pio-cmd__i${!template && c.key === picked.key ? ' is-on' : ''}`}
                  aria-current={!template && c.key === picked.key}
                  onClick={() => pick(c)}
                >
                  <code>{c.key}</code>
                  {uses[c.key] ? <small>used {uses[c.key]}×</small> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
        {template ? (
          <TemplateDetail t={template} compact={compact} />
        ) : (
          <div className="pio-cmd__d" aria-live="polite">
            <div className="pio-cmd__sig">
              {picked.doc.signatures.map((s) => (
                <code key={s.label}>{s.label}</code>
              ))}
            </div>
            <p className="pio-cmd__sum">{words(picked.doc.summary)}</p>
            {compact && picked.doc.example && (
              <pre className="pio-cmd__ex">{picked.doc.example}</pre>
            )}
            {compact && actions}
            {picked.doc.details && <p className="pio-cmd__det">{words(picked.doc.details)}</p>}
            {params.length > 0 && (
              <ul className="pio-cmd__par">
                {params.map((p) => (
                  <li key={p.name}>
                    <code>{p.name}</code>: {words(p.doc)}
                  </li>
                ))}
              </ul>
            )}
            {!compact && picked.doc.example && (
              <pre className="pio-cmd__ex">{picked.doc.example}</pre>
            )}
            {!compact && actions}
            {!compact && !note && (
              <p className="pio-cmd__note">
                Hover any PIO command in the editor for the same help.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
