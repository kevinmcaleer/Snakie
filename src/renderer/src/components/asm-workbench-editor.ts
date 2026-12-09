import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api'
import { findAsmThumbFunctions, type AsmFunction } from '../../../shared/asm-thumb'
import { readThumbProgram } from '../../../shared/thumb/program'
import { subscribeActiveEditor } from './editorBridge'
import { getAsmTab, openAsmWorkbench, subscribeAsmTab, toggleAsmBreakpoint } from '../lib/asm-tab'
import { currentThumbChip } from './asm-thumb-editor'
import './PioWorkbench.css'

/**
 * THE EDITOR IS THE ASSEMBLER LISTING (epic #1471), exactly as for PIO
 * (pio-editor.ts):
 *
 *  - A "Step through it" chip at the end of every `@micropython.asm_thumb` def
 *    line, with how many instructions it has and which chip it steps as.
 *  - While the workbench is open: the line about to run is highlighted, its line
 *    number becomes a green chip, and the values it will use sit faintly at the
 *    end of the line. Clicking an instruction's line number sets a breakpoint.
 */

type Editor = monaco.editor.IStandaloneCodeEditor

/** Monaco's MouseTargetType values we use (kept literal: Monaco loads lazily). */
const GUTTER_LINE_NUMBERS = 3
const GUTTER_LINE_DECORATIONS = 4

export function installAsmEditor(): () => void {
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
  let fns: AsmFunction[] = []
  let instrLines = new Set<number>()
  const widgets = new Map<string, monaco.editor.IContentWidget & { line: number; dom: HTMLButtonElement }>()
  const marks = editor.createDecorationsCollection()
  let timer: ReturnType<typeof setTimeout> | undefined

  const chipFor = (name: string, line: number, count: number, broken: boolean, chipWords: string): void => {
    let w = widgets.get(name)
    if (!w) {
      const dom = document.createElement('button')
      dom.type = 'button'
      dom.className = 'pio-lens'
      dom.addEventListener('mousedown', (e) => e.stopPropagation())
      dom.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        openAsmWorkbench(name)
        // A tap can put the caret at the end of the def line and scroll sideways.
        setTimeout(() => editor.setScrollLeft(0), 60)
      })
      const widget = {
        line,
        dom,
        getId: () => `snakie.asm-lens.${name}`,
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
    small.textContent = broken ? '· has a problem to fix' : `· ${count} instruction${count === 1 ? '' : 's'} · as a ${chipWords}`
    // A narrow editor (a phone) gets the short chip.
    if (editor.getLayoutInfo().width > 520) w.dom.append(small)
    w.dom.title = `Open the assembler workbench and step through ${name}() one instruction at a time`
    editor.layoutContentWidget(w)
  }

  const read = (): void => {
    const source = editor.getModel()?.getValue() ?? ''
    fns = findAsmThumbFunctions(source)
    instrLines = new Set()
    const chip = currentThumbChip()
    const chipWords = chip === 'armv6m' ? 'Pico' : 'Pico 2'
    const seen = new Set<string>()
    for (const fn of fns) {
      seen.add(fn.name)
      const prog = readThumbProgram(source, fn, chip === 'armv6m' ? 'armv6m' : 'armv7m')
      prog.instrs.forEach((i) => instrLines.add(i.line))
      chipFor(fn.name, fn.defLine, prog.instrs.length, !!prog.error, chipWords)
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
    const t = getAsmTab()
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
    const t = getAsmTab()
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

  const isInstructionLine = (line: number): boolean => instrLines.has(line)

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
      if (!line || !getAsmTab().open || !isInstructionLine(line)) return
      toggleAsmBreakpoint(line)
    })
  ]
  const offTab = subscribeAsmTab(paint)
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
