/**
 * PIO assembler help in the code editor (epic #1480).
 *
 * Inside an `@rp2.asm_pio` function, `set`, `pull`, `wrap_target` and the rest
 * are injected by the decorator, so the MicroPython stubs have nothing to say
 * about them. These providers fill the gap from the shared reference in
 * `shared/pio/docs.ts`: hovers (with what the line assembles to), completion
 * of instructions, operands and labels, and parameter hints. Outside an
 * asm_pio function every provider returns nothing, so ordinary Python help is
 * untouched.
 */
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api'
import { pioCompletionsAt, pioHoverAt, pioSignatureAt } from '../../../shared/pio/docs'

const REGISTERED_KEY = '__snakiePioHelpRegistered'
type GuardedGlobal = typeof globalThis & { [REGISTERED_KEY]?: boolean }

/** Register once for `python`. Idempotent across HMR. */
export function registerPioHelp(monaco: typeof Monaco): void {
  const g = globalThis as GuardedGlobal
  if (g[REGISTERED_KEY]) return
  g[REGISTERED_KEY] = true

  const hover = monaco.languages.registerHoverProvider('python', {
    provideHover(model, position) {
      const source = model.getValue()
      if (!source.includes('asm_pio')) return null
      const hit = pioHoverAt(source, position.lineNumber, position.column)
      if (!hit) return null
      return {
        range: new monaco.Range(position.lineNumber, hit.startCol, position.lineNumber, hit.endCol),
        contents: [{ value: hit.markdown }]
      }
    }
  })

  const kinds = monaco.languages.CompletionItemKind
  const completion = monaco.languages.registerCompletionItemProvider('python', {
    triggerCharacters: ['(', ',', ' ', '"', "'", '.', '_', ...'abcdefghijklmnopqrstuvwxyz'],
    provideCompletionItems(model, position) {
      const source = model.getValue()
      if (!source.includes('asm_pio')) return { suggestions: [] }
      const items = pioCompletionsAt(source, position.lineNumber, position.column)
      if (!items) return { suggestions: [] }
      const word = model.getWordUntilPosition(position)
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
      return {
        suggestions: items.map((s, i) => ({
          label: s.label,
          kind:
            s.kind === 'instruction'
              ? kinds.Function
              : s.kind === 'modifier'
                ? kinds.Method
                : s.kind === 'label'
                  ? kinds.Reference
                  : kinds.EnumMember,
          insertText: s.insertText,
          insertTextRules: s.snippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          detail: s.detail,
          documentation: { value: s.documentation },
          // Ours first: inside asm_pio these are the names that work.
          sortText: `\u0000${String(i).padStart(3, '0')}`,
          range
        }))
      }
    }
  })

  const signatures = monaco.languages.registerSignatureHelpProvider('python', {
    signatureHelpTriggerCharacters: ['(', ','],
    signatureHelpRetriggerCharacters: [')'],
    provideSignatureHelp(model, position) {
      const source = model.getValue()
      if (!source.includes('asm_pio')) return null
      const help = pioSignatureAt(source, position.lineNumber, position.column)
      if (!help) return null
      return {
        value: {
          signatures: help.signatures.map((s) => ({
            label: s.label,
            documentation: { value: s.documentation },
            parameters: s.params.map((pp) => ({ label: pp.label, documentation: { value: pp.documentation } }))
          })),
          activeSignature: help.activeSignature,
          activeParameter: help.activeParameter
        },
        dispose: () => undefined
      }
    }
  })

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      hover.dispose()
      completion.dispose()
      signatures.dispose()
      g[REGISTERED_KEY] = false
    })
  }
}
