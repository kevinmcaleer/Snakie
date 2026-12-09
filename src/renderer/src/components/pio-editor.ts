import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api'
import { readPioFile, type PioFile } from '../../../shared/pio/assemble'
import { subscribeActiveEditor } from './editorBridge'
import { getPioTab, openPioWorkbench, subscribePioTab, togglePioBreakpoint } from '../lib/pio-tab'

/**
 * THE EDITOR IS THE PIO LISTING (epic #1480, Kev's pick 2026-12-09).
 * =============================================================================
 *
 *  - A "Step through it" chip at the end of every `@rp2.asm_pio` def line, with
 *    how much of the 32-instruction memory the program uses. Nothing shows in a
 *    file with no PIO program.
 *  - While the workbench is open: the line about to run is highlighted, its line
 *    number becomes a green chip, and the machine's values sit faintly at the end
 *    of the line. Clicking an instruction's line number sets a breakpoint.
 */

type Editor = monaco.editor.IStandaloneCodeEditor

/** Monaco's MouseTargetType values we use (kept literal: Monaco loads lazily). */
const GUTTER_LINE_NUMBERS = 3
const GUTTER_LINE_DECORATIONS = 4

export function installPioEditor(): () => void {
  let detach: (() => void) | null = null
  const off = subscribeActiveEditor((editor) => {
    detach?.()
    detach = editor ? attach(editor) : null
  })
  return () => {
    off()
    detach?.()
  }
}

function attach(editor: Editor): () => void {
  let file: PioFile = { programs: [], machines: {}, puts: {} }
  const widgets = new Map<string, monaco.editor.IContentWidget & { line: number; dom: HTMLButtonElement }>()
  const marks = editor.createDecorationsCollection()
  let timer: ReturnType<typeof setTimeout> | undefined

  const chipFor = (name: string, line: number, count: number, broken: boolean): void => {
    let w = widgets.get(name)
    if (!w) {
      const dom = document.createElement('button')
      dom.type = 'button'
      dom.className = 'pio-lens'
      dom.addEventListener('mousedown', (e) => e.stopPropagation())
      dom.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        openPioWorkbench(name)
        // A tap can put the caret at the end of the def line and scroll sideways.
        setTimeout(() => editor.setScrollLeft(0), 60)
      })
      const widget = {
        line,
        dom,
        getId: () => `snakie.pio-lens.${name}`,
        getDomNode: () => dom,
        getPosition: () => {
          const model = editor.getModel()
          const l = Math.min(widget.line, model?.getLineCount() ?? 1)
          return {
            position: { lineNumber: l, column: model ? model.getLineMaxColumn(l) : 1 },
            // EXACT (0): right after the end of the def line.
            preference: [0]
          }
        },
        suppressMouseDown: true
      }
      w = widget
      widgets.set(name, w)
      editor.addContentWidget(w)
    }
    w.line = line
    w.dom.innerHTML = ''
    w.dom.append('▶︎❙ Step through it ')
    const small = document.createElement('small')
    small.textContent = broken ? '· has a problem to fix' : `· ${count} of 32 instructions`
    // A narrow editor (a phone) gets the short chip.
    if (editor.getLayoutInfo().width > 520) w.dom.append(small)
    w.dom.title = `Open the PIO workbench and step through ${name}() one clock cycle at a time`
    editor.layoutContentWidget(w)
  }

  const read = (): void => {
    const model = editor.getModel()
    file = readPioFile(model?.getValue() ?? '')
    const seen = new Set<string>()
    for (const p of file.programs) {
      seen.add(p.name)
      chipFor(p.name, p.defLine, p.instructions.length, !!p.error)
    }
    for (const [name, w] of widgets) {
      if (!seen.has(name)) {
        editor.removeContentWidget(w)
        widgets.delete(name)
      }
    }
    paint()
  }

  /** Keep the line about to run in view (the sheet opening can hide it). */
  const keepInView = (): void => {
    const t = getPioTab()
    const pc = t.open && t.shown ? t.marks.pcLine : null
    if (!pc) return
    const seen = editor.getVisibleRanges().some((r) => pc > r.startLineNumber && pc < r.endLineNumber)
    if (!seen) {
      editor.revealLineInCenter(pc)
      // Instructions are short: show them from the start of the line.
      editor.setScrollLeft(0)
    }
  }
  const paint = (): void => {
    const t = getPioTab()
    keepInView()
    const decos: monaco.editor.IModelDeltaDecoration[] = []
    if (t.open) {
      const { pcLine, ghost } = t.marks
      if (pcLine && t.shown) {
        decos.push({
          range: { startLineNumber: pcLine, startColumn: 1, endLineNumber: pcLine, endColumn: 1 },
          options: { isWholeLine: true, className: 'pio-pc-line', lineNumberClassName: 'pio-pc-num' }
        })
        if (ghost) {
          const col = editor.getModel()?.getLineMaxColumn(pcLine) ?? 1
          decos.push({
            range: { startLineNumber: pcLine, startColumn: Math.max(1, col - 1), endLineNumber: pcLine, endColumn: col },
            options: { showIfCollapsed: true, after: { content: `    ${ghost}`, inlineClassName: 'pio-ghost' } }
          })
        }
      }
      for (const line of t.breakpoints) {
        decos.push({
          range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
          options: { linesDecorationsClassName: 'pio-bp-glyph' }
        })
      }
    }
    marks.set(decos)
  }

  const isInstructionLine = (line: number): boolean =>
    file.programs.some((p) => p.instructions.some((i) => i.line === line))

  const subs = [
    editor.onDidChangeModel(() => read()),
    editor.onDidChangeModelContent(() => {
      clearTimeout(timer)
      timer = setTimeout(read, 300)
    }),
    editor.onDidLayoutChange(() => keepInView()),
    editor.onMouseDown((e) => {
      const type = e.target.type as number
      if (type !== GUTTER_LINE_NUMBERS && type !== GUTTER_LINE_DECORATIONS) return
      const line = e.target.position?.lineNumber
      if (!line || !getPioTab().open || !isInstructionLine(line)) return
      togglePioBreakpoint(line)
    })
  ]
  const offTab = subscribePioTab(paint)
  read()
  return () => {
    clearTimeout(timer)
    subs.forEach((d) => d.dispose())
    offTab()
    marks.clear()
    for (const w of widgets.values()) editor.removeContentWidget(w)
    widgets.clear()
  }
}
